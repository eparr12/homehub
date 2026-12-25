import type Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import type { Staple } from '../../../shared/grocery/staples.ts';
import { openMigratedDatabase, testId } from '../../test-support.ts';
import {
  ANY_STAPLE_CHANGED_SINCE_SQL,
  type CatalogRepo,
  createCatalogRepo,
  STAPLE_BY_NAME_SQL,
  STAPLES_CHANGED_SINCE_SQL,
} from './catalog-repo.ts';

// The page the pull asks for. Every test that reads a page this size stores
// fewer changes than that, so the page holds them all.
const PAGE_SIZE = 500;

const RANKED: Staple = {
  id: testId(1),
  name: 'Eggs',
  category: 'dairy',
  purchaseCount: 3,
  lastPurchasedAt: '2026-11-28T16:10:00.000Z',
  placement: 'ranked',
};

const PINNED: Staple = {
  id: testId(2),
  name: 'Crème fraîche',
  category: 'deli',
  purchaseCount: 12,
  lastPurchasedAt: '2026-11-26T08:15:00.530Z',
  placement: 'pinned',
};

// Its one purchase went to another name.
const HIDDEN_AT_0: Staple = {
  id: testId(3),
  name: 'Paper towels',
  category: 'household',
  purchaseCount: 0,
  lastPurchasedAt: null,
  placement: 'hidden',
};

// A row that a newer image wrote, in a category that this one doesn't list,
// and with a name past its limit. After a rollback, an older image pulls it
// and counts it on.
const FROM_A_NEWER_IMAGE: Staple = {
  ...RANKED,
  name: 'n'.repeat(81),
  category: 'pet-supplies' as string as Staple['category'],
};

// Four pushes' changes, at versions 1 to 4, of 3, 1, 3 and 2 staples, named by
// the number in each staple's ID. The IDs don't follow the versions, so an
// order by ID alone shows, and each push stores its staples out of ID order.
const PUSHES = [
  { syncVersion: 1, ids: [9, 1, 5] },
  { syncVersion: 2, ids: [2] },
  { syncVersion: 3, ids: [8, 3, 6] },
  { syncVersion: 4, ids: [7, 4] },
] as const;

// The same changes in the order a pull returns them: by version, then by ID.
const IN_PULL_ORDER = [
  { syncVersion: 1, staple: stapleNumbered(1) },
  { syncVersion: 1, staple: stapleNumbered(5) },
  { syncVersion: 1, staple: stapleNumbered(9) },
  { syncVersion: 2, staple: stapleNumbered(2) },
  { syncVersion: 3, staple: stapleNumbered(3) },
  { syncVersion: 3, staple: stapleNumbered(6) },
  { syncVersion: 3, staple: stapleNumbered(8) },
  { syncVersion: 4, staple: stapleNumbered(4) },
  { syncVersion: 4, staple: stapleNumbered(7) },
];

const PULL_INDEX = 'catalog_items_by_sync_version';
const NAME_INDEX = 'sqlite_autoindex_catalog_items_2';
// As in repo.test.ts: SQLite's docs say the plan's wording can change, so the
// plan test reads only what matters.
const SCAN_OR_SORT = /\bSCAN\b|\bTEMP B-TREE\b/;
const ROWS_PER_VERSION = 4;

interface PlanLine {
  readonly detail: string;
}

/** A staple whose ID sorts by `n`, under a name of its own. */
function stapleNumbered(n: number): Staple {
  return { ...RANKED, id: testId(n), name: `Staple ${String(n)}` };
}

async function openRepo(): Promise<{
  readonly db: Database.Database;
  readonly repo: CatalogRepo;
}> {
  const db = await openMigratedDatabase();
  return { db, repo: createCatalogRepo(db) };
}

function storePushes(repo: CatalogRepo): void {
  for (const { syncVersion, ids } of PUSHES) {
    for (const n of ids) repo.upsert(stapleNumbered(n), syncVersion);
  }
}

/** Stores `rows` staples, ROWS_PER_VERSION to a version, in one transaction. */
function storeMany(
  db: Database.Database,
  repo: CatalogRepo,
  rows: number,
): void {
  db.transaction(() => {
    for (let n = 1; n <= rows; n += 1) {
      repo.upsert(stapleNumbered(n), Math.ceil(n / ROWS_PER_VERSION));
    }
  })();
}

/** Whether a query's plan names this index, and every scan or sort in it. */
function planOf(
  db: Database.Database,
  sql: string,
  parameters: unknown,
  index: string,
): { readonly namesTheIndex: boolean; readonly scansOrSorts: string[] } {
  const plan = db
    .prepare<[unknown], PlanLine>(`EXPLAIN QUERY PLAN ${sql}`)
    .all(parameters)
    .map(({ detail }) => detail);
  return {
    namesTheIndex: plan.some((line) => line.includes(index)),
    scansOrSorts: plan.filter((line) => SCAN_OR_SORT.test(line)),
  };
}

describe('upsert and findByName', () => {
  it.each([
    { what: 'a ranked staple', staple: RANKED },
    { what: 'a pinned staple', staple: PINNED },
    {
      what: 'a hidden staple with a count of 0 and no time',
      staple: HIDDEN_AT_0,
    },
    // The epoch is stored as 0, which a truthiness check loses, and a phone
    // whose clock was reset can check something off then.
    {
      what: 'a staple last bought at the epoch',
      staple: { ...RANKED, lastPurchasedAt: '1970-01-01T00:00:00.000Z' },
    },
    {
      what: "a staple that only a newer image's schema takes",
      staple: FROM_A_NEWER_IMAGE,
    },
  ])('give back $what equal to the one stored', async ({ staple }) => {
    const { repo } = await openRepo();
    repo.upsert(staple, 1);

    expect(repo.findByName(staple.name)).toEqual(staple);
  });
});

describe('get', () => {
  it.each([
    { what: 'a ranked staple', staple: RANKED },
    { what: 'a pinned staple', staple: PINNED },
    {
      what: 'a hidden staple with a count of 0 and no time',
      staple: HIDDEN_AT_0,
    },
    {
      what: "a staple that only a newer image's schema takes",
      staple: FROM_A_NEWER_IMAGE,
    },
  ])('finds $what by its ID, equal to the one stored', async ({ staple }) => {
    const { repo } = await openRepo();
    repo.upsert(stapleNumbered(9), 1);
    repo.upsert(staple, 1);

    expect(repo.get(staple.id)).toEqual(staple);
  });

  it('finds nothing by an ID that no staple has', async () => {
    const { repo } = await openRepo();
    repo.upsert(RANKED, 1);

    expect(repo.get(testId(9))).toBeUndefined();
  });
});

describe('findByName', () => {
  it.each(['Eggs', 'eggs', 'EGGS', 'eGgS'])(
    'finds Eggs, as it was stored, by the name %s',
    async (name) => {
      const { repo } = await openRepo();
      repo.upsert(PINNED, 1);
      repo.upsert(RANKED, 1);

      expect(repo.findByName(name)).toEqual(RANKED);
    },
  );

  // A pattern would find the third and the fourth, and only the letters A to Z
  // have another case here, so the last two differ from Crème fraîche.
  it.each([
    'Egg',
    'Eggs, brown',
    'E%',
    'Egg_',
    'CRÈME FRAÎCHE',
    'Creme fraiche',
  ])('finds nothing by the name %s', async (name) => {
    const { repo } = await openRepo();
    repo.upsert(RANKED, 1);
    repo.upsert(PINNED, 1);

    expect(repo.findByName(name)).toBeUndefined();
  });
});

describe('upsert', () => {
  it('writes the time in epoch milliseconds, and the version it is given', async () => {
    const { db, repo } = await openRepo();

    repo.upsert(PINNED, 7);

    expect(db.prepare('SELECT * FROM catalog_items').all()).toEqual([
      {
        id: testId(2),
        name: 'Crème fraîche',
        category: 'deli',
        purchase_count: 12,
        // 2026-11-26T08:15:00.530Z
        last_purchased_at: 1795680900530,
        placement: 'pinned',
        sync_version: 7,
      },
    ]);
  });

  // Each replacement differs from RANKED in every field but the ID, so a
  // column left out of the update shows, and the first has an earlier time.
  it.each<{ what: string; replacement: Staple }>([
    {
      what: 'with a time',
      replacement: { ...PINNED, id: RANKED.id },
    },
    {
      what: 'without one',
      replacement: { ...HIDDEN_AT_0, id: RANKED.id },
    },
  ])(
    'replaces every field of a staple stored again under its ID $what, at its new version, and leaves the others alone',
    async ({ replacement }) => {
      const { repo } = await openRepo();
      const other = stapleNumbered(9);
      repo.upsert(RANKED, 1);
      repo.upsert(other, 1);

      repo.upsert(replacement, 2);

      expect(repo.listChangedSince(0, PAGE_SIZE)).toEqual([
        { syncVersion: 1, staple: other },
        { syncVersion: 2, staple: replacement },
      ]);
    },
  );

  // INSERT OR REPLACE would delete the row and insert another, and for a name
  // that's taken it would delete the staple that has it.
  it('changes the row of a staple stored again in place, keeping its rowid', async () => {
    const { db, repo } = await openRepo();
    repo.upsert(RANKED, 1);
    repo.upsert(PINNED, 1);

    repo.upsert({ ...RANKED, purchaseCount: 4 }, 2);

    expect(
      db.prepare('SELECT rowid FROM catalog_items ORDER BY id').pluck().all(),
    ).toEqual([1, 2]);
  });

  it('refuses a second staple under a name in another letter case, and keeps the first', async () => {
    const { repo } = await openRepo();
    repo.upsert(RANKED, 1);

    expect(() => {
      repo.upsert({ ...PINNED, name: 'EGGS' }, 2);
    }).toThrow('UNIQUE constraint failed: catalog_items.name');
    expect(repo.listChangedSince(0, PAGE_SIZE)).toEqual([
      { syncVersion: 1, staple: RANKED },
    ]);
  });
});

describe('listChangedSince', () => {
  it('returns the changes oldest first, and then by ID', async () => {
    const { repo } = await openRepo();
    storePushes(repo);

    expect(repo.listChangedSince(0, PAGE_SIZE)).toEqual(IN_PULL_ORDER);
  });

  it.each([
    { pageSize: PAGE_SIZE, end: 9 },
    { pageSize: 3, end: 7 },
  ])(
    'counts a page of $pageSize from the first staple above `since`, and leaves out the ones at it and below',
    async ({ pageSize, end }) => {
      const { repo } = await openRepo();
      storePushes(repo);

      expect(repo.listChangedSince(2, pageSize)).toEqual(
        IN_PULL_ORDER.slice(4, end),
      );
    },
  );

  // A page that ended inside a version would make the next pull, which starts
  // above it, skip the rest of it. The versions end after 3, 4, 7 and 9
  // changes.
  it.each([
    { pageSize: 1, count: 3 },
    { pageSize: 3, count: 3 },
    { pageSize: 4, count: 4 },
    { pageSize: 5, count: 7 },
    { pageSize: 8, count: 9 },
    { pageSize: 10, count: 9 },
  ])(
    'returns the oldest $count changes for a page of $pageSize, ending where a version ends',
    async ({ pageSize, count }) => {
      const { repo } = await openRepo();
      storePushes(repo);

      expect(repo.listChangedSince(0, pageSize)).toEqual(
        IN_PULL_ORDER.slice(0, count),
      );
    },
  );
});

describe('hasChangedSince', () => {
  // PUSHES's last change is at version 4.
  it.each([
    { since: 3, changed: true },
    { since: 4, changed: false },
    { since: 5, changed: false },
  ])(
    'answers $changed above version $since when the last change is at version 4',
    async ({ since, changed }) => {
      const { repo } = await openRepo();
      storePushes(repo);

      expect(repo.hasChangedSince(since)).toBe(changed);
    },
  );
});

describe('the queries', () => {
  it.each([
    { table: 'an empty table', rows: 0 },
    { table: '20,000 rows', rows: 20_000 },
  ])(
    'each search an index and never scan or sort, on $table after ANALYZE',
    async ({ rows }) => {
      const { db, repo } = await openRepo();
      storeMany(db, repo, rows);
      db.exec('ANALYZE');

      const plans = {
        page: planOf(
          db,
          STAPLES_CHANGED_SINCE_SQL,
          { since: 0, pageSize: PAGE_SIZE },
          PULL_INDEX,
        ),
        anyChange: planOf(db, ANY_STAPLE_CHANGED_SINCE_SQL, 0, PULL_INDEX),
        byName: planOf(db, STAPLE_BY_NAME_SQL, 'Eggs', NAME_INDEX),
      };

      const searchesTheIndex = { namesTheIndex: true, scansOrSorts: [] };
      expect(plans).toEqual({
        page: searchesTheIndex,
        anyChange: searchesTheIndex,
        byName: searchesTheIndex,
      });
    },
  );
});
