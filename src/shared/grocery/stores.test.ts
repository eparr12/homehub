import { assert, describe, expect, it } from 'vitest';
import type { GroceryIntent, StoreIntent } from './intents.ts';
import { applyStoreIntent, isStoreIntent, type Store } from './stores.ts';

const STORE_ID = '01a21c03-6f1d-7e85-9b24-c0d7a3e5f816';
const OTHER_ID = '01a1f3c8-0b5e-7a17-8d62-e4c9b1f7a035';

// The store the intents name, in each state the table has. The stores here are
// made up, as in every test: ours are in no file (GIT-7).
const CORNER_MARKET: Store = {
  id: STORE_ID,
  name: 'Corner Market',
  aisleOrder: ['produce', 'bakery', 'frozen'],
  isDeleted: false,
};
const REMOVED: Store = { ...CORNER_MARKET, isDeleted: true };
// A device's copy of what only a newer server sends: an aisle off this
// version's list, and a field this version has never heard of.
const FROM_A_NEWER_SERVER = {
  ...CORNER_MARKET,
  aisleOrder: ['garden', 'produce'],
  opensAt: '07:00',
};

// What every intent below carries. Each names the store, or the item that has
// its ID.
const CHANGE = {
  mutationId: '01a222eb-abc0-7d58-a2e7-4f19c6b03d8e',
  itemId: STORE_ID,
  occurredAt: '2026-11-28T18:41:27.530Z',
  device: 'alex-phone',
} as const;
const ADD_STORE = {
  intent: 'AddStore',
  ...CHANGE,
  name: 'Farm Stand',
  aisleOrder: ['dairy', 'produce'],
} as const satisfies StoreIntent;
const RENAME_STORE = {
  intent: 'RenameStore',
  ...CHANGE,
  name: 'Farm Stand',
} as const satisfies StoreIntent;
const SET_AISLE_ORDER = {
  intent: 'SetAisleOrder',
  ...CHANGE,
  aisleOrder: ['dairy', 'produce'],
} as const satisfies StoreIntent;
const DELETE_STORE = {
  intent: 'DeleteStore',
  ...CHANGE,
} as const satisfies StoreIntent;

const STORE_INTENTS = [ADD_STORE, RENAME_STORE, SET_AISLE_ORDER, DELETE_STORE];
const OTHER_INTENTS: readonly GroceryIntent[] = [
  {
    intent: 'AddItem',
    ...CHANGE,
    name: 'Eggs',
    category: 'dairy',
    quantity: 2,
    notes: 'Brown, a dozen',
    storeId: STORE_ID,
  },
  { intent: 'MarkPurchased', ...CHANGE },
  { intent: 'NeedAgain', ...CHANGE },
  { intent: 'SetQuantity', ...CHANGE, quantity: 4 },
  { intent: 'EditNotes', ...CHANGE, notes: 'Free range' },
  { intent: 'DeleteItem', ...CHANGE },
  { intent: 'RenameItem', ...CHANGE, name: 'Free-range eggs' },
  { intent: 'SetCategory', ...CHANGE, category: 'pantry' },
  // An item's, though it names a store.
  { intent: 'SetStore', ...CHANGE, storeId: STORE_ID },
  { intent: 'PinStaple', ...CHANGE },
  { intent: 'HideStaple', ...CHANGE },
  { intent: 'RankStaple', ...CHANGE },
];

/** A copy of the store that no code can write to, as a schema's output is. */
function frozen<S extends Store>(store: S): S {
  return Object.freeze({
    ...store,
    aisleOrder: Object.freeze([...store.aisleOrder]),
  });
}

describe('isStoreIntent', () => {
  it.each([
    ...OTHER_INTENTS.map((intent) => ({ intent, answer: false })),
    ...STORE_INTENTS.map((intent) => ({ intent, answer: true })),
  ])('answers $answer for $intent.intent', ({ intent, answer }) => {
    expect(isStoreIntent(intent)).toBe(answer);
  });
});

describe('applyStoreIntent', () => {
  it.each<{
    does: string;
    store: Store | undefined;
    intent: StoreIntent;
    returns: Store;
  }>([
    {
      does: 'adds the store it describes, for an ID that has none',
      store: undefined,
      intent: ADD_STORE,
      returns: {
        id: STORE_ID,
        name: 'Farm Stand',
        aisleOrder: ['dairy', 'produce'],
        isDeleted: false,
      },
    },
    {
      does: "adds a store that keeps the categories' own order",
      store: undefined,
      intent: { ...ADD_STORE, aisleOrder: [] },
      returns: {
        id: STORE_ID,
        name: 'Farm Stand',
        aisleOrder: [],
        isDeleted: false,
      },
    },
    {
      does: 'gives the store its new name',
      store: CORNER_MARKET,
      intent: RENAME_STORE,
      returns: { ...CORNER_MARKET, name: 'Farm Stand' },
    },
    {
      does: 'renames a store whose name differs only in a capital letter',
      store: CORNER_MARKET,
      intent: { ...RENAME_STORE, name: 'Corner market' },
      returns: { ...CORNER_MARKET, name: 'Corner market' },
    },
    {
      does: 'puts other aisles in the place of the ones it had',
      store: CORNER_MARKET,
      intent: SET_AISLE_ORDER,
      returns: { ...CORNER_MARKET, aisleOrder: ['dairy', 'produce'] },
    },
    {
      does: 'takes the same aisles in another order',
      store: CORNER_MARKET,
      intent: {
        ...SET_AISLE_ORDER,
        aisleOrder: ['produce', 'frozen', 'bakery'],
      },
      returns: {
        ...CORNER_MARKET,
        aisleOrder: ['produce', 'frozen', 'bakery'],
      },
    },
    {
      does: 'takes an order that goes on where the one it had ends',
      store: CORNER_MARKET,
      intent: {
        ...SET_AISLE_ORDER,
        aisleOrder: ['produce', 'bakery', 'frozen', 'dairy'],
      },
      returns: {
        ...CORNER_MARKET,
        aisleOrder: ['produce', 'bakery', 'frozen', 'dairy'],
      },
    },
    {
      does: 'takes an order that ends sooner than the one it had',
      store: CORNER_MARKET,
      intent: { ...SET_AISLE_ORDER, aisleOrder: ['produce', 'bakery'] },
      returns: { ...CORNER_MARKET, aisleOrder: ['produce', 'bakery'] },
    },
    {
      does: "gives the store the categories' own order back",
      store: CORNER_MARKET,
      intent: { ...SET_AISLE_ORDER, aisleOrder: [] },
      returns: { ...CORNER_MARKET, aisleOrder: [] },
    },
    {
      does: 'makes the store a tombstone, which keeps its name and its order',
      store: CORNER_MARKET,
      intent: DELETE_STORE,
      returns: { ...CORNER_MARKET, isDeleted: true },
    },
    // What a newer server sent stays, but for what the intent sets.
    {
      does: "renames a newer server's store, and keeps the aisle and the field this version doesn't know",
      store: FROM_A_NEWER_SERVER,
      intent: RENAME_STORE,
      returns: { ...FROM_A_NEWER_SERVER, name: 'Farm Stand' },
    },
    {
      does: "puts a newer server's store in order, and keeps the field this version doesn't know",
      store: FROM_A_NEWER_SERVER,
      intent: SET_AISLE_ORDER,
      returns: { ...FROM_A_NEWER_SERVER, aisleOrder: ['dairy', 'produce'] },
    },
    {
      does: "makes a newer server's store a tombstone, and keeps the aisle and the field this version doesn't know",
      store: FROM_A_NEWER_SERVER,
      intent: DELETE_STORE,
      returns: { ...FROM_A_NEWER_SERVER, isDeleted: true },
    },
  ])('$intent.intent $does', ({ store, intent, returns }) => {
    const given = store === undefined ? undefined : frozen(store);

    expect(applyStoreIntent(given, Object.freeze(intent))).toEqual({
      ok: true,
      store: returns,
    });
  });

  // So that the push and an action can tell no change with ===.
  it.each<{ what: string; store: Store; intent: StoreIntent }>([
    {
      what: 'the name it has already',
      store: CORNER_MARKET,
      intent: { ...RENAME_STORE, name: 'Corner Market' },
    },
    {
      what: 'the order it has already',
      store: CORNER_MARKET,
      intent: {
        ...SET_AISLE_ORDER,
        aisleOrder: ['produce', 'bakery', 'frozen'],
      },
    },
    {
      what: 'no aisles, when it had none',
      store: { ...CORNER_MARKET, aisleOrder: [] },
      intent: { ...SET_AISLE_ORDER, aisleOrder: [] },
    },
    {
      what: 'a removal, when it was removed already',
      store: REMOVED,
      intent: DELETE_STORE,
    },
  ])(
    'hands back the very store it was given for a $intent.intent that brings $what',
    ({ store, intent }) => {
      const outcome = applyStoreIntent(store, intent);

      assert(outcome.ok, `applyStoreIntent refused ${intent.intent}`);
      expect(outcome.store).toBe(store);
    },
  );

  it.each<{
    state: string;
    store: Store | undefined;
    intent: StoreIntent;
    reason: string;
  }>([
    {
      state: 'an ID that has a store',
      store: CORNER_MARKET,
      intent: ADD_STORE,
      reason: 'store-exists',
    },
    // An ID is never used twice.
    {
      state: 'the ID of a removed store',
      store: REMOVED,
      intent: ADD_STORE,
      reason: 'store-exists',
    },
    ...[RENAME_STORE, SET_AISLE_ORDER, DELETE_STORE].map((intent) => ({
      state: 'no store',
      store: undefined,
      intent,
      reason: 'store-not-found',
    })),
    ...[RENAME_STORE, SET_AISLE_ORDER].map((intent) => ({
      state: 'a removed store',
      store: REMOVED,
      intent,
      reason: 'store-deleted',
    })),
    // What these two ask for is there already, but the store is gone.
    {
      state: 'a removed store that has the name already',
      store: REMOVED,
      intent: { ...RENAME_STORE, name: 'Corner Market' },
      reason: 'store-deleted',
    },
    {
      state: 'a removed store that has the order already',
      store: REMOVED,
      intent: {
        ...SET_AISLE_ORDER,
        aisleOrder: ['produce', 'bakery', 'frozen'],
      },
      reason: 'store-deleted',
    },
  ])(
    'refuses $intent.intent for $state as $reason',
    ({ store, intent, reason }) => {
      expect(applyStoreIntent(store, intent)).toEqual({ ok: false, reason });
    },
  );

  it.each(
    STORE_INTENTS.flatMap((intent) => [
      { state: 'a store', store: { ...CORNER_MARKET, id: OTHER_ID }, intent },
      {
        state: 'a removed store',
        store: { ...REMOVED, id: OTHER_ID },
        intent,
      },
    ]),
  )(
    "throws for $intent.intent given $state that isn't the one it names",
    ({ store, intent }) => {
      expect(() => applyStoreIntent(store, intent)).toThrow(
        /isn't the one the intent names/,
      );
    },
  );
});
