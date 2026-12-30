import { assert, describe, expect, it } from 'vitest';
import type { GroceryIntent, ItemIntent } from './intents.ts';
import { groceryItemSchema, type GroceryItem } from './item.ts';
import { applyIntent } from './reducer.ts';

// Who the caller says made each change. The items below were added by someone
// else, on another device, so a change that writes either field shows.
const ACTOR = 'alex';
const ITEM_ID = '01a222a4-4f0c-7e2a-9c41-b8f05d3e7a26';
const OTHER_ID = '01a21eea-76cd-7a64-b0d2-5e8c47f19a3b';
const STORE_ID = '01a21c03-6f1d-7e85-9b24-c0d7a3e5f816';
const OTHER_STORE_ID = '01a1f3c8-0b5e-7a17-8d62-e4c9b1f7a035';

// The item the intents name, in each state the table has. Its quantity isn't
// the lowest and its notes aren't empty, so a change that resets either shows
// when the whole item is compared.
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
const CHECKED_OFF: GroceryItem = {
  ...NEEDED,
  status: 'purchased',
  updatedAt: '2026-11-28T16:10:00.000Z',
  purchasedAt: '2026-11-28T16:10:00.000Z',
};
// The same two for one store. The two above are for any.
const NEEDED_FROM_A_STORE: GroceryItem = { ...NEEDED, storeId: STORE_ID };
const CHECKED_OFF_FROM_A_STORE: GroceryItem = {
  ...CHECKED_OFF,
  storeId: STORE_ID,
};
// Tombstones keep the status they had when they were deleted (SYNC-6).
const DELETED_NEEDED: GroceryItem = {
  ...NEEDED,
  updatedAt: '2026-11-28T15:20:41.877Z',
  isDeleted: true,
};
const DELETED_CHECKED_OFF: GroceryItem = {
  ...CHECKED_OFF,
  updatedAt: '2026-11-28T17:02:19.340Z',
  isDeleted: true,
};

// When the changes below were made: after anything the items record.
const CHANGED_AT = '2026-11-28T18:41:27.530Z';

const ADD_ITEM = {
  intent: 'AddItem',
  mutationId: '01a222a4-4f0c-7b1e-8f3a-6c2d9e0b4a71',
  itemId: ITEM_ID,
  occurredAt: '2026-11-27T21:30:12.045Z',
  device: 'wall',
  name: 'Eggs',
  category: 'dairy',
  quantity: 2,
  notes: 'Brown, a dozen',
} as const satisfies GroceryIntent;
const MARK_PURCHASED = {
  intent: 'MarkPurchased',
  mutationId: '01a222eb-abc0-7d58-a2e7-4f19c6b03d8e',
  itemId: ITEM_ID,
  occurredAt: CHANGED_AT,
  device: 'alex-phone',
} as const satisfies GroceryIntent;
const NEED_AGAIN = {
  intent: 'NeedAgain',
  mutationId: '01a22376-59d2-7f41-8b6e-d3a9c20e5f17',
  itemId: ITEM_ID,
  occurredAt: CHANGED_AT,
  device: 'alex-phone',
} as const satisfies GroceryIntent;
const SET_QUANTITY = {
  intent: 'SetQuantity',
  mutationId: '01a222b0-c990-7c25-9a8f-17e4b6d0c3a2',
  itemId: ITEM_ID,
  occurredAt: CHANGED_AT,
  device: 'alex-phone',
  quantity: 4,
} as const satisfies GroceryIntent;
const EDIT_NOTES = {
  intent: 'EditNotes',
  mutationId: '01a222b1-1e93-7a0d-b5c8-2f6e9d14a7b3',
  itemId: ITEM_ID,
  occurredAt: CHANGED_AT,
  device: 'alex-phone',
  notes: 'Free range',
} as const satisfies GroceryIntent;
const DELETE_ITEM = {
  intent: 'DeleteItem',
  mutationId: '01a222be-8895-7e6c-8d2b-a5f03c9e1b74',
  itemId: ITEM_ID,
  occurredAt: CHANGED_AT,
  device: 'alex-phone',
} as const satisfies GroceryIntent;
const RENAME_ITEM = {
  intent: 'RenameItem',
  mutationId: '01a222b2-5c71-7f3e-a0d4-8e1b6c9f2a57',
  itemId: ITEM_ID,
  occurredAt: CHANGED_AT,
  device: 'alex-phone',
  name: 'Free-range eggs',
} as const satisfies GroceryIntent;
const SET_CATEGORY = {
  intent: 'SetCategory',
  mutationId: '01a222b3-0e28-7b94-8c6f-3d7a2e5b1c08',
  itemId: ITEM_ID,
  occurredAt: CHANGED_AT,
  device: 'alex-phone',
  category: 'pantry',
} as const satisfies GroceryIntent;
const SET_STORE = {
  intent: 'SetStore',
  mutationId: '01a222b7-3c84-7b2d-8e90-7a5f1c4d6b23',
  itemId: ITEM_ID,
  occurredAt: CHANGED_AT,
  device: 'alex-phone',
  storeId: STORE_ID,
} as const satisfies GroceryIntent;
const SET_ANY_STORE = {
  ...SET_STORE,
  storeId: null,
} as const satisfies GroceryIntent;

const INTENTS = [
  ADD_ITEM,
  MARK_PURCHASED,
  NEED_AGAIN,
  SET_QUANTITY,
  EDIT_NOTES,
  DELETE_ITEM,
  RENAME_ITEM,
  SET_CATEGORY,
  SET_STORE,
];

// What AddItem builds when there's no item: everything from the intent but
// who added it, which comes from the caller.
const ADDED: GroceryItem = {
  id: ADD_ITEM.itemId,
  name: ADD_ITEM.name,
  category: ADD_ITEM.category,
  quantity: ADD_ITEM.quantity,
  notes: ADD_ITEM.notes,
  status: 'needed',
  addedBy: ACTOR,
  device: ADD_ITEM.device,
  addedAt: ADD_ITEM.occurredAt,
  updatedAt: ADD_ITEM.occurredAt,
  purchasedAt: null,
  isDeleted: false,
};

// A second AddItem, in which every field differs from the first, so that a
// field filled in from anywhere but the intent shows.
const OTHER_ADD_ITEM = {
  intent: 'AddItem',
  mutationId: '01a222c3-5a17-7d2e-b4f8-0c9e3a6d21b5',
  itemId: OTHER_ID,
  occurredAt: '2026-11-28T15:31:58.604Z',
  device: 'sam-phone',
  name: 'Bread',
  category: 'bakery',
  quantity: 1,
  notes: '',
} as const satisfies GroceryIntent;

const DELETED_ITEMS = [
  { state: 'a deleted item that was needed', item: DELETED_NEEDED },
  { state: 'a deleted item that was checked off', item: DELETED_CHECKED_OFF },
];
const EXISTING_ITEMS = [
  { state: 'a needed item', item: NEEDED },
  { state: 'a checked-off item', item: CHECKED_OFF },
  ...DELETED_ITEMS,
];
// The intents a deleted item refuses as item-deleted: all but AddItem, which
// it refuses as item-exists, and DeleteItem, which is no change.
const REFUSED_WHEN_DELETED = [
  MARK_PURCHASED,
  NEED_AGAIN,
  SET_QUANTITY,
  EDIT_NOTES,
  RENAME_ITEM,
  SET_CATEGORY,
  SET_STORE,
];

// The table's refusals. Its deleted column is here twice, for a deleted item
// that was needed and one that was checked off, so that a status checked
// before isDeleted shows.
const REFUSED = [
  ...EXISTING_ITEMS.map(({ state, item }) => ({
    state,
    item,
    intent: ADD_ITEM,
    reason: 'item-exists',
  })),
  ...DELETED_ITEMS.flatMap(({ state, item }) =>
    REFUSED_WHEN_DELETED.map((intent) => ({
      state,
      item,
      intent,
      reason: 'item-deleted',
    })),
  ),
  ...[...REFUSED_WHEN_DELETED, DELETE_ITEM].map((intent) => ({
    state: 'no item',
    item: undefined,
    intent,
    reason: 'item-not-found',
  })),
];

// The table's cells where an intent applies, and the item each returns. A
// change sets updatedAt to the intent's occurredAt and moves nothing the table
// doesn't name. No change returns the item it was given, so its row names the
// same object as both item and returns.
const APPLIED = [
  {
    does: 'adds the item for an ID that has none',
    item: undefined,
    intent: ADD_ITEM,
    returns: ADDED,
  },
  {
    does: 'adds an item for the store it names',
    item: undefined,
    intent: { ...ADD_ITEM, storeId: STORE_ID },
    returns: { ...ADDED, storeId: STORE_ID },
  },
  {
    does: 'checks off a needed item',
    item: NEEDED,
    intent: MARK_PURCHASED,
    returns: {
      ...NEEDED,
      status: 'purchased',
      updatedAt: CHANGED_AT,
      purchasedAt: CHANGED_AT,
    },
  },
  {
    does: 'keeps a checked-off item as it was',
    item: CHECKED_OFF,
    intent: MARK_PURCHASED,
    returns: CHECKED_OFF,
  },
  {
    does: 'keeps a needed item as it was',
    item: NEEDED,
    intent: NEED_AGAIN,
    returns: NEEDED,
  },
  {
    does: 'puts a checked-off item back on the list',
    item: CHECKED_OFF,
    intent: NEED_AGAIN,
    returns: {
      ...CHECKED_OFF,
      status: 'needed',
      updatedAt: CHANGED_AT,
      purchasedAt: null,
    },
  },
  {
    does: "raises a needed item's quantity",
    item: NEEDED,
    intent: SET_QUANTITY,
    returns: { ...NEEDED, quantity: 4, updatedAt: CHANGED_AT },
  },
  {
    does: "lowers a needed item's quantity",
    item: NEEDED,
    intent: { ...SET_QUANTITY, quantity: 1 },
    returns: { ...NEEDED, quantity: 1, updatedAt: CHANGED_AT },
  },
  {
    does: "sets a checked-off item's quantity",
    item: CHECKED_OFF,
    intent: SET_QUANTITY,
    returns: { ...CHECKED_OFF, quantity: 4, updatedAt: CHANGED_AT },
  },
  {
    does: 'keeps an item at that quantity as it was',
    item: NEEDED,
    intent: { ...SET_QUANTITY, quantity: NEEDED.quantity },
    returns: NEEDED,
  },
  {
    does: "sets a needed item's notes",
    item: NEEDED,
    intent: EDIT_NOTES,
    returns: { ...NEEDED, notes: 'Free range', updatedAt: CHANGED_AT },
  },
  {
    does: "clears a needed item's notes",
    item: NEEDED,
    intent: { ...EDIT_NOTES, notes: '' },
    returns: { ...NEEDED, notes: '', updatedAt: CHANGED_AT },
  },
  {
    does: "sets a checked-off item's notes",
    item: CHECKED_OFF,
    intent: EDIT_NOTES,
    returns: { ...CHECKED_OFF, notes: 'Free range', updatedAt: CHANGED_AT },
  },
  {
    does: 'keeps an item with those notes as it was',
    item: NEEDED,
    intent: { ...EDIT_NOTES, notes: NEEDED.notes },
    returns: NEEDED,
  },
  {
    does: 'renames a needed item',
    item: NEEDED,
    intent: RENAME_ITEM,
    returns: { ...NEEDED, name: 'Free-range eggs', updatedAt: CHANGED_AT },
  },
  {
    does: 'renames a checked-off item, which stays checked off',
    item: CHECKED_OFF,
    intent: RENAME_ITEM,
    returns: { ...CHECKED_OFF, name: 'Free-range eggs', updatedAt: CHANGED_AT },
  },
  {
    does: 'renames an item whose name differs only in a capital letter',
    item: NEEDED,
    intent: { ...RENAME_ITEM, name: 'eggs' },
    returns: { ...NEEDED, name: 'eggs', updatedAt: CHANGED_AT },
  },
  {
    does: 'keeps an item with that name as it was',
    item: NEEDED,
    intent: { ...RENAME_ITEM, name: NEEDED.name },
    returns: NEEDED,
  },
  {
    does: 'moves a needed item to another category',
    item: NEEDED,
    intent: SET_CATEGORY,
    returns: { ...NEEDED, category: 'pantry', updatedAt: CHANGED_AT },
  },
  {
    does: 'moves a checked-off item to another category, where it stays checked off',
    item: CHECKED_OFF,
    intent: SET_CATEGORY,
    returns: { ...CHECKED_OFF, category: 'pantry', updatedAt: CHANGED_AT },
  },
  {
    does: 'keeps an item in that category as it was',
    item: NEEDED,
    intent: { ...SET_CATEGORY, category: NEEDED.category },
    returns: NEEDED,
  },
  {
    does: "sets a needed item's store, which was any",
    item: NEEDED,
    intent: SET_STORE,
    returns: { ...NEEDED, storeId: STORE_ID, updatedAt: CHANGED_AT },
  },
  {
    does: 'moves a needed item from one store to another',
    item: NEEDED_FROM_A_STORE,
    intent: { ...SET_STORE, storeId: OTHER_STORE_ID },
    returns: { ...NEEDED, storeId: OTHER_STORE_ID, updatedAt: CHANGED_AT },
  },
  {
    does: 'makes a needed item one for any store again',
    item: NEEDED_FROM_A_STORE,
    intent: SET_ANY_STORE,
    returns: { ...NEEDED, updatedAt: CHANGED_AT },
  },
  {
    does: "sets a checked-off item's store, which was any, and it stays checked off",
    item: CHECKED_OFF,
    intent: SET_STORE,
    returns: { ...CHECKED_OFF, storeId: STORE_ID, updatedAt: CHANGED_AT },
  },
  {
    does: 'moves a checked-off item from one store to another, and it stays checked off',
    item: CHECKED_OFF_FROM_A_STORE,
    intent: { ...SET_STORE, storeId: OTHER_STORE_ID },
    returns: { ...CHECKED_OFF, storeId: OTHER_STORE_ID, updatedAt: CHANGED_AT },
  },
  {
    does: 'makes a checked-off item one for any store again, and it stays checked off',
    item: CHECKED_OFF_FROM_A_STORE,
    intent: SET_ANY_STORE,
    returns: { ...CHECKED_OFF, updatedAt: CHANGED_AT },
  },
  {
    does: 'keeps an item for that store as it was',
    item: NEEDED_FROM_A_STORE,
    intent: SET_STORE,
    returns: NEEDED_FROM_A_STORE,
  },
  {
    does: 'keeps an item that was for any store as it was',
    item: NEEDED,
    intent: SET_ANY_STORE,
    returns: NEEDED,
  },
  // Nothing else says anything of the store.
  {
    does: 'checks off a needed item, which keeps its store',
    item: NEEDED_FROM_A_STORE,
    intent: MARK_PURCHASED,
    returns: {
      ...NEEDED_FROM_A_STORE,
      status: 'purchased',
      updatedAt: CHANGED_AT,
      purchasedAt: CHANGED_AT,
    },
  },
  {
    does: 'puts a checked-off item back on the list, for the store it had',
    item: CHECKED_OFF_FROM_A_STORE,
    intent: NEED_AGAIN,
    returns: {
      ...CHECKED_OFF_FROM_A_STORE,
      status: 'needed',
      updatedAt: CHANGED_AT,
      purchasedAt: null,
    },
  },
  {
    does: 'makes a needed item a tombstone',
    item: NEEDED,
    intent: DELETE_ITEM,
    returns: { ...NEEDED, updatedAt: CHANGED_AT, isDeleted: true },
  },
  {
    does: 'makes a checked-off item a tombstone',
    item: CHECKED_OFF,
    intent: DELETE_ITEM,
    returns: { ...CHECKED_OFF, updatedAt: CHANGED_AT, isDeleted: true },
  },
  {
    does: 'keeps a needed tombstone as it was',
    item: DELETED_NEEDED,
    intent: DELETE_ITEM,
    returns: DELETED_NEEDED,
  },
  {
    does: 'keeps a checked-off tombstone as it was',
    item: DELETED_CHECKED_OFF,
    intent: DELETE_ITEM,
    returns: DELETED_CHECKED_OFF,
  },
];

// The caller looked up the wrong item. It's a bug whatever the item's state,
// so each intent meets a live item and a deleted one.
const WRONG_ITEMS = INTENTS.flatMap((intent) => [
  { state: 'a needed item', item: { ...NEEDED, id: OTHER_ID }, intent },
  {
    state: 'a deleted item',
    item: { ...DELETED_NEEDED, id: OTHER_ID },
    intent,
  },
]);

// Someone else checks the item off later, with no signal: their intent can't
// know about the first one.
const SECOND_CHECK_OFF = {
  ...MARK_PURCHASED,
  mutationId: '01a22377-0d4e-7a19-9f2c-5b8e1d3a6c40',
  occurredAt: '2026-11-28T18:42:05.119Z',
  device: 'sam-phone',
} as const satisfies GroceryIntent;

// One item's trip: added, its quantity raised, checked off in the store,
// checked off again by the other shopper, then a note.
const TRIP = [
  ADD_ITEM,
  { ...SET_QUANTITY, occurredAt: '2026-11-28T15:05:41.008Z', quantity: 3 },
  { ...MARK_PURCHASED, occurredAt: '2026-11-28T16:10:00.000Z' },
  { ...SECOND_CHECK_OFF, occurredAt: '2026-11-28T16:10:07.340Z' },
  {
    ...EDIT_NOTES,
    occurredAt: '2026-11-28T16:12:30.500Z',
    notes: 'The last dozen',
  },
];

/** The item applyIntent returns, in a case where the table says it applies. */
function appliedItem(
  item: GroceryItem | undefined,
  intent: ItemIntent,
): GroceryItem {
  const result = applyIntent(item, intent, ACTOR);
  assert(result.ok, `applyIntent refused ${intent.intent}`);
  return result.item;
}

describe('applyIntent', () => {
  it.each(REFUSED)(
    'refuses $intent.intent for $state as $reason',
    ({ item, intent, reason }) => {
      expect(applyIntent(item, intent, ACTOR)).toEqual({ ok: false, reason });
    },
  );

  it.each(APPLIED)('$intent.intent $does', ({ item, intent, returns }) => {
    expect(applyIntent(item, intent, ACTOR)).toEqual({
      ok: true,
      item: returns,
    });
  });

  it.each([
    { actor: 'alex', intent: ADD_ITEM, returns: ADDED },
    {
      actor: 'sam',
      intent: OTHER_ADD_ITEM,
      returns: {
        id: OTHER_ID,
        name: 'Bread',
        category: 'bakery',
        quantity: 1,
        notes: '',
        status: 'needed',
        addedBy: 'sam',
        device: 'sam-phone',
        addedAt: '2026-11-28T15:31:58.604Z',
        updatedAt: '2026-11-28T15:31:58.604Z',
        purchasedAt: null,
        isDeleted: false,
      },
    },
  ])(
    'adds $intent.name as its AddItem describes, added by $actor as the caller says',
    ({ actor, intent, returns }) => {
      expect(applyIntent(undefined, intent, actor)).toEqual({
        ok: true,
        item: returns,
      });
    },
  );

  it("keeps the first check-off's time when someone checks an item off again", () => {
    const checkedOff = appliedItem(NEEDED, MARK_PURCHASED);

    expect(applyIntent(checkedOff, SECOND_CHECK_OFF, 'sam')).toEqual({
      ok: true,
      item: checkedOff,
    });
  });

  it.each(WRONG_ITEMS)(
    'throws for $intent.intent given $state with another id',
    ({ item, intent }) => {
      expect(() => applyIntent(item, intent, ACTOR)).toThrow(
        /isn't the one the intent names/,
      );
    },
  );

  it('folds a trip from no item into the item its last change left', () => {
    const item = TRIP.reduce<GroceryItem | undefined>(appliedItem, undefined);

    expect(item).toEqual({
      ...ADDED,
      quantity: 3,
      notes: 'The last dozen',
      status: 'purchased',
      updatedAt: '2026-11-28T16:12:30.500Z',
      purchasedAt: '2026-11-28T16:10:00.000Z',
    });
  });

  // A write to a frozen object throws in a module, and the schemas freeze
  // what they return, so the item and intent a caller passes may be frozen.
  it.each(APPLIED)(
    'changes neither argument when $intent.intent $does',
    ({ item, intent }) => {
      const frozenItem =
        item === undefined ? undefined : Object.freeze({ ...item });
      const frozenIntent = Object.freeze({ ...intent });

      applyIntent(frozenItem, frozenIntent, ACTOR);

      expect([frozenItem, frozenIntent]).toEqual([item, intent]);
    },
  );

  // So the push can tell with === which rows an intent changed: those are the
  // rows that get the new version (SYNC-5).
  it.each(APPLIED.filter(({ item, returns }) => returns === item))(
    'returns the item it was given when $intent.intent $does',
    ({ item, intent }) => {
      expect(appliedItem(item, intent)).toBe(item);
    },
  );

  it.each(APPLIED.filter(({ item, returns }) => returns !== item))(
    'returns a new item when $intent.intent $does',
    ({ item, intent }) => {
      expect(appliedItem(item, intent)).not.toBe(item);
    },
  );

  it.each(APPLIED)(
    'returns an item the item schema takes as it is when $intent.intent $does',
    ({ item, intent }) => {
      const returned = appliedItem(item, intent);

      expect(groceryItemSchema.parse(returned)).toEqual(returned);
    },
  );
});
