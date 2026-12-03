import type Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import {
  type GroceryItem,
  groceryItemSchema,
} from '../../../shared/grocery/item.ts';
import { openMigratedDatabase } from '../../test-support.ts';
import { createGroceryRepo, type GroceryRepo } from './repo.ts';
import {
  createGroceryService,
  type GroceryService,
  PULL_PAGE_SIZE,
} from './service.ts';

// No two fields share a value where their types allow it, so a field read
// from another column shows.
const NEEDED: GroceryItem = {
  id: '019ad3c2-5e10-7a3b-8c4d-9e0f1a2b3c4d',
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

// A row that only a newer image's schema would take: a category this image's
// schema doesn't list, and a name and a quantity past its limits. After a
// rollback, an older image pulls the rows that a newer one wrote.
const FROM_A_NEWER_IMAGE: GroceryItem = {
  ...NEEDED,
  category: 'pet-supplies' as string as GroceryItem['category'],
  name: 'n'.repeat(81),
  quantity: 100,
};

// More pulls than any case needs, so a hasMore that never turns false ends
// the loop, and the test fails on the pages it made.
const MAX_PULLS = 10;

interface PageSummary {
  readonly count: number;
  readonly cursor: number;
  readonly hasMore: boolean;
}

/** A UUIDv7 that sorts by `n`, so a test can spell out an order by ID. */
function itemId(n: number): string {
  return `019ad3c2-5e10-7a3b-8c4d-${n.toString(16).padStart(12, '0')}`;
}

/** The IDs of items 1 to `count`, in order. */
function itemIds(count: number): string[] {
  return Array.from({ length: count }, (_, index) => itemId(index + 1));
}

async function openService(): Promise<{
  readonly db: Database.Database;
  readonly repo: GroceryRepo;
  readonly service: GroceryService;
}> {
  const db = await openMigratedDatabase();
  const repo = createGroceryRepo(db);
  return { db, repo, service: createGroceryService({ repo }) };
}

/**
 * Stores items 1 to `count`, `perVersion` to a version from version 1, in
 * one transaction.
 */
function storeItems(
  db: Database.Database,
  repo: GroceryRepo,
  count: number,
  perVersion: number,
): void {
  db.transaction(() => {
    for (let n = 1; n <= count; n += 1) {
      repo.upsertItem({ ...NEEDED, id: itemId(n) }, Math.ceil(n / perVersion));
    }
  })();
}

function setSyncStateVersion(db: Database.Database, version: number): void {
  db.prepare('UPDATE sync_state SET version = ? WHERE id = 1').run(version);
}

/** Every grocery table, and how many rows the connection has ever written. */
function databaseState(db: Database.Database): unknown {
  return {
    syncState: db.prepare('SELECT * FROM sync_state').all(),
    items: db.prepare('SELECT * FROM grocery_items ORDER BY id').all(),
    mutations: db
      .prepare('SELECT * FROM processed_mutations ORDER BY mutation_id')
      .all(),
    rowsWritten: db.prepare('SELECT total_changes() AS n').pluck().get(),
  };
}

/**
 * Pulls as a client does, from the last cursor while hasMore is true, and
 * returns each page's size, cursor and hasMore, and the IDs that arrived.
 */
function pullUntilDone(service: GroceryService): {
  readonly pages: readonly PageSummary[];
  readonly arrived: readonly string[];
} {
  const pages: PageSummary[] = [];
  const arrived: string[] = [];
  let since = 0;
  for (let pull = 0; pull < MAX_PULLS; pull += 1) {
    const { items, cursor, hasMore } = service.pull(since);
    pages.push({ count: items.length, cursor, hasMore });
    arrived.push(...items.map(({ id }) => id));
    if (!hasMore) break;
    since = cursor;
  }
  return { pages, arrived };
}

describe('the items these tests store', () => {
  it("include one from a newer image, which this image's schema refuses", () => {
    expect(groceryItemSchema.safeParse(FROM_A_NEWER_IMAGE).success).toBe(false);
  });
});

describe('PULL_PAGE_SIZE', () => {
  it('asks the repo for pages of 500 items', () => {
    expect(PULL_PAGE_SIZE).toBe(500);
  });
});

describe('pull', () => {
  it('answers no items, a cursor of 0 and no more from an empty list', async () => {
    const { service } = await openService();

    expect(service.pull(0)).toEqual({ items: [], cursor: 0, hasMore: false });
  });

  // The IDs don't follow the versions, so an order by ID alone shows, and the
  // two items of version 3 are stored out of ID order.
  it('returns each item changed after since, whole, oldest change first and then by ID, tombstones included, and none at since or below', async () => {
    const { repo, service } = await openService();
    const milk: GroceryItem = { ...NEEDED, id: itemId(7), name: 'Milk' };
    const bread: GroceryItem = { ...PURCHASED, id: itemId(6), name: 'Bread' };
    const apples: GroceryItem = { ...NEEDED, id: itemId(5), name: 'Apples' };
    const butter: GroceryItem = { ...DELETED, id: itemId(2), name: 'Butter' };
    const cheese: GroceryItem = { ...PURCHASED, id: itemId(1), name: 'Cheese' };
    repo.upsertItem(milk, 1);
    repo.upsertItem(bread, 2);
    repo.upsertItem(apples, 3);
    repo.upsertItem(butter, 3);
    repo.upsertItem(cheese, 4);

    expect(service.pull(2)).toEqual({
      items: [butter, apples, cheese],
      cursor: 4,
      hasMore: false,
    });
  });

  it.each([
    { what: 'at the last change', since: 4 },
    { what: 'past the last change', since: 5 },
  ])(
    'answers no items, since as the cursor and no more, from a since $what',
    async ({ since }) => {
      const { db, repo, service } = await openService();
      storeItems(db, repo, 4, 1);

      expect(service.pull(since)).toEqual({
        items: [],
        cursor: since,
        hasMore: false,
      });
    },
  );

  // A push takes a version even when it changes no item, such as a replayed
  // batch, so sync_state's version can sit above the newest row for good.
  it("takes the cursor from the rows, not from sync_state's version", async () => {
    const { db, repo, service } = await openService();
    repo.upsertItem(NEEDED, 1);
    setSyncStateVersion(db, 9);

    expect(service.pull(0)).toEqual({
      items: [NEEDED],
      cursor: 1,
      hasMore: false,
    });
  });

  it("answers a pull from the newest row's version with that version as the cursor, not sync_state's", async () => {
    const { db, repo, service } = await openService();
    repo.upsertItem(NEEDED, 1);
    setSyncStateVersion(db, 9);

    expect(service.pull(1)).toEqual({ items: [], cursor: 1, hasMore: false });
  });

  it("returns an item that only a newer image's schema takes as it was stored", async () => {
    const { repo, service } = await openService();
    repo.upsertItem(FROM_A_NEWER_IMAGE, 1);

    expect(service.pull(0)).toEqual({
      items: [FROM_A_NEWER_IMAGE],
      cursor: 1,
      hasMore: false,
    });
  });

  it('writes nothing', async () => {
    const { db, repo, service } = await openService();
    storeItems(db, repo, 3, 1);
    const before = databaseState(db);

    service.pull(0);

    expect(databaseState(db)).toEqual(before);
  });
});

// Each case pulls the way a client does, so a page that skips or repeats an
// item, or a hasMore that's wrong, shows in what arrives.
describe('pull, page by page', () => {
  it.each([
    {
      count: 499,
      perVersion: 1,
      sizes: '499',
      pages: [{ count: 499, cursor: 499, hasMore: false }],
    },
    {
      count: 500,
      perVersion: 1,
      sizes: '500',
      pages: [{ count: 500, cursor: 500, hasMore: false }],
    },
    {
      count: 501,
      perVersion: 1,
      sizes: '500 and 1',
      pages: [
        { count: 500, cursor: 500, hasMore: true },
        { count: 1, cursor: 501, hasMore: false },
      ],
    },
    // Items 499 to 501 share version 167, so the first page runs on to 501.
    {
      count: 522,
      perVersion: 3,
      sizes: '501 and 21',
      pages: [
        { count: 501, cursor: 167, hasMore: true },
        { count: 21, cursor: 174, hasMore: false },
      ],
    },
    {
      count: 1025,
      perVersion: 25,
      sizes: '500, 500 and 25',
      pages: [
        { count: 500, cursor: 20, hasMore: true },
        { count: 500, cursor: 40, hasMore: true },
        { count: 25, cursor: 41, hasMore: false },
      ],
    },
  ])(
    'brings $count items stored $perVersion to a version in pages of $sizes, each item once and in order',
    async ({ count, perVersion, pages }) => {
      const { db, repo, service } = await openService();
      storeItems(db, repo, count, perVersion);

      expect(pullUntilDone(service)).toEqual({
        pages,
        arrived: itemIds(count),
      });
    },
  );
});
