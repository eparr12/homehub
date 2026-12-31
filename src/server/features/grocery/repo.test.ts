import type Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import {
  type GroceryItem,
  groceryItemSchema,
} from '../../../shared/grocery/item.ts';
import { openMigratedDatabase } from '../../test-support.ts';
import {
  ANY_ITEM_CHANGED_SINCE_SQL,
  type ChangedItem,
  createGroceryRepo,
  type GroceryRepo,
  ITEMS_CHANGED_SINCE_SQL,
  type MutationResult,
} from './repo.ts';

// The page the pull will ask for. Every test that reads a page this size
// stores fewer changes than that, so the page holds them all.
const PAGE_SIZE = 500;

const ITEM_ID = '019ad3c2-5e10-7a3b-8c4d-9e0f1a2b3c4d';
const STORE_ID = '01a222b8-51e6-7a92-8c5d-3f0b7e9d4a61';

// No two fields share a value where their types allow it, so a field read
// from another column shows, and the instants' fractions end in zeros and in
// other digits.
const NEEDED: GroceryItem = {
  id: ITEM_ID,
  name: 'Eggs',
  category: 'dairy',
  quantity: 2,
  notes: 'Brown, a dozen',
  status: 'needed',
  addedBy: 'sam',
  device: 'wall',
  addedAt: '2026-11-27T21:30:12.045Z',
  updatedAt: '2026-11-28T09:15:30.250Z',
  purchasedAt: null,
  isDeleted: false,
};

// Checked off, then its quantity changed, so updatedAt is after purchasedAt.
const PURCHASED: GroceryItem = {
  ...NEEDED,
  quantity: 3,
  status: 'purchased',
  updatedAt: '2026-11-28T16:12:45.381Z',
  purchasedAt: '2026-11-28T16:10:00.000Z',
};

// A tombstone keeps every field (SYNC-6).
const DELETED: GroceryItem = {
  ...PURCHASED,
  updatedAt: '2026-11-28T19:02:07.500Z',
  isDeleted: true,
};

// Every other item here is for any store, and so has no storeId, but the
// replacement below.
const FOR_A_STORE: GroceryItem = { ...NEEDED, storeId: STORE_ID };

// At the upper edges of what the shared schemas take (fields.ts).
const AT_THE_UPPER_LIMITS: GroceryItem = {
  ...NEEDED,
  name: 'n'.repeat(80),
  notes: 'o'.repeat(500),
  quantity: 99,
  device: 'd'.repeat(32),
};

// At the lower edges, where an empty string or a 1 is easy to lose to a
// truthiness check or a default.
const AT_THE_LOWER_LIMITS: GroceryItem = {
  ...NEEDED,
  name: 'n',
  notes: '',
  quantity: 1,
  device: 'd',
};

// A row that only a newer image's schema would take: a category this image's
// schema doesn't list, and a name and a quantity past its limits. After a
// rollback, an older image reads the rows a newer one wrote and stores one
// again when an intent changes it, so the repo checks no item against the
// schema, in or out.
const FROM_A_NEWER_IMAGE: GroceryItem = {
  ...NEEDED,
  category: 'pet-supplies' as string as GroceryItem['category'],
  name: 'n'.repeat(81),
  quantity: 100,
};

// Differs from NEEDED in every field but the ID, so a column left out of the
// update shows. Its times are all earlier than NEEDED's: changes apply in the
// order the server receives them, not by their clocks.
const REPLACEMENT: GroceryItem = {
  id: ITEM_ID,
  name: 'Crème fraîche',
  category: 'deli',
  quantity: 4,
  notes: 'The small tub',
  status: 'purchased',
  addedBy: 'alex',
  device: 'alex-phone',
  addedAt: '2026-11-26T08:00:00.000Z',
  updatedAt: '2026-11-26T08:20:41.877Z',
  purchasedAt: '2026-11-26T08:15:00.000Z',
  isDeleted: true,
  storeId: STORE_ID,
};

// Temporal's default toString() writes the first three short, as .5 for .500
// and with no fraction at all for a whole second; the fourth has no zero to
// drop. The epoch is stored as 0, which a truthiness check loses.
const INSTANTS = [
  { what: 'a whole second', instant: '2026-11-28T16:10:00.000Z' },
  { what: 'half a second', instant: '2026-11-28T16:10:00.500Z' },
  { what: 'a fraction ending in a zero', instant: '2026-11-28T16:10:00.530Z' },
  { what: 'a fraction with no zero', instant: '2026-11-28T16:10:00.537Z' },
  { what: 'the millisecond before 1970', instant: '1969-12-31T23:59:59.999Z' },
  { what: 'the epoch', instant: '1970-01-01T00:00:00.000Z' },
  {
    what: 'the first instant the item schema takes',
    instant: '0000-01-01T00:00:00.000Z',
  },
  {
    what: 'the last instant the item schema takes',
    instant: '9999-12-31T23:59:59.999Z',
  },
] as const;

// Four pushes' changes, at versions 1 to 4, of 3, 1, 3 and 2 items, named by
// the number in each item's ID. The IDs don't follow the versions, so an
// order by ID alone shows, and each push stores its items out of ID order.
const PUSHES = [
  { syncVersion: 1, ids: [9, 1, 5] },
  { syncVersion: 2, ids: [2] },
  { syncVersion: 3, ids: [8, 3, 6] },
  { syncVersion: 4, ids: [7, 4] },
] as const;

// The same changes in the order a pull returns them: by version, then by ID.
const IN_PULL_ORDER = [
  { syncVersion: 1, id: itemId(1) },
  { syncVersion: 1, id: itemId(5) },
  { syncVersion: 1, id: itemId(9) },
  { syncVersion: 2, id: itemId(2) },
  { syncVersion: 3, id: itemId(3) },
  { syncVersion: 3, id: itemId(6) },
  { syncVersion: 3, id: itemId(8) },
  { syncVersion: 4, id: itemId(4) },
  { syncVersion: 4, id: itemId(7) },
];

const PULL_INDEX = 'grocery_items_by_sync_version';
// SQLite's docs say the plan's wording can change between releases, so the
// plan test reads only what matters: the index is named, and nothing scans
// or sorts.
const SCAN_OR_SORT = /\bSCAN\b|\bTEMP B-TREE\b/;
const MANY_ROWS = 20_000;
const ROWS_PER_VERSION = 4;

const MUTATION_ID = '019ad3c2-6a00-7b1c-9d2e-3f4a5b6c7d8e';
const OTHER_MUTATION_ID = '019ad3c2-6a00-7b1c-9d2e-3f4a5b6c7d8f';
const PROCESSED_AT = Temporal.Instant.from('2026-11-28T16:10:02.537Z');
const APPLIED: MutationResult = { status: 'applied' };
const REJECTED: MutationResult = { status: 'rejected', reason: 'item-deleted' };

interface PlanLine {
  readonly detail: string;
}

interface VersionAndId {
  readonly syncVersion: number;
  readonly id: string;
}

/** A UUIDv7 that sorts by `n`, so a test can spell out an order by ID. */
function itemId(n: number): string {
  return `019ad3c2-5e10-7a3b-8c4d-${n.toString(16).padStart(12, '0')}`;
}

function itemNumbered(n: number): GroceryItem {
  return { ...NEEDED, id: itemId(n) };
}

/** A checked-off item whose three instants are all `instant`. */
function checkedOffAt(instant: string): GroceryItem {
  return {
    ...PURCHASED,
    addedAt: instant,
    updatedAt: instant,
    purchasedAt: instant,
  };
}

async function openRepo(): Promise<{
  readonly db: Database.Database;
  readonly repo: GroceryRepo;
}> {
  const db = await openMigratedDatabase();
  return { db, repo: createGroceryRepo(db) };
}

function storePushes(repo: GroceryRepo): void {
  for (const { syncVersion, ids } of PUSHES) {
    for (const n of ids) {
      repo.upsertItem(itemNumbered(n), syncVersion);
    }
  }
}

function versionsAndIds(changes: readonly ChangedItem[]): VersionAndId[] {
  return changes.map(({ syncVersion, item }) => ({ syncVersion, id: item.id }));
}

/**
 * Pulls as a client does, each pull starting above the last version of the
 * one before, until a pull brings nothing, and returns what arrived.
 */
function pullEverything(repo: GroceryRepo, pageSize: number): VersionAndId[] {
  const arrived: ChangedItem[] = [];
  let cursor = 0;
  // A pull that moves the cursor brings at least one change, so this many
  // pulls bring everything, and a broken page can't loop forever.
  for (let pull = 0; pull <= IN_PULL_ORDER.length; pull += 1) {
    const page = repo.listItemsChangedSince(cursor, pageSize);
    const last = page.at(-1);
    if (last === undefined) break;
    arrived.push(...page);
    cursor = last.syncVersion;
  }
  return versionsAndIds(arrived);
}

/** Stores `rows` items, ROWS_PER_VERSION to a version, in one transaction. */
function storeMany(
  db: Database.Database,
  repo: GroceryRepo,
  rows: number,
): void {
  db.transaction(() => {
    for (let n = 1; n <= rows; n += 1) {
      repo.upsertItem(itemNumbered(n), Math.ceil(n / ROWS_PER_VERSION));
    }
  })();
}

function pullPlan(db: Database.Database): string[] {
  return db
    .prepare<{ since: number; pageSize: number }, PlanLine>(
      `EXPLAIN QUERY PLAN ${ITEMS_CHANGED_SINCE_SQL}`,
    )
    .all({ since: 0, pageSize: PAGE_SIZE })
    .map(({ detail }) => detail);
}

function anyChangePlan(db: Database.Database): string[] {
  return db
    .prepare<[number], PlanLine>(
      `EXPLAIN QUERY PLAN ${ANY_ITEM_CHANGED_SINCE_SQL}`,
    )
    .all(0)
    .map(({ detail }) => detail);
}

describe('the items these tests store', () => {
  // The repo trusts its arguments, so the tests give it only what the
  // service could: items the shared schema takes, at their edges too. The one
  // exception is FROM_A_NEWER_IMAGE, a row as a newer image wrote it, which
  // the next test shows this image's schema refuses.
  it('are ones the shared schema takes as they are', () => {
    const items = [
      NEEDED,
      PURCHASED,
      DELETED,
      FOR_A_STORE,
      AT_THE_UPPER_LIMITS,
      AT_THE_LOWER_LIMITS,
      REPLACEMENT,
      itemNumbered(1),
      itemNumbered(MANY_ROWS),
      ...INSTANTS.map(({ instant }) => checkedOffAt(instant)),
    ];

    expect(items.map((item) => groceryItemSchema.parse(item))).toEqual(items);
  });

  it("include one from a newer image, which this image's schema refuses", () => {
    expect(groceryItemSchema.safeParse(FROM_A_NEWER_IMAGE).success).toBe(false);
  });
});

describe('upsertItem and getItem', () => {
  it.each([
    { what: 'a needed item', item: NEEDED },
    { what: 'a purchased item', item: PURCHASED },
    { what: 'a deleted item, a tombstone,', item: DELETED },
    { what: 'an item for a store', item: FOR_A_STORE },
    {
      what: "an item at the shared schema's upper limits",
      item: AT_THE_UPPER_LIMITS,
    },
    {
      what: "an item at the shared schema's lower limits",
      item: AT_THE_LOWER_LIMITS,
    },
    {
      what: "an item that only a newer image's schema takes",
      item: FROM_A_NEWER_IMAGE,
    },
  ])('give back $what equal to the one stored', async ({ item }) => {
    const { repo } = await openRepo();
    repo.upsertItem(item, 1);

    expect(repo.getItem(item.id)).toEqual(item);
  });

  it.each(INSTANTS)(
    'keep the spelling of $what, $instant',
    async ({ instant }) => {
      const { repo } = await openRepo();
      const item = checkedOffAt(instant);
      repo.upsertItem(item, 1);

      expect(repo.getItem(item.id)).toEqual(item);
    },
  );
});

describe('getItem', () => {
  it('returns undefined for an ID that has no item', async () => {
    const { repo } = await openRepo();
    repo.upsertItem(NEEDED, 1);

    expect(repo.getItem(itemId(1))).toBeUndefined();
  });
});

describe('upsertItem', () => {
  it('writes instants as epoch milliseconds, isDeleted as 1 or 0, and the version it is given', async () => {
    const { db, repo } = await openRepo();

    repo.upsertItem(DELETED, 7);

    expect(db.prepare('SELECT * FROM grocery_items').all()).toEqual([
      {
        id: ITEM_ID,
        name: 'Eggs',
        category: 'dairy',
        quantity: 3,
        notes: 'Brown, a dozen',
        status: 'purchased',
        added_by: 'sam',
        device: 'wall',
        // 2026-11-27T21:30:12.045Z
        added_at: 1795815012045,
        // 2026-11-28T19:02:07.500Z
        updated_at: 1795892527500,
        // 2026-11-28T16:10:00.000Z
        purchased_at: 1795882200000,
        is_deleted: 1,
        sync_version: 7,
        store_id: null,
      },
    ]);
  });

  it('replaces every field of an item stored again under its ID, even with earlier times', async () => {
    const { repo } = await openRepo();
    repo.upsertItem(NEEDED, 1);

    repo.upsertItem(REPLACEMENT, 2);

    expect(repo.getItem(ITEM_ID)).toEqual(REPLACEMENT);
  });

  it('takes the store away from an item stored again without one', async () => {
    const { repo } = await openRepo();
    repo.upsertItem(FOR_A_STORE, 1);

    repo.upsertItem(NEEDED, 2);

    expect(repo.getItem(ITEM_ID)).toEqual(NEEDED);
  });

  // INSERT OR REPLACE would delete the row and insert another, under a new
  // rowid, and a table that referenced grocery_items would see the delete.
  it('changes the row of an item stored again in place, keeping its rowid', async () => {
    const { db, repo } = await openRepo();
    repo.upsertItem(NEEDED, 1);

    repo.upsertItem(REPLACEMENT, 2);

    expect(db.prepare('SELECT rowid FROM grocery_items').pluck().all()).toEqual(
      [1],
    );
  });

  // Which version a row gets is the service's rule.
  it("stamps the version it's given and compares nothing, even below the row's version", async () => {
    const { repo } = await openRepo();
    repo.upsertItem(NEEDED, 5);

    repo.upsertItem(NEEDED, 3);

    expect(repo.listItemsChangedSince(0, PAGE_SIZE)).toEqual([
      { syncVersion: 3, item: NEEDED },
    ]);
  });

  it('leaves an item stored again once, at its new version, and the other items as they were', async () => {
    const { repo } = await openRepo();
    const milk: GroceryItem = { ...itemNumbered(1), name: 'Milk' };
    const bread: GroceryItem = { ...itemNumbered(2), name: 'Bread' };
    const apples: GroceryItem = { ...itemNumbered(3), name: 'Apples' };
    const breadCheckedOff: GroceryItem = {
      ...bread,
      status: 'purchased',
      updatedAt: '2026-11-28T17:45:00.000Z',
      purchasedAt: '2026-11-28T17:45:00.000Z',
    };
    repo.upsertItem(milk, 1);
    repo.upsertItem(bread, 2);
    repo.upsertItem(apples, 3);

    repo.upsertItem(breadCheckedOff, 4);

    expect(repo.listItemsChangedSince(0, PAGE_SIZE)).toEqual([
      { syncVersion: 1, item: milk },
      { syncVersion: 3, item: apples },
      { syncVersion: 4, item: breadCheckedOff },
    ]);
  });
});

describe('listItemsChangedSince', () => {
  it('returns nothing from an empty table', async () => {
    const { repo } = await openRepo();

    expect(repo.listItemsChangedSince(0, PAGE_SIZE)).toEqual([]);
  });

  it('returns each changed item whole, with its version, tombstones included', async () => {
    const { repo } = await openRepo();
    const needed: GroceryItem = { ...NEEDED, id: itemId(1) };
    const purchased: GroceryItem = { ...PURCHASED, id: itemId(2) };
    const deleted: GroceryItem = { ...DELETED, id: itemId(3) };
    const forAStore: GroceryItem = { ...FOR_A_STORE, id: itemId(4) };
    repo.upsertItem(needed, 1);
    repo.upsertItem(purchased, 2);
    repo.upsertItem(deleted, 3);
    repo.upsertItem(forAStore, 4);

    const changes = repo.listItemsChangedSince(0, PAGE_SIZE);

    expect(changes).toEqual([
      { syncVersion: 1, item: needed },
      { syncVersion: 2, item: purchased },
      { syncVersion: 3, item: deleted },
      { syncVersion: 4, item: forAStore },
    ]);
  });

  it("returns an item that only a newer image's schema takes as it was stored", async () => {
    const { repo } = await openRepo();
    repo.upsertItem(FROM_A_NEWER_IMAGE, 1);

    const changes = repo.listItemsChangedSince(0, PAGE_SIZE);

    expect(changes).toEqual([{ syncVersion: 1, item: FROM_A_NEWER_IMAGE }]);
  });

  it('returns the changes oldest first, and then by ID', async () => {
    const { repo } = await openRepo();
    storePushes(repo);

    const changes = repo.listItemsChangedSince(0, PAGE_SIZE);

    expect(versionsAndIds(changes)).toEqual(IN_PULL_ORDER);
  });

  it('leaves out the items at `since` and below it', async () => {
    const { repo } = await openRepo();
    storePushes(repo);

    const changes = repo.listItemsChangedSince(2, PAGE_SIZE);

    expect(versionsAndIds(changes)).toEqual(IN_PULL_ORDER.slice(4));
  });

  // The pull's cursor is a version, so a page that ended inside one would
  // make the next pull, which starts above it, skip the rest of it. The four
  // versions end after 3, 4, 7 and 9 changes.
  it.each([
    { pageSize: 1, count: 3 },
    { pageSize: 2, count: 3 },
    { pageSize: 3, count: 3 },
    { pageSize: 4, count: 4 },
    { pageSize: 5, count: 7 },
    { pageSize: 6, count: 7 },
    { pageSize: 7, count: 7 },
    { pageSize: 8, count: 9 },
    { pageSize: 9, count: 9 },
    { pageSize: 10, count: 9 },
    { pageSize: PAGE_SIZE, count: 9 },
  ])(
    'returns the oldest $count changes for a page of $pageSize, ending where a version ends',
    async ({ pageSize, count }) => {
      const { repo } = await openRepo();
      storePushes(repo);

      const changes = repo.listItemsChangedSince(0, pageSize);

      expect(versionsAndIds(changes)).toEqual(IN_PULL_ORDER.slice(0, count));
    },
  );

  it.each([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])(
    'brings every change exactly once, in order, to a client that pulls pages of %i',
    async (pageSize) => {
      const { repo } = await openRepo();
      storePushes(repo);

      const arrived = pullEverything(repo, pageSize);

      expect(arrived).toEqual(IN_PULL_ORDER);
    },
  );
});

describe("listItemsChangedSince's query", () => {
  it.each([
    { table: 'an empty table', rows: 0, analyze: false },
    { table: '20,000 rows', rows: MANY_ROWS, analyze: false },
    { table: '20,000 rows after ANALYZE', rows: MANY_ROWS, analyze: true },
  ])(
    'searches grocery_items_by_sync_version and never scans or sorts, on $table',
    async ({ rows, analyze }) => {
      const { db, repo } = await openRepo();
      storeMany(db, repo, rows);
      if (analyze) db.exec('ANALYZE');

      const plan = pullPlan(db);

      expect({
        namesTheIndex: plan.some((line) => line.includes(PULL_INDEX)),
        scansOrSorts: plan.filter((line) => SCAN_OR_SORT.test(line)),
      }).toEqual({ namesTheIndex: true, scansOrSorts: [] });
    },
  );
});

describe('hasItemsChangedSince', () => {
  it('answers false on an empty table', async () => {
    const { repo } = await openRepo();

    expect(repo.hasItemsChangedSince(0)).toBe(false);
  });

  // PUSHES's last change is at version 4.
  it.each([
    { since: 0, changed: true },
    { since: 3, changed: true },
    { since: 4, changed: false },
    { since: 5, changed: false },
  ])(
    'answers $changed above version $since when the last change is at version 4',
    async ({ since, changed }) => {
      const { repo } = await openRepo();
      storePushes(repo);

      expect(repo.hasItemsChangedSince(since)).toBe(changed);
    },
  );

  it('counts a tombstone as a change', async () => {
    const { repo } = await openRepo();
    repo.upsertItem({ ...NEEDED, id: itemId(1) }, 1);
    repo.upsertItem({ ...DELETED, id: itemId(2) }, 2);

    expect(repo.hasItemsChangedSince(1)).toBe(true);
  });
});

describe("hasItemsChangedSince's query", () => {
  it.each([
    { table: 'an empty table', rows: 0, analyze: false },
    { table: '20,000 rows', rows: MANY_ROWS, analyze: false },
    { table: '20,000 rows after ANALYZE', rows: MANY_ROWS, analyze: true },
  ])(
    'searches grocery_items_by_sync_version and never scans or sorts, on $table',
    async ({ rows, analyze }) => {
      const { db, repo } = await openRepo();
      storeMany(db, repo, rows);
      if (analyze) db.exec('ANALYZE');

      const plan = anyChangePlan(db);

      expect({
        namesTheIndex: plan.some((line) => line.includes(PULL_INDEX)),
        scansOrSorts: plan.filter((line) => SCAN_OR_SORT.test(line)),
      }).toEqual({ namesTheIndex: true, scansOrSorts: [] });
    },
  );
});

describe('bumpSyncVersion', () => {
  it('returns 1 on a new database and then 2, which sync_state then holds', async () => {
    const { db, repo } = await openRepo();

    const versions = [repo.bumpSyncVersion(), repo.bumpSyncVersion()];

    expect({
      versions,
      syncState: db.prepare('SELECT * FROM sync_state').all(),
    }).toEqual({ versions: [1, 2], syncState: [{ id: 1, version: 2 }] });
  });

  // Nothing deletes the row, and a push must never go on with an undefined
  // version.
  it('throws when sync_state has no row', async () => {
    const { db, repo } = await openRepo();
    db.prepare('DELETE FROM sync_state').run();

    expect(() => repo.bumpSyncVersion()).toThrow('sync_state has no row');
  });
});

describe('readSyncVersion', () => {
  it('returns 0 on a new database and then the version of the last bump, and bumps nothing itself', async () => {
    const { repo } = await openRepo();

    const versions = [repo.readSyncVersion()];
    repo.bumpSyncVersion();
    repo.bumpSyncVersion();
    versions.push(repo.readSyncVersion(), repo.readSyncVersion());

    expect(versions).toEqual([0, 2, 2]);
  });

  // An event must never carry an undefined version.
  it('throws when sync_state has no row', async () => {
    const { db, repo } = await openRepo();
    db.prepare('DELETE FROM sync_state').run();

    expect(() => repo.readSyncVersion()).toThrow('sync_state has no row');
  });
});

describe('findMutation', () => {
  it('returns undefined for a mutation ID that was never recorded', async () => {
    const { repo } = await openRepo();
    repo.recordMutation(OTHER_MUTATION_ID, APPLIED, PROCESSED_AT);

    expect(repo.findMutation(MUTATION_ID)).toBeUndefined();
  });
});

describe('recordMutation and findMutation', () => {
  it.each<{ what: string; result: MutationResult }>([
    { what: 'an applied mutation', result: APPLIED },
    { what: 'a rejected mutation with its reason', result: REJECTED },
    // After a rollback, an older image reads the reasons a newer one wrote.
    {
      what: "a rejection for a reason this image doesn't know",
      result: { status: 'rejected', reason: 'reason-from-a-newer-image' },
    },
  ])('give back $what as it was recorded', async ({ result }) => {
    const { repo } = await openRepo();
    repo.recordMutation(MUTATION_ID, result, PROCESSED_AT);

    expect(repo.findMutation(MUTATION_ID)).toEqual(result);
  });

  // The push looks a mutation up before it applies it, and this is what
  // fails if that ever slips (SYNC-4).
  it('refuse to record a mutation ID twice, so the first result stands', async () => {
    const { repo } = await openRepo();
    repo.recordMutation(MUTATION_ID, APPLIED, PROCESSED_AT);

    expect(() => {
      repo.recordMutation(MUTATION_ID, REJECTED, PROCESSED_AT);
    }).toThrow('UNIQUE constraint failed: processed_mutations.mutation_id');
    expect(repo.findMutation(MUTATION_ID)).toEqual(APPLIED);
  });
});

describe('recordMutation', () => {
  it('writes the result, with processed_at in epoch milliseconds', async () => {
    const { db, repo } = await openRepo();

    repo.recordMutation(MUTATION_ID, REJECTED, PROCESSED_AT);

    expect(db.prepare('SELECT * FROM processed_mutations').all()).toEqual([
      {
        mutation_id: MUTATION_ID,
        status: 'rejected',
        reason: 'item-deleted',
        // 2026-11-28T16:10:02.537Z
        processed_at: 1795882202537,
      },
    ]);
  });
});
