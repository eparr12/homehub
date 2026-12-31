import { Dexie, type Transaction } from 'dexie';
import { describe, expect, it, vi } from 'vitest';
import type { GroceryIntent } from '../../shared/grocery/intents.ts';
import {
  createGroceryActions,
  type GroceryActions,
  type NewItem,
  type StapleToAdd,
} from './grocery-actions.ts';
import {
  type GroceryDb,
  type MetaRow,
  type OutboxEntry,
  readMeta,
  type RejectedChange,
} from './grocery-db.ts';
import type { LocalItem } from './local-item.ts';
import type { LocalStaple } from './local-staple.ts';
import type { LocalStore } from './local-store.ts';
import { refreshItems } from './replay.ts';
import {
  createTestClock,
  createTestDb,
  createTestIds,
  setUpDevice,
  TEST_DEVICE_NAME,
  TEST_SHORT_NAME,
  type TestClock,
  testId,
} from './test-support.ts';

// createTestClock's start, a whole second, at which an instant must keep its
// .000 (sync.md, One spelling).
const CLOCK_START = '2026-11-28T16:10:00.000Z';
// The clock moved off the whole second, so that its milliseconds show.
const PAST_THE_SECOND = 537;
const CLOCK_PAST_THE_SECOND = '2026-11-28T16:10:00.537Z';

// Made on other devices, so never one the actions' IDs count up to: a
// mutation ID that took its item's would show.
const EGGS_ID = '01a222a4-4f0c-7e2a-9c41-b8f05d3e7a26';
const NOBODYS_ID = '01a222a6-1d7e-7b40-8e95-3f6a0c2d9b14';

// The server's row, added by someone else on another device before the test
// clock's time.
const EGGS: LocalItem = {
  id: EGGS_ID,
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
const EGGS_CHECKED_OFF: LocalItem = {
  ...EGGS,
  status: 'purchased',
  updatedAt: '2026-11-28T15:58:07.112Z',
  purchasedAt: '2026-11-28T15:58:07.112Z',
};
const EGGS_DELETED: LocalItem = {
  ...EGGS,
  updatedAt: '2026-11-28T15:20:41.877Z',
  isDeleted: true,
};
// A newer server's row, with a name past this version's limit and a category
// off its list, either of which the intent schema would refuse.
const EGGS_FROM_A_NEWER_SERVER: LocalItem = {
  ...EGGS,
  name: 'n'.repeat(81),
  category: 'baby',
};

// The server's staple of the eggs, which the item's ID doesn't name.
const EGGS_STAPLE: LocalStaple = {
  id: '01a1c09e-2b7d-7f16-8a35-c4e90d1b7f62',
  name: 'Eggs',
  category: 'dairy',
  purchaseCount: 12,
  lastPurchasedAt: '2026-11-21T11:20:05.120Z',
  placement: 'ranked',
};

// The server's stores, one with its aisles in an order of ours.
const CORNER_MARKET: LocalStore = {
  id: '01a21c03-6f1d-7e85-9b24-c0d7a3e5f816',
  name: 'Corner Market',
  aisleOrder: ['produce', 'bakery', 'frozen'],
  isDeleted: false,
};
const FARM_STAND: LocalStore = {
  id: '01a21c04-2b8e-7a13-8f56-1e9c4d7b0a62',
  name: 'Farm Stand',
  aisleOrder: [],
  isDeleted: false,
};
const CORNER_MARKET_REMOVED: LocalStore = { ...CORNER_MARKET, isDeleted: true };

// Sorts after every testId, so that ends kept in the order of their IDs show.
const ANOTHER_PHONES_SESSION_ID = '01a222f4-7e19-7b35-9d40-c8a61f0b2e57';

// No field at a value that a fixed one in the code would match by chance.
const BREAD: NewItem = {
  name: 'Bread',
  category: 'bakery',
  quantity: 3,
  notes: 'Sourdough',
};
// A staple as a tap on it hands it over, in letters that no item has.
const EGGS_TAPPED: StapleToAdd = { name: 'eGGS', category: 'dairy' };
// What addItem(BREAD) queues as a device's first change: its item's ID is the
// first new ID, and its mutation's the second.
const ADD_BREAD = {
  intent: 'AddItem',
  mutationId: testId(2),
  itemId: testId(1),
  occurredAt: CLOCK_START,
  device: TEST_DEVICE_NAME,
  name: 'Bread',
  category: 'bakery',
  quantity: 3,
  notes: 'Sourdough',
} as const satisfies GroceryIntent;
// What the screens show for it.
const BREAD_ADDED: LocalItem = {
  id: testId(1),
  name: 'Bread',
  category: 'bakery',
  quantity: 3,
  notes: 'Sourdough',
  status: 'needed',
  addedBy: TEST_SHORT_NAME,
  device: TEST_DEVICE_NAME,
  addedAt: CLOCK_START,
  updatedAt: CLOCK_START,
  purchasedAt: null,
  isDeleted: false,
};

/** What a change to the eggs carries as the device's nth new ID, at the clock's start. */
function changeToEggs(n: number) {
  return {
    mutationId: testId(n),
    itemId: EGGS_ID,
    occurredAt: CLOCK_START,
    device: TEST_DEVICE_NAME,
  };
}

/** What a change to the eggs' staple carries, as changeToEggs says. */
function changeToEggsStaple(n: number) {
  return { ...changeToEggs(n), itemId: EGGS_STAPLE.id };
}

/** What a change to Corner Market carries, as changeToEggs says. */
function changeToCornerMarket(n: number) {
  return { ...changeToEggs(n), itemId: CORNER_MARKET.id };
}

/** A check-off of the eggs that the server refused, kept under its entry's seq. */
function refusedCheckOff(seq: number): RejectedChange {
  return {
    seq,
    intent: {
      intent: 'MarkPurchased',
      mutationId: testId(seq),
      itemId: EGGS_ID,
      occurredAt: '2026-11-28T15:59:12.481Z',
      device: TEST_DEVICE_NAME,
    },
    reason: 'item-deleted',
    rejectedAt: '2026-11-28T16:02:45.903Z',
  };
}

/** A set-up device with these server rows, on the screens as refreshItems puts them. */
async function createDevice(...serverItems: LocalItem[]): Promise<GroceryDb> {
  const db = createTestDb();
  await setUpDevice(db);
  await db.serverItems.bulkPut(serverItems);
  await refreshItems(
    db,
    serverItems.map(({ id }) => id),
  );
  return db;
}

/** A set-up device with the eggs on its list and this staple, as a pull keeps it. */
async function createDeviceWithStaple(staple: LocalStaple): Promise<GroceryDb> {
  const db = await createDevice(EGGS);
  await db.meta.put({
    key: 'catalog',
    value: { cursor: 7, staples: [staple] },
  });
  return db;
}

/** A set-up device with the eggs on its list and these stores, as a pull keeps them. */
async function createDeviceWithStores(
  ...stores: LocalStore[]
): Promise<GroceryDb> {
  const db = await createDevice(EGGS);
  await db.meta.put({ key: 'stores', value: { cursor: 9, stores } });
  return db;
}

/** The actions over db, with IDs that count up from testId(1) and a spy for onQueued. */
function createActions(db: GroceryDb, clock: TestClock = createTestClock()) {
  const onQueued = vi.fn<() => void>();
  const actions = createGroceryActions({
    db,
    now: clock.now,
    newId: createTestIds(),
    onQueued,
  });
  return { actions, onQueued };
}

/** These rows of meta and one more, in the order of their keys, as they read back. */
function withRow(rows: readonly MetaRow[], row: MetaRow): MetaRow[] {
  return [...rows, row].toSorted((a, b) => (a.key < b.key ? -1 : 1));
}

/** Every table's rows, so a test can show that an action wrote nothing. */
async function readTables(db: GroceryDb) {
  return {
    serverItems: await db.serverItems.toArray(),
    items: await db.items.toArray(),
    outbox: await db.outbox.toArray(),
    rejected: await db.rejected.toArray(),
    meta: await db.meta.toArray(),
  };
}

describe('addItem', () => {
  it("adds the item to the screens, queues its AddItem with the first new ID as the item's and the second as the mutation's, and tells the sync", async () => {
    const db = await createDevice();
    const { actions, onQueued } = createActions(db);

    const result = await actions.addItem(BREAD);

    expect(result).toEqual({ ok: true });
    expect(await db.items.toArray()).toEqual([BREAD_ADDED]);
    expect(await db.outbox.toArray()).toEqual([{ seq: 1, intent: ADD_BREAD }]);
    expect(await db.serverItems.toArray()).toEqual([]);
    expect(onQueued).toHaveBeenCalledTimes(1);
  });

  // The lowest values the schema takes: code that put something else in
  // their place would pass every test of BREAD.
  it('adds an item with a quantity of 1 and no notes, on the screens and in the outbox', async () => {
    const db = await createDevice();
    const { actions } = createActions(db);

    const result = await actions.addItem({ ...BREAD, quantity: 1, notes: '' });

    expect(result).toEqual({ ok: true });
    expect(await db.items.toArray()).toEqual([
      { ...BREAD_ADDED, quantity: 1, notes: '' },
    ]);
    expect(await db.outbox.toArray()).toEqual([
      { seq: 1, intent: { ...ADD_BREAD, quantity: 1, notes: '' } },
    ]);
  });

  it('adds an item for a store, on the screens and in the outbox', async () => {
    const db = await createDevice();
    const { actions } = createActions(db);

    const result = await actions.addItem({
      ...BREAD,
      storeId: CORNER_MARKET.id,
    });

    expect(result).toEqual({ ok: true });
    expect(await db.items.toArray()).toEqual([
      { ...BREAD_ADDED, storeId: CORNER_MARKET.id },
    ]);
    expect(await db.outbox.toArray()).toEqual([
      { seq: 1, intent: { ...ADD_BREAD, storeId: CORNER_MARKET.id } },
    ]);
  });

  // The clock moves after the actions are made, so that they read it when
  // the change is made.
  it('writes the time of the change, to the millisecond', async () => {
    const db = await createDevice();
    const clock = createTestClock();
    const { actions } = createActions(db, clock);
    clock.advance(PAST_THE_SECOND);

    await actions.addItem(BREAD);

    expect(await db.items.toArray()).toEqual([
      {
        ...BREAD_ADDED,
        addedAt: CLOCK_PAST_THE_SECOND,
        updatedAt: CLOCK_PAST_THE_SECOND,
      },
    ]);
    expect(await db.outbox.toArray()).toEqual([
      { seq: 1, intent: { ...ADD_BREAD, occurredAt: CLOCK_PAST_THE_SECOND } },
    ]);
  });

  it('keeps the name and the notes as the schema trims them, on the screens and in the outbox', async () => {
    const db = await createDevice();
    const { actions } = createActions(db);

    await actions.addItem({
      ...BREAD,
      name: '  Bread\t',
      notes: '\nSourdough ',
    });

    expect(await db.items.toArray()).toEqual([BREAD_ADDED]);
    expect(await db.outbox.toArray()).toEqual([{ seq: 1, intent: ADD_BREAD }]);
  });

  it("carries the device's own name, whatever it is", async () => {
    const db = createTestDb();
    await db.meta.bulkPut([
      { key: 'shortName', value: TEST_SHORT_NAME },
      { key: 'deviceName', value: 'kitchen-tablet' },
    ]);
    const { actions } = createActions(db);

    await actions.addItem(BREAD);

    expect(await db.items.toArray()).toEqual([
      { ...BREAD_ADDED, device: 'kitchen-tablet' },
    ]);
    expect(await db.outbox.toArray()).toEqual([
      { seq: 1, intent: { ...ADD_BREAD, device: 'kitchen-tablet' } },
    ]);
  });

  it.each([
    { case: 'an empty name', item: { ...BREAD, name: '' } },
    { case: 'a category off the list', item: { ...BREAD, category: 'baby' } },
    { case: 'a quantity of 0', item: { ...BREAD, quantity: 0 } },
    { case: 'a quantity of 100', item: { ...BREAD, quantity: 100 } },
    {
      case: 'notes of 501 characters',
      item: { ...BREAD, notes: 'n'.repeat(501) },
    },
    // What a list to pick from has for any store, which is undefined here.
    { case: 'an empty store ID', item: { ...BREAD, storeId: '' } },
  ])(
    'answers invalid-input for $case, writes nothing and never calls onQueued',
    async ({ item }) => {
      const db = await createDevice();
      const { actions, onQueued } = createActions(db);
      const before = await readTables(db);

      const result = await actions.addItem(item);

      expect(result).toEqual({ ok: false, reason: 'invalid-input' });
      expect(await readTables(db)).toEqual(before);
      expect(onQueued).not.toHaveBeenCalled();
    },
  );
});

describe('a change to an item', () => {
  it('checks off an item on top of its server row, which stays as it was', async () => {
    const db = await createDevice(EGGS);
    const { actions } = createActions(db);

    const result = await actions.markPurchased(EGGS_ID);

    expect(result).toEqual({ ok: true });
    expect(await db.items.toArray()).toEqual([
      {
        ...EGGS,
        status: 'purchased',
        purchasedAt: CLOCK_START,
        updatedAt: CLOCK_START,
      },
    ]);
    expect(await db.outbox.toArray()).toEqual([
      { seq: 1, intent: { intent: 'MarkPurchased', ...changeToEggs(1) } },
    ]);
    expect(await db.serverItems.toArray()).toEqual([EGGS]);
  });

  // The clock stands still, so every change after the first sets updatedAt to
  // the time the item already has: only a check by identity sees them.
  it('applies seven changes in a row, each on top of the ones before it, queues them in order and tells the sync of each', async () => {
    const db = await createDevice(EGGS);
    const { actions, onQueued } = createActions(db);

    const results = [
      await actions.markPurchased(EGGS_ID),
      await actions.needAgain(EGGS_ID),
      await actions.markPurchased(EGGS_ID),
      await actions.setQuantity(EGGS_ID, 5),
      await actions.editNotes(EGGS_ID, 'Free range'),
      await actions.renameItem(EGGS_ID, 'Duck eggs'),
      await actions.setCategory(EGGS_ID, 'pantry'),
    ];

    expect(results).toEqual(Array.from({ length: 7 }, () => ({ ok: true })));
    expect(await db.items.toArray()).toEqual([
      {
        ...EGGS,
        name: 'Duck eggs',
        category: 'pantry',
        quantity: 5,
        notes: 'Free range',
        status: 'purchased',
        purchasedAt: CLOCK_START,
        updatedAt: CLOCK_START,
      },
    ]);
    expect(await db.outbox.toArray()).toEqual([
      { seq: 1, intent: { intent: 'MarkPurchased', ...changeToEggs(1) } },
      { seq: 2, intent: { intent: 'NeedAgain', ...changeToEggs(2) } },
      { seq: 3, intent: { intent: 'MarkPurchased', ...changeToEggs(3) } },
      {
        seq: 4,
        intent: { intent: 'SetQuantity', ...changeToEggs(4), quantity: 5 },
      },
      {
        seq: 5,
        intent: {
          intent: 'EditNotes',
          ...changeToEggs(5),
          notes: 'Free range',
        },
      },
      {
        seq: 6,
        intent: { intent: 'RenameItem', ...changeToEggs(6), name: 'Duck eggs' },
      },
      {
        seq: 7,
        intent: {
          intent: 'SetCategory',
          ...changeToEggs(7),
          category: 'pantry',
        },
      },
    ]);
    expect(onQueued).toHaveBeenCalledTimes(7);
  });

  // The lowest values the schema takes: code that put something else in
  // their place would pass every other test of a change.
  it.each([
    {
      case: "sets an item's quantity to 1",
      act: (actions: GroceryActions) => actions.setQuantity(EGGS_ID, 1),
      item: { ...EGGS, quantity: 1, updatedAt: CLOCK_START },
      intent: { intent: 'SetQuantity', ...changeToEggs(1), quantity: 1 },
    },
    {
      case: "empties an item's notes",
      act: (actions: GroceryActions) => actions.editNotes(EGGS_ID, ''),
      item: { ...EGGS, notes: '', updatedAt: CLOCK_START },
      intent: { intent: 'EditNotes', ...changeToEggs(1), notes: '' },
    },
    {
      case: 'renames an item to a name of one character',
      act: (actions: GroceryActions) => actions.renameItem(EGGS_ID, 'E'),
      item: { ...EGGS, name: 'E', updatedAt: CLOCK_START },
      intent: { intent: 'RenameItem', ...changeToEggs(1), name: 'E' },
    },
  ])(
    '$case, on the screens and in the outbox',
    async ({ act, item, intent }) => {
      const db = await createDevice(EGGS);
      const { actions } = createActions(db);

      const result = await act(actions);

      expect(result).toEqual({ ok: true });
      expect(await db.items.toArray()).toEqual([item]);
      expect(await db.outbox.toArray()).toEqual([{ seq: 1, intent }]);
    },
  );

  it('takes a deleted item off the screens and queues its DeleteItem', async () => {
    const db = await createDevice(EGGS);
    const { actions } = createActions(db);

    const result = await actions.deleteItem(EGGS_ID);

    expect(result).toEqual({ ok: true });
    expect(await db.items.toArray()).toEqual([]);
    expect(await db.outbox.toArray()).toEqual([
      { seq: 1, intent: { intent: 'DeleteItem', ...changeToEggs(1) } },
    ]);
  });

  it.each([
    {
      case: 'a check-off of a checked-off item',
      serverItem: EGGS_CHECKED_OFF,
      act: (actions: GroceryActions) => actions.markPurchased(EGGS_ID),
    },
    {
      case: 'a needed item needed again',
      serverItem: EGGS,
      act: (actions: GroceryActions) => actions.needAgain(EGGS_ID),
    },
    {
      case: 'the quantity it has',
      serverItem: EGGS,
      act: (actions: GroceryActions) => actions.setQuantity(EGGS_ID, 2),
    },
    {
      case: 'the notes it has',
      serverItem: EGGS,
      act: (actions: GroceryActions) =>
        actions.editNotes(EGGS_ID, 'Brown, a dozen'),
    },
    {
      case: 'the notes it has, with space around them',
      serverItem: EGGS,
      act: (actions: GroceryActions) =>
        actions.editNotes(EGGS_ID, ' Brown, a dozen\n'),
    },
    {
      case: 'the name it has',
      serverItem: EGGS,
      act: (actions: GroceryActions) => actions.renameItem(EGGS_ID, 'Eggs'),
    },
    {
      case: 'the name it has, with space around it',
      serverItem: EGGS,
      act: (actions: GroceryActions) => actions.renameItem(EGGS_ID, '\tEggs '),
    },
    {
      case: 'the category it has',
      serverItem: EGGS,
      act: (actions: GroceryActions) => actions.setCategory(EGGS_ID, 'dairy'),
    },
    {
      case: 'the store it is for',
      serverItem: { ...EGGS, storeId: CORNER_MARKET.id },
      act: (actions: GroceryActions) =>
        actions.setStore(EGGS_ID, CORNER_MARKET.id),
    },
    {
      case: 'any store, for an item that is for any',
      serverItem: EGGS,
      act: (actions: GroceryActions) => actions.setStore(EGGS_ID, undefined),
    },
    {
      case: 'a delete of a deleted item',
      serverItem: EGGS_DELETED,
      act: (actions: GroceryActions) => actions.deleteItem(EGGS_ID),
    },
  ])(
    'answers ok for $case, which the list already shows, and writes nothing and never calls onQueued',
    async ({ serverItem, act }) => {
      const db = await createDevice(serverItem);
      const { actions, onQueued } = createActions(db);
      const before = await readTables(db);

      const result = await act(actions);

      expect(result).toEqual({ ok: true });
      expect(await readTables(db)).toEqual(before);
      expect(onQueued).not.toHaveBeenCalled();
    },
  );

  // Neither tap waits for the other, as two taps' handlers don't, so only one
  // transaction for each tap's read and write keeps the second tap's read
  // after the first tap's write.
  it('queues one MarkPurchased for two taps at once on one check-off', async () => {
    const db = await createDevice(EGGS);
    const { actions, onQueued } = createActions(db);

    const results = await Promise.all([
      actions.markPurchased(EGGS_ID),
      actions.markPurchased(EGGS_ID),
    ]);

    expect(results).toEqual([{ ok: true }, { ok: true }]);
    expect(await db.outbox.toArray()).toEqual([
      { seq: 1, intent: { intent: 'MarkPurchased', ...changeToEggs(1) } },
    ]);
    expect(onQueued).toHaveBeenCalledTimes(1);
  });

  it.each([
    {
      case: 'an item nobody has',
      serverItem: EGGS,
      itemId: NOBODYS_ID,
      reason: 'item-not-found',
    },
    {
      case: 'an item the server deleted',
      serverItem: EGGS_DELETED,
      itemId: EGGS_ID,
      reason: 'item-deleted',
    },
  ])(
    'answers $reason for a check-off of $case, and writes nothing',
    async ({ serverItem, itemId, reason }) => {
      const db = await createDevice(serverItem);
      const { actions, onQueued } = createActions(db);
      const before = await readTables(db);

      const result = await actions.markPurchased(itemId);

      expect(result).toEqual({ ok: false, reason });
      expect(await readTables(db)).toEqual(before);
      expect(onQueued).not.toHaveBeenCalled();
    },
  );

  it("answers item-deleted for a change to an item this device deleted and hasn't sent, and writes nothing", async () => {
    const db = await createDevice(EGGS);
    const { actions, onQueued } = createActions(db);
    await actions.deleteItem(EGGS_ID);
    const before = await readTables(db);

    const result = await actions.markPurchased(EGGS_ID);

    expect(result).toEqual({ ok: false, reason: 'item-deleted' });
    expect(await readTables(db)).toEqual(before);
    // For the delete alone.
    expect(onQueued).toHaveBeenCalledTimes(1);
  });

  it.each([0, 1.5, 100])(
    'answers invalid-input for a quantity of %s, and writes nothing',
    async (quantity) => {
      const db = await createDevice(EGGS);
      const { actions, onQueued } = createActions(db);
      const before = await readTables(db);

      const result = await actions.setQuantity(EGGS_ID, quantity);

      expect(result).toEqual({ ok: false, reason: 'invalid-input' });
      expect(await readTables(db)).toEqual(before);
      expect(onQueued).not.toHaveBeenCalled();
    },
  );

  // The capitals are the eggs' own ID, which would find the item if nothing
  // refused it.
  it.each([
    { case: 'a UUIDv4', itemId: '2f1c8e0a-6b3d-4f7e-9a2c-5d8b1e4f6a70' },
    { case: 'a UUIDv7 in capitals', itemId: EGGS_ID.toUpperCase() },
    { case: 'no UUID at all', itemId: 'eggs' },
  ])(
    'answers invalid-input for an item ID that is $case, and writes nothing',
    async ({ itemId }) => {
      const db = await createDevice(EGGS);
      const { actions, onQueued } = createActions(db);
      const before = await readTables(db);

      const result = await actions.markPurchased(itemId);

      expect(result).toEqual({ ok: false, reason: 'invalid-input' });
      expect(await readTables(db)).toEqual(before);
      expect(onQueued).not.toHaveBeenCalled();
    },
  );
});

describe('a rename and a move', () => {
  it.each([
    {
      case: 'renames an item, with the name as the schema trims it,',
      act: (actions: GroceryActions) =>
        actions.renameItem(EGGS_ID, '  Free-range eggs\n'),
      item: { ...EGGS, name: 'Free-range eggs', updatedAt: CLOCK_START },
      intent: {
        intent: 'RenameItem',
        ...changeToEggs(1),
        name: 'Free-range eggs',
      },
    },
    {
      case: 'moves an item to another category',
      act: (actions: GroceryActions) => actions.setCategory(EGGS_ID, 'pantry'),
      item: { ...EGGS, category: 'pantry', updatedAt: CLOCK_START },
      intent: { intent: 'SetCategory', ...changeToEggs(1), category: 'pantry' },
    },
  ])(
    '$case on top of its server row, on the screens and in the outbox, and tells the sync',
    async ({ act, item, intent }) => {
      const db = await createDevice(EGGS);
      const { actions, onQueued } = createActions(db);

      const result = await act(actions);

      expect(result).toEqual({ ok: true });
      expect(await db.items.toArray()).toEqual([item]);
      expect(await db.outbox.toArray()).toEqual([{ seq: 1, intent }]);
      expect(await db.serverItems.toArray()).toEqual([EGGS]);
      expect(onQueued).toHaveBeenCalledTimes(1);
    },
  );

  it.each([
    {
      case: 'renames',
      act: (actions: GroceryActions) =>
        actions.renameItem(EGGS_ID, 'Free-range eggs'),
      changes: { name: 'Free-range eggs' },
    },
    {
      case: 'moves',
      act: (actions: GroceryActions) => actions.setCategory(EGGS_ID, 'pantry'),
      changes: { category: 'pantry' },
    },
  ])(
    '$case a checked-off item, which stays checked off',
    async ({ act, changes }) => {
      const db = await createDevice(EGGS_CHECKED_OFF);
      const { actions } = createActions(db);

      const result = await act(actions);

      expect(result).toEqual({ ok: true });
      expect(await db.items.toArray()).toEqual([
        { ...EGGS_CHECKED_OFF, ...changes, updatedAt: CLOCK_START },
      ]);
    },
  );

  // Each changes its own field alone: sent back, the other value would make
  // the schema refuse the intent.
  it.each([
    {
      case: 'renames',
      act: (actions: GroceryActions) => actions.renameItem(EGGS_ID, 'Eggs'),
      changes: { name: 'Eggs' },
      intent: { intent: 'RenameItem', ...changeToEggs(1), name: 'Eggs' },
    },
    {
      case: 'moves',
      act: (actions: GroceryActions) => actions.setCategory(EGGS_ID, 'dairy'),
      changes: { category: 'dairy' },
      intent: { intent: 'SetCategory', ...changeToEggs(1), category: 'dairy' },
    },
  ])(
    "$case a newer server's item and keeps its other value, which this version's schemas refuse",
    async ({ act, changes, intent }) => {
      const db = await createDevice(EGGS_FROM_A_NEWER_SERVER);
      const { actions } = createActions(db);

      const result = await act(actions);

      expect(result).toEqual({ ok: true });
      expect(await db.items.toArray()).toEqual([
        { ...EGGS_FROM_A_NEWER_SERVER, ...changes, updatedAt: CLOCK_START },
      ]);
      expect(await db.outbox.toArray()).toEqual([{ seq: 1, intent }]);
    },
  );

  it.each([
    {
      case: 'an empty name',
      act: (actions: GroceryActions) => actions.renameItem(EGGS_ID, ''),
    },
    {
      case: 'a name of spaces alone',
      act: (actions: GroceryActions) => actions.renameItem(EGGS_ID, '   '),
    },
    {
      case: 'a name of 81 characters',
      act: (actions: GroceryActions) =>
        actions.renameItem(EGGS_ID, 'n'.repeat(81)),
    },
    {
      case: 'a category off the list',
      act: (actions: GroceryActions) => actions.setCategory(EGGS_ID, 'baby'),
    },
  ])('answers invalid-input for $case, and writes nothing', async ({ act }) => {
    const db = await createDevice(EGGS);
    const { actions, onQueued } = createActions(db);
    const before = await readTables(db);

    const result = await act(actions);

    expect(result).toEqual({ ok: false, reason: 'invalid-input' });
    expect(await readTables(db)).toEqual(before);
    expect(onQueued).not.toHaveBeenCalled();
  });

  it.each([
    {
      case: 'a rename',
      act: (actions: GroceryActions) =>
        actions.renameItem(EGGS_ID, 'Free-range eggs'),
    },
    {
      case: 'a move',
      act: (actions: GroceryActions) => actions.setCategory(EGGS_ID, 'pantry'),
    },
  ])(
    'answers item-deleted for $case of an item the server deleted, and writes nothing',
    async ({ act }) => {
      const db = await createDevice(EGGS_DELETED);
      const { actions, onQueued } = createActions(db);
      const before = await readTables(db);

      const result = await act(actions);

      expect(result).toEqual({ ok: false, reason: 'item-deleted' });
      expect(await readTables(db)).toEqual(before);
      expect(onQueued).not.toHaveBeenCalled();
    },
  );
});

describe('a move to a store', () => {
  it.each([
    {
      case: 'moves an item for any store to one',
      serverItem: EGGS,
      storeId: CORNER_MARKET.id,
      sent: CORNER_MARKET.id,
    },
    {
      case: "moves a store's item to another store",
      serverItem: { ...EGGS, storeId: CORNER_MARKET.id },
      storeId: FARM_STAND.id,
      sent: FARM_STAND.id,
    },
    {
      case: "moves a store's item to any store",
      serverItem: { ...EGGS, storeId: CORNER_MARKET.id },
      storeId: undefined,
      sent: null,
    },
  ])(
    '$case on top of its server row, on the screens and in the outbox, and tells the sync',
    async ({ serverItem, storeId, sent }) => {
      const db = await createDevice(serverItem);
      const { actions, onQueued } = createActions(db);

      const result = await actions.setStore(EGGS_ID, storeId);

      expect(result).toEqual({ ok: true });
      expect(await db.items.toArray()).toEqual([
        { ...EGGS, storeId, updatedAt: CLOCK_START },
      ]);
      expect(await db.outbox.toArray()).toEqual([
        {
          seq: 1,
          intent: { intent: 'SetStore', ...changeToEggs(1), storeId: sent },
        },
      ]);
      expect(await db.serverItems.toArray()).toEqual([serverItem]);
      expect(onQueued).toHaveBeenCalledTimes(1);
    },
  );

  // The clock stands still, so every move after the first sets updatedAt to
  // the time the item already has.
  it('queues three moves in a row in order, each on top of the one before it, and tells the sync of each', async () => {
    const db = await createDevice(EGGS);
    const { actions, onQueued } = createActions(db);

    const results = [
      await actions.setStore(EGGS_ID, CORNER_MARKET.id),
      await actions.setStore(EGGS_ID, undefined),
      await actions.setStore(EGGS_ID, FARM_STAND.id),
    ];

    expect(results).toEqual([{ ok: true }, { ok: true }, { ok: true }]);
    expect(await db.items.toArray()).toEqual([
      { ...EGGS, storeId: FARM_STAND.id, updatedAt: CLOCK_START },
    ]);
    const queued = await db.outbox.toArray();
    expect(queued.map(({ intent }) => intent)).toEqual([
      {
        intent: 'SetStore',
        ...changeToEggs(1),
        storeId: CORNER_MARKET.id,
      },
      { intent: 'SetStore', ...changeToEggs(2), storeId: null },
      { intent: 'SetStore', ...changeToEggs(3), storeId: FARM_STAND.id },
    ]);
    expect(onQueued).toHaveBeenCalledTimes(3);
  });

  it('answers invalid-input for an empty store ID, and writes nothing', async () => {
    const db = await createDevice({ ...EGGS, storeId: CORNER_MARKET.id });
    const { actions, onQueued } = createActions(db);
    const before = await readTables(db);

    const result = await actions.setStore(EGGS_ID, '');

    expect(result).toEqual({ ok: false, reason: 'invalid-input' });
    expect(await readTables(db)).toEqual(before);
    expect(onQueued).not.toHaveBeenCalled();
  });
});

describe('an addition, a rename, an order and a removal of a store', () => {
  // The three changes are to the kept store, and leave it with another name,
  // in another order and removed, so that a write to it would show.
  it('queues each in order, tells the sync of each, and leaves every other table as it was', async () => {
    const db = await createDeviceWithStores(CORNER_MARKET);
    const { actions, onQueued } = createActions(db);
    const before = await readTables(db);

    const results = [
      await actions.addStore({
        name: 'Farm Stand',
        aisleOrder: ['dairy', 'produce'],
      }),
      await actions.renameStore(CORNER_MARKET.id, 'Old Market'),
      await actions.setAisleOrder(CORNER_MARKET.id, ['frozen', 'produce']),
      await actions.deleteStore(CORNER_MARKET.id),
    ];

    expect(results).toEqual(Array.from({ length: 4 }, () => ({ ok: true })));
    expect(await readTables(db)).toEqual({
      ...before,
      outbox: [
        {
          seq: 1,
          intent: {
            intent: 'AddStore',
            // The action makes the store's ID first, then the mutation's.
            mutationId: testId(2),
            itemId: testId(1),
            occurredAt: CLOCK_START,
            device: TEST_DEVICE_NAME,
            name: 'Farm Stand',
            aisleOrder: ['dairy', 'produce'],
          },
        },
        {
          seq: 2,
          intent: {
            intent: 'RenameStore',
            ...changeToCornerMarket(3),
            name: 'Old Market',
          },
        },
        {
          seq: 3,
          intent: {
            intent: 'SetAisleOrder',
            ...changeToCornerMarket(4),
            aisleOrder: ['frozen', 'produce'],
          },
        },
        {
          seq: 4,
          intent: { intent: 'DeleteStore', ...changeToCornerMarket(5) },
        },
      ],
    });
    expect(onQueued).toHaveBeenCalledTimes(4);
  });

  // Nothing checks that no store has an item's ID, so this one has the eggs'.
  // The row would read the same once it's written again, but every live query
  // that reads it would run again, so the test counts the writes.
  it("writes no row of the screens', not even an item's with the store's ID", async () => {
    const db = await createDeviceWithStores({ ...CORNER_MARKET, id: EGGS.id });
    const { actions } = createActions(db);
    const onWrite = vi.fn<() => void>();
    db.items.hook('creating', onWrite);
    db.items.hook('updating', onWrite);
    db.items.hook('deleting', onWrite);

    const results = [
      await actions.renameStore(EGGS.id, 'Old Market'),
      await actions.setAisleOrder(EGGS.id, ['frozen', 'produce']),
      await actions.deleteStore(EGGS.id),
    ];

    expect(results).toEqual(Array.from({ length: 3 }, () => ({ ok: true })));
    expect(onWrite).not.toHaveBeenCalled();
  });

  // The lowest values that the schema takes.
  it('sends a new store with a name of one character and no aisles, and an order with none', async () => {
    const db = await createDeviceWithStores(CORNER_MARKET);
    const { actions } = createActions(db);

    const results = [
      await actions.addStore({ name: 'F', aisleOrder: [] }),
      await actions.setAisleOrder(CORNER_MARKET.id, []),
    ];

    expect(results).toEqual([{ ok: true }, { ok: true }]);
    const queued = await db.outbox.toArray();
    expect(queued.map(({ intent }) => intent)).toMatchObject([
      { intent: 'AddStore', name: 'F', aisleOrder: [] },
      { intent: 'SetAisleOrder', itemId: CORNER_MARKET.id, aisleOrder: [] },
    ]);
  });

  it('keeps the name as the schema trims it, for a new store and for a rename', async () => {
    const db = await createDeviceWithStores(CORNER_MARKET);
    const { actions } = createActions(db);

    await actions.addStore({ name: '  Farm Stand\t', aisleOrder: [] });
    await actions.renameStore(CORNER_MARKET.id, '\nOld Market ');

    const queued = await db.outbox.toArray();
    expect(queued.map(({ intent }) => intent)).toMatchObject([
      { intent: 'AddStore', name: 'Farm Stand' },
      { intent: 'RenameStore', name: 'Old Market' },
    ]);
  });

  // Only the outbox has the store, and only the outbox says that it has the
  // second one's name already.
  it("changes a store that this device has added and hasn't sent, and queues one rename for two to one name", async () => {
    const db = await createDevice();
    const { actions, onQueued } = createActions(db);
    await actions.addStore({ name: 'Farm Stand', aisleOrder: [] });

    const results = [
      await actions.renameStore(testId(1), 'Old Market'),
      await actions.renameStore(testId(1), 'Old Market'),
    ];

    expect(results).toEqual([{ ok: true }, { ok: true }]);
    const queued = await db.outbox.toArray();
    expect(queued.map(({ intent }) => intent.intent)).toEqual([
      'AddStore',
      'RenameStore',
    ]);
    expect(onQueued).toHaveBeenCalledTimes(2);
  });

  it.each([
    {
      case: 'the name it has',
      store: CORNER_MARKET,
      act: (actions: GroceryActions) =>
        actions.renameStore(CORNER_MARKET.id, 'Corner Market'),
    },
    {
      case: 'the name it has, with space around it',
      store: CORNER_MARKET,
      act: (actions: GroceryActions) =>
        actions.renameStore(CORNER_MARKET.id, ' Corner Market\n'),
    },
    {
      case: 'the order it has',
      store: CORNER_MARKET,
      act: (actions: GroceryActions) =>
        actions.setAisleOrder(CORNER_MARKET.id, [
          'produce',
          'bakery',
          'frozen',
        ]),
    },
    {
      case: 'a removal of a removed one',
      store: CORNER_MARKET_REMOVED,
      act: (actions: GroceryActions) => actions.deleteStore(CORNER_MARKET.id),
    },
  ])(
    'answers ok for $case, and writes nothing and never calls onQueued',
    async ({ store, act }) => {
      const db = await createDeviceWithStores(store);
      const { actions, onQueued } = createActions(db);
      const before = await readTables(db);

      const result = await act(actions);

      expect(result).toEqual({ ok: true });
      expect(await readTables(db)).toEqual(before);
      expect(onQueued).not.toHaveBeenCalled();
    },
  );

  it.each([
    {
      case: 'a new store with a name of spaces alone',
      act: (actions: GroceryActions) =>
        actions.addStore({ name: '   ', aisleOrder: [] }),
    },
    {
      case: 'a new store with a name of 41 characters',
      act: (actions: GroceryActions) =>
        actions.addStore({ name: 'n'.repeat(41), aisleOrder: [] }),
    },
    {
      case: 'a new store with an aisle twice',
      act: (actions: GroceryActions) =>
        actions.addStore({
          name: 'Farm Stand',
          aisleOrder: ['dairy', 'produce', 'dairy'],
        }),
    },
    {
      case: 'a rename to spaces alone',
      act: (actions: GroceryActions) =>
        actions.renameStore(CORNER_MARKET.id, '   '),
    },
    {
      case: 'an order with an aisle twice',
      act: (actions: GroceryActions) =>
        actions.setAisleOrder(CORNER_MARKET.id, ['dairy', 'produce', 'dairy']),
    },
    {
      case: "an order with an aisle that this version doesn't know",
      act: (actions: GroceryActions) =>
        actions.setAisleOrder(CORNER_MARKET.id, ['dairy', 'baby']),
    },
  ])('answers invalid-input for $case, and writes nothing', async ({ act }) => {
    const db = await createDeviceWithStores(CORNER_MARKET);
    const { actions, onQueued } = createActions(db);
    const before = await readTables(db);

    const result = await act(actions);

    expect(result).toEqual({ ok: false, reason: 'invalid-input' });
    expect(await readTables(db)).toEqual(before);
    expect(onQueued).not.toHaveBeenCalled();
  });

  it.each([
    {
      change: 'a rename',
      act: (actions: GroceryActions) =>
        actions.renameStore(NOBODYS_ID, 'Old Market'),
    },
    {
      change: 'an order',
      act: (actions: GroceryActions) =>
        actions.setAisleOrder(NOBODYS_ID, ['dairy']),
    },
    {
      change: 'a removal',
      act: (actions: GroceryActions) => actions.deleteStore(NOBODYS_ID),
    },
  ])(
    'answers store-not-found for $change with an ID that no store has, and writes nothing',
    async ({ act }) => {
      const db = await createDeviceWithStores(CORNER_MARKET);
      const { actions, onQueued } = createActions(db);
      const before = await readTables(db);

      const result = await act(actions);

      expect(result).toEqual({ ok: false, reason: 'store-not-found' });
      expect(await readTables(db)).toEqual(before);
      expect(onQueued).not.toHaveBeenCalled();
    },
  );

  it.each([
    {
      change: 'a rename',
      act: (actions: GroceryActions) =>
        actions.renameStore(CORNER_MARKET.id, 'Old Market'),
    },
    {
      change: 'an order',
      act: (actions: GroceryActions) =>
        actions.setAisleOrder(CORNER_MARKET.id, ['dairy']),
    },
  ])(
    "answers store-deleted for $change of a store that this device has removed and hasn't sent, and writes nothing",
    async ({ act }) => {
      const db = await createDeviceWithStores(CORNER_MARKET);
      const { actions, onQueued } = createActions(db);
      await actions.deleteStore(CORNER_MARKET.id);
      const before = await readTables(db);

      const result = await act(actions);

      expect(result).toEqual({ ok: false, reason: 'store-deleted' });
      expect(await readTables(db)).toEqual(before);
      // For the removal alone.
      expect(onQueued).toHaveBeenCalledTimes(1);
    },
  );

  it.each(['shortName', 'deviceName'] as const)(
    'answers not-set-up for a new store and for a rename on a device with no %s, and writes nothing',
    async (key) => {
      const db = await createDeviceWithStores(CORNER_MARKET);
      await db.meta.delete(key);
      const { actions, onQueued } = createActions(db);
      const before = await readTables(db);

      const results = [
        await actions.addStore({ name: 'Farm Stand', aisleOrder: [] }),
        await actions.renameStore(CORNER_MARKET.id, 'Old Market'),
      ];

      expect(results).toEqual([
        { ok: false, reason: 'not-set-up' },
        { ok: false, reason: 'not-set-up' },
      ]);
      expect(await readTables(db)).toEqual(before);
      expect(onQueued).not.toHaveBeenCalled();
    },
  );
});

describe('a pin, a hiding and a ranking of a staple', () => {
  // The pin comes last, so that the staple doesn't end where the kept one
  // stands: a write to the kept one would show.
  it('queues each in order, tells the sync of each, and leaves every other table as it was', async () => {
    const db = await createDeviceWithStaple(EGGS_STAPLE);
    const { actions, onQueued } = createActions(db);
    const before = await readTables(db);

    const results = [
      await actions.hideStaple(EGGS_STAPLE.id),
      await actions.rankStaple(EGGS_STAPLE.id),
      await actions.pinStaple(EGGS_STAPLE.id),
    ];

    expect(results).toEqual([{ ok: true }, { ok: true }, { ok: true }]);
    expect(await readTables(db)).toEqual({
      ...before,
      outbox: [
        { seq: 1, intent: { intent: 'HideStaple', ...changeToEggsStaple(1) } },
        { seq: 2, intent: { intent: 'RankStaple', ...changeToEggsStaple(2) } },
        { seq: 3, intent: { intent: 'PinStaple', ...changeToEggsStaple(3) } },
      ],
    });
    expect(onQueued).toHaveBeenCalledTimes(3);
  });

  it.each([
    {
      placement: 'pinned',
      act: (actions: GroceryActions) => actions.pinStaple(EGGS_STAPLE.id),
    },
    {
      placement: 'hidden',
      act: (actions: GroceryActions) => actions.hideStaple(EGGS_STAPLE.id),
    },
    {
      placement: 'ranked',
      act: (actions: GroceryActions) => actions.rankStaple(EGGS_STAPLE.id),
    },
  ])(
    'answers ok for a staple that is $placement already, and writes nothing and never calls onQueued',
    async ({ placement, act }) => {
      const db = await createDeviceWithStaple({ ...EGGS_STAPLE, placement });
      const { actions, onQueued } = createActions(db);
      const before = await readTables(db);

      const result = await act(actions);

      expect(result).toEqual({ ok: true });
      expect(await readTables(db)).toEqual(before);
      expect(onQueued).not.toHaveBeenCalled();
    },
  );

  // The kept staple still says ranked, and only the outbox says it's pinned.
  it('queues one pin for two of one staple before a sync', async () => {
    const db = await createDeviceWithStaple(EGGS_STAPLE);
    const { actions, onQueued } = createActions(db);

    const results = [
      await actions.pinStaple(EGGS_STAPLE.id),
      await actions.pinStaple(EGGS_STAPLE.id),
    ];

    expect(results).toEqual([{ ok: true }, { ok: true }]);
    expect(await db.outbox.toArray()).toEqual([
      { seq: 1, intent: { intent: 'PinStaple', ...changeToEggsStaple(1) } },
    ]);
    expect(onQueued).toHaveBeenCalledTimes(1);
  });

  it.each([
    {
      case: "an item's ID",
      createCase: () => createDeviceWithStaple(EGGS_STAPLE),
      stapleId: EGGS_ID,
    },
    {
      case: "a staple's ID on a device with no catalog",
      createCase: () => createDevice(EGGS),
      stapleId: EGGS_STAPLE.id,
    },
  ])(
    'answers staple-not-found for a pin with $case, and writes nothing',
    async ({ createCase, stapleId }) => {
      const db = await createCase();
      const { actions, onQueued } = createActions(db);
      const before = await readTables(db);

      const result = await actions.pinStaple(stapleId);

      expect(result).toEqual({ ok: false, reason: 'staple-not-found' });
      expect(await readTables(db)).toEqual(before);
      expect(onQueued).not.toHaveBeenCalled();
    },
  );

  it.each(['shortName', 'deviceName'] as const)(
    'answers not-set-up for a pin on a device with no %s, and writes nothing',
    async (key) => {
      const db = await createDeviceWithStaple(EGGS_STAPLE);
      await db.meta.delete(key);
      const { actions, onQueued } = createActions(db);
      const before = await readTables(db);

      const result = await actions.pinStaple(EGGS_STAPLE.id);

      expect(result).toEqual({ ok: false, reason: 'not-set-up' });
      expect(await readTables(db)).toEqual(before);
      expect(onQueued).not.toHaveBeenCalled();
    },
  );
});

describe('addStaple', () => {
  it.each([
    {
      case: "adds one more of the needed item with the staple's name",
      serverItem: EGGS,
      answer: { ok: true, kind: 'one-more', quantity: 3 },
      item: { ...EGGS, quantity: 3, updatedAt: CLOCK_START },
      intent: { intent: 'SetQuantity', ...changeToEggs(1), quantity: 3 },
    },
    {
      case: 'puts the bought item back with the quantity and the notes it had',
      serverItem: EGGS_CHECKED_OFF,
      answer: { ok: true, kind: 'back', quantity: 2 },
      item: { ...EGGS, updatedAt: CLOCK_START },
      intent: { intent: 'NeedAgain', ...changeToEggs(1) },
    },
    {
      case: 'adds a new item, 1 of it with no notes, when the server has only a removed one',
      serverItem: EGGS_DELETED,
      answer: { ok: true, kind: 'new', quantity: 1 },
      item: {
        ...BREAD_ADDED,
        name: 'eGGS',
        category: 'dairy',
        quantity: 1,
        notes: '',
      },
      intent: {
        ...ADD_BREAD,
        name: 'eGGS',
        category: 'dairy',
        quantity: 1,
        notes: '',
      },
    },
  ])(
    '$case, on the screens and in the outbox, answers which and how many, and tells the sync',
    async ({ serverItem, answer, item, intent }) => {
      const db = await createDevice(serverItem);
      const { actions, onQueued } = createActions(db);

      const result = await actions.addStaple(EGGS_TAPPED);

      expect(result).toEqual(answer);
      expect(await db.items.toArray()).toEqual([item]);
      expect(await db.outbox.toArray()).toEqual([{ seq: 1, intent }]);
      expect(onQueued).toHaveBeenCalledTimes(1);
    },
  );

  it('adds one more of the first of two needed items, and answers how many the two ask for together', async () => {
    const more: LocalItem = {
      ...EGGS,
      id: '01a222a5-7c3b-7d19-8f64-0a5e2b9d4c81',
      name: 'EGGS',
      quantity: 4,
    };
    const db = await createDevice(EGGS, more);
    const { actions } = createActions(db);

    const result = await actions.addStaple(EGGS_TAPPED);

    expect(result).toEqual({ ok: true, kind: 'one-more', quantity: 7 });
    expect(await db.items.toArray()).toEqual([
      { ...EGGS, quantity: 3, updatedAt: CLOCK_START },
      more,
    ]);
  });

  it('adds a new item once this device has removed the one with that name', async () => {
    const db = await createDevice(EGGS);
    const { actions } = createActions(db);
    await actions.deleteItem(EGGS_ID);

    const result = await actions.addStaple(EGGS_TAPPED);

    expect(result).toEqual({ ok: true, kind: 'new', quantity: 1 });
    const queued = await db.outbox.toArray();
    expect(queued.map(({ intent }) => intent.intent)).toEqual([
      'DeleteItem',
      'AddItem',
    ]);
  });

  // Neither tap waits for the other, as two taps' handlers don't, so the
  // second begins before the first has written anything: only a choice made in
  // the change's own transaction sees the first one's item.
  it('adds one item, then one more of it, for two taps at once', async () => {
    const db = await createDevice();
    const { actions, onQueued } = createActions(db);

    const results = await Promise.all([
      actions.addStaple({ name: 'Bread', category: 'bakery' }),
      actions.addStaple({ name: 'Bread', category: 'bakery' }),
    ]);

    expect(results).toEqual([
      { ok: true, kind: 'new', quantity: 1 },
      { ok: true, kind: 'one-more', quantity: 2 },
    ]);
    expect(await db.outbox.toArray()).toEqual([
      { seq: 1, intent: { ...ADD_BREAD, quantity: 1, notes: '' } },
      {
        seq: 2,
        intent: {
          intent: 'SetQuantity',
          mutationId: testId(3),
          itemId: ADD_BREAD.itemId,
          occurredAt: CLOCK_START,
          device: TEST_DEVICE_NAME,
          quantity: 2,
        },
      },
    ]);
    expect(onQueued).toHaveBeenCalledTimes(2);
  });

  it('answers invalid-input for one more than 99, writes nothing and never calls onQueued', async () => {
    const db = await createDevice({ ...EGGS, quantity: 99 });
    const { actions, onQueued } = createActions(db);
    const before = await readTables(db);

    const result = await actions.addStaple(EGGS_TAPPED);

    expect(result).toEqual({ ok: false, reason: 'invalid-input' });
    expect(await readTables(db)).toEqual(before);
    expect(onQueued).not.toHaveBeenCalled();
  });
});

describe('one transaction', () => {
  it.each([
    {
      change: 'a check-off',
      act: (actions: GroceryActions) => actions.markPurchased(EGGS_ID),
      intent: { intent: 'MarkPurchased', ...changeToEggs(1) },
    },
    {
      change: 'a tap on a staple',
      act: (actions: GroceryActions) => actions.addStaple(EGGS_TAPPED),
      intent: { intent: 'SetQuantity', ...changeToEggs(1), quantity: 3 },
    },
  ])(
    'calls onQueued once for $change, with no transaction open, and it finds the entry',
    async ({ act, intent }) => {
      const db = await createDevice(EGGS);
      const transactions: Transaction[] = [];
      const outboxReads: Promise<OutboxEntry[]>[] = [];
      const actions = createGroceryActions({
        db,
        now: createTestClock().now,
        newId: createTestIds(),
        // A read made inside the transaction would join it and find the entry
        // too, so only the open transaction tells the two apart. Dexie types
        // currentTransaction as never null, and it is null outside one.
        onQueued: () => {
          transactions.push(Dexie.currentTransaction);
          outboxReads.push(db.outbox.toArray());
        },
      });

      await act(actions);

      expect(transactions).toEqual([null]);
      expect(await Promise.all(outboxReads)).toEqual([[{ seq: 1, intent }]]);
    },
  );

  it.each([
    {
      change: 'the end of a trip',
      act: (actions: GroceryActions) => actions.endTrip(),
    },
    {
      change: 'the end of a session',
      act: (actions: GroceryActions) => actions.endSession(testId(1)),
    },
  ])(
    'calls onQueued once for $change, with no transaction open, and it finds the end',
    async ({ act }) => {
      const db = await createDevice();
      const transactions: Transaction[] = [];
      const endsReads: Promise<readonly string[] | undefined>[] = [];
      const actions = createGroceryActions({
        db,
        now: createTestClock().now,
        newId: createTestIds(),
        // Null outside a transaction, as the test above says.
        onQueued: () => {
          transactions.push(Dexie.currentTransaction);
          endsReads.push(readMeta(db, 'endedSessions'));
        },
      });
      await actions.startTrip(CORNER_MARKET.id);

      await act(actions);

      expect(transactions).toEqual([null]);
      expect(await Promise.all(endsReads)).toEqual([[testId(1)]]);
    },
  );

  it("leaves no entry when the screens' row fails to write", async () => {
    const db = await createDevice();
    const { actions, onQueued } = createActions(db);
    // As a full disk would refuse it, after the entry's write has succeeded.
    db.items.hook('creating', () => {
      throw new Error('The disk is full');
    });

    const added = actions.addItem(BREAD);

    await expect(added).rejects.toThrow('The disk is full');
    expect(await db.outbox.toArray()).toEqual([]);
    expect(onQueued).not.toHaveBeenCalled();
  });

  it('leaves no row on the screens when the entry fails to write', async () => {
    const db = await createDevice();
    const { actions, onQueued } = createActions(db);
    db.outbox.hook('creating', () => {
      throw new Error('The disk is full');
    });

    const added = actions.addItem(BREAD);

    await expect(added).rejects.toThrow('The disk is full');
    expect(await db.items.toArray()).toEqual([]);
    expect(onQueued).not.toHaveBeenCalled();
  });

  // A trip that went without its end would leave the banner up, and an end
  // without its trip would take it down while we're still out.
  it.each([
    {
      what: "its session's end",
      refuse: (db: GroceryDb) => {
        db.meta.hook('creating', (key) => {
          if (key === 'endedSessions') throw new Error('The disk is full');
        });
      },
    },
    {
      what: 'the trip',
      refuse: (db: GroceryDb) => {
        db.meta.hook('deleting', (key) => {
          if (key === 'trip') throw new Error('The disk is full');
        });
      },
    },
  ])(
    "keeps the trip on, with no end of its session, when $what can't be written",
    async ({ refuse }) => {
      const db = await createDevice();
      const { actions, onQueued } = createActions(db);
      await actions.startTrip(CORNER_MARKET.id);
      const during = await readTables(db);
      refuse(db);

      const ended = actions.endTrip();

      await expect(ended).rejects.toThrow('The disk is full');
      expect(await readTables(db)).toEqual(during);
      expect(onQueued).not.toHaveBeenCalled();
    },
  );
});

describe('a device that is not set up', () => {
  it.each<{ case: string; meta: MetaRow[] }>([
    {
      case: 'no short name',
      meta: [{ key: 'deviceName', value: TEST_DEVICE_NAME }],
    },
    {
      case: 'no device name',
      meta: [{ key: 'shortName', value: TEST_SHORT_NAME }],
    },
  ])(
    'answers not-set-up with $case to an addition, a check-off of an item on the screens and a tap on a staple, and writes nothing',
    async ({ meta }) => {
      const db = createTestDb();
      await db.meta.bulkPut(meta);
      await db.serverItems.put(EGGS);
      await refreshItems(db, [EGGS_ID]);
      const { actions, onQueued } = createActions(db);
      const before = await readTables(db);

      const results = [
        await actions.addItem(BREAD),
        await actions.markPurchased(EGGS_ID),
        await actions.addStaple(EGGS_TAPPED),
      ];

      expect(results).toEqual([
        { ok: false, reason: 'not-set-up' },
        { ok: false, reason: 'not-set-up' },
        { ok: false, reason: 'not-set-up' },
      ]);
      expect(await readTables(db)).toEqual(before);
      expect(onQueued).not.toHaveBeenCalled();
    },
  );
});

describe('setDeviceName', () => {
  it('keeps a good name on a device that has none', async () => {
    const db = createTestDb();
    const { actions } = createActions(db);

    const result = await actions.setDeviceName('kitchen-tablet');

    expect(result).toEqual({ ok: true });
    expect(await readMeta(db, 'deviceName')).toBe('kitchen-tablet');
  });

  it('renames a set-up device and leaves the rest of what it knows', async () => {
    const db = createTestDb();
    await setUpDevice(db);
    await db.meta.put({ key: 'cursor', value: 41 });
    const { actions } = createActions(db);

    const result = await actions.setDeviceName('kitchen-tablet');

    expect(result).toEqual({ ok: true });
    expect(await db.meta.toArray()).toEqual([
      { key: 'cursor', value: 41 },
      { key: 'deviceName', value: 'kitchen-tablet' },
      { key: 'shortName', value: TEST_SHORT_NAME },
    ]);
  });

  it.each([
    { case: 'an empty one', name: '' },
    { case: 'one with a capital', name: 'Kitchen-tablet' },
    { case: 'one with a space', name: 'kitchen tablet' },
    { case: 'one of 33 characters', name: 'k'.repeat(33) },
  ])('refuses $case as invalid-input, and keeps nothing', async ({ name }) => {
    const db = createTestDb();
    await setUpDevice(db);
    const { actions } = createActions(db);
    const before = await readTables(db);

    const result = await actions.setDeviceName(name);

    expect(result).toEqual({ ok: false, reason: 'invalid-input' });
    expect(await readTables(db)).toEqual(before);
  });
});

describe('startTrip and endTrip', () => {
  it('keeps the store, when the trip began, to the millisecond, and a new ID for its session, leaves everything else as it was and never calls onQueued', async () => {
    const db = await createDeviceWithStores(CORNER_MARKET);
    const clock = createTestClock();
    const { actions, onQueued } = createActions(db, clock);
    const before = await readTables(db);
    clock.advance(PAST_THE_SECOND);

    const result = await actions.startTrip(CORNER_MARKET.id);

    expect(result).toEqual({ ok: true });
    expect(await readTables(db)).toEqual({
      ...before,
      // In the order of their keys, which puts trip last.
      meta: [
        ...before.meta,
        {
          key: 'trip',
          value: {
            storeId: CORNER_MARKET.id,
            startedAt: CLOCK_PAST_THE_SECOND,
            sessionId: testId(1),
          },
        },
      ],
    });
    expect(onQueued).not.toHaveBeenCalled();
  });

  it("takes the place of a trip that's on, with a time and a session of its own", async () => {
    const db = await createDeviceWithStores(CORNER_MARKET, FARM_STAND);
    const clock = createTestClock();
    const { actions } = createActions(db, clock);
    await actions.startTrip(CORNER_MARKET.id);
    const first = await readMeta(db, 'trip');
    clock.advance(PAST_THE_SECOND);

    await actions.startTrip(FARM_STAND.id);

    expect({ first, second: await readMeta(db, 'trip') }).toEqual({
      first: {
        storeId: CORNER_MARKET.id,
        startedAt: CLOCK_START,
        sessionId: testId(1),
      },
      second: {
        storeId: FARM_STAND.id,
        startedAt: CLOCK_PAST_THE_SECOND,
        sessionId: testId(2),
      },
    });
  });

  it("ends the trip, keeps its session's end for the next sync, leaves everything else as it was, and calls onQueued once", async () => {
    const db = await createDeviceWithStores(CORNER_MARKET);
    const { actions, onQueued } = createActions(db);
    const before = await readTables(db);
    await actions.startTrip(CORNER_MARKET.id);

    const result = await actions.endTrip();

    expect(result).toEqual({ ok: true });
    expect(await readTables(db)).toEqual({
      ...before,
      meta: withRow(before.meta, { key: 'endedSessions', value: [testId(1)] }),
    });
    expect(onQueued).toHaveBeenCalledTimes(1);
  });

  it('ends a trip that an app from before the sessions started, keeps no end and never calls onQueued', async () => {
    const db = await createDeviceWithStores(CORNER_MARKET);
    const { actions, onQueued } = createActions(db);
    const before = await readTables(db);
    await db.meta.put({
      key: 'trip',
      value: { storeId: CORNER_MARKET.id, startedAt: CLOCK_START },
    });

    const result = await actions.endTrip();

    expect(result).toEqual({ ok: true });
    expect(await readTables(db)).toEqual(before);
    expect(onQueued).not.toHaveBeenCalled();
  });

  it('answers ok to an end with no trip on, writes nothing and never calls onQueued', async () => {
    const db = await createDeviceWithStores(CORNER_MARKET);
    const { actions, onQueued } = createActions(db);
    const before = await readTables(db);

    const result = await actions.endTrip();

    expect(result).toEqual({ ok: true });
    expect(await readTables(db)).toEqual(before);
    expect(onQueued).not.toHaveBeenCalled();
  });

  it('starts and ends a trip on a device with no short name and no device name', async () => {
    const db = createTestDb();
    const { actions } = createActions(db);

    const started = await actions.startTrip(CORNER_MARKET.id);
    const during = await db.meta.toArray();
    const ended = await actions.endTrip();

    expect({ started, during, ended, after: await db.meta.toArray() }).toEqual({
      started: { ok: true },
      during: [
        {
          key: 'trip',
          value: {
            storeId: CORNER_MARKET.id,
            startedAt: CLOCK_START,
            sessionId: testId(1),
          },
        },
      ],
      ended: { ok: true },
      after: [{ key: 'endedSessions', value: [testId(1)] }],
    });
  });
});

describe('endSession', () => {
  it("keeps each session's end for the next sync, once and in order, calls onQueued each time, and leaves this device's trip on and everything else as it was", async () => {
    const db = await createDeviceWithStores(CORNER_MARKET);
    const { actions, onQueued } = createActions(db);
    await actions.startTrip(CORNER_MARKET.id);
    const before = await readTables(db);

    const results = [
      await actions.endSession(ANOTHER_PHONES_SESSION_ID),
      await actions.endSession(ANOTHER_PHONES_SESSION_ID),
      await actions.endSession(testId(1)),
    ];

    expect(results).toEqual([{ ok: true }, { ok: true }, { ok: true }]);
    expect(await readTables(db)).toEqual({
      ...before,
      meta: withRow(before.meta, {
        key: 'endedSessions',
        value: [ANOTHER_PHONES_SESSION_ID, testId(1)],
      }),
    });
    expect(onQueued).toHaveBeenCalledTimes(3);
  });

  // Neither waits for the other, as a tap's handler waits for no other tap's.
  it('keeps both of two ends that are asked for at once', async () => {
    const db = await createDevice();
    const { actions } = createActions(db);

    await Promise.all([
      actions.endSession(ANOTHER_PHONES_SESSION_ID),
      actions.endSession(testId(1)),
    ]);

    expect(await readMeta(db, 'endedSessions')).toEqual([
      ANOTHER_PHONES_SESSION_ID,
      testId(1),
    ]);
  });
});

describe('dismissRejected', () => {
  it('removes that one row from rejected and leaves the others', async () => {
    const db = createTestDb();
    await db.rejected.bulkPut([
      refusedCheckOff(3),
      refusedCheckOff(5),
      refusedCheckOff(8),
    ]);
    const { actions } = createActions(db);

    await actions.dismissRejected(5);

    expect(await db.rejected.toArray()).toEqual([
      refusedCheckOff(3),
      refusedCheckOff(8),
    ]);
  });
});
