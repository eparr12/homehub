import type Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import type { Store } from '../../../shared/grocery/stores.ts';
import { openMigratedDatabase, testId } from '../../test-support.ts';
import {
  createStoresRepo,
  STORES_CHANGED_SINCE_SQL,
  type StoresRepo,
} from './stores-repo.ts';

// Made up, as every store in a test is: ours are in no file (GIT-7).
const CORNER_MARKET: Store = {
  id: testId(1),
  name: 'Corner Market',
  aisleOrder: ['produce', 'bakery', 'frozen'],
  isDeleted: false,
};

// A tombstone keeps every field (SYNC-6).
const REMOVED: Store = { ...CORNER_MARKET, isDeleted: true };

const WITHOUT_AN_ORDER: Store = { ...CORNER_MARKET, aisleOrder: [] };

// A row that a newer image wrote, with an aisle that this one doesn't list and
// a name past its limit. After a rollback, an older image pulls it and changes
// it on.
const FROM_A_NEWER_IMAGE: Store = {
  ...CORNER_MARKET,
  name: 'n'.repeat(41),
  aisleOrder: ['garden', 'produce'],
};

// Differs from the first store in every field but the ID, so a column left out
// of the update shows.
const REPLACEMENT: Store = {
  id: CORNER_MARKET.id,
  name: 'Farm Stand',
  aisleOrder: ['dairy', 'produce'],
  isDeleted: true,
};

// Three pushes' changes, at versions 1 to 3, of 3, 1 and 2 stores, named by
// the number in each store's ID. The IDs don't follow the versions, so an
// order by ID alone shows, and each push stores its stores out of ID order.
const PUSHES = [
  { syncVersion: 1, ids: [6, 1, 4] },
  { syncVersion: 2, ids: [2] },
  { syncVersion: 3, ids: [5, 3] },
] as const;

// The same changes in the order a pull returns them: by version, then by ID.
const IN_PULL_ORDER = [
  { syncVersion: 1, store: storeNumbered(1) },
  { syncVersion: 1, store: storeNumbered(4) },
  { syncVersion: 1, store: storeNumbered(6) },
  { syncVersion: 2, store: storeNumbered(2) },
  { syncVersion: 3, store: storeNumbered(3) },
  { syncVersion: 3, store: storeNumbered(5) },
];

const PULL_INDEX = 'stores_by_sync_version';
// As in repo.test.ts: SQLite's docs say the plan's wording can change, so the
// plan test reads only what matters.
const SCAN_OR_SORT = /\bSCAN\b|\bTEMP B-TREE\b/;
const ROWS_PER_VERSION = 4;

interface PlanLine {
  readonly detail: string;
}

/** A store whose ID sorts by `n`, under a name of its own. */
function storeNumbered(n: number): Store {
  return { ...CORNER_MARKET, id: testId(n), name: `Store ${String(n)}` };
}

async function openRepo(): Promise<{
  readonly db: Database.Database;
  readonly repo: StoresRepo;
}> {
  const db = await openMigratedDatabase();
  return { db, repo: createStoresRepo(db) };
}

function storePushes(repo: StoresRepo): void {
  for (const { syncVersion, ids } of PUSHES) {
    for (const n of ids) repo.upsert(storeNumbered(n), syncVersion);
  }
}

/** Stores `rows` stores, ROWS_PER_VERSION to a version, in one transaction. */
function storeMany(
  db: Database.Database,
  repo: StoresRepo,
  rows: number,
): void {
  db.transaction(() => {
    for (let n = 1; n <= rows; n += 1) {
      repo.upsert(storeNumbered(n), Math.ceil(n / ROWS_PER_VERSION));
    }
  })();
}

describe('get', () => {
  it.each([
    { what: 'a store', store: CORNER_MARKET },
    { what: 'a removed store, a tombstone,', store: REMOVED },
    { what: 'a store with no order of its own', store: WITHOUT_AN_ORDER },
    {
      what: "a store that only a newer image's schema takes",
      store: FROM_A_NEWER_IMAGE,
    },
  ])('finds $what by its ID, equal to the one stored', async ({ store }) => {
    const { repo } = await openRepo();
    repo.upsert(storeNumbered(9), 1);
    repo.upsert(store, 1);

    expect(repo.get(store.id)).toEqual(store);
  });

  it('finds nothing by an ID that no store has', async () => {
    const { repo } = await openRepo();
    repo.upsert(CORNER_MARKET, 1);

    expect(repo.get(testId(9))).toBeUndefined();
  });

  // Only this repo writes the column, so this is a bug's row, and an order
  // that isn't one must not reach a device as an order.
  it('throws for a row whose order is no list of texts', async () => {
    const { db, repo } = await openRepo();
    repo.upsert(CORNER_MARKET, 1);
    db.prepare('UPDATE stores SET aisle_order = ?').run('{"first":"produce"}');

    expect(() => repo.get(CORNER_MARKET.id)).toThrow('expected array');
  });
});

describe('upsert', () => {
  it('writes the order as a JSON array, isDeleted as 1 or 0, and the version it is given', async () => {
    const { db, repo } = await openRepo();

    repo.upsert(REMOVED, 7);
    repo.upsert(storeNumbered(2), 8);

    expect(db.prepare('SELECT * FROM stores ORDER BY id').all()).toEqual([
      {
        id: testId(1),
        name: 'Corner Market',
        aisle_order: '["produce","bakery","frozen"]',
        is_deleted: 1,
        sync_version: 7,
      },
      {
        id: testId(2),
        name: 'Store 2',
        aisle_order: '["produce","bakery","frozen"]',
        is_deleted: 0,
        sync_version: 8,
      },
    ]);
  });

  it('replaces every field of a store stored again under its ID, at its new version, and leaves the others alone', async () => {
    const { repo } = await openRepo();
    const other = storeNumbered(9);
    repo.upsert(CORNER_MARKET, 1);
    repo.upsert(other, 1);

    repo.upsert(REPLACEMENT, 2);

    expect(repo.listChangedSince(0)).toEqual([
      { syncVersion: 1, store: other },
      { syncVersion: 2, store: REPLACEMENT },
    ]);
  });

  // INSERT OR REPLACE would delete the row and insert another.
  it('changes the row of a store stored again in place, keeping its rowid', async () => {
    const { db, repo } = await openRepo();
    repo.upsert(CORNER_MARKET, 1);
    repo.upsert(storeNumbered(2), 1);

    repo.upsert(REPLACEMENT, 2);

    expect(
      db.prepare('SELECT rowid FROM stores ORDER BY id').pluck().all(),
    ).toEqual([1, 2]);
  });
});

describe('listChangedSince', () => {
  it('returns nothing from an empty table', async () => {
    const { repo } = await openRepo();

    expect(repo.listChangedSince(0)).toEqual([]);
  });

  it("returns each store whole, a removed one and a newer image's too", async () => {
    const { repo } = await openRepo();
    const removed: Store = { ...REMOVED, id: testId(2) };
    const newer: Store = { ...FROM_A_NEWER_IMAGE, id: testId(3) };
    repo.upsert(CORNER_MARKET, 1);
    repo.upsert(removed, 2);
    repo.upsert(newer, 3);

    expect(repo.listChangedSince(0)).toEqual([
      { syncVersion: 1, store: CORNER_MARKET },
      { syncVersion: 2, store: removed },
      { syncVersion: 3, store: newer },
    ]);
  });

  // The three versions end after 3, 4 and 6 changes.
  it.each([
    { since: 0, from: 0 },
    { since: 1, from: 3 },
    { since: 2, from: 4 },
    { since: 3, from: 6 },
    { since: 4, from: 6 },
  ])(
    'returns the changes above version $since, oldest first and then by ID',
    async ({ since, from }) => {
      const { repo } = await openRepo();
      storePushes(repo);

      expect(repo.listChangedSince(since)).toEqual(IN_PULL_ORDER.slice(from));
    },
  );
});

describe("listChangedSince's query", () => {
  it.each([
    { table: 'an empty table', rows: 0 },
    { table: '2,000 rows', rows: 2_000 },
  ])(
    'searches stores_by_sync_version and never scans or sorts, on $table after ANALYZE',
    async ({ rows }) => {
      const { db, repo } = await openRepo();
      storeMany(db, repo, rows);
      db.exec('ANALYZE');

      const plan = db
        .prepare<[number], PlanLine>(
          `EXPLAIN QUERY PLAN ${STORES_CHANGED_SINCE_SQL}`,
        )
        .all(0)
        .map(({ detail }) => detail);

      expect({
        namesTheIndex: plan.some((line) => line.includes(PULL_INDEX)),
        scansOrSorts: plan.filter((line) => SCAN_OR_SORT.test(line)),
      }).toEqual({ namesTheIndex: true, scansOrSorts: [] });
    },
  );
});
