import type Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import {
  type GroceryIntent,
  groceryIntentSchema,
} from '../../../shared/grocery/intents.ts';
import {
  type GroceryItem,
  groceryItemSchema,
} from '../../../shared/grocery/item.ts';
import type { Staple } from '../../../shared/grocery/staples.ts';
import type { Store } from '../../../shared/grocery/stores.ts';
import type { ShoppingSession } from '../../../shared/shopping.ts';
import { countIds, openMigratedDatabase, testId } from '../../test-support.ts';
import {
  type CatalogRepo,
  type ChangedStaple,
  createCatalogRepo,
} from './catalog-repo.ts';
import {
  type ChangedItem,
  createGroceryRepo,
  type GroceryRepo,
} from './repo.ts';
import {
  createGroceryService,
  type GroceryService,
  type GroceryServiceDependencies,
  PULL_PAGE_SIZE,
} from './service.ts';
import { createStoresRepo, type StoresRepo } from './stores-repo.ts';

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
// rollback, an older image pulls the rows that a newer one wrote, and checks
// one off when a phone pushes that.
const FROM_A_NEWER_IMAGE: GroceryItem = {
  ...NEEDED,
  category: 'pet-supplies' as string as GroceryItem['category'],
  name: 'n'.repeat(81),
  quantity: 100,
};

// More pulls than any case needs, so a hasMore that never turns false ends
// the loop, and the test fails on the pages it made.
const MAX_PULLS = 10;

// Who pushes, and someone else. The first AddItem's device names the first,
// so the second shows an actor taken from the device.
const ACTOR = 'alex';
const OTHER_ACTOR = 'sam';

// The fixed clock's instant, and the same in epoch milliseconds, as
// processed_at holds it (DATA-3).
const PUSHED_AT = Temporal.Instant.from('2026-11-28T16:10:02.537Z');
const PUSHED_AT_MS = 1795882202537;

// When the changes below were made, after every item was added.
const CHANGED_AT = '2026-11-28T16:08:41.530Z';
const LATER = '2026-11-28T16:09:15.000Z';
// When a change is sent again under a new mutation ID, after all of them.
const SENT_AGAIN_AT = '2026-11-28T16:09:58.877Z';

// What most real items are: no notes, and one of it.
const ADD_MILK = {
  intent: 'AddItem',
  mutationId: mutationId(1),
  itemId: itemId(1),
  occurredAt: '2026-11-28T16:05:00.000Z',
  device: 'alex-phone',
  name: 'Milk',
  category: 'dairy',
  quantity: 1,
  notes: '',
} as const satisfies GroceryIntent;

// The other end: notes, and more than one.
const ADD_EGGS = {
  intent: 'AddItem',
  mutationId: mutationId(2),
  itemId: itemId(2),
  occurredAt: '2026-11-28T16:05:30.250Z',
  device: 'wall',
  name: 'Eggs',
  category: 'dairy',
  quantity: 12,
  notes: 'Brown, free range',
} as const satisfies GroceryIntent;

const ADD_BREAD = {
  intent: 'AddItem',
  mutationId: mutationId(3),
  itemId: itemId(3),
  occurredAt: '2026-11-28T16:06:12.537Z',
  device: 'sam-phone',
  name: 'Bread',
  category: 'bakery',
  quantity: 2,
  notes: 'Sliced',
} as const satisfies GroceryIntent;

const MARK_MILK = {
  intent: 'MarkPurchased',
  mutationId: mutationId(4),
  itemId: ADD_MILK.itemId,
  occurredAt: CHANGED_AT,
  device: 'sam-phone',
} as const satisfies GroceryIntent;

const MARK_EGGS = {
  intent: 'MarkPurchased',
  mutationId: mutationId(5),
  itemId: ADD_EGGS.itemId,
  occurredAt: CHANGED_AT,
  device: 'sam-phone',
} as const satisfies GroceryIntent;

// Later than MARK_EGGS, so updatedAt shows which of the two came last.
const SET_EGGS_QUANTITY = {
  intent: 'SetQuantity',
  mutationId: mutationId(6),
  itemId: ADD_EGGS.itemId,
  occurredAt: LATER,
  device: 'wall',
  quantity: 6,
} as const satisfies GroceryIntent;

const DELETE_MILK = {
  intent: 'DeleteItem',
  mutationId: mutationId(7),
  itemId: ADD_MILK.itemId,
  occurredAt: LATER,
  device: 'alex-phone',
} as const satisfies GroceryIntent;

const DELETE_BREAD = {
  intent: 'DeleteItem',
  mutationId: mutationId(8),
  itemId: ADD_BREAD.itemId,
  occurredAt: CHANGED_AT,
  device: 'alex-phone',
} as const satisfies GroceryIntent;

// Later than MARK_EGGS, so the tombstone of a checked-off item shows it.
const DELETE_EGGS = {
  intent: 'DeleteItem',
  mutationId: mutationId(9),
  itemId: ADD_EGGS.itemId,
  occurredAt: LATER,
  device: 'wall',
} as const satisfies GroceryIntent;

// A check-off of an item that was never added: item-not-found.
const MARK_UNKNOWN = {
  intent: 'MarkPurchased',
  mutationId: mutationId(10),
  itemId: itemId(9),
  occurredAt: CHANGED_AT,
  device: 'sam-phone',
} as const satisfies GroceryIntent;

// A check-off of bread after DELETE_BREAD: item-deleted.
const MARK_BREAD = {
  intent: 'MarkPurchased',
  mutationId: mutationId(11),
  itemId: ADD_BREAD.itemId,
  occurredAt: LATER,
  device: 'sam-phone',
} as const satisfies GroceryIntent;

// Milk added again, as something else, under a new mutation ID: item-exists.
const ADD_MILK_AGAIN = {
  ...ADD_MILK,
  mutationId: mutationId(12),
  occurredAt: LATER,
  name: 'Oat milk',
} as const satisfies GroceryIntent;

// What the list already shows, sent again under a new mutation ID.
const MARK_EGGS_AGAIN = {
  ...MARK_EGGS,
  mutationId: mutationId(13),
  occurredAt: SENT_AGAIN_AT,
} as const satisfies GroceryIntent;
const SET_EGGS_QUANTITY_UNCHANGED = {
  ...SET_EGGS_QUANTITY,
  mutationId: mutationId(14),
  occurredAt: SENT_AGAIN_AT,
  quantity: ADD_EGGS.quantity,
} as const satisfies GroceryIntent;
const DELETE_MILK_AGAIN = {
  ...DELETE_MILK,
  mutationId: mutationId(15),
  occurredAt: SENT_AGAIN_AT,
} as const satisfies GroceryIntent;

// Changes made at the very instant the eggs were added, each to a field of
// its own.
const MARK_EGGS_AS_ADDED = {
  ...MARK_EGGS,
  mutationId: mutationId(16),
  occurredAt: ADD_EGGS.occurredAt,
} as const satisfies GroceryIntent;
const SET_EGGS_QUANTITY_AS_ADDED = {
  ...SET_EGGS_QUANTITY,
  mutationId: mutationId(18),
  occurredAt: ADD_EGGS.occurredAt,
} as const satisfies GroceryIntent;
const EDIT_EGGS_NOTES_AS_ADDED = {
  intent: 'EditNotes',
  mutationId: mutationId(19),
  itemId: ADD_EGGS.itemId,
  occurredAt: ADD_EGGS.occurredAt,
  device: 'wall',
  notes: 'White, large',
} as const satisfies GroceryIntent;
const DELETE_EGGS_AS_ADDED = {
  ...DELETE_EGGS,
  mutationId: mutationId(20),
  occurredAt: ADD_EGGS.occurredAt,
} as const satisfies GroceryIntent;
const RENAME_EGGS_AS_ADDED = {
  intent: 'RenameItem',
  mutationId: mutationId(21),
  itemId: ADD_EGGS.itemId,
  occurredAt: ADD_EGGS.occurredAt,
  device: 'wall',
  name: 'Free-range eggs',
} as const satisfies GroceryIntent;
const MOVE_EGGS_AS_ADDED = {
  intent: 'SetCategory',
  mutationId: mutationId(22),
  itemId: ADD_EGGS.itemId,
  occurredAt: ADD_EGGS.occurredAt,
  device: 'wall',
  category: 'pantry',
} as const satisfies GroceryIntent;
const SET_EGGS_STORE_AS_ADDED = {
  intent: 'SetStore',
  mutationId: mutationId(29),
  itemId: ADD_EGGS.itemId,
  occurredAt: ADD_EGGS.occurredAt,
  device: 'wall',
  storeId: storeId(1),
} as const satisfies GroceryIntent;

// Another change under ADD_MILK's mutation ID.
const DELETE_MILK_UNDER_ADD_MILKS_ID = {
  ...DELETE_MILK,
  mutationId: ADD_MILK.mutationId,
} as const satisfies GroceryIntent;

const MARK_FROM_A_NEWER_IMAGE = {
  intent: 'MarkPurchased',
  mutationId: mutationId(17),
  itemId: FROM_A_NEWER_IMAGE.id,
  occurredAt: CHANGED_AT,
  device: 'sam-phone',
} as const satisfies GroceryIntent;

// From a device whose clock is a day ahead.
const MARK_EGGS_TOMORROW = {
  ...MARK_EGGS,
  mutationId: mutationId(23),
  occurredAt: '2026-11-29T16:08:41.530Z',
} as const satisfies GroceryIntent;

// For EGGS_STAPLE, by its ID.
const PIN_EGGS = {
  intent: 'PinStaple',
  mutationId: mutationId(24),
  itemId: testId(1),
  occurredAt: LATER,
  device: 'wall',
} as const satisfies GroceryIntent;
const RANK_EGGS = {
  ...PIN_EGGS,
  intent: 'RankStaple',
  mutationId: mutationId(25),
} as const satisfies GroceryIntent;
const HIDE_EGGS = {
  ...PIN_EGGS,
  intent: 'HideStaple',
  mutationId: mutationId(26),
} as const satisfies GroceryIntent;
const PIN_EGGS_AGAIN = {
  ...PIN_EGGS,
  mutationId: mutationId(27),
  occurredAt: SENT_AGAIN_AT,
} as const satisfies GroceryIntent;

// For a staple with the eggs' own ID, as migration 0006 made the staples of
// what we'd bought before it.
const PIN_BY_THE_ITEMS_ID = {
  ...PIN_EGGS,
  mutationId: mutationId(28),
  itemId: ADD_EGGS.itemId,
} as const satisfies GroceryIntent;

// Made up, as every store in a test is: ours are in no file (GIT-7).
const ADD_MARKET = {
  intent: 'AddStore',
  mutationId: mutationId(30),
  itemId: storeId(1),
  occurredAt: CHANGED_AT,
  device: 'alex-phone',
  name: 'Corner Market',
  aisleOrder: ['produce', 'bakery'],
} as const satisfies GroceryIntent;
const RENAME_MARKET = {
  intent: 'RenameStore',
  mutationId: mutationId(31),
  itemId: ADD_MARKET.itemId,
  occurredAt: LATER,
  device: 'wall',
  name: 'Farm Stand',
} as const satisfies GroceryIntent;
const PUT_MARKET_IN_ORDER = {
  intent: 'SetAisleOrder',
  mutationId: mutationId(32),
  itemId: ADD_MARKET.itemId,
  occurredAt: LATER,
  device: 'sam-phone',
  aisleOrder: ['dairy', 'produce', 'bakery'],
} as const satisfies GroceryIntent;
const DELETE_MARKET = {
  intent: 'DeleteStore',
  mutationId: mutationId(33),
  itemId: ADD_MARKET.itemId,
  occurredAt: LATER,
  device: 'wall',
} as const satisfies GroceryIntent;
const ADD_MARKET_AGAIN = {
  ...ADD_MARKET,
  mutationId: mutationId(34),
  occurredAt: SENT_AGAIN_AT,
  name: 'Farm Stand',
} as const satisfies GroceryIntent;
const RENAME_MARKET_AGAIN = {
  ...RENAME_MARKET,
  mutationId: mutationId(35),
  occurredAt: SENT_AGAIN_AT,
} as const satisfies GroceryIntent;

const BUY_EGGS_AT_MARKET = {
  ...SET_EGGS_STORE_AS_ADDED,
  mutationId: mutationId(36),
  occurredAt: LATER,
} as const satisfies GroceryIntent;
const ADD_BREAD_AT_MARKET = {
  ...ADD_BREAD,
  mutationId: mutationId(37),
  storeId: ADD_MARKET.itemId,
} as const satisfies GroceryIntent;

// An item's intent with a store's ID, and a store's with an item's.
const MARK_BY_THE_STORES_ID = {
  ...MARK_EGGS,
  mutationId: mutationId(38),
  itemId: ADD_MARKET.itemId,
} as const satisfies GroceryIntent;
const ADD_STORE_UNDER_THE_ITEMS_ID = {
  ...ADD_MARKET,
  mutationId: mutationId(39),
  itemId: ADD_EGGS.itemId,
} as const satisfies GroceryIntent;
const RENAME_BY_THE_ITEMS_ID = {
  ...RENAME_MARKET,
  mutationId: mutationId(40),
  itemId: ADD_EGGS.itemId,
} as const satisfies GroceryIntent;

const PUSHED_INTENTS: readonly GroceryIntent[] = [
  ADD_MILK,
  ADD_EGGS,
  ADD_BREAD,
  MARK_MILK,
  MARK_EGGS,
  SET_EGGS_QUANTITY,
  DELETE_MILK,
  DELETE_BREAD,
  DELETE_EGGS,
  MARK_UNKNOWN,
  MARK_BREAD,
  ADD_MILK_AGAIN,
  MARK_EGGS_AGAIN,
  SET_EGGS_QUANTITY_UNCHANGED,
  DELETE_MILK_AGAIN,
  MARK_EGGS_AS_ADDED,
  SET_EGGS_QUANTITY_AS_ADDED,
  EDIT_EGGS_NOTES_AS_ADDED,
  DELETE_EGGS_AS_ADDED,
  RENAME_EGGS_AS_ADDED,
  MOVE_EGGS_AS_ADDED,
  DELETE_MILK_UNDER_ADD_MILKS_ID,
  MARK_FROM_A_NEWER_IMAGE,
  MARK_EGGS_TOMORROW,
  PIN_EGGS,
  RANK_EGGS,
  HIDE_EGGS,
  PIN_EGGS_AGAIN,
  PIN_BY_THE_ITEMS_ID,
  SET_EGGS_STORE_AS_ADDED,
  ADD_MARKET,
  RENAME_MARKET,
  PUT_MARKET_IN_ORDER,
  DELETE_MARKET,
  ADD_MARKET_AGAIN,
  RENAME_MARKET_AGAIN,
  BUY_EGGS_AT_MARKET,
  ADD_BREAD_AT_MARKET,
  MARK_BY_THE_STORES_ID,
  ADD_STORE_UNDER_THE_ITEMS_ID,
  RENAME_BY_THE_ITEMS_ID,
];

const MILK = itemFrom(ADD_MILK);
const EGGS = itemFrom(ADD_EGGS);
const BREAD = itemFrom(ADD_BREAD);

const MILK_CHECKED_OFF: GroceryItem = {
  ...MILK,
  status: 'purchased',
  purchasedAt: MARK_MILK.occurredAt,
  updatedAt: MARK_MILK.occurredAt,
};

const EGGS_CHECKED_OFF: GroceryItem = {
  ...EGGS,
  status: 'purchased',
  purchasedAt: MARK_EGGS.occurredAt,
  updatedAt: MARK_EGGS.occurredAt,
};

const MILK_DELETED: GroceryItem = {
  ...MILK,
  isDeleted: true,
  updatedAt: DELETE_MILK.occurredAt,
};

const BREAD_DELETED: GroceryItem = {
  ...BREAD,
  isDeleted: true,
  updatedAt: DELETE_BREAD.occurredAt,
};

// What MARK_EGGS makes of an empty catalog.
const EGGS_STAPLE: Staple = {
  id: testId(1),
  name: 'Eggs',
  category: 'dairy',
  purchaseCount: 1,
  lastPurchasedAt: MARK_EGGS.occurredAt,
  placement: 'ranked',
};

// What ADD_MARKET adds.
const MARKET: Store = {
  id: ADD_MARKET.itemId,
  name: 'Corner Market',
  aisleOrder: ['produce', 'bakery'],
  isDeleted: false,
};

// As the shopping feature gives it.
const SESSION: ShoppingSession = {
  id: '01a222eb-b5a9-7c4d-8f16-2b9e0a7d5c38',
  storeId: MARKET.id,
  expiresAt: '2026-11-28T18:10:02.537Z',
};

const APPLIED = { status: 'applied' } as const;
const DUPLICATE = { status: 'duplicate' } as const;
const INVALID = { status: 'rejected', reason: 'invalid-mutation' } as const;

const REFUSAL = 'refused by the test';

type AddItem = Extract<GroceryIntent, { intent: 'AddItem' }>;

interface PageSummary {
  readonly count: number;
  readonly cursor: number;
  readonly hasMore: boolean;
}

/** A version the service told onChanged, and whether a transaction was open. */
interface Notice {
  readonly syncVersion: number;
  readonly inTransaction: boolean;
}

/** What the service gave renewSession, and whether a transaction was open. */
interface Renewal {
  readonly actor: string;
  readonly devices: readonly string[];
  readonly at: Temporal.Instant;
  readonly inTransaction: boolean;
}

/** A UUIDv7 that sorts by `n`, so a test can spell out an order by ID. */
function itemId(n: number): string {
  return `019ad3c2-5e10-7a3b-8c4d-${n.toString(16).padStart(12, '0')}`;
}

/** The IDs of items 1 to `count`, in order. */
function itemIds(count: number): string[] {
  return Array.from({ length: count }, (_, index) => itemId(index + 1));
}

/** A UUIDv7 that sorts by `n`, unlike any item's ID or any staple's. */
function storeId(n: number): string {
  return `019ad3c2-8c00-7e2f-9a3b-${n.toString(16).padStart(12, '0')}`;
}

/** A UUIDv7 for mutation `n`, unlike any item's ID. */
function mutationId(n: number): string {
  return `019ad3c2-6a00-7b1c-9d2e-${n.toString(16).padStart(12, '0')}`;
}

/** The item an AddItem builds when ACTOR pushes it. */
function itemFrom(add: AddItem): GroceryItem {
  return {
    id: add.itemId,
    name: add.name,
    category: add.category,
    quantity: add.quantity,
    notes: add.notes,
    status: 'needed',
    addedBy: ACTOR,
    device: add.device,
    addedAt: add.occurredAt,
    updatedAt: add.occurredAt,
    purchasedAt: null,
    isDeleted: false,
  };
}

/** The service on an empty list, while nobody is shopping unless a test says. */
async function openService(
  currentSession: GroceryServiceDependencies['currentSession'] = () =>
    undefined,
): Promise<{
  readonly db: Database.Database;
  readonly repo: GroceryRepo;
  readonly catalogRepo: CatalogRepo;
  readonly storesRepo: StoresRepo;
  readonly service: GroceryService;
  readonly notices: readonly Notice[];
  readonly renewals: readonly Renewal[];
}> {
  const db = await openMigratedDatabase();
  const repo = createGroceryRepo(db);
  const catalogRepo = createCatalogRepo(db);
  const storesRepo = createStoresRepo(db);
  const notices: Notice[] = [];
  const onChanged = (syncVersion: number): void => {
    notices.push({ syncVersion, inTransaction: db.inTransaction });
  };
  const renewals: Renewal[] = [];
  return {
    db,
    repo,
    catalogRepo,
    storesRepo,
    service: createGroceryService({
      db,
      repo,
      catalogRepo,
      storesRepo,
      clock: () => PUSHED_AT,
      newId: countIds(),
      currentSession,
      renewSession: (push) => {
        renewals.push({ ...push, inTransaction: db.inTransaction });
      },
      onChanged,
    }),
    notices,
    renewals,
  };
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

/** Stores `count` staples, each at a version of its own from 1, in one transaction. */
function storeStaples(
  db: Database.Database,
  catalogRepo: CatalogRepo,
  count: number,
): void {
  db.transaction(() => {
    for (let n = 1; n <= count; n += 1) {
      catalogRepo.upsert(
        { ...EGGS_STAPLE, id: testId(n), name: `Staple ${String(n)}` },
        n,
      );
    }
  })();
}

/** Stores `count` stores, each at a version of its own from 1, in one transaction. */
function storeStores(
  db: Database.Database,
  storesRepo: StoresRepo,
  count: number,
): void {
  db.transaction(() => {
    for (let n = 1; n <= count; n += 1) {
      storesRepo.upsert(
        { ...MARKET, id: storeId(n), name: `Store ${String(n)}` },
        n,
      );
    }
  })();
}

function setSyncStateVersion(db: Database.Database, version: number): void {
  db.prepare('UPDATE sync_state SET version = ? WHERE id = 1').run(version);
}

function syncStateVersion(db: Database.Database): unknown {
  return db.prepare('SELECT version FROM sync_state').pluck().get();
}

/** Every stored item with its version, oldest change first and then by ID. */
function storedItems(repo: GroceryRepo): readonly ChangedItem[] {
  return repo.listItemsChangedSince(0, PULL_PAGE_SIZE);
}

/** Every staple with its version, oldest change first and then by ID. */
function storedStaples(catalogRepo: CatalogRepo): readonly ChangedStaple[] {
  return catalogRepo.listChangedSince(0, PULL_PAGE_SIZE);
}

/** processed_mutations, row by row, as SQLite holds it. */
function records(db: Database.Database): unknown[] {
  return db
    .prepare('SELECT * FROM processed_mutations ORDER BY mutation_id')
    .all();
}

/** The row a push at PUSHED_AT records for an applied mutation. */
function appliedRecord(id: string): unknown {
  return {
    mutation_id: id,
    status: 'applied',
    reason: null,
    processed_at: PUSHED_AT_MS,
  };
}

/** The row a push at PUSHED_AT records for a rejected mutation. */
function rejectedRecord(id: string, reason: string): unknown {
  return {
    mutation_id: id,
    status: 'rejected',
    reason,
    processed_at: PUSHED_AT_MS,
  };
}

/** Every grocery table, row by row. */
function groceryTables(db: Database.Database): {
  readonly syncState: unknown[];
  readonly items: unknown[];
  readonly staples: unknown[];
  readonly stores: unknown[];
  readonly mutations: unknown[];
} {
  return {
    syncState: db.prepare('SELECT * FROM sync_state').all(),
    items: db.prepare('SELECT * FROM grocery_items ORDER BY id').all(),
    staples: db.prepare('SELECT * FROM catalog_items ORDER BY id').all(),
    stores: db.prepare('SELECT * FROM stores ORDER BY id').all(),
    mutations: records(db),
  };
}

/** Every grocery table, and how many rows the connection has ever written. */
function databaseState(db: Database.Database): unknown {
  return {
    ...groceryTables(db),
    rowsWritten: db.prepare('SELECT total_changes() AS n').pluck().get(),
  };
}

/**
 * Makes SQLite refuse to record one mutation ID, as a full disk or a broken
 * CHECK would, with a temporary trigger that raises ABORT before that insert
 * into processed_mutations, so the real repo stays in the test (TEST-6). A
 * trigger takes no bound parameter, so the ID waits in a temporary table,
 * and the message is a constant in code (DATA-6).
 */
function refuseToRecord(db: Database.Database, refusedId: string): void {
  db.exec(`
    CREATE TEMP TABLE refused_mutations (
      mutation_id TEXT NOT NULL PRIMARY KEY
    ) STRICT;
    CREATE TEMP TRIGGER refuse_to_record
    BEFORE INSERT ON processed_mutations
    WHEN NEW.mutation_id IN (SELECT mutation_id FROM refused_mutations)
    BEGIN
      SELECT RAISE(ABORT, '${REFUSAL}');
    END;`);
  db.prepare('INSERT INTO refused_mutations (mutation_id) VALUES (?)').run(
    refusedId,
  );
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

describe('the intents these tests push', () => {
  // The service trusts its input, so the tests give it only what
  // pushRequestSchema could hand it.
  it('are ones the intent schema takes as they are', () => {
    expect(
      PUSHED_INTENTS.map((intent) => groceryIntentSchema.parse(intent)),
    ).toEqual(PUSHED_INTENTS);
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

// What the staples a pull brings look like is the repo's to test. Here: which
// ones, their cursor, and hasMore, for the app that asks for them alone.
describe('pull, given a catalogSince', () => {
  // Every number differs, so a cursor or a since read from the other kind
  // shows.
  it("answers the staples changed after it, oldest change first and then by ID, with the last one's version as their cursor", async () => {
    const { repo, catalogRepo, service } = await openService();
    const milk: Staple = { ...EGGS_STAPLE, id: testId(3), name: 'Milk' };
    const bread: Staple = { ...EGGS_STAPLE, id: testId(2), name: 'Bread' };
    catalogRepo.upsert(EGGS_STAPLE, 2);
    catalogRepo.upsert(milk, 4);
    catalogRepo.upsert(bread, 4);
    repo.upsertItem({ ...NEEDED, id: itemId(1) }, 3);
    repo.upsertItem({ ...NEEDED, id: itemId(2) }, 7);

    expect(service.pull(3, 2)).toEqual({
      items: [{ ...NEEDED, id: itemId(2) }],
      cursor: 7,
      hasMore: false,
      catalog: { staples: [bread, milk], cursor: 4 },
    });
  });

  // A device's first ask, once the app that it runs knows of the staples.
  it('answers every staple from 0 to a device that has every item', async () => {
    const { repo, catalogRepo, service } = await openService();
    repo.upsertItem(NEEDED, 5);
    catalogRepo.upsert(EGGS_STAPLE, 1);

    expect(service.pull(5, 0)).toEqual({
      items: [],
      cursor: 5,
      hasMore: false,
      catalog: { staples: [EGGS_STAPLE], cursor: 1 },
    });
  });

  it.each([
    { what: 'at the last change', catalogSince: 3 },
    { what: 'past the last change', catalogSince: 4 },
  ])(
    'answers no staples, itself as their cursor and no more, $what',
    async ({ catalogSince }) => {
      const { repo, catalogRepo, service } = await openService();
      repo.upsertItem(NEEDED, 1);
      catalogRepo.upsert(EGGS_STAPLE, 3);

      expect(service.pull(1, catalogSince)).toEqual({
        items: [],
        cursor: 1,
        hasMore: false,
        catalog: { staples: [], cursor: catalogSince },
      });
    },
  );

  // An app from before the catalog can't read a staple, so it would pull for
  // ever for one that waits.
  it('answers no catalog without one, and no more though a staple waits', async () => {
    const { repo, catalogRepo, service } = await openService();
    repo.upsertItem(NEEDED, 1);
    catalogRepo.upsert(EGGS_STAPLE, 3);

    expect(service.pull(0)).toStrictEqual({
      items: [{ ...NEEDED, storeId: undefined }],
      cursor: 1,
      hasMore: false,
      shoppingSession: undefined,
    });
  });

  // A hasMore read from one kind alone passes one of the two.
  it.each([
    {
      items: 501,
      staples: 1,
      pages: [
        { items: 500, staples: 1, hasMore: true },
        { items: 1, staples: 0, hasMore: false },
      ],
    },
    {
      items: 1,
      staples: 501,
      pages: [
        { items: 1, staples: 500, hasMore: true },
        { items: 0, staples: 1, hasMore: false },
      ],
    },
  ])(
    'has more while either kind has, so two pulls bring both: items $items, staples $staples',
    async ({ items, staples, pages }) => {
      const { db, repo, catalogRepo, service } = await openService();
      storeItems(db, repo, items, 1);
      storeStaples(db, catalogRepo, staples);

      const first = service.pull(0, 0);
      const second = service.pull(first.cursor, first.catalog?.cursor);

      expect(
        [first, second].map((page) => ({
          items: page.items.length,
          staples: page.catalog?.staples.length,
          hasMore: page.hasMore,
        })),
      ).toEqual(pages);
    },
  );
});

// What the stores a pull brings look like is the repo's to test. Here: which
// ones, their cursor, and that they leave the rest of the answer alone.
describe('pull, given a storesSince', () => {
  // As every app from now on asks. Every number differs, so a cursor or a
  // since read from another kind shows, and so does a kind left out because
  // another was asked for.
  it("answers all three kinds, each from its own version with its own last one's version as its cursor, a removed store too", async () => {
    const { repo, catalogRepo, storesRepo, service } = await openService();
    const milk: Staple = { ...EGGS_STAPLE, id: testId(2), name: 'Milk' };
    const farmStand = { ...MARKET, id: storeId(3), name: 'Farm Stand' };
    const removed = { ...MARKET, id: storeId(2), isDeleted: true };
    const oldMarket = { ...MARKET, id: storeId(4), name: 'Old Market' };
    repo.upsertItem({ ...NEEDED, id: itemId(1) }, 3);
    repo.upsertItem({ ...NEEDED, id: itemId(2) }, 7);
    catalogRepo.upsert(EGGS_STAPLE, 2);
    catalogRepo.upsert(milk, 4);
    storesRepo.upsert(MARKET, 5);
    storesRepo.upsert(farmStand, 6);
    storesRepo.upsert(removed, 6);
    storesRepo.upsert(oldMarket, 8);

    expect(service.pull(3, 2, 5)).toEqual({
      items: [{ ...NEEDED, id: itemId(2) }],
      cursor: 7,
      hasMore: false,
      catalog: { staples: [milk], cursor: 4 },
      stores: { stores: [removed, farmStand, oldMarket], cursor: 8 },
    });
  });

  // A device's first ask, once the app that it runs knows of the stores.
  it('answers every store from 0 to a device that has all the rest', async () => {
    const { repo, catalogRepo, storesRepo, service } = await openService();
    repo.upsertItem(NEEDED, 5);
    catalogRepo.upsert(EGGS_STAPLE, 4);
    storesRepo.upsert(MARKET, 1);

    expect(service.pull(5, 4, 0)).toEqual({
      items: [],
      cursor: 5,
      hasMore: false,
      catalog: { staples: [], cursor: 4 },
      stores: { stores: [MARKET], cursor: 1 },
    });
  });

  it.each([
    { what: 'at the last change', storesSince: 3 },
    { what: 'past the last change', storesSince: 4 },
  ])(
    'answers no stores, and itself as their cursor, $what',
    async ({ storesSince }) => {
      const { repo, storesRepo, service } = await openService();
      repo.upsertItem(NEEDED, 1);
      storesRepo.upsert(MARKET, 3);

      expect(service.pull(1, 0, storesSince)).toEqual({
        items: [],
        cursor: 1,
        hasMore: false,
        catalog: { staples: [], cursor: 0 },
        stores: { stores: [], cursor: storesSince },
      });
    },
  );

  // An app from before the stores can't read one, so it gets the answer that
  // it always got, and no hasMore for one that waits.
  it.each([
    { what: 'the items alone', catalogSince: undefined, rest: {} },
    {
      what: 'the items and the staples',
      catalogSince: 0,
      rest: { catalog: { staples: [EGGS_STAPLE], cursor: 2 } },
    },
  ])(
    'answers no stores without one, and no more though a store waits, to a pull of $what',
    async ({ catalogSince, rest }) => {
      const { repo, catalogRepo, storesRepo, service } = await openService();
      repo.upsertItem(NEEDED, 1);
      catalogRepo.upsert(EGGS_STAPLE, 2);
      storesRepo.upsert(MARKET, 3);

      expect(service.pull(0, catalogSince)).toStrictEqual({
        items: [{ ...NEEDED, storeId: undefined }],
        cursor: 1,
        hasMore: false,
        ...rest,
        shoppingSession: undefined,
      });
    },
  );

  it('answers the stores, and no catalog, to a pull that asks for them and not for the staples', async () => {
    const { repo, catalogRepo, storesRepo, service } = await openService();
    repo.upsertItem(NEEDED, 1);
    catalogRepo.upsert(EGGS_STAPLE, 2);
    storesRepo.upsert(MARKET, 3);

    expect(service.pull(0, undefined, 0)).toStrictEqual({
      items: [{ ...NEEDED, storeId: undefined }],
      cursor: 1,
      hasMore: false,
      stores: { stores: [MARKET], cursor: 3 },
      shoppingSession: undefined,
    });
  });

  // No hasMore speaks for them, so nothing would ask for a store that a limit
  // had left out.
  it('answers every store at once, past the size of a page too', async () => {
    const { db, storesRepo, service } = await openService();
    storeStores(db, storesRepo, 501);

    const page = service.pull(0, 0, 0);

    expect({
      stores: page.stores?.stores.length,
      cursor: page.stores?.cursor,
      hasMore: page.hasMore,
    }).toEqual({ stores: 501, cursor: 501, hasMore: false });
  });

  // The stores all come with the first answer, however much of the rest waits.
  it('has more for a pull that asks for all three while the staples have', async () => {
    const { db, catalogRepo, storesRepo, service } = await openService();
    storeStaples(db, catalogRepo, 501);
    storesRepo.upsert(MARKET, 502);

    const first = service.pull(0, 0, 0);
    const second = service.pull(0, first.catalog?.cursor, first.stores?.cursor);

    expect(
      [first, second].map((page) => ({
        staples: page.catalog?.staples.length,
        stores: page.stores?.stores.length,
        hasMore: page.hasMore,
      })),
    ).toEqual([
      { staples: 500, stores: 1, hasMore: true },
      { staples: 1, stores: 0, hasMore: false },
    ]);
  });
});

// Which session is on is the shopping feature's to say. Here: that every pull
// asks, whatever else it asks for, and carries what it's told.
describe('pull, while one of us is shopping', () => {
  it.each([
    {
      what: 'the items alone',
      catalogSince: undefined,
      storesSince: undefined,
    },
    {
      what: 'the items and the staples',
      catalogSince: 0,
      storesSince: undefined,
    },
    {
      what: 'the items and the stores',
      catalogSince: undefined,
      storesSince: 0,
    },
    { what: 'all three', catalogSince: 0, storesSince: 0 },
  ])(
    'answers the session to a pull of $what',
    async ({ catalogSince, storesSince }) => {
      const { service } = await openService(() => SESSION);

      const page = service.pull(0, catalogSince, storesSince);

      expect(page.shoppingSession).toEqual(SESSION);
    },
  );

  // A pull without a session says that nobody is shopping, so a page in the
  // middle of a long list has it too.
  it('answers the session with a page that has more behind it', async () => {
    const { db, repo, service } = await openService(() => SESSION);
    storeItems(db, repo, PULL_PAGE_SIZE + 1, 1);

    const { hasMore, shoppingSession } = service.pull(0);

    expect({ hasMore, shoppingSession }).toEqual({
      hasMore: true,
      shoppingSession: SESSION,
    });
  });

  // It runs out by the clock, and nothing tells of that.
  it('asks for the session at each pull', async () => {
    const answers = [undefined, SESSION, undefined];
    const { service } = await openService(() => answers.shift());

    const pulls = [service.pull(0), service.pull(0), service.pull(0)];

    expect(pulls.map(({ shoppingSession }) => shoppingSession)).toEqual([
      undefined,
      SESSION,
      undefined,
    ]);
  });
});

describe('push', () => {
  it("applies an AddItem: answers it at the push's version, stores the item it builds at that version, and records it at the clock's instant", async () => {
    const { db, repo, service } = await openService();

    const outcome = service.push([ADD_MILK], ACTOR);

    expect({
      outcome,
      items: storedItems(repo),
      records: records(db),
    }).toEqual({
      outcome: { syncVersion: 1, results: [APPLIED], changes: 1 },
      items: [{ syncVersion: 1, item: MILK }],
      records: [
        {
          mutation_id: ADD_MILK.mutationId,
          status: 'applied',
          reason: null,
          // 2026-11-28T16:10:02.537Z
          processed_at: 1795882202537,
        },
      ],
    });
  });

  it('stores an added item as added by the actor it is given, whatever device the intent names', async () => {
    const { repo, service } = await openService();

    service.push([ADD_MILK], OTHER_ACTOR);

    expect(repo.getItem(ADD_MILK.itemId)).toEqual({
      ...MILK,
      addedBy: OTHER_ACTOR,
    });
  });

  // The service parses nothing it stores; this checks what the reducer and
  // the repo give it.
  it('stores items that the shared schema takes as they are', async () => {
    const { repo, service } = await openService();

    service.push(
      [ADD_MILK, ADD_EGGS, ADD_BREAD, MARK_EGGS, DELETE_BREAD],
      ACTOR,
    );

    const items = storedItems(repo).map(({ item }) => item);
    expect({
      count: items.length,
      parsed: items.map((item) => groceryItemSchema.parse(item)),
    }).toEqual({ count: 3, parsed: items });
  });

  it('stamps the rows a later push changes with its version, and leaves the others at theirs', async () => {
    const { db, repo, service } = await openService();
    service.push([ADD_MILK, ADD_EGGS, ADD_BREAD], ACTOR);

    const { syncVersion } = service.push([MARK_MILK, DELETE_BREAD], ACTOR);

    expect({
      syncVersion,
      items: storedItems(repo),
      syncState: syncStateVersion(db),
    }).toEqual({
      syncVersion: 2,
      items: [
        { syncVersion: 1, item: EGGS },
        { syncVersion: 2, item: MILK_CHECKED_OFF },
        { syncVersion: 2, item: BREAD_DELETED },
      ],
      syncState: 2,
    });
  });

  it("applies each mutation of a batch on what the one before it left, and stores the item once, at the push's version", async () => {
    const { repo, service } = await openService();

    const outcome = service.push(
      [ADD_EGGS, MARK_EGGS, SET_EGGS_QUANTITY],
      ACTOR,
    );

    expect({ outcome, items: storedItems(repo) }).toEqual({
      outcome: {
        syncVersion: 1,
        results: [APPLIED, APPLIED, APPLIED],
        changes: 3,
      },
      items: [
        {
          syncVersion: 1,
          item: {
            ...EGGS_CHECKED_OFF,
            quantity: SET_EGGS_QUANTITY.quantity,
            updatedAt: SET_EGGS_QUANTITY.occurredAt,
          },
        },
      ],
    });
  });

  it('rejects a MarkPurchased that comes before its AddItem as item-not-found, and applies the AddItem', async () => {
    const { repo, service } = await openService();

    const outcome = service.push([MARK_EGGS, ADD_EGGS], ACTOR);

    expect({ outcome, items: storedItems(repo) }).toEqual({
      outcome: {
        syncVersion: 1,
        results: [{ status: 'rejected', reason: 'item-not-found' }, APPLIED],
        changes: 1,
      },
      items: [{ syncVersion: 1, item: EGGS }],
    });
  });

  it('changes only the item a mutation names', async () => {
    const { repo, service } = await openService();
    service.push([ADD_MILK, ADD_EGGS], ACTOR);

    service.push([MARK_EGGS], ACTOR);

    expect(storedItems(repo)).toEqual([
      { syncVersion: 1, item: MILK },
      { syncVersion: 2, item: EGGS_CHECKED_OFF },
    ]);
  });

  // Each refusal comes after ADD_MILK, ADD_EGGS, ADD_BREAD and DELETE_BREAD,
  // with MARK_EGGS after it in the same batch.
  it.each([
    { reason: 'item-not-found', refused: MARK_UNKNOWN },
    { reason: 'item-deleted', refused: MARK_BREAD },
    { reason: 'item-exists', refused: ADD_MILK_AGAIN },
  ])(
    'answers and records $reason, applies the mutation after it, and changes no other row',
    async ({ reason, refused }) => {
      const { db, repo, service } = await openService();
      service.push([ADD_MILK, ADD_EGGS, ADD_BREAD, DELETE_BREAD], ACTOR);

      const outcome = service.push([refused, MARK_EGGS], ACTOR);

      expect({
        outcome,
        records: records(db),
        items: storedItems(repo),
      }).toEqual({
        outcome: {
          syncVersion: 2,
          results: [{ status: 'rejected', reason }, APPLIED],
          changes: 1,
        },
        // By mutation ID, which puts MARK_EGGS before DELETE_BREAD.
        records: [
          appliedRecord(ADD_MILK.mutationId),
          appliedRecord(ADD_EGGS.mutationId),
          appliedRecord(ADD_BREAD.mutationId),
          appliedRecord(MARK_EGGS.mutationId),
          appliedRecord(DELETE_BREAD.mutationId),
          rejectedRecord(refused.mutationId, reason),
        ],
        items: [
          { syncVersion: 1, item: MILK },
          { syncVersion: 1, item: BREAD_DELETED },
          { syncVersion: 2, item: EGGS_CHECKED_OFF },
        ],
      });
    },
  );

  // Each is sent under a new mutation ID, later than anything the item
  // records.
  it.each([
    {
      what: 'a second check-off',
      earlier: [ADD_EGGS, MARK_EGGS],
      repeat: MARK_EGGS_AGAIN,
    },
    {
      what: 'a quantity the item has',
      earlier: [ADD_EGGS],
      repeat: SET_EGGS_QUANTITY_UNCHANGED,
    },
    {
      what: 'a second delete',
      earlier: [ADD_MILK, DELETE_MILK],
      repeat: DELETE_MILK_AGAIN,
    },
  ])(
    'applies $what as no change: recorded as applied, with the item and its version as they were',
    async ({ earlier, repeat }) => {
      const { db, repo, service } = await openService();
      service.push(earlier, ACTOR);
      const items = storedItems(repo);

      const outcome = service.push([repeat], ACTOR);

      expect({
        outcome,
        items: storedItems(repo),
        records: records(db),
      }).toEqual({
        outcome: { syncVersion: 2, results: [APPLIED], changes: 0 },
        items,
        records: [...earlier, repeat].map(({ mutationId: id }) =>
          appliedRecord(id),
        ),
      });
    },
  );

  // Two taps can carry the same millisecond, so a change is never told by
  // its time. Each case changes another field, so a comparison of updatedAt
  // and any one field still shows.
  it.each([
    {
      what: 'a check-off',
      change: MARK_EGGS_AS_ADDED,
      item: { ...EGGS, status: 'purchased', purchasedAt: ADD_EGGS.occurredAt },
    },
    {
      what: 'a new quantity',
      change: SET_EGGS_QUANTITY_AS_ADDED,
      item: { ...EGGS, quantity: SET_EGGS_QUANTITY_AS_ADDED.quantity },
    },
    {
      what: 'new notes',
      change: EDIT_EGGS_NOTES_AS_ADDED,
      item: { ...EGGS, notes: EDIT_EGGS_NOTES_AS_ADDED.notes },
    },
    {
      what: 'a delete',
      change: DELETE_EGGS_AS_ADDED,
      item: { ...EGGS, isDeleted: true },
    },
    {
      what: 'a new name',
      change: RENAME_EGGS_AS_ADDED,
      item: { ...EGGS, name: RENAME_EGGS_AS_ADDED.name },
    },
    {
      what: 'a new category',
      change: MOVE_EGGS_AS_ADDED,
      item: { ...EGGS, category: MOVE_EGGS_AS_ADDED.category },
    },
    {
      what: 'a store',
      change: SET_EGGS_STORE_AS_ADDED,
      item: { ...EGGS, storeId: SET_EGGS_STORE_AS_ADDED.storeId },
    },
  ])(
    "stores $what made at the very instant of the item's last change",
    async ({ change, item }) => {
      const { repo, service } = await openService();
      service.push([ADD_EGGS], ACTOR);

      const outcome = service.push([change], ACTOR);

      expect({ changes: outcome.changes, items: storedItems(repo) }).toEqual({
        changes: 1,
        items: [{ syncVersion: 2, item }],
      });
    },
  );

  it('rejects an unreadable entry as invalid-mutation in its place, records only the others, and applies them', async () => {
    const { db, repo, service } = await openService();

    const outcome = service.push([ADD_MILK, null, ADD_EGGS], ACTOR);

    expect({
      outcome,
      items: storedItems(repo),
      records: records(db),
    }).toEqual({
      outcome: {
        syncVersion: 1,
        results: [APPLIED, INVALID, APPLIED],
        changes: 2,
      },
      items: [
        { syncVersion: 1, item: MILK },
        { syncVersion: 1, item: EGGS },
      ],
      records: [
        appliedRecord(ADD_MILK.mutationId),
        appliedRecord(ADD_EGGS.mutationId),
      ],
    });
  });

  it('answers a batch of nothing but unreadable entries with rejections, stores and records nothing, and still takes a version', async () => {
    const { db, repo, service } = await openService();

    const outcome = service.push([null, null], ACTOR);

    expect({
      outcome,
      items: storedItems(repo),
      records: records(db),
    }).toEqual({
      outcome: { syncVersion: 1, results: [INVALID, INVALID], changes: 0 },
      items: [],
      records: [],
    });
  });

  it("keeps a deleted item as a tombstone at the push's version, with every other field as it was", async () => {
    const { repo, service } = await openService();
    service.push([ADD_EGGS, MARK_EGGS], ACTOR);

    service.push([DELETE_EGGS], ACTOR);

    expect(storedItems(repo)).toEqual([
      {
        syncVersion: 2,
        item: {
          ...EGGS_CHECKED_OFF,
          isDeleted: true,
          updatedAt: DELETE_EGGS.occurredAt,
        },
      },
    ]);
  });

  // After a rollback, this image checks off rows that a newer one wrote.
  it("checks off an item that only a newer image's schema takes, and keeps its values", async () => {
    const { db, repo, service } = await openService();
    repo.upsertItem(FROM_A_NEWER_IMAGE, 1);
    setSyncStateVersion(db, 1);

    service.push([MARK_FROM_A_NEWER_IMAGE], ACTOR);

    expect(storedItems(repo)).toEqual([
      {
        syncVersion: 2,
        item: {
          ...FROM_A_NEWER_IMAGE,
          status: 'purchased',
          purchasedAt: MARK_FROM_A_NEWER_IMAGE.occurredAt,
          updatedAt: MARK_FROM_A_NEWER_IMAGE.occurredAt,
        },
      },
    ]);
  });

  it('reads the clock once, before the transaction, and records the whole batch at that instant', async () => {
    const db = await openMigratedDatabase();
    const repo = createGroceryRepo(db);
    // Whether a transaction was open at each reading. Each reading is a
    // millisecond after the one before.
    const readings: boolean[] = [];
    const clock = (): Temporal.Instant => {
      readings.push(db.inTransaction);
      return Temporal.Instant.fromEpochMilliseconds(
        PUSHED_AT_MS + readings.length - 1,
      );
    };
    const service = createGroceryService({
      db,
      repo,
      catalogRepo: createCatalogRepo(db),
      storesRepo: createStoresRepo(db),
      clock,
      newId: countIds(),
      currentSession: () => undefined,
      renewSession: () => undefined,
      onChanged: () => undefined,
    });

    service.push([ADD_MILK, ADD_EGGS, MARK_EGGS], ACTOR);

    expect({ readings, records: records(db) }).toEqual({
      readings: [false],
      records: [
        appliedRecord(ADD_MILK.mutationId),
        appliedRecord(ADD_EGGS.mutationId),
        appliedRecord(MARK_EGGS.mutationId),
      ],
    });
  });
});

// What the catalog makes of a change is catalog.test.ts's to test. Here: that
// the push tells it of each change, as it was and as it is, in its own
// transaction, and of nothing else.
describe('push, counting what we buy', () => {
  it('counts each check-off of a push at the version of its item, as one change', async () => {
    const { repo, catalogRepo, service, notices } = await openService();
    service.push([ADD_MILK, ADD_EGGS], ACTOR);

    const outcome = service.push([MARK_EGGS, MARK_MILK], ACTOR);

    expect({
      outcome,
      items: storedItems(repo),
      staples: storedStaples(catalogRepo),
      notices: notices.length,
    }).toEqual({
      outcome: { syncVersion: 2, results: [APPLIED, APPLIED], changes: 2 },
      items: [
        { syncVersion: 2, item: MILK_CHECKED_OFF },
        { syncVersion: 2, item: EGGS_CHECKED_OFF },
      ],
      staples: [
        { syncVersion: 2, staple: EGGS_STAPLE },
        {
          syncVersion: 2,
          staple: { ...EGGS_STAPLE, id: testId(2), name: 'Milk' },
        },
      ],
      notices: 2,
    });
  });

  it('takes the purchase along when a bought item is renamed', async () => {
    const { catalogRepo, service } = await openService();
    service.push([ADD_EGGS, MARK_EGGS], ACTOR);

    service.push([RENAME_EGGS_AS_ADDED], ACTOR);

    expect(storedStaples(catalogRepo)).toEqual([
      {
        syncVersion: 2,
        staple: { ...EGGS_STAPLE, purchaseCount: 0, lastPurchasedAt: null },
      },
      {
        syncVersion: 2,
        staple: {
          ...EGGS_STAPLE,
          id: testId(2),
          name: RENAME_EGGS_AS_ADDED.name,
        },
      },
    ]);
  });

  it('moves the staple when a bought item moves to another category', async () => {
    const { catalogRepo, service } = await openService();
    service.push([ADD_EGGS, MARK_EGGS], ACTOR);

    service.push([MOVE_EGGS_AS_ADDED], ACTOR);

    expect(storedStaples(catalogRepo)).toEqual([
      {
        syncVersion: 2,
        staple: { ...EGGS_STAPLE, category: MOVE_EGGS_AS_ADDED.category },
      },
    ]);
  });

  it("counts a check-off from a clock that runs ahead at the push's own instant, and leaves the item its time", async () => {
    const { repo, catalogRepo, service } = await openService();

    service.push([ADD_EGGS, MARK_EGGS_TOMORROW], ACTOR);

    expect({
      item: repo.getItem(ADD_EGGS.itemId)?.purchasedAt,
      staples: storedStaples(catalogRepo),
    }).toEqual({
      item: '2026-11-29T16:08:41.530Z',
      staples: [
        {
          syncVersion: 1,
          // PUSHED_AT, as the item schema spells it.
          staple: {
            ...EGGS_STAPLE,
            lastPurchasedAt: '2026-11-28T16:10:02.537Z',
          },
        },
      ],
    });
  });

  // The staple was last bought a week before the eggs, because the 12 hours
  // would hide a purchase that's counted twice.
  it.each([
    { what: 'a replay', earlier: [ADD_EGGS, MARK_EGGS], batch: [MARK_EGGS] },
    {
      what: 'a second check-off',
      earlier: [ADD_EGGS, MARK_EGGS],
      batch: [MARK_EGGS_AGAIN],
    },
    {
      what: 'a rejected check-off',
      earlier: [ADD_EGGS, DELETE_EGGS],
      batch: [MARK_EGGS],
    },
    { what: 'an added item', earlier: [ADD_MILK], batch: [ADD_EGGS] },
    {
      what: "a bought item's store",
      earlier: [ADD_EGGS, MARK_EGGS],
      batch: [BUY_EGGS_AT_MARKET],
    },
  ])('leaves the catalog as it was for $what', async ({ earlier, batch }) => {
    const { catalogRepo, service } = await openService();
    service.push(earlier, ACTOR);
    const staple: Staple = {
      ...EGGS_STAPLE,
      name: 'EGGS',
      purchaseCount: 4,
      lastPurchasedAt: '2026-11-21T10:00:00.000Z',
    };
    catalogRepo.upsert(staple, 1);

    service.push(batch, ACTOR);

    expect(storedStaples(catalogRepo)).toEqual([{ syncVersion: 1, staple }]);
  });

  it('rolls the whole push back when SQLite refuses the staple', async () => {
    const { db, service, notices } = await openService();
    service.push([ADD_MILK], ACTOR);
    db.exec(`
      CREATE TEMP TRIGGER refuse_staple BEFORE INSERT ON catalog_items
      BEGIN
        SELECT RAISE(ABORT, '${REFUSAL}');
      END;`);
    const before = groceryTables(db);

    expect(() => service.push([ADD_EGGS, MARK_MILK], ACTOR)).toThrow(REFUSAL);
    expect({ tables: groceryTables(db), notices: notices.length }).toEqual({
      tables: before,
      notices: 1,
    });
  });
});

// What an intent makes of its staple is staples.test.ts's to test, and when
// it's stored is catalog.test.ts's. Here: that the push hands the catalog each
// intent for a staple, and records, counts and tells it as it does an item's.
describe('push, for a staple', () => {
  it('applies a pin, a ranking and a hiding in order, each on what the one before it left, and tells the devices once, with the item as it was', async () => {
    const { db, repo, catalogRepo, service, notices } = await openService();
    service.push([ADD_EGGS, MARK_EGGS], ACTOR);

    const outcome = service.push([PIN_EGGS, RANK_EGGS, HIDE_EGGS], ACTOR);

    expect({
      outcome,
      items: storedItems(repo),
      staples: storedStaples(catalogRepo),
      records: records(db),
      notices,
    }).toEqual({
      outcome: {
        syncVersion: 2,
        results: [APPLIED, APPLIED, APPLIED],
        changes: 3,
      },
      items: [{ syncVersion: 1, item: EGGS_CHECKED_OFF }],
      staples: [
        { syncVersion: 2, staple: { ...EGGS_STAPLE, placement: 'hidden' } },
      ],
      records: [ADD_EGGS, MARK_EGGS, PIN_EGGS, RANK_EGGS, HIDE_EGGS].map(
        ({ mutationId: id }) => appliedRecord(id),
      ),
      notices: [
        { syncVersion: 1, inTransaction: false },
        { syncVersion: 2, inTransaction: false },
      ],
    });
  });

  it('applies a pin on a pinned staple as no change: recorded as applied, with the staple at its version and nobody told', async () => {
    const { db, catalogRepo, service, notices } = await openService();
    service.push([ADD_EGGS, MARK_EGGS, PIN_EGGS], ACTOR);

    const outcome = service.push([PIN_EGGS_AGAIN], ACTOR);

    expect({
      outcome,
      staples: storedStaples(catalogRepo),
      lastRecord: records(db).at(-1),
      notices,
    }).toEqual({
      outcome: { syncVersion: 2, results: [APPLIED], changes: 0 },
      staples: [
        { syncVersion: 1, staple: { ...EGGS_STAPLE, placement: 'pinned' } },
      ],
      lastRecord: appliedRecord(PIN_EGGS_AGAIN.mutationId),
      notices: [{ syncVersion: 1, inTransaction: false }],
    });
  });

  // Its first answer may never have arrived (SYNC-9).
  it('records an intent for no staple as staple-not-found, and answers a retry with it again, though the staple is there by then', async () => {
    const { db, catalogRepo, service } = await openService();
    const first = service.push([PIN_EGGS], ACTOR);
    service.push([ADD_EGGS, MARK_EGGS], ACTOR);

    const retry = service.push([PIN_EGGS], ACTOR);

    const refused = { status: 'rejected', reason: 'staple-not-found' };
    expect({
      first,
      retry,
      staples: storedStaples(catalogRepo),
      records: records(db),
    }).toEqual({
      first: { syncVersion: 1, results: [refused], changes: 0 },
      retry: { syncVersion: 3, results: [refused], changes: 0 },
      staples: [{ syncVersion: 2, staple: EGGS_STAPLE }],
      records: [
        appliedRecord(ADD_EGGS.mutationId),
        appliedRecord(MARK_EGGS.mutationId),
        rejectedRecord(PIN_EGGS.mutationId, 'staple-not-found'),
      ],
    });
  });

  it("changes the staple alone for a staple's intent, and the item alone for an item's, when the two share an ID", async () => {
    const { repo, catalogRepo, service } = await openService();
    service.push([ADD_EGGS], ACTOR);
    const staple: Staple = { ...EGGS_STAPLE, id: ADD_EGGS.itemId };
    catalogRepo.upsert(staple, 1);

    service.push([PIN_BY_THE_ITEMS_ID], ACTOR);
    service.push([SET_EGGS_QUANTITY], ACTOR);

    expect({
      items: storedItems(repo),
      staples: storedStaples(catalogRepo),
    }).toEqual({
      items: [
        {
          syncVersion: 3,
          item: {
            ...EGGS,
            quantity: SET_EGGS_QUANTITY.quantity,
            updatedAt: SET_EGGS_QUANTITY.occurredAt,
          },
        },
      ],
      staples: [{ syncVersion: 2, staple: { ...staple, placement: 'pinned' } }],
    });
  });
});

// What an intent makes of its store is stores.test.ts's to test. Here: that
// the push stores what comes of it, and records, counts and tells it as it
// does an item's.
describe('push, for a store', () => {
  it('adds a store, renames it and puts its aisles in order in one batch, each on what the one before it left, and tells the devices once', async () => {
    const { db, repo, storesRepo, service, notices } = await openService();
    service.push([ADD_EGGS], ACTOR);

    const outcome = service.push(
      [ADD_MARKET, RENAME_MARKET, PUT_MARKET_IN_ORDER],
      ACTOR,
    );

    expect({
      outcome,
      items: storedItems(repo),
      stores: storesRepo.listChangedSince(0),
      records: records(db),
      notices,
    }).toEqual({
      outcome: {
        syncVersion: 2,
        results: [APPLIED, APPLIED, APPLIED],
        changes: 3,
      },
      items: [{ syncVersion: 1, item: EGGS }],
      stores: [
        {
          syncVersion: 2,
          store: {
            id: ADD_MARKET.itemId,
            name: 'Farm Stand',
            aisleOrder: ['dairy', 'produce', 'bakery'],
            isDeleted: false,
          },
        },
      ],
      records: [ADD_EGGS, ADD_MARKET, RENAME_MARKET, PUT_MARKET_IN_ORDER].map(
        ({ mutationId: id }) => appliedRecord(id),
      ),
      notices: [
        { syncVersion: 1, inTransaction: false },
        { syncVersion: 2, inTransaction: false },
      ],
    });
  });

  it('applies the name that a store has as no change: recorded as applied, with the store at its version and nobody told', async () => {
    const { db, storesRepo, service, notices } = await openService();
    service.push([ADD_MARKET, RENAME_MARKET], ACTOR);

    const outcome = service.push([RENAME_MARKET_AGAIN], ACTOR);

    expect({
      outcome,
      stores: storesRepo.listChangedSince(0),
      lastRecord: records(db).at(-1),
      notices,
    }).toEqual({
      outcome: { syncVersion: 2, results: [APPLIED], changes: 0 },
      stores: [{ syncVersion: 1, store: { ...MARKET, name: 'Farm Stand' } }],
      lastRecord: appliedRecord(RENAME_MARKET_AGAIN.mutationId),
      notices: [{ syncVersion: 1, inTransaction: false }],
    });
  });

  it("keeps a removed store as a tombstone at the push's version, with its name and its order", async () => {
    const { storesRepo, service } = await openService();
    service.push([ADD_MARKET], ACTOR);

    service.push([DELETE_MARKET], ACTOR);

    expect(storesRepo.listChangedSince(0)).toEqual([
      { syncVersion: 2, store: { ...MARKET, isDeleted: true } },
    ]);
  });

  it.each([
    { reason: 'store-not-found', earlier: [], refused: RENAME_MARKET_AGAIN },
    {
      reason: 'store-deleted',
      earlier: [ADD_MARKET, DELETE_MARKET],
      refused: RENAME_MARKET_AGAIN,
    },
    {
      reason: 'store-exists',
      earlier: [ADD_MARKET],
      refused: ADD_MARKET_AGAIN,
    },
  ])(
    'answers and records $reason, changes no store and tells nobody',
    async ({ reason, earlier, refused }) => {
      const { db, storesRepo, service, notices } = await openService();
      service.push([ADD_MILK, ...earlier], ACTOR);
      const stores = storesRepo.listChangedSince(0);

      const outcome = service.push([refused], ACTOR);

      expect({
        outcome,
        stores: storesRepo.listChangedSince(0),
        records: records(db),
        notices: notices.length,
      }).toEqual({
        outcome: {
          syncVersion: 2,
          results: [{ status: 'rejected', reason }],
          changes: 0,
        },
        stores,
        records: [
          ...[ADD_MILK, ...earlier].map(({ mutationId: id }) =>
            appliedRecord(id),
          ),
          rejectedRecord(refused.mutationId, reason),
        ],
        notices: 1,
      });
    },
  );

  // A push whose answer was lost goes out again with the same mutation IDs
  // (SYNC-4). Looked at afresh, the rename would go through now that the store
  // is there, and the AddStore would be store-exists.
  it('answers a retry of its changes as before, the refused one with its reason, and changes no store', async () => {
    const { db, storesRepo, service, notices } = await openService();
    const batch = [RENAME_MARKET, ADD_MARKET, PUT_MARKET_IN_ORDER];
    service.push(batch, ACTOR);
    const before = {
      stores: storesRepo.listChangedSince(0),
      records: records(db),
    };

    const retry = service.push(batch, ACTOR);

    expect({
      retry,
      stores: storesRepo.listChangedSince(0),
      records: records(db),
      notices: notices.length,
    }).toEqual({
      retry: {
        syncVersion: 2,
        results: [
          { status: 'rejected', reason: 'store-not-found' },
          DUPLICATE,
          DUPLICATE,
        ],
        changes: 0,
      },
      ...before,
      notices: 1,
    });
  });

  // Its AddStore may have been refused, or still wait on another phone, and
  // someone may have removed the store meanwhile. A refusal here would hide the
  // item from the list for that.
  it.each([
    { what: "that the server doesn't have", earlier: [] },
    { what: 'that was removed', earlier: [ADD_MARKET, DELETE_MARKET] },
  ])('takes an item for a store $what', async ({ earlier }) => {
    const { repo, storesRepo, service } = await openService();
    service.push([ADD_EGGS, ...earlier], ACTOR);
    const stores = storesRepo.listChangedSince(0);

    const outcome = service.push(
      [ADD_BREAD_AT_MARKET, BUY_EGGS_AT_MARKET],
      ACTOR,
    );

    expect({
      outcome,
      items: storedItems(repo),
      stores: storesRepo.listChangedSince(0),
    }).toEqual({
      outcome: { syncVersion: 2, results: [APPLIED, APPLIED], changes: 2 },
      items: [
        {
          syncVersion: 2,
          item: {
            ...EGGS,
            storeId: storeId(1),
            updatedAt: BUY_EGGS_AT_MARKET.occurredAt,
          },
        },
        { syncVersion: 2, item: { ...BREAD, storeId: storeId(1) } },
      ],
      stores,
    });
  });

  it("leaves a removed store's items as they are", async () => {
    const { repo, service } = await openService();
    service.push([ADD_MARKET, ADD_BREAD_AT_MARKET], ACTOR);

    service.push([DELETE_MARKET], ACTOR);

    expect(storedItems(repo)).toEqual([
      { syncVersion: 1, item: { ...BREAD, storeId: storeId(1) } },
    ]);
  });

  it("finds no item for an item's intent with a store's ID, and leaves the store alone", async () => {
    const { storesRepo, service } = await openService();
    service.push([ADD_MARKET], ACTOR);

    const outcome = service.push([MARK_BY_THE_STORES_ID], ACTOR);

    expect({
      results: outcome.results,
      stores: storesRepo.listChangedSince(0),
    }).toEqual({
      results: [{ status: 'rejected', reason: 'item-not-found' }],
      stores: [{ syncVersion: 1, store: MARKET }],
    });
  });

  // No check of a store's ID against the items' stands in the way, so the
  // intent's name alone says which of the two it's for.
  it("changes the store alone for a store's intent, and the item alone for an item's, when the two share an ID", async () => {
    const { repo, storesRepo, service } = await openService();
    service.push([ADD_EGGS, ADD_STORE_UNDER_THE_ITEMS_ID], ACTOR);

    service.push([RENAME_BY_THE_ITEMS_ID], ACTOR);
    service.push([SET_EGGS_QUANTITY], ACTOR);

    expect({
      items: storedItems(repo),
      stores: storesRepo.listChangedSince(0),
    }).toEqual({
      items: [
        {
          syncVersion: 3,
          item: {
            ...EGGS,
            quantity: SET_EGGS_QUANTITY.quantity,
            updatedAt: SET_EGGS_QUANTITY.occurredAt,
          },
        },
      ],
      stores: [
        {
          syncVersion: 2,
          store: { ...MARKET, id: ADD_EGGS.itemId, name: 'Farm Stand' },
        },
      ],
    });
  });

  it('rolls the whole push back when SQLite refuses the store', async () => {
    const { db, service, notices } = await openService();
    service.push([ADD_MILK], ACTOR);
    db.exec(`
      CREATE TEMP TRIGGER refuse_store BEFORE INSERT ON stores
      BEGIN
        SELECT RAISE(ABORT, '${REFUSAL}');
      END;`);
    const before = groceryTables(db);

    expect(() => service.push([ADD_EGGS, ADD_MARKET], ACTOR)).toThrow(REFUSAL);
    expect({ tables: groceryTables(db), notices: notices.length }).toEqual({
      tables: before,
      notices: 1,
    });
  });
});

describe('push, given a mutation ID it has recorded', () => {
  it('answers a replayed batch with duplicates and changes nothing, though the replay takes a version', async () => {
    const { db, repo, service } = await openService();
    const batch = [ADD_MILK, ADD_EGGS, MARK_EGGS];
    service.push(batch, ACTOR);
    const before = { items: storedItems(repo), records: records(db) };

    const replay = service.push(batch, ACTOR);

    expect({
      replay,
      items: storedItems(repo),
      records: records(db),
    }).toEqual({
      replay: {
        syncVersion: 2,
        results: [DUPLICATE, DUPLICATE, DUPLICATE],
        changes: 0,
      },
      ...before,
    });
  });

  // Its first answer may never have arrived, and the client has to show the
  // refusal (SYNC-9).
  it('answers a replayed rejection with its rejection again', async () => {
    const { service } = await openService();
    service.push([MARK_EGGS], ACTOR);

    const replay = service.push([MARK_EGGS], ACTOR);

    expect(replay).toEqual({
      syncVersion: 2,
      results: [{ status: 'rejected', reason: 'item-not-found' }],
      changes: 0,
    });
  });

  // After a rollback, an older image reads the reasons a newer one recorded.
  it("answers a replayed rejection with the reason it was recorded with, even one this image doesn't know", async () => {
    const { repo, service } = await openService();
    repo.recordMutation(
      MARK_EGGS.mutationId,
      { status: 'rejected', reason: 'reason-from-a-newer-image' },
      PUSHED_AT,
    );

    const replay = service.push([MARK_EGGS], ACTOR);

    expect(replay.results).toEqual([
      { status: 'rejected', reason: 'reason-from-a-newer-image' },
    ]);
  });

  // A client that tries the change again sends a new mutation ID.
  it('keeps a rejected mutation rejected on a retry, even when it would apply now', async () => {
    const { repo, service } = await openService();
    service.push([MARK_EGGS], ACTOR);
    service.push([ADD_EGGS], ACTOR);

    const replay = service.push([MARK_EGGS], ACTOR);

    expect({ replay, items: storedItems(repo) }).toEqual({
      replay: {
        syncVersion: 3,
        results: [{ status: 'rejected', reason: 'item-not-found' }],
        changes: 0,
      },
      items: [{ syncVersion: 2, item: EGGS }],
    });
  });

  // The mutation ID alone decides what's a retry.
  it('answers a known mutation ID as a duplicate and changes nothing, even when it carries another change from another actor', async () => {
    const { db, repo, service } = await openService();
    service.push([ADD_MILK], ACTOR);
    const before = { items: storedItems(repo), records: records(db) };

    const outcome = service.push([DELETE_MILK_UNDER_ADD_MILKS_ID], OTHER_ACTOR);

    expect({
      outcome,
      items: storedItems(repo),
      records: records(db),
    }).toEqual({
      outcome: { syncVersion: 2, results: [DUPLICATE], changes: 0 },
      ...before,
    });
  });

  it('applies a mutation ID that comes twice in one batch once: applied, then duplicate, with one record', async () => {
    const { db, service } = await openService();

    const outcome = service.push([ADD_MILK, ADD_MILK], ACTOR);

    expect({ results: outcome.results, records: records(db) }).toEqual({
      results: [APPLIED, DUPLICATE],
      records: [appliedRecord(ADD_MILK.mutationId)],
    });
  });
});

// In the batch of four, SQLite refuses to record the third mutation.
describe('push, when SQLite refuses a write part-way', () => {
  const batch = [ADD_EGGS, MARK_MILK, SET_EGGS_QUANTITY, ADD_BREAD];

  it('throws that error, and leaves every table as it was before the batch, its version included', async () => {
    const { db, service } = await openService();
    service.push([ADD_MILK], ACTOR);
    refuseToRecord(db, SET_EGGS_QUANTITY.mutationId);
    const before = groceryTables(db);

    expect(() => service.push(batch, ACTOR)).toThrow(REFUSAL);
    expect({
      tables: groceryTables(db),
      inTransaction: db.inTransaction,
    }).toEqual({ tables: before, inTransaction: false });
  });

  // Most pushes carry one mutation, so a batch of one needs the transaction
  // as much as a batch of four.
  it('throws that error for a batch of one, and leaves every table as it was before it, its version included', async () => {
    const { db, service } = await openService();
    service.push([ADD_MILK], ACTOR);
    refuseToRecord(db, ADD_BREAD.mutationId);
    const before = groceryTables(db);

    expect(() => service.push([ADD_BREAD], ACTOR)).toThrow(REFUSAL);
    expect({
      tables: groceryTables(db),
      inTransaction: db.inTransaction,
    }).toEqual({ tables: before, inTransaction: false });
  });

  it('applies the same batch on a retry once SQLite takes it, at the version the failed attempt would have had', async () => {
    const { db, repo, service } = await openService();
    service.push([ADD_MILK], ACTOR);
    refuseToRecord(db, SET_EGGS_QUANTITY.mutationId);
    expect(() => service.push(batch, ACTOR)).toThrow(REFUSAL);
    db.exec('DROP TRIGGER refuse_to_record');

    const retry = service.push(batch, ACTOR);

    expect({ retry, items: storedItems(repo) }).toEqual({
      retry: {
        syncVersion: 2,
        results: [APPLIED, APPLIED, APPLIED, APPLIED],
        changes: 4,
      },
      items: [
        { syncVersion: 2, item: MILK_CHECKED_OFF },
        {
          syncVersion: 2,
          item: {
            ...EGGS,
            quantity: SET_EGGS_QUANTITY.quantity,
            updatedAt: SET_EGGS_QUANTITY.occurredAt,
          },
        },
        { syncVersion: 2, item: BREAD },
      ],
    });
  });
});

// The service, not the route, tells the devices: "after a commit that
// changed rows" is a rule about the transaction (ARCH-5).
describe('push, telling onChanged', () => {
  // The earlier push takes version 1 and changes nothing, so the version told
  // differs from the first one and from the count of changes.
  it('tells it once, with no transaction open, for a batch of three changes, at the version their rows carry', async () => {
    const { repo, service, notices } = await openService();
    service.push([MARK_UNKNOWN], ACTOR);

    service.push([ADD_MILK, ADD_EGGS, MARK_EGGS], ACTOR);

    expect({
      notices,
      versions: storedItems(repo).map(({ syncVersion }) => syncVersion),
    }).toEqual({
      notices: [{ syncVersion: 2, inTransaction: false }],
      versions: [2, 2],
    });
  });

  it('tells it once for a change that comes with a replay, a rejection and an unreadable entry', async () => {
    const { service, notices } = await openService();
    service.push([ADD_MILK], ACTOR);

    service.push([ADD_MILK, MARK_UNKNOWN, null, ADD_EGGS], ACTOR);

    expect(notices).toEqual([
      { syncVersion: 1, inTransaction: false },
      { syncVersion: 2, inTransaction: false },
    ]);
  });

  // Each takes a version and leaves nothing to pull (SYNC-7). The earlier
  // push changes an item, so it's told, at version 1.
  it.each([
    {
      what: 'a replayed batch',
      earlier: [ADD_MILK, ADD_EGGS],
      batch: [ADD_MILK, ADD_EGGS],
    },
    { what: 'a rejected mutation', earlier: [ADD_MILK], batch: [MARK_UNKNOWN] },
    { what: 'an unreadable entry', earlier: [ADD_MILK], batch: [null] },
    {
      what: 'a change the list already shows',
      earlier: [ADD_EGGS, MARK_EGGS],
      batch: [MARK_EGGS_AGAIN],
    },
  ])('tells it nothing for $what', async ({ earlier, batch }) => {
    const { service, notices } = await openService();
    service.push(earlier, ACTOR);

    service.push(batch, ACTOR);

    expect(notices).toEqual([{ syncVersion: 1, inTransaction: false }]);
  });

  it('tells it nothing for a batch that SQLite refuses part-way', async () => {
    const { db, service, notices } = await openService();
    refuseToRecord(db, ADD_EGGS.mutationId);

    expect(() => service.push([ADD_MILK, ADD_EGGS, ADD_BREAD], ACTOR)).toThrow(
      REFUSAL,
    );
    expect(notices).toEqual([]);
  });
});

// Whose push renews a session is the shopping feature's rule. Here: that each
// push tells it once, whatever becomes of its mutations, because a phone that
// sends again what it got no answer to is still out there.
describe('push, telling renewSession', () => {
  it.each([
    {
      what: 'a batch of two devices',
      earlier: [],
      batch: [ADD_MILK, ADD_EGGS],
      devices: ['alex-phone', 'wall'],
    },
    {
      what: 'a replayed batch',
      earlier: [ADD_MILK],
      batch: [ADD_MILK],
      devices: ['alex-phone'],
    },
    {
      what: 'a rejected mutation',
      earlier: [],
      batch: [MARK_UNKNOWN],
      devices: ['sam-phone'],
    },
    {
      what: "a batch with an entry it can't read",
      earlier: [],
      batch: [null, ADD_EGGS],
      devices: ['wall'],
    },
    {
      what: "nothing but an entry it can't read",
      earlier: [],
      batch: [null],
      devices: [],
    },
  ])(
    "tells it once, in the push's transaction, who pushed $what, from which devices and when",
    async ({ earlier, batch, devices }) => {
      const { service, renewals } = await openService();
      for (const mutation of earlier) service.push([mutation], OTHER_ACTOR);

      service.push(batch, ACTOR);

      expect(renewals.slice(earlier.length)).toEqual([
        { actor: ACTOR, devices, at: PUSHED_AT, inTransaction: true },
      ]);
    },
  );
});

describe('push, then pull', () => {
  it("brings what the pushes changed, in the pushes' order", async () => {
    const { service } = await openService();
    service.push([ADD_MILK, ADD_EGGS], ACTOR);
    service.push([MARK_MILK], ACTOR);
    service.push([ADD_BREAD], ACTOR);

    expect(service.pull(0)).toEqual({
      items: [EGGS, MILK_CHECKED_OFF, BREAD],
      cursor: 3,
      hasMore: false,
    });
  });

  it('brings a deleted item back as a tombstone', async () => {
    const { service } = await openService();
    service.push([ADD_MILK], ACTOR);
    service.push([DELETE_MILK], ACTOR);

    expect(service.pull(1)).toEqual({
      items: [MILK_DELETED],
      cursor: 2,
      hasMore: false,
    });
  });

  it('answers the cursor of the last change after a replayed push, while sync_state is one ahead', async () => {
    const { db, service } = await openService();
    service.push([ADD_MILK], ACTOR);
    service.push([ADD_MILK], ACTOR);

    expect({ pull: service.pull(0), syncState: syncStateVersion(db) }).toEqual({
      pull: { items: [MILK], cursor: 1, hasMore: false },
      syncState: 2,
    });
  });
});
