import { copyFileSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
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

// A rule as the table holds it, with each JSON column as its text (DATA-3).
interface ThemeRuleRow {
  readonly key: string;
  readonly name: string;
  readonly kind: string;
  readonly yearly_date: string;
  readonly lead_days: number | null;
  readonly trail_days: number | null;
  readonly priority: number;
  readonly enabled: number;
  readonly artwork: string;
  readonly quotes: string;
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
const INDEX_ORIGINS_SQL = 'SELECT origin FROM pragma_index_list(?)';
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
const INSERT_THEME_RULE_SQL = `
  INSERT INTO theme_rules (
    key, name, kind, yearly_date, lead_days, trail_days, priority, enabled,
    artwork, quotes
  ) VALUES (
    :key, :name, :kind, :yearly_date, :lead_days, :trail_days, :priority,
    :enabled, :artwork, :quotes
  )`;
// By rowid, which is the order that the migrations insert the rules in.
const SEEDED_RULES_SQL = `
  SELECT key, name, kind, yearly_date, lead_days, trail_days, priority, enabled
  FROM theme_rules ORDER BY rowid`;
const SEEDED_ARTWORK_SQL =
  'SELECT key, artwork FROM theme_rules ORDER BY rowid';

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
  id: 'NOT A UUIDV7',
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

// The rules that the migrations seed, in their order, written out here apart
// from the SQL, so that a slip in either one fails a test.
const SEEDED_RULES: readonly Omit<ThemeRuleRow, 'artwork' | 'quotes'>[] = [
  {
    key: 'spring',
    name: 'Spring',
    kind: 'season',
    yearly_date: '{"type":"fixed","month":3,"day":20}',
    lead_days: null,
    trail_days: null,
    priority: 10,
    enabled: 1,
  },
  {
    key: 'summer',
    name: 'Summer',
    kind: 'season',
    yearly_date: '{"type":"fixed","month":6,"day":21}',
    lead_days: null,
    trail_days: null,
    priority: 10,
    enabled: 1,
  },
  {
    key: 'fall',
    name: 'Fall',
    kind: 'season',
    yearly_date: '{"type":"fixed","month":9,"day":22}',
    lead_days: null,
    trail_days: null,
    priority: 10,
    enabled: 1,
  },
  {
    key: 'winter',
    name: 'Winter',
    kind: 'season',
    yearly_date: '{"type":"fixed","month":12,"day":21}',
    lead_days: null,
    trail_days: null,
    priority: 10,
    enabled: 1,
  },
  {
    key: 'halloween',
    name: 'Halloween',
    kind: 'holiday',
    yearly_date: '{"type":"fixed","month":10,"day":31}',
    lead_days: 30,
    trail_days: 0,
    priority: 100,
    enabled: 1,
  },
  {
    key: 'thanksgiving',
    name: 'Thanksgiving',
    kind: 'holiday',
    yearly_date: '{"type":"nthWeekday","month":11,"weekday":4,"n":4}',
    lead_days: 6,
    trail_days: 0,
    priority: 100,
    enabled: 1,
  },
  {
    key: 'christmas',
    name: 'Christmas',
    kind: 'holiday',
    yearly_date: '{"type":"fixed","month":12,"day":25}',
    lead_days: 24,
    trail_days: 0,
    priority: 100,
    enabled: 1,
  },
  {
    key: 'newyear',
    name: "New Year's",
    kind: 'holiday',
    yearly_date: '{"type":"fixed","month":1,"day":1}',
    lead_days: 6,
    trail_days: 0,
    priority: 100,
    enabled: 1,
  },
  {
    key: 'july4',
    name: '4th of July',
    kind: 'holiday',
    yearly_date: '{"type":"fixed","month":7,"day":4}',
    lead_days: 5,
    trail_days: 1,
    priority: 100,
    enabled: 1,
  },
  {
    key: 'easter',
    name: 'Easter',
    kind: 'holiday',
    yearly_date: '{"type":"easter"}',
    lead_days: 6,
    trail_days: 0,
    priority: 100,
    enabled: 1,
  },
  {
    key: 'valentines',
    name: "Valentine's Day",
    kind: 'holiday',
    yearly_date: '{"type":"fixed","month":2,"day":14}',
    lead_days: 6,
    trail_days: 0,
    priority: 100,
    enabled: 1,
  },
  {
    key: 'presidentsday',
    name: "Presidents' Day",
    kind: 'holiday',
    yearly_date: '{"type":"nthWeekday","month":2,"weekday":1,"n":3}',
    lead_days: 0,
    trail_days: 0,
    priority: 100,
    enabled: 1,
  },
  {
    key: 'stpatricks',
    name: "St. Patrick's Day",
    kind: 'holiday',
    yearly_date: '{"type":"fixed","month":3,"day":17}',
    lead_days: 2,
    trail_days: 0,
    priority: 100,
    enabled: 1,
  },
  {
    key: 'mothersday',
    name: "Mother's Day",
    kind: 'holiday',
    yearly_date: '{"type":"nthWeekday","month":5,"weekday":7,"n":2}',
    lead_days: 2,
    trail_days: 0,
    priority: 100,
    enabled: 1,
  },
  {
    key: 'memorialday',
    name: 'Memorial Day',
    kind: 'holiday',
    yearly_date: '{"type":"lastWeekday","month":5,"weekday":1}',
    lead_days: 2,
    trail_days: 0,
    priority: 100,
    enabled: 1,
  },
  {
    key: 'fathersday',
    name: "Father's Day",
    kind: 'holiday',
    yearly_date: '{"type":"nthWeekday","month":6,"weekday":7,"n":3}',
    lead_days: 2,
    trail_days: 0,
    priority: 100,
    enabled: 1,
  },
  {
    key: 'laborday',
    name: 'Labor Day',
    kind: 'holiday',
    yearly_date: '{"type":"nthWeekday","month":9,"weekday":1,"n":1}',
    lead_days: 2,
    trail_days: 0,
    priority: 100,
    enabled: 1,
  },
  {
    key: 'columbusday',
    name: 'Columbus Day',
    kind: 'holiday',
    yearly_date: '{"type":"nthWeekday","month":10,"weekday":1,"n":2}',
    lead_days: 0,
    trail_days: 0,
    priority: 0,
    enabled: 1,
  },
  {
    key: 'veteransday',
    name: 'Veterans Day',
    kind: 'holiday',
    yearly_date: '{"type":"fixed","month":11,"day":11}',
    lead_days: 0,
    trail_days: 0,
    priority: 100,
    enabled: 1,
  },
];

// Each emoji is an escape, so that a migration file that lost one, to an
// editor's encoding for example, fails.
const SEEDED_ARTWORK = [
  { key: 'spring', artwork: '{"type":"emoji","emoji":"\u{1F337}"}' },
  { key: 'summer', artwork: '{"type":"emoji","emoji":"\u{1F31E}"}' },
  { key: 'fall', artwork: '{"type":"emoji","emoji":"\u{1F342}"}' },
  { key: 'winter', artwork: '{"type":"emoji","emoji":"\u{26C4}"}' },
  { key: 'halloween', artwork: '{"type":"emoji","emoji":"\u{1F383}"}' },
  { key: 'thanksgiving', artwork: '{"type":"emoji","emoji":"\u{1F983}"}' },
  { key: 'christmas', artwork: '{"type":"emoji","emoji":"\u{1F384}"}' },
  { key: 'newyear', artwork: '{"type":"emoji","emoji":"\u{1F389}"}' },
  { key: 'july4', artwork: '{"type":"emoji","emoji":"\u{1F386}"}' },
  { key: 'easter', artwork: '{"type":"emoji","emoji":"\u{1F423}"}' },
  { key: 'valentines', artwork: '{"type":"emoji","emoji":"\u{1F49D}"}' },
  { key: 'presidentsday', artwork: '{"type":"emoji","emoji":"\u{1F3A9}"}' },
  { key: 'stpatricks', artwork: '{"type":"emoji","emoji":"\u{1F340}"}' },
  { key: 'mothersday', artwork: '{"type":"emoji","emoji":"\u{1F490}"}' },
  { key: 'memorialday', artwork: '{"type":"emoji","emoji":"\u{1F33A}"}' },
  { key: 'fathersday', artwork: '{"type":"emoji","emoji":"\u{1F454}"}' },
  { key: 'laborday', artwork: '{"type":"emoji","emoji":"\u{1F528}"}' },
  { key: 'columbusday', artwork: '{"type":"emoji","emoji":"\u{26F5}"}' },
  { key: 'veteransday', artwork: '{"type":"emoji","emoji":"\u{1F985}"}' },
];

// A rule's quotes, read loosely: which fields each one has, and what they
// hold, is for a test to say.
const quotesSchema = z.array(z.record(z.string(), z.unknown()));

// A seeded quote's fields in their order, each with no space at either end,
// and the text 140 characters long at most.
const SEEDED_QUOTE: readonly (readonly [string, unknown])[] = [
  ['text', expect.stringMatching(/^(?=.{1,140}$)\S(.*\S)?$/)],
  ['author', expect.stringMatching(/^\S(.*\S)?$/)],
];

// Made up. Its lead and trail days are at their lower bound, so that a CHECK
// tightened by one refuses it, and its priority is above every seeded rule's,
// so that a CHECK at today's highest does too.
const HOLIDAY_RULE: ThemeRuleRow = {
  key: 'picnic',
  name: 'Picnic Day',
  kind: 'holiday',
  yearly_date: '{"type":"fixed","month":8,"day":1}',
  lead_days: 0,
  trail_days: 0,
  priority: 200,
  enabled: 1,
  artwork: '{"type":"emoji","emoji":"\u{1F9FA}"}',
  quotes: '[{"text":"Bring a blanket.","author":"Alex Example"}]',
};

// Made up, and off. A season lasts until the next one starts, so it has no
// lead or trail days.
const SEASON_RULE: ThemeRuleRow = {
  ...HOLIDAY_RULE,
  key: 'mud',
  name: 'Mud Season',
  kind: 'season',
  yearly_date: '{"type":"fixed","month":4,"day":1}',
  lead_days: null,
  trail_days: null,
  priority: 10,
  enabled: 0,
};

// Each value set here is past a limit that belongs to the schema that reads a
// rule.
const RULE_PAST_THE_LIMITS: ThemeRuleRow = {
  ...HOLIDAY_RULE,
  // Capitals, spaces and 510 characters.
  key: `Not A Key ${'k'.repeat(500)}`,
  name: 'n'.repeat(500),
  yearly_date: '{"type":"fullMoon","month":13}',
  lead_days: 9999,
  trail_days: 9999,
  priority: -5,
  artwork: '{"type":"image","file":"lanterns.webp"}',
  quotes: '[{"text":"","source":"A letter","year":1856}]',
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

function insertThemeRule(db: Database.Database, rule: ThemeRuleRow): void {
  db.prepare<ThemeRuleRow>(INSERT_THEME_RULE_SQL).run(rule);
}

/** One rule, whole, by its key: the table holds the seeded ones too. */
function themeRule(
  db: Database.Database,
  key: string,
): ThemeRuleRow | undefined {
  return db
    .prepare<[string], ThemeRuleRow>('SELECT * FROM theme_rules WHERE key = ?')
    .get(key);
}

/** A rule's quotes, parsed. It throws when there's no such rule. */
function quotesOf(
  db: Database.Database,
  key: string,
): z.infer<typeof quotesSchema> {
  return quotesSchema.parse(JSON.parse(themeRule(db, key)?.quotes ?? ''));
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
      { name: 'theme_rules', strict: 1 },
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
      // purchased, and purchased_at_exactly_when_purchased fails too.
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
      check: 'purchased_at_exactly_when_purchased',
    },
    {
      what: 'no purchase time once purchased',
      item: { ...NEEDED_ITEM, status: 'purchased' },
      check: 'purchased_at_exactly_when_purchased',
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
  it("takes a rejected mutation with a reason off applyIntent's list and an ID with no UUID's shape", async () => {
    const db = await openMigratedDatabase();
    const mutation: MutationRow = {
      ...REJECTED_MUTATION,
      mutation_id: 'NOT A UUIDV7',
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
      check: 'reason_exactly_when_rejected',
    },
    {
      what: 'no reason on a rejected mutation',
      mutation: { ...REJECTED_MUTATION, reason: null },
      check: 'reason_exactly_when_rejected',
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

describe('theme_rules', () => {
  it('has exactly its columns, each with its type, NOT NULL but lead_days and trail_days, and none with a default', async () => {
    const db = await openMigratedDatabase();

    const columns = columnDefinitions(db, 'theme_rules');

    expect(columns).toEqual([
      'key TEXT NOT NULL PRIMARY KEY',
      'name TEXT NOT NULL',
      'kind TEXT NOT NULL',
      'yearly_date TEXT NOT NULL',
      'lead_days INTEGER',
      'trail_days INTEGER',
      'priority INTEGER NOT NULL',
      'enabled INTEGER NOT NULL',
      'artwork TEXT NOT NULL',
      'quotes TEXT NOT NULL',
    ]);
  });

  // The primary key's index is counted here, because a list without it would
  // also be empty for a table that isn't there.
  it("has no index but its primary key's", async () => {
    const db = await openMigratedDatabase();

    const origins = db.prepare(INDEX_ORIGINS_SQL).pluck().all('theme_rules');

    expect(origins).toEqual(['pk']);
  });

  it('starts with the four seasons and fifteen holidays, all on', async () => {
    const db = await openMigratedDatabase();

    const rules = db.prepare(SEEDED_RULES_SQL).all();

    expect(rules).toEqual(SEEDED_RULES);
  });

  it('starts with an emoji for each rule as its artwork', async () => {
    const db = await openMigratedDatabase();

    const artwork = db.prepare(SEEDED_ARTWORK_SQL).all();

    expect(artwork).toEqual(SEEDED_ARTWORK);
  });

  it.each(SEEDED_RULES)(
    'starts with 3 to 5 quotes for $key, each a text of at most 140 characters, then its author',
    async ({ key }) => {
      const db = await openMigratedDatabase();

      const quotes = quotesOf(db, key);

      expect(quotes.length).toBeOneOf([3, 4, 5]);
      // As entries, because toEqual ignores the order of an object's fields.
      expect(quotes.map((quote) => Object.entries(quote))).toEqual(
        quotes.map(() => SEEDED_QUOTE),
      );
    },
  );

  it('starts with no quote used twice', async () => {
    const db = await openMigratedDatabase();

    const texts = SEEDED_RULES.flatMap(({ key }) => quotesOf(db, key)).map(
      ({ text }) => text,
    );

    const repeated = texts.filter((text, i) => texts.indexOf(text) !== i);
    expect(repeated).toEqual([]);
  });

  it('takes a holiday with 0 lead and 0 trail days', async () => {
    const db = await openMigratedDatabase();

    insertThemeRule(db, HOLIDAY_RULE);

    expect(themeRule(db, HOLIDAY_RULE.key)).toEqual(HOLIDAY_RULE);
  });

  it('takes a season with no lead or trail days, off', async () => {
    const db = await openMigratedDatabase();

    insertThemeRule(db, SEASON_RULE);

    expect(themeRule(db, SEASON_RULE.key)).toEqual(SEASON_RULE);
  });

  // A limit that may grow lives in the schema that reads a rule alone
  // (DATA-12), so this fails when a CHECK holds one.
  it("takes a rule past each limit that's for its reader to check", async () => {
    const db = await openMigratedDatabase();

    insertThemeRule(db, RULE_PAST_THE_LIMITS);

    expect(themeRule(db, RULE_PAST_THE_LIMITS.key)).toEqual(
      RULE_PAST_THE_LIMITS,
    );
  });

  // The JSON's shape is the reader's to check too: the table asks only
  // whether it's JSON (DATA-3).
  it.each<{ what: string; rule: ThemeRuleRow }>([
    {
      what: 'a yearly date that is a string',
      rule: { ...HOLIDAY_RULE, yearly_date: '"easter"' },
    },
    {
      what: 'artwork that is a list',
      rule: { ...HOLIDAY_RULE, artwork: '["kite.webp","basket.webp"]' },
    },
    {
      what: 'quotes that are an object',
      rule: { ...HOLIDAY_RULE, quotes: '{"en":[],"fr":[]}' },
    },
  ])('takes $what', async ({ rule }) => {
    const db = await openMigratedDatabase();

    insertThemeRule(db, rule);

    expect(themeRule(db, rule.key)).toEqual(rule);
  });

  it.each<{ what: string; rule: ThemeRuleRow; check: string }>([
    {
      // With no lead or trail days, so that only the kind is wrong: with
      // them, a kind that isn't holiday breaks the two-way CHECKs too.
      what: 'a kind off the list',
      rule: { ...SEASON_RULE, kind: 'birthday' },
      check: 'kind_season_or_holiday',
    },
    {
      what: "a yearly date that isn't JSON",
      rule: { ...HOLIDAY_RULE, yearly_date: 'Oct 15' },
      check: 'yearly_date_is_json',
    },
    {
      what: 'an empty yearly date',
      rule: { ...HOLIDAY_RULE, yearly_date: '' },
      check: 'yearly_date_is_json',
    },
    {
      what: 'lead days of -1',
      rule: { ...HOLIDAY_RULE, lead_days: -1 },
      check: 'lead_days_at_least_0',
    },
    {
      what: 'trail days of -1',
      rule: { ...HOLIDAY_RULE, trail_days: -1 },
      check: 'trail_days_at_least_0',
    },
    {
      what: 'an enabled flag of 2',
      rule: { ...HOLIDAY_RULE, enabled: 2 },
      check: 'enabled_0_or_1',
    },
    {
      what: 'an enabled flag of -1',
      rule: { ...HOLIDAY_RULE, enabled: -1 },
      check: 'enabled_0_or_1',
    },
    {
      what: "artwork that isn't JSON",
      rule: { ...HOLIDAY_RULE, artwork: '\u{1F9FA}' },
      check: 'artwork_is_json',
    },
    {
      what: 'quotes cut short',
      rule: { ...HOLIDAY_RULE, quotes: '[{"text":"Bring a blanket.",' },
      check: 'quotes_is_json',
    },
    {
      what: 'a holiday with no lead days',
      rule: { ...HOLIDAY_RULE, lead_days: null },
      check: 'lead_days_exactly_when_holiday',
    },
    {
      what: 'a holiday with no trail days',
      rule: { ...HOLIDAY_RULE, trail_days: null },
      check: 'trail_days_exactly_when_holiday',
    },
    {
      what: 'a season with 0 lead days',
      rule: { ...SEASON_RULE, lead_days: 0 },
      check: 'lead_days_exactly_when_holiday',
    },
    {
      what: 'a season with 0 trail days',
      rule: { ...SEASON_RULE, trail_days: 0 },
      check: 'trail_days_exactly_when_holiday',
    },
  ])('refuses $what, by $check', async ({ rule, check }) => {
    const db = await openMigratedDatabase();

    expect(() => {
      insertThemeRule(db, rule);
    }).toThrow(`CHECK constraint failed: ${check}`);
  });

  it.each([
    'key',
    'name',
    'kind',
    'yearly_date',
    'priority',
    'enabled',
    'artwork',
    'quotes',
  ])('refuses a rule without its %s', async (column) => {
    const db = await openMigratedDatabase();

    expect(() => {
      insertThemeRule(db, { ...HOLIDAY_RULE, [column]: null });
    }).toThrow(`NOT NULL constraint failed: theme_rules.${column}`);
  });

  it('refuses a second rule under a seeded key', async () => {
    const db = await openMigratedDatabase();

    expect(() => {
      insertThemeRule(db, { ...HOLIDAY_RULE, key: 'christmas' });
    }).toThrow('UNIQUE constraint failed: theme_rules.key');
  });
});
