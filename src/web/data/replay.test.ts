import { describe, expect, it, vi } from 'vitest';
import {
  type GroceryIntent,
  groceryIntentSchema,
} from '../../shared/grocery/intents.ts';
import type { GroceryDb, MetaKey, OutboxEntry } from './grocery-db.ts';
import type { LocalItem } from './local-item.ts';
import type { LocalStaple } from './local-staple.ts';
import {
  currentItem,
  currentStaples,
  refreshItems,
  replayOutbox,
} from './replay.ts';
import {
  createTestClock,
  createTestDb,
  createTestIds,
  setUpDevice,
  TEST_DEVICE_NAME,
  TEST_SHORT_NAME,
} from './test-support.ts';

const SECOND = 1000;
const ids = createTestIds();
const clock = createTestClock();

// Made first, so they sort in this order, as items reads them back.
const ITEM_ID = ids();
const OTHER_ITEM_ID = ids();
const NEW_ITEM_ID = ids();

/** What each change below carries: the next ID, the clock a second on, and this device. */
function madeNow(itemId: string) {
  clock.advance(SECOND);
  return {
    mutationId: ids(),
    itemId,
    occurredAt: new Date(clock.now()).toISOString(),
    device: TEST_DEVICE_NAME,
  };
}

// The server's rows, added by someone else on another device, each with a
// quantity and notes that a reset would show.
const SERVER_ITEM: LocalItem = {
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
const OTHER_SERVER_ITEM: LocalItem = {
  ...SERVER_ITEM,
  id: OTHER_ITEM_ID,
  name: 'Milk',
  quantity: 3,
  notes: 'The big jug',
};
const DELETED_SERVER_ITEM: LocalItem = {
  ...SERVER_ITEM,
  updatedAt: '2026-11-28T15:20:41.877Z',
  isDeleted: true,
};
// A newer server's row: a category, a name and a quantity past this version's
// list and limits, and a field this version has never heard of.
const NEWER_SERVER_ITEM: LocalItem = {
  ...SERVER_ITEM,
  category: 'baby',
  name: 'n'.repeat(81),
  quantity: 150,
  storeId: '01a1f3c8-0b5e-7d93-a4f1-6b2c8e7d05f9',
};
const NEWER_PURCHASED_ITEM: LocalItem = {
  ...NEWER_SERVER_ITEM,
  status: 'purchased',
  updatedAt: '2026-11-28T15:58:07.112Z',
  purchasedAt: '2026-11-28T15:58:07.112Z',
};
// SERVER_ITEM once the server has applied SET_QUANTITY below and someone else
// has edited the notes.
const PULLED_ITEM: LocalItem = {
  ...SERVER_ITEM,
  quantity: 4,
  notes: 'Any size will do',
  updatedAt: '2026-11-28T16:14:27.318Z',
};

const SET_QUANTITY = {
  intent: 'SetQuantity',
  ...madeNow(ITEM_ID),
  quantity: 4,
} as const satisfies GroceryIntent;
const SET_QUANTITY_AGAIN = {
  intent: 'SetQuantity',
  ...madeNow(ITEM_ID),
  quantity: 5,
} as const satisfies GroceryIntent;
const MARK_PURCHASED = {
  intent: 'MarkPurchased',
  ...madeNow(ITEM_ID),
} as const satisfies GroceryIntent;
const NEED_AGAIN = {
  intent: 'NeedAgain',
  ...madeNow(ITEM_ID),
} as const satisfies GroceryIntent;
const EDIT_NOTES = {
  intent: 'EditNotes',
  ...madeNow(ITEM_ID),
  notes: 'Free range',
} as const satisfies GroceryIntent;
const DELETE_ITEM = {
  intent: 'DeleteItem',
  ...madeNow(ITEM_ID),
} as const satisfies GroceryIntent;
// Refused for an item the server row already holds: an ID is never used twice.
const ADD_EXISTING_ITEM = {
  intent: 'AddItem',
  ...madeNow(ITEM_ID),
  name: 'Eggs',
  category: 'dairy',
  quantity: 6,
  notes: '',
} as const satisfies GroceryIntent;
const ADD_ITEM = {
  intent: 'AddItem',
  ...madeNow(NEW_ITEM_ID),
  name: 'Bread',
  category: 'bakery',
  quantity: 1,
  notes: 'Sourdough',
} as const satisfies GroceryIntent;
// groceryIntentSchema trims a name and notes, so the replay must apply what
// it returns, never the stored intent.
const ADD_ITEM_WITH_SPACES = {
  intent: 'AddItem',
  ...madeNow(NEW_ITEM_ID),
  name: ' Bread ',
  category: 'bakery',
  quantity: 1,
  notes: 'Sourdough\n',
} as const satisfies GroceryIntent;
const MARK_OTHER_PURCHASED = {
  intent: 'MarkPurchased',
  ...madeNow(OTHER_ITEM_ID),
} as const satisfies GroceryIntent;

// Intents this version can't read, as a newer app may leave them in the
// outbox before a rollback. The outbox's type can't tell, so the first needs a
// cast, and each would change the item if it were applied as it is.
const UNKNOWN_INTENT = {
  intent: 'FutureIntent',
  ...madeNow(ITEM_ID),
} as unknown as GroceryIntent;
const NOTES_PAST_THE_LIMIT = {
  intent: 'EditNotes',
  ...madeNow(ITEM_ID),
  notes: 'n'.repeat(501),
} as const satisfies GroceryIntent;
const RENAME_ITEM = {
  intent: 'RenameItem',
  ...madeNow(ITEM_ID),
  name: 'Free-range eggs',
} as const satisfies GroceryIntent;
const SET_CATEGORY = {
  intent: 'SetCategory',
  ...madeNow(ITEM_ID),
  category: 'pantry',
} as const satisfies GroceryIntent;

// The server's staples. The eggs' has the item's own ID, because the migration
// that made the catalog gave staples the IDs of items.
const EGGS_STAPLE: LocalStaple = {
  id: ITEM_ID,
  name: 'Eggs',
  category: 'dairy',
  purchaseCount: 12,
  lastPurchasedAt: '2026-11-21T11:20:05.120Z',
  placement: 'ranked',
};
const MILK_STAPLE: LocalStaple = {
  ...EGGS_STAPLE,
  id: ids(),
  name: 'Milk',
  purchaseCount: 0,
  lastPurchasedAt: null,
  placement: 'hidden',
};
// EGGS_STAPLE once the server has counted another purchase and applied the
// pin below, and someone else has hidden it.
const PULLED_STAPLE: LocalStaple = {
  ...EGGS_STAPLE,
  purchaseCount: 13,
  lastPurchasedAt: '2026-11-28T16:14:27.318Z',
  placement: 'hidden',
};

const PIN_EGGS = {
  intent: 'PinStaple',
  ...madeNow(EGGS_STAPLE.id),
} as const satisfies GroceryIntent;
const HIDE_EGGS = {
  intent: 'HideStaple',
  ...madeNow(EGGS_STAPLE.id),
} as const satisfies GroceryIntent;
const RANK_EGGS = {
  intent: 'RankStaple',
  ...madeNow(EGGS_STAPLE.id),
} as const satisfies GroceryIntent;
const RANK_MILK = {
  intent: 'RankStaple',
  ...madeNow(MILK_STAPLE.id),
} as const satisfies GroceryIntent;
// An item's ID, which no staple has.
const PIN_NO_STAPLE = {
  intent: 'PinStaple',
  ...madeNow(OTHER_ITEM_ID),
} as const satisfies GroceryIntent;

const READABLE = {
  SET_QUANTITY,
  SET_QUANTITY_AGAIN,
  MARK_PURCHASED,
  NEED_AGAIN,
  EDIT_NOTES,
  DELETE_ITEM,
  ADD_EXISTING_ITEM,
  ADD_ITEM,
  MARK_OTHER_PURCHASED,
  RENAME_ITEM,
  SET_CATEGORY,
  PIN_EGGS,
  HIDE_EGGS,
  RANK_EGGS,
  RANK_MILK,
  PIN_NO_STAPLE,
};
const UNREADABLE = [
  { case: "an intent this version doesn't know", intent: UNKNOWN_INTENT },
  { case: "notes past this version's limit", intent: NOTES_PAST_THE_LIMIT },
];

// What ADD_ITEM builds, as the device's short name.
const ADDED_ITEM: LocalItem = {
  id: NEW_ITEM_ID,
  name: 'Bread',
  category: 'bakery',
  quantity: 1,
  notes: 'Sourdough',
  status: 'needed',
  addedBy: TEST_SHORT_NAME,
  device: TEST_DEVICE_NAME,
  addedAt: ADD_ITEM.occurredAt,
  updatedAt: ADD_ITEM.occurredAt,
  purchasedAt: null,
  isDeleted: false,
};

/** The intents as outbox entries, numbered from 1 in order. */
function entries(...intents: GroceryIntent[]): OutboxEntry[] {
  return intents.map((intent, index) => ({ seq: index + 1, intent }));
}

/** Adds the intents to the outbox, in order. */
async function addToOutbox(
  db: GroceryDb,
  ...intents: GroceryIntent[]
): Promise<void> {
  await db.outbox.bulkAdd(intents.map((intent) => ({ intent })));
}

/**
 * Writes what a pull would, PULLED_ITEM and an outbox with nothing left to
 * send, in plain IndexedDB and without waiting. IndexedDB starts transactions
 * that share a table in the order they were made, so this write waits for one
 * that's open now and goes ahead of any made after it.
 */
function pullWithoutWaiting(db: GroceryDb): void {
  const pull = db
    .backendDB()
    .transaction(['serverItems', 'outbox'], 'readwrite');
  pull.objectStore('serverItems').put(PULLED_ITEM);
  pull.objectStore('outbox').clear();
}

/** Keeps the staples as a pull does, at a cursor that no test's rows give. */
async function keepStaples(
  db: GroceryDb,
  ...staples: LocalStaple[]
): Promise<void> {
  await db.meta.put({ key: 'catalog', value: { cursor: 7, staples } });
}

/** As pullWithoutWaiting, for the staples: PULLED_STAPLE and an empty outbox. */
function pullStapleWithoutWaiting(db: GroceryDb): void {
  const pull = db.backendDB().transaction(['meta', 'outbox'], 'readwrite');
  pull.objectStore('meta').put({
    key: 'catalog',
    value: { cursor: 8, staples: [PULLED_STAPLE] },
  });
  pull.objectStore('outbox').clear();
}

// replayOutbox skips an intent it can't read without a word, so a slip in one
// of the intents above, such as a mutation ID one character too long, would
// fail the tests below for the wrong reason. This comes first.
describe('the intents these tests replay', () => {
  it.each(Object.entries(READABLE))(
    'include %s, which groceryIntentSchema reads as it is',
    (_, intent) => {
      expect(groceryIntentSchema.parse(intent)).toEqual(intent);
    },
  );

  it.each(UNREADABLE)(
    'include $case, which groceryIntentSchema refuses',
    ({ intent }) => {
      expect(groceryIntentSchema.safeParse(intent).success).toBe(false);
    },
  );

  it('include ADD_ITEM_WITH_SPACES, which groceryIntentSchema reads trimmed', () => {
    expect(groceryIntentSchema.parse(ADD_ITEM_WITH_SPACES)).toEqual({
      ...ADD_ITEM_WITH_SPACES,
      name: 'Bread',
      notes: 'Sourdough',
    });
  });

  // A time of its own lets a test tell which change set updatedAt, so a test
  // clock that never moved would hide a slip.
  it('each carry a time of their own', () => {
    const times = [
      ...Object.values(READABLE),
      ADD_ITEM_WITH_SPACES,
      ...UNREADABLE.map(({ intent }) => intent),
    ].map((intent) => intent.occurredAt);

    expect(new Set(times).size).toBe(times.length);
  });
});

describe('replayOutbox', () => {
  it('applies the entries in order', () => {
    const item = replayOutbox(
      SERVER_ITEM,
      entries(SET_QUANTITY, SET_QUANTITY_AGAIN),
      TEST_SHORT_NAME,
    );

    expect(item).toEqual({
      ...SERVER_ITEM,
      quantity: 5,
      updatedAt: SET_QUANTITY_AGAIN.occurredAt,
    });
  });

  it("builds an unsent AddItem as the actor it's given", () => {
    const item = replayOutbox(undefined, entries(ADD_ITEM), 'zoe');

    expect(item).toEqual({ ...ADDED_ITEM, addedBy: 'zoe' });
  });

  it('applies an intent as groceryIntentSchema returns it, trimmed', () => {
    const item = replayOutbox(
      undefined,
      entries(ADD_ITEM_WITH_SPACES),
      TEST_SHORT_NAME,
    );

    expect(item).toEqual({
      ...ADDED_ITEM,
      addedAt: ADD_ITEM_WITH_SPACES.occurredAt,
      updatedAt: ADD_ITEM_WITH_SPACES.occurredAt,
    });
  });

  it.each([
    { case: 'no entries', intents: [] },
    { case: 'an entry that changes nothing', intents: [NEED_AGAIN] },
    { case: 'a refused entry', intents: [ADD_EXISTING_ITEM] },
    { case: 'an unreadable entry', intents: [UNKNOWN_INTENT] },
    // Each would be applied to an item that isn't its own.
    { case: "a pin of the staple with the item's ID", intents: [PIN_EGGS] },
    { case: "a hiding of the staple with the item's ID", intents: [HIDE_EGGS] },
    {
      case: "a ranking of the staple with the item's ID",
      intents: [RANK_EGGS],
    },
  ])('returns the very row it was given for $case', ({ intents }) => {
    const item = replayOutbox(
      SERVER_ITEM,
      entries(...intents),
      TEST_SHORT_NAME,
    );

    expect(item).toBe(SERVER_ITEM);
  });

  it('skips a refused entry and still applies the next', () => {
    const item = replayOutbox(
      SERVER_ITEM,
      entries(ADD_EXISTING_ITEM, SET_QUANTITY),
      TEST_SHORT_NAME,
    );

    expect(item).toEqual({
      ...SERVER_ITEM,
      quantity: 4,
      updatedAt: SET_QUANTITY.occurredAt,
    });
  });

  it.each([
    ...UNREADABLE,
    { case: "a pin of the staple with the item's ID", intent: PIN_EGGS },
  ])('skips $case and still applies the next', ({ intent }) => {
    const item = replayOutbox(
      SERVER_ITEM,
      entries(intent, SET_QUANTITY),
      TEST_SHORT_NAME,
    );

    expect(item).toEqual({
      ...SERVER_ITEM,
      quantity: 4,
      updatedAt: SET_QUANTITY.occurredAt,
    });
  });

  it.each([
    {
      row: NEWER_SERVER_ITEM,
      intent: MARK_PURCHASED,
      changes: {
        status: 'purchased',
        purchasedAt: MARK_PURCHASED.occurredAt,
        updatedAt: MARK_PURCHASED.occurredAt,
      },
    },
    {
      row: NEWER_PURCHASED_ITEM,
      intent: NEED_AGAIN,
      changes: {
        status: 'needed',
        purchasedAt: null,
        updatedAt: NEED_AGAIN.occurredAt,
      },
    },
    {
      row: NEWER_SERVER_ITEM,
      intent: SET_QUANTITY,
      changes: { quantity: 4, updatedAt: SET_QUANTITY.occurredAt },
    },
    {
      row: NEWER_SERVER_ITEM,
      intent: EDIT_NOTES,
      changes: { notes: 'Free range', updatedAt: EDIT_NOTES.occurredAt },
    },
    {
      row: NEWER_SERVER_ITEM,
      intent: DELETE_ITEM,
      changes: { isDeleted: true, updatedAt: DELETE_ITEM.occurredAt },
    },
    {
      row: NEWER_SERVER_ITEM,
      intent: RENAME_ITEM,
      changes: { name: 'Free-range eggs', updatedAt: RENAME_ITEM.occurredAt },
    },
    {
      row: NEWER_SERVER_ITEM,
      intent: SET_CATEGORY,
      changes: { category: 'pantry', updatedAt: SET_CATEGORY.occurredAt },
    },
  ])(
    "keeps the rest of a newer server's row through $intent.intent",
    ({ row, intent, changes }) => {
      const item = replayOutbox(row, entries(intent), TEST_SHORT_NAME);

      expect(item).toEqual({ ...row, ...changes });
    },
  );
});

describe('refreshItems', () => {
  it("writes each item it's asked about with its own entries on top, and no other item's", async () => {
    const db = createTestDb();
    await setUpDevice(db);
    await db.serverItems.bulkPut([SERVER_ITEM, OTHER_SERVER_ITEM]);
    await addToOutbox(db, SET_QUANTITY, MARK_OTHER_PURCHASED, ADD_ITEM);

    await refreshItems(db, [ITEM_ID, OTHER_ITEM_ID, NEW_ITEM_ID]);

    expect(await db.items.toArray()).toEqual([
      { ...SERVER_ITEM, quantity: 4, updatedAt: SET_QUANTITY.occurredAt },
      {
        ...OTHER_SERVER_ITEM,
        status: 'purchased',
        purchasedAt: MARK_OTHER_PURCHASED.occurredAt,
        updatedAt: MARK_OTHER_PURCHASED.occurredAt,
      },
      ADDED_ITEM,
    ]);
  });

  it("leaves alone an item it isn't asked about", async () => {
    const db = createTestDb();
    await setUpDevice(db);
    await db.serverItems.bulkPut([SERVER_ITEM, OTHER_SERVER_ITEM]);
    await refreshItems(db, [ITEM_ID, OTHER_ITEM_ID]);
    await addToOutbox(db, SET_QUANTITY);

    await refreshItems(db, [ITEM_ID]);

    expect(await db.items.get(OTHER_ITEM_ID)).toEqual(OTHER_SERVER_ITEM);
  });

  it('takes an item off the screens once the server has deleted it', async () => {
    const db = createTestDb();
    await setUpDevice(db);
    await db.serverItems.put(SERVER_ITEM);
    await refreshItems(db, [ITEM_ID]);
    await db.serverItems.put(DELETED_SERVER_ITEM);

    await refreshItems(db, [ITEM_ID]);

    expect(await db.items.toArray()).toEqual([]);
  });

  it('takes an item off the screens when an unsent DeleteItem deletes it', async () => {
    const db = createTestDb();
    await setUpDevice(db);
    await db.serverItems.put(SERVER_ITEM);
    await refreshItems(db, [ITEM_ID]);
    await addToOutbox(db, DELETE_ITEM);

    await refreshItems(db, [ITEM_ID]);

    expect(await db.items.toArray()).toEqual([]);
  });

  it('takes an item off the screens once no table holds it', async () => {
    const db = createTestDb();
    await setUpDevice(db);
    await addToOutbox(db, ADD_ITEM);
    await refreshItems(db, [NEW_ITEM_ID]);
    await db.outbox.clear();

    await refreshItems(db, [NEW_ITEM_ID]);

    expect(await db.items.toArray()).toEqual([]);
  });

  it("writes items without a short name while none it's asked about has an entry", async () => {
    const db = createTestDb();
    await db.serverItems.put(SERVER_ITEM);
    // An entry for an item no table holds, which no replay applies.
    await addToOutbox(db, MARK_OTHER_PURCHASED);

    await refreshItems(db, [ITEM_ID]);

    expect(await db.items.toArray()).toEqual([SERVER_ITEM]);
  });

  it("throws when an item it's asked about has an entry and the device has no short name", async () => {
    const db = createTestDb();
    // An entry for an item no table holds, which no replay applies, so the
    // check after the test finds items as refreshItems would leave them.
    await addToOutbox(db, MARK_OTHER_PURCHASED);

    const refreshed = refreshItems(db, [OTHER_ITEM_ID]);

    await expect(refreshed).rejects.toThrow(/short name/);
  });

  it('leaves the screens as they were when a write fails', async () => {
    const db = createTestDb();
    await setUpDevice(db);
    await db.serverItems.bulkPut([SERVER_ITEM, OTHER_SERVER_ITEM]);
    await refreshItems(db, [ITEM_ID, OTHER_ITEM_ID]);
    await db.serverItems.put(DELETED_SERVER_ITEM);
    // The deleted item's removal succeeds and the write after it fails, as a
    // full disk would make it, so only a transaction around both takes the
    // removal back.
    vi.spyOn(db.items, 'bulkPut').mockRejectedValueOnce(
      new Error('The disk is full'),
    );

    const refreshed = refreshItems(db, [ITEM_ID, OTHER_ITEM_ID]);

    await expect(refreshed).rejects.toThrow('The disk is full');
    expect(await db.items.toArray()).toEqual([SERVER_ITEM, OTHER_SERVER_ITEM]);
    // The write works again, so the check after the test finds the screens
    // caught up.
    await refreshItems(db, [ITEM_ID, OTHER_ITEM_ID]);
  });
});

describe('currentItem', () => {
  it("replays an item's own entries oldest first, past another item's", async () => {
    const db = createTestDb();
    await setUpDevice(db);
    await db.serverItems.bulkPut([SERVER_ITEM, OTHER_SERVER_ITEM]);
    await addToOutbox(
      db,
      SET_QUANTITY,
      MARK_OTHER_PURCHASED,
      SET_QUANTITY_AGAIN,
    );
    await refreshItems(db, [ITEM_ID, OTHER_ITEM_ID]);

    const item = await currentItem(db, ITEM_ID, TEST_SHORT_NAME);

    expect(item).toEqual({
      ...SERVER_ITEM,
      quantity: 5,
      updatedAt: SET_QUANTITY_AGAIN.occurredAt,
    });
  });

  it("replays as the actor it's given", async () => {
    const db = createTestDb();
    await setUpDevice(db);
    await addToOutbox(db, ADD_ITEM);
    await refreshItems(db, [NEW_ITEM_ID]);

    const item = await currentItem(db, NEW_ITEM_ID, 'zoe');

    expect(item).toEqual({ ...ADDED_ITEM, addedBy: 'zoe' });
  });

  it('reads the row and the entries at one moment, before a write made between the two reads', async () => {
    const db = createTestDb();
    await setUpDevice(db);
    await db.serverItems.put(SERVER_ITEM);
    await addToOutbox(db, SET_QUANTITY);
    await refreshItems(db, [ITEM_ID]);
    const readRow = db.serverItems.get.bind(db.serverItems);
    vi.spyOn(db.serverItems, 'get').mockImplementationOnce(
      // get has overloads, and a mock's function is typed by the last, which
      // takes no plain key, so this one is cast.
      ((key: string) =>
        readRow(key).then((row) => {
          pullWithoutWaiting(db);
          return row;
        })) as typeof db.serverItems.get,
    );

    const item = await currentItem(db, ITEM_ID, TEST_SHORT_NAME);

    expect(item).toEqual({
      ...SERVER_ITEM,
      quantity: 4,
      updatedAt: SET_QUANTITY.occurredAt,
    });
    // Made after the pull, this refresh waits for it, so the check after the
    // test finds the screens caught up.
    await refreshItems(db, [ITEM_ID]);
  });

  it.each([
    {
      case: 'the server deleted',
      serverItem: DELETED_SERVER_ITEM,
      intents: [],
      returns: DELETED_SERVER_ITEM,
    },
    {
      case: 'an unsent DeleteItem deletes',
      serverItem: SERVER_ITEM,
      intents: [DELETE_ITEM],
      returns: {
        ...SERVER_ITEM,
        isDeleted: true,
        updatedAt: DELETE_ITEM.occurredAt,
      },
    },
  ])('returns an item $case', async ({ serverItem, intents, returns }) => {
    const db = createTestDb();
    await setUpDevice(db);
    await db.serverItems.put(serverItem);
    await addToOutbox(db, ...intents);
    await refreshItems(db, [ITEM_ID]);

    const item = await currentItem(db, ITEM_ID, TEST_SHORT_NAME);

    expect(item).toEqual(returns);
  });
});

describe('currentStaples', () => {
  it("applies the unsent intents for the kept staples oldest first, past an item's, and leaves the rest of each staple as it was", async () => {
    const db = createTestDb();
    await keepStaples(db, EGGS_STAPLE, MILK_STAPLE);
    await addToOutbox(db, PIN_EGGS, RANK_MILK, MARK_OTHER_PURCHASED, HIDE_EGGS);

    expect(await currentStaples(db)).toEqual([
      { ...EGGS_STAPLE, placement: 'hidden' },
      { ...MILK_STAPLE, placement: 'ranked' },
    ]);
  });

  it("passes over a pin for no staple and an intent it can't read, and still applies the next", async () => {
    const db = createTestDb();
    await keepStaples(db, EGGS_STAPLE);
    await addToOutbox(db, PIN_NO_STAPLE, UNKNOWN_INTENT, PIN_EGGS);

    expect(await currentStaples(db)).toEqual([
      { ...EGGS_STAPLE, placement: 'pinned' },
    ]);
  });

  it('is empty on a device with no catalog, though a pin waits', async () => {
    const db = createTestDb();
    await addToOutbox(db, PIN_EGGS);

    expect(await currentStaples(db)).toEqual([]);
  });

  // The pull takes the pin out of the outbox, so a read of the entries after
  // it, beside the staples from before it, would show neither.
  it('reads the staples and the entries at one moment, before a write made between the two reads', async () => {
    const db = createTestDb();
    await keepStaples(db, EGGS_STAPLE);
    await addToOutbox(db, PIN_EGGS);
    const readRow = db.meta.get.bind(db.meta);
    vi.spyOn(db.meta, 'get').mockImplementationOnce(
      // Cast for the reason that currentItem's test gives.
      ((key: MetaKey) =>
        readRow(key).then((row) => {
          pullStapleWithoutWaiting(db);
          return row;
        })) as typeof db.meta.get,
    );

    expect(await currentStaples(db)).toEqual([
      { ...EGGS_STAPLE, placement: 'pinned' },
    ]);
  });
});

// The check after each test is what fails these, so each is expected to fail,
// and a check that stopped checking would pass it.
describe("createTestDb's check after each test", () => {
  it.fails(
    'fails a test that puts a server row and never refreshes the screens',
    async () => {
      const db = createTestDb();
      await setUpDevice(db);

      await db.serverItems.put(SERVER_ITEM);
    },
  );

  it.fails(
    'fails a test that adds an unsent change and never refreshes the screens',
    async () => {
      const db = createTestDb();
      await setUpDevice(db);
      await db.serverItems.put(SERVER_ITEM);
      await refreshItems(db, [ITEM_ID]);

      await addToOutbox(db, SET_QUANTITY);
    },
  );
});
