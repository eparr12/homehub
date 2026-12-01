import { copyFileSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import {
  captureLogs,
  makeTempDir,
  openMigratedDatabase,
  openTestDatabase,
} from '../test-support.ts';
import { MIGRATIONS_DIR, migrate } from './migrator.ts';

interface TableInfo {
  readonly name: string;
  readonly strict: number;
}

interface ColumnInfo {
  readonly name: string;
  readonly type: string;
  readonly notnull: number;
  readonly defaultValue: string | null;
  readonly pk: number;
}

interface IndexInfo {
  readonly name: string;
  readonly unique: number;
  readonly partial: number;
}

// A row as the table holds it, with instants as epoch milliseconds (DATA-3).
// STRICT converts a value of the wrong type, or refuses it, before any CHECK
// runs, so a row meant to break one rule keeps every value's type right.
interface ItemRow {
  readonly id: string;
  readonly name: string;
  readonly category: string;
  readonly quantity: number;
  readonly notes: string;
  readonly status: string;
  readonly added_by: string;
  readonly device: string;
  readonly added_at: number;
  readonly updated_at: number;
  readonly purchased_at: number | null;
  readonly is_deleted: number;
  readonly sync_version: number;
}

interface MutationRow {
  readonly mutation_id: string;
  readonly status: string;
  readonly reason: string | null;
  readonly processed_at: number;
}

// GLOB, not LIKE: in LIKE, the underscore in sqlite_ is a wildcard.
const USER_TABLES_SQL = `
  SELECT name, strict FROM pragma_table_list
  WHERE schema = 'main' AND type = 'table' AND name NOT GLOB 'sqlite_*'
  ORDER BY name`;
// table_xinfo, not table_info, which leaves out generated columns. "notnull"
// and "unique" need quotes: they're keywords.
const COLUMNS_SQL = `
  SELECT name, type, "notnull", dflt_value AS defaultValue, pk
  FROM pragma_table_xinfo(?)`;
// The primary key's own index is the columns test's to check.
const INDEXES_SQL = `
  SELECT name, "unique", partial FROM pragma_index_list(?)
  WHERE origin <> 'pk'`;
const INDEX_COLUMNS_SQL =
  'SELECT name FROM pragma_index_info(?) ORDER BY seqno';
const INSERT_ITEM_SQL = `
  INSERT INTO grocery_items (
    id, name, category, quantity, notes, status, added_by, device,
    added_at, updated_at, purchased_at, is_deleted, sync_version
  ) VALUES (
    :id, :name, :category, :quantity, :notes, :status, :added_by, :device,
    :added_at, :updated_at, :purchased_at, :is_deleted, :sync_version
  )`;
const INSERT_MUTATION_SQL = `
  INSERT INTO processed_mutations (mutation_id, status, reason, processed_at)
  VALUES (:mutation_id, :status, :reason, :processed_at)`;

const UPGRADED_AT = Temporal.Instant.from('2026-12-01T09:30:00Z');
const SYNC_VERSION_BEFORE_UPGRADE = 7;

const ADDED_AT = epochMs('2026-11-28T16:10:00.000Z');
const PURCHASED_AT = epochMs('2026-11-28T17:45:00.000Z');

const NEEDED_ITEM: ItemRow = {
  id: '019ad3c2-5e10-7a3b-8c4d-9e0f1a2b3c4d',
  name: 'Eggs',
  category: 'dairy',
  // At its lower bound, as sync_version is, so that a CHECK tightened by one
  // refuses the item.
  quantity: 1,
  notes: '',
  status: 'needed',
  added_by: 'alex',
  device: 'alex-phone',
  added_at: ADDED_AT,
  updated_at: ADDED_AT,
  purchased_at: null,
  is_deleted: 0,
  sync_version: 1,
};

// Checked off, then deleted: a tombstone keeps every field (SYNC-6).
const PURCHASED_DELETED_ITEM: ItemRow = {
  ...NEEDED_ITEM,
  status: 'purchased',
  updated_at: epochMs('2026-11-28T19:02:00.000Z'),
  purchased_at: PURCHASED_AT,
  is_deleted: 1,
  sync_version: 3,
};

// Each value set here is past one of today's limits in fields.ts, whose
// schemas refuse it.
const PAST_THE_LIMITS: ItemRow = {
  ...NEEDED_ITEM,
  id: NEEDED_ITEM.id.toUpperCase(),
  name: 'n'.repeat(81),
  notes: 'n'.repeat(501),
  quantity: 100,
  category: 'garden',
  added_by: 'Alex Example',
  // Too long, and uppercase.
  device: 'D'.repeat(33),
};

const APPLIED_MUTATION: MutationRow = {
  mutation_id: '019ad3c2-6a00-7b1c-9d2e-3f4a5b6c7d8e',
  status: 'applied',
  reason: null,
  processed_at: epochMs('2026-11-28T16:10:02.000Z'),
};

const REJECTED_MUTATION: MutationRow = {
  ...APPLIED_MUTATION,
  status: 'rejected',
  reason: 'item-deleted',
};

/** An instant as the tables hold it: epoch milliseconds in UTC (DATA-3). */
function epochMs(instant: string): number {
  return Temporal.Instant.from(instant).epochMilliseconds;
}

/** Each column as it would be declared, such as "name TEXT NOT NULL". */
function columnDefinitions(db: Database.Database, table: string): string[] {
  return db
    .prepare<[string], ColumnInfo>(COLUMNS_SQL)
    .all(table)
    .map(({ name, type, notnull, defaultValue, pk }) => {
      const notNull = notnull === 1 ? ' NOT NULL' : '';
      const withDefault =
        defaultValue === null ? '' : ` DEFAULT ${defaultValue}`;
      const primaryKey = pk > 0 ? ' PRIMARY KEY' : '';
      return `${name} ${type}${notNull}${withDefault}${primaryKey}`;
    });
}

/** A table's indexes, leaving out its primary key's, with their columns. */
function indexes(db: Database.Database, table: string): unknown[] {
  return db
    .prepare<[string], IndexInfo>(INDEXES_SQL)
    .all(table)
    .map((index) => ({
      ...index,
      columns: db.prepare(INDEX_COLUMNS_SQL).pluck().all(index.name),
    }));
}

function insertItem(db: Database.Database, item: ItemRow): void {
  db.prepare<ItemRow>(INSERT_ITEM_SQL).run(item);
}

function itemRows(db: Database.Database): unknown[] {
  return db.prepare('SELECT * FROM grocery_items ORDER BY id').all();
}

function insertMutation(db: Database.Database, mutation: MutationRow): void {
  db.prepare<MutationRow>(INSERT_MUTATION_SQL).run(mutation);
}

function mutationRows(db: Database.Database): unknown[] {
  return db
    .prepare('SELECT * FROM processed_mutations ORDER BY mutation_id')
    .all();
}

/**
 * Copies every migration but the newest into `dir`, and returns the newest
 * one's number, which is the count, because the migrator refuses a gap.
 */
function copyEarlierMigrations(dir: string): number {
  const files = readdirSync(MIGRATIONS_DIR).toSorted();
  for (const file of files.slice(0, -1)) {
    copyFileSync(join(MIGRATIONS_DIR, file), join(dir, file));
  }
  return files.length;
}

describe('the migrations', () => {
  it('make every table STRICT', async () => {
    const db = await openMigratedDatabase();

    const tables = db.prepare<[], TableInfo>(USER_TABLES_SQL).all();

    expect(tables).toEqual([
      { name: 'grocery_items', strict: 1 },
      { name: 'processed_mutations', strict: 1 },
      { name: 'sync_state', strict: 1 },
    ]);
  });

  it('start sync_state with one row at version 0', async () => {
    const db = await openMigratedDatabase();

    const rows = db.prepare('SELECT id, version FROM sync_state').all();

    expect(rows).toEqual([{ id: 1, version: 0 }]);
  });

  it('keep sync_state from holding a second row', async () => {
    const db = await openMigratedDatabase();
    const insertSecondRow = db.prepare(
      'INSERT INTO sync_state (id, version) VALUES (2, 0)',
    );

    expect(() => insertSecondRow.run()).toThrow('CHECK constraint failed');
  });

  // The path the host's database takes when a migration ships, so it tests
  // whichever migration is the newest.
  it('upgrade a database from the version before the newest, backing it up and keeping its sync version', async () => {
    const root = makeTempDir();
    const earlierDir = join(root, 'earlier-migrations');
    const backupsDir = join(root, 'backups');
    mkdirSync(earlierDir);
    mkdirSync(backupsDir);
    const newest = copyEarlierMigrations(earlierDir);
    const db = openTestDatabase(':memory:');
    const options = {
      backupsDir,
      clock: () => UPGRADED_AT,
      log: captureLogs().log,
    };
    await migrate(db, { ...options, migrationsDir: earlierDir });
    db.prepare('UPDATE sync_state SET version = ? WHERE id = 1').run(
      SYNC_VERSION_BEFORE_UPGRADE,
    );

    await migrate(db, { ...options, migrationsDir: MIGRATIONS_DIR });

    expect({
      backups: readdirSync(backupsDir),
      userVersion: db.pragma('user_version', { simple: true }),
      syncVersion: db.prepare('SELECT version FROM sync_state').pluck().get(),
    }).toEqual({
      backups: [`pre-migration-v${String(newest - 1)}-20261201T093000Z.db`],
      userVersion: newest,
      syncVersion: SYNC_VERSION_BEFORE_UPGRADE,
    });
  });
});

describe('grocery_items', () => {
  it('has exactly its columns, each with its type, NOT NULL but purchased_at, and none with a default', async () => {
    const db = await openMigratedDatabase();

    const columns = columnDefinitions(db, 'grocery_items');

    expect(columns).toEqual([
      'id TEXT NOT NULL PRIMARY KEY',
      'name TEXT NOT NULL',
      'category TEXT NOT NULL',
      'quantity INTEGER NOT NULL',
      'notes TEXT NOT NULL',
      'status TEXT NOT NULL',
      'added_by TEXT NOT NULL',
      'device TEXT NOT NULL',
      'added_at INTEGER NOT NULL',
      'updated_at INTEGER NOT NULL',
      'purchased_at INTEGER',
      'is_deleted INTEGER NOT NULL',
      'sync_version INTEGER NOT NULL',
    ]);
  });

  // The pull reads the rows above a version in version order, then by ID. A
  // table rebuild drops this index, and this test is what says so.
  it('has one index of its own, on sync_version and then id', async () => {
    const db = await openMigratedDatabase();

    const tableIndexes = indexes(db, 'grocery_items');

    expect(tableIndexes).toEqual([
      {
        name: 'grocery_items_by_sync_version',
        unique: 0,
        partial: 0,
        columns: ['sync_version', 'id'],
      },
    ]);
  });

  it('takes a needed item', async () => {
    const db = await openMigratedDatabase();

    insertItem(db, NEEDED_ITEM);

    expect(itemRows(db)).toEqual([NEEDED_ITEM]);
  });

  it('takes a purchased, deleted item', async () => {
    const db = await openMigratedDatabase();

    insertItem(db, PURCHASED_DELETED_ITEM);

    expect(itemRows(db)).toEqual([PURCHASED_DELETED_ITEM]);
  });

  // A limit that may grow lives in the shared schemas alone (DATA-12), so
  // this fails when a CHECK holds one.
  it("takes an item past each of today's limits", async () => {
    const db = await openMigratedDatabase();

    insertItem(db, PAST_THE_LIMITS);

    expect(itemRows(db)).toEqual([PAST_THE_LIMITS]);
  });

  // Changes apply in the order the server receives them, not by their
  // clocks, so a phone whose clock is behind the wall's can check off an item
  // at a time before the wall added it.
  it('takes an item checked off at a time before it was added', async () => {
    const db = await openMigratedDatabase();
    const earlier = epochMs('2026-11-28T16:05:00.000Z');
    const item: ItemRow = {
      ...NEEDED_ITEM,
      status: 'purchased',
      updated_at: earlier,
      purchased_at: earlier,
    };

    insertItem(db, item);

    expect(itemRows(db)).toEqual([item]);
  });

  it.each<{ what: string; item: ItemRow; check: string }>([
    {
      what: 'a quantity of 0',
      item: { ...NEEDED_ITEM, quantity: 0 },
      check: 'quantity_at_least_1',
    },
    {
      // Deleting is is_deleted's job, never a status (SYNC-6). No purchase
      // time, so that only the status is wrong: with one, the status isn't
      // purchased, and purchased_at_only_when_purchased fails too.
      what: 'a status off the list',
      item: { ...NEEDED_ITEM, status: 'deleted' },
      check: 'status_needed_or_purchased',
    },
    {
      what: 'a deleted flag of 2',
      item: { ...NEEDED_ITEM, is_deleted: 2 },
      check: 'is_deleted_0_or_1',
    },
    {
      what: 'a sync version of 0',
      item: { ...NEEDED_ITEM, sync_version: 0 },
      check: 'sync_version_at_least_1',
    },
    {
      what: 'a purchase time while needed',
      item: { ...NEEDED_ITEM, purchased_at: PURCHASED_AT },
      check: 'purchased_at_only_when_purchased',
    },
    {
      what: 'no purchase time once purchased',
      item: { ...NEEDED_ITEM, status: 'purchased' },
      check: 'purchased_at_only_when_purchased',
    },
  ])('refuses $what, by $check', async ({ item, check }) => {
    const db = await openMigratedDatabase();

    expect(() => {
      insertItem(db, item);
    }).toThrow(`CHECK constraint failed: ${check}`);
  });

  it('refuses a second row under one ID', async () => {
    const db = await openMigratedDatabase();
    insertItem(db, NEEDED_ITEM);

    expect(() => {
      insertItem(db, { ...NEEDED_ITEM, name: 'Milk' });
    }).toThrow('UNIQUE constraint failed: grocery_items.id');
  });
});

describe('processed_mutations', () => {
  it('has exactly its columns, each with its type, NOT NULL but reason, and none with a default', async () => {
    const db = await openMigratedDatabase();

    const columns = columnDefinitions(db, 'processed_mutations');

    expect(columns).toEqual([
      'mutation_id TEXT NOT NULL PRIMARY KEY',
      'status TEXT NOT NULL',
      'reason TEXT',
      'processed_at INTEGER NOT NULL',
    ]);
  });

  it('takes an applied mutation with no reason', async () => {
    const db = await openMigratedDatabase();

    insertMutation(db, APPLIED_MUTATION);

    expect(mutationRows(db)).toEqual([APPLIED_MUTATION]);
  });

  it('takes a rejected mutation with its reason', async () => {
    const db = await openMigratedDatabase();

    insertMutation(db, REJECTED_MUTATION);

    expect(mutationRows(db)).toEqual([REJECTED_MUTATION]);
  });

  // The reasons are a list that grows, and the mutation ID's shape is the
  // intent schema's to check, as the item's limits are (DATA-12).
  it("takes a rejected mutation with a reason off applyIntent's list and an ID in uppercase", async () => {
    const db = await openMigratedDatabase();
    const mutation: MutationRow = {
      ...REJECTED_MUTATION,
      mutation_id: REJECTED_MUTATION.mutation_id.toUpperCase(),
      reason: 'invalid-intent',
    };

    insertMutation(db, mutation);

    expect(mutationRows(db)).toEqual([mutation]);
  });

  it.each<{ what: string; mutation: MutationRow; check: string }>([
    {
      // The push's answer to a retry, never a stored status.
      what: 'a status of duplicate',
      mutation: { ...APPLIED_MUTATION, status: 'duplicate' },
      check: 'status_applied_or_rejected',
    },
    {
      what: 'a reason on an applied mutation',
      mutation: { ...APPLIED_MUTATION, reason: 'item-deleted' },
      check: 'reason_only_when_rejected',
    },
    {
      what: 'no reason on a rejected mutation',
      mutation: { ...REJECTED_MUTATION, reason: null },
      check: 'reason_only_when_rejected',
    },
  ])('refuses $what, by $check', async ({ mutation, check }) => {
    const db = await openMigratedDatabase();

    expect(() => {
      insertMutation(db, mutation);
    }).toThrow(`CHECK constraint failed: ${check}`);
  });

  // SYNC-4's last line of defense, behind the push's lookup of each mutation
  // ID.
  it('refuses a second row under one mutation ID', async () => {
    const db = await openMigratedDatabase();
    insertMutation(db, APPLIED_MUTATION);

    expect(() => {
      insertMutation(db, REJECTED_MUTATION);
    }).toThrow('UNIQUE constraint failed: processed_mutations.mutation_id');
  });
});
