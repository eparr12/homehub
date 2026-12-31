import { describe, expect, it } from 'vitest';
import type { GroceryIntent } from '../../../shared/grocery/intents.ts';
import type { GroceryActionReason } from '../../data/grocery-actions.ts';
import {
  describeAge,
  describeElsewhere,
  describeNoStaples,
  describeRefusal,
  describeRejected,
  describeShopping,
  describeStapleAdded,
  describeStop,
  describeSync,
  describeWallNotice,
} from './describe.ts';

// A whole second, as the test clock reads.
const NOW_MS = Date.parse('2026-12-06T15:00:00.000Z');
const A_MINUTE_MS = 60_000;
const A_DAY_MS = 86_400_000;

/** The instant this long before NOW_MS, as Date#toISOString writes it. */
function before(ms: number): string {
  return new Date(NOW_MS - ms).toISOString();
}

// Later than the clock reads, as a clock set back can leave an instant.
const FIVE_MINUTES_AFTER = new Date(NOW_MS + 5 * A_MINUTE_MS).toISOString();

// What Hono's requestId middleware makes: a UUIDv4.
const REQUEST_ID = '5e8a1c3b-2f4d-4b6a-9c8e-1d3f5a7b9c0e';

// What a phone's changes carry beside their intent and item.
const ON_THE_PHONE = {
  mutationId: '01a222f0-1b2c-7d3e-8f40-5a6b7c8d9e01',
  occurredAt: '2026-12-06T14:20:00.000Z',
  device: 'alex-phone',
} as const;
const MILK_ID = '01a222a4-4f0c-7e2a-9c41-b8f05d3e7a26';
const ADD_BREAD = {
  intent: 'AddItem',
  ...ON_THE_PHONE,
  itemId: '01a222f0-1a2b-7c3d-8e4f-5a6b7c8d9e00',
  name: 'Bread',
  category: 'bakery',
  quantity: 3,
  notes: 'Sourdough',
} as const satisfies GroceryIntent;
const CHECK_OFF_MILK = {
  intent: 'MarkPurchased',
  ...ON_THE_PHONE,
  itemId: MILK_ID,
} as const satisfies GroceryIntent;
const NEED_MILK_AGAIN = {
  intent: 'NeedAgain',
  ...ON_THE_PHONE,
  itemId: MILK_ID,
} as const satisfies GroceryIntent;
const SET_MILK_TO_4 = {
  intent: 'SetQuantity',
  ...ON_THE_PHONE,
  itemId: MILK_ID,
  quantity: 4,
} as const satisfies GroceryIntent;
const EDIT_MILK_NOTES = {
  intent: 'EditNotes',
  ...ON_THE_PHONE,
  itemId: MILK_ID,
  notes: 'Oat, not dairy',
} as const satisfies GroceryIntent;
const REMOVE_MILK = {
  intent: 'DeleteItem',
  ...ON_THE_PHONE,
  itemId: MILK_ID,
} as const satisfies GroceryIntent;
const RENAME_MILK = {
  intent: 'RenameItem',
  ...ON_THE_PHONE,
  itemId: MILK_ID,
  name: 'Oat milk',
} as const satisfies GroceryIntent;
const MOVE_MILK = {
  intent: 'SetCategory',
  ...ON_THE_PHONE,
  itemId: MILK_ID,
  category: 'dairy',
} as const satisfies GroceryIntent;
// For a staple whose ID the milk has too, as a staple can have an item's.
const PIN_STAPLE = {
  intent: 'PinStaple',
  ...ON_THE_PHONE,
  itemId: MILK_ID,
} as const satisfies GroceryIntent;
const HIDE_STAPLE = {
  intent: 'HideStaple',
  ...ON_THE_PHONE,
  itemId: MILK_ID,
} as const satisfies GroceryIntent;
const RANK_STAPLE = {
  intent: 'RankStaple',
  ...ON_THE_PHONE,
  itemId: MILK_ID,
} as const satisfies GroceryIntent;
const SET_MILK_STORE = {
  intent: 'SetStore',
  ...ON_THE_PHONE,
  itemId: MILK_ID,
  storeId: '01a21c03-6f1d-7e85-9b24-c0d7a3e5f816',
} as const satisfies GroceryIntent;
// What a phone's changes to a store carry beside their intent.
const A_STORE = {
  ...ON_THE_PHONE,
  itemId: '01a21c03-6f1d-7e85-9b24-c0d7a3e5f816',
} as const;
const ADD_STORE = {
  intent: 'AddStore',
  ...A_STORE,
  name: 'Corner Market',
  aisleOrder: ['produce', 'bakery'],
} as const satisfies GroceryIntent;
const RENAME_STORE = {
  intent: 'RenameStore',
  ...A_STORE,
  name: 'Farm Stand',
} as const satisfies GroceryIntent;
const SET_AISLE_ORDER = {
  intent: 'SetAisleOrder',
  ...A_STORE,
  aisleOrder: ['dairy', 'produce'],
} as const satisfies GroceryIntent;
const REMOVE_STORE = {
  intent: 'DeleteStore',
  ...A_STORE,
} as const satisfies GroceryIntent;
// A newer app's move to a category this version doesn't know, which a
// rollback can leave in the outbox. The type can't describe it either.
const MOVE_MILK_TO_A_NEWER_CATEGORY = {
  ...MOVE_MILK,
  category: 'plant-based',
} as unknown as GroceryIntent;
// A newer app's intent, which a rollback can leave in the outbox for an older
// server to refuse. This version's type can't describe it, so it needs a cast.
const FUTURE_INTENT = {
  intent: 'FutureIntent',
  ...ON_THE_PHONE,
  itemId: MILK_ID,
} as unknown as GroceryIntent;

describe('describeAge', () => {
  it.each([
    { age: '0 ms', ms: 0, says: 'just now' },
    { age: 'a minute less 1 ms', ms: 59_999, says: 'just now' },
    { age: 'a minute', ms: 60_000, says: '1 min ago' },
    { age: 'two minutes less 1 ms', ms: 119_999, says: '1 min ago' },
    { age: 'two minutes', ms: 120_000, says: '2 min ago' },
    { age: 'an hour less 1 ms', ms: 3_599_999, says: '59 min ago' },
    { age: 'an hour', ms: 3_600_000, says: '1 h ago' },
    { age: 'two hours less 1 ms', ms: 7_199_999, says: '1 h ago' },
    { age: 'a day less 1 ms', ms: 86_399_999, says: '23 h ago' },
    { age: 'a day', ms: 86_400_000, says: '1 day ago' },
    { age: 'two days less 1 ms', ms: 172_799_999, says: '1 day ago' },
    { age: 'two days', ms: 172_800_000, says: '2 days ago' },
    { age: '40 days', ms: 3_456_000_000, says: '40 days ago' },
  ])('says $says for an age of $age', ({ ms, says }) => {
    expect(describeAge(NOW_MS, before(ms))).toBe(says);
  });

  it('says just now for an instant five minutes after now', () => {
    expect(describeAge(NOW_MS, FIVE_MINUTES_AFTER)).toBe('just now');
  });

  it("says so for an instant that Date.parse can't read", () => {
    expect(describeAge(NOW_MS, 'last Tuesday')).toBe(
      "at a time this version can't read",
    );
  });
});

describe('describeSync', () => {
  // Every change waiting was made after the last sync went through.
  const LAST_SYNCED_AT = before(3 * A_DAY_MS);
  const NONE_WAITING = { waiting: 0, waitingSince: undefined };
  const ONE_WAITING = { waiting: 1, waitingSince: before(12 * A_MINUTE_MS) };
  const TWO_WAITING = { waiting: 2, waitingSince: before(40 * A_MINUTE_MS) };
  const THIRTY_WAITING = {
    waiting: 30,
    waitingSince: before(2 * A_DAY_MS),
  };

  it.each([
    {
      device: 'has never synced, online, with nothing waiting',
      lastSyncedAt: undefined,
      isOffline: false,
      changes: NONE_WAITING,
      line: 'Not synced yet.',
    },
    {
      device: 'has never synced, online, with 1 change waiting',
      lastSyncedAt: undefined,
      isOffline: false,
      changes: ONE_WAITING,
      line: 'Not synced yet. 1 change waiting to go out, made 12 min ago.',
    },
    {
      device: 'has never synced, online, with 2 changes waiting',
      lastSyncedAt: undefined,
      isOffline: false,
      changes: TWO_WAITING,
      line: 'Not synced yet. 2 changes waiting to go out, the oldest made 40 min ago.',
    },
    {
      device: 'has never synced, online, with 30 changes waiting',
      lastSyncedAt: undefined,
      isOffline: false,
      changes: THIRTY_WAITING,
      line: 'Not synced yet. 30 changes waiting to go out, the oldest made 2 days ago.',
    },
    {
      device: 'has never synced, offline, with nothing waiting',
      lastSyncedAt: undefined,
      isOffline: true,
      changes: NONE_WAITING,
      line: 'Offline, never synced.',
    },
    {
      device: 'has never synced, offline, with 1 change waiting',
      lastSyncedAt: undefined,
      isOffline: true,
      changes: ONE_WAITING,
      line: 'Offline, never synced. 1 change waiting to go out, made 12 min ago.',
    },
    {
      device: 'has never synced, offline, with 2 changes waiting',
      lastSyncedAt: undefined,
      isOffline: true,
      changes: TWO_WAITING,
      line: 'Offline, never synced. 2 changes waiting to go out, the oldest made 40 min ago.',
    },
    {
      device: 'has never synced, offline, with 30 changes waiting',
      lastSyncedAt: undefined,
      isOffline: true,
      changes: THIRTY_WAITING,
      line: 'Offline, never synced. 30 changes waiting to go out, the oldest made 2 days ago.',
    },
    {
      device: 'synced 3 days ago, online, with nothing waiting',
      lastSyncedAt: LAST_SYNCED_AT,
      isOffline: false,
      changes: NONE_WAITING,
      line: 'Synced 3 days ago.',
    },
    {
      device: 'synced 3 days ago, online, with 1 change waiting',
      lastSyncedAt: LAST_SYNCED_AT,
      isOffline: false,
      changes: ONE_WAITING,
      line: 'Synced 3 days ago. 1 change waiting to go out, made 12 min ago.',
    },
    {
      device: 'synced 3 days ago, online, with 2 changes waiting',
      lastSyncedAt: LAST_SYNCED_AT,
      isOffline: false,
      changes: TWO_WAITING,
      line: 'Synced 3 days ago. 2 changes waiting to go out, the oldest made 40 min ago.',
    },
    {
      device: 'synced 3 days ago, online, with 30 changes waiting',
      lastSyncedAt: LAST_SYNCED_AT,
      isOffline: false,
      changes: THIRTY_WAITING,
      line: 'Synced 3 days ago. 30 changes waiting to go out, the oldest made 2 days ago.',
    },
    {
      device: 'synced 3 days ago, offline, with nothing waiting',
      lastSyncedAt: LAST_SYNCED_AT,
      isOffline: true,
      changes: NONE_WAITING,
      line: 'Offline, last synced 3 days ago.',
    },
    {
      device: 'synced 3 days ago, offline, with 1 change waiting',
      lastSyncedAt: LAST_SYNCED_AT,
      isOffline: true,
      changes: ONE_WAITING,
      line: 'Offline, last synced 3 days ago. 1 change waiting to go out, made 12 min ago.',
    },
    {
      device: 'synced 3 days ago, offline, with 2 changes waiting',
      lastSyncedAt: LAST_SYNCED_AT,
      isOffline: true,
      changes: TWO_WAITING,
      line: 'Offline, last synced 3 days ago. 2 changes waiting to go out, the oldest made 40 min ago.',
    },
    {
      device: 'synced 3 days ago, offline, with 30 changes waiting',
      lastSyncedAt: LAST_SYNCED_AT,
      isOffline: true,
      changes: THIRTY_WAITING,
      line: 'Offline, last synced 3 days ago. 30 changes waiting to go out, the oldest made 2 days ago.',
    },
  ])(
    'tells a device that $device in one line',
    ({ lastSyncedAt, isOffline, changes, line }) => {
      expect(
        describeSync({ ...changes, lastSyncedAt }, isOffline, NOW_MS),
      ).toBe(line);
    },
  );
});

describe('describeStop', () => {
  it("says that the device's login isn't allowed, for a 401", () => {
    expect(
      describeStop({ kind: 'refused', status: 401, requestId: REQUEST_ID }),
    ).toBe(
      "Sync has stopped: this device's Tailscale login isn't allowed to use HomeHub.",
    );
  });

  it.each([
    {
      status: 400,
      says: 'Sync has stopped: the server refused a request (400).',
    },
    {
      status: 403,
      says: 'Sync has stopped: the server refused a request (403).',
    },
    {
      status: 404,
      says: 'Sync has stopped: the server refused a request (404).',
    },
    {
      status: 413,
      says: 'Sync has stopped: the server refused a request (413).',
    },
    {
      status: 421,
      says: 'Sync has stopped: the server refused a request (421).',
    },
  ])('names any other refusal by its status, $status', ({ status, says }) => {
    expect(
      describeStop({ kind: 'refused', status, requestId: REQUEST_ID }),
    ).toBe(says);
  });

  it("says to reload for an answer this version can't read", () => {
    expect(describeStop({ kind: 'unreadable' })).toBe(
      "Sync has stopped: the server sent an answer this version can't read. Reload the app to get the new version.",
    );
  });
});

describe('describeRejected', () => {
  // An older server's answer to a change it can't read, which any intent can
  // get. An added item names itself, so the server's rows give it no name.
  it.each([
    {
      intent: ADD_BREAD,
      itemName: undefined,
      says: "Adding Bread didn't go through: the server couldn't read the change.",
    },
    {
      intent: CHECK_OFF_MILK,
      itemName: 'Milk',
      says: "Checking off Milk didn't go through: the server couldn't read the change.",
    },
    {
      intent: NEED_MILK_AGAIN,
      itemName: 'Milk',
      says: "Putting Milk back on the list didn't go through: the server couldn't read the change.",
    },
    {
      intent: SET_MILK_TO_4,
      itemName: 'Milk',
      says: "Changing the quantity of Milk to 4 didn't go through: the server couldn't read the change.",
    },
    {
      intent: EDIT_MILK_NOTES,
      itemName: 'Milk',
      says: "Changing the notes of Milk didn't go through: the server couldn't read the change.",
    },
    {
      intent: REMOVE_MILK,
      itemName: 'Milk',
      says: "Removing Milk didn't go through: the server couldn't read the change.",
    },
    {
      intent: RENAME_MILK,
      itemName: 'Milk',
      says: "Renaming Milk to Oat milk didn't go through: the server couldn't read the change.",
    },
    {
      intent: MOVE_MILK,
      itemName: 'Milk',
      says: "Moving Milk to Dairy didn't go through: the server couldn't read the change.",
    },
    {
      intent: SET_MILK_STORE,
      itemName: 'Milk',
      says: "Changing the store of Milk didn't go through: the server couldn't read the change.",
    },
  ])('says what $intent.intent tried', ({ intent, itemName, says }) => {
    expect(
      describeRejected({ intent, reason: 'invalid-mutation' }, itemName),
    ).toBe(says);
  });

  // The name at hand is an item's, and the staple may have another.
  it.each([
    {
      intent: PIN_STAPLE,
      says: "Pinning a staple didn't go through: the server has no such staple.",
    },
    {
      intent: HIDE_STAPLE,
      says: "Hiding a staple didn't go through: the server has no such staple.",
    },
    {
      intent: RANK_STAPLE,
      says: "Putting a staple back in the ranking didn't go through: the server has no such staple.",
    },
  ])(
    "says what $intent.intent tried, with an item's name at hand and without",
    ({ intent, says }) => {
      const change = { intent, reason: 'staple-not-found' };

      expect([
        describeRejected(change, 'Milk'),
        describeRejected(change, undefined),
      ]).toEqual([says, says]);
    },
  );

  // Each with a reason that a store's change gets, so that each of those has
  // its sentence too.
  it.each([
    {
      intent: ADD_STORE,
      reason: 'store-exists',
      says: "Adding the store Corner Market didn't go through: the store is there already.",
    },
    {
      intent: RENAME_STORE,
      reason: 'store-deleted',
      says: "Renaming a store to Farm Stand didn't go through: the store had been removed on another device.",
    },
    {
      intent: SET_AISLE_ORDER,
      reason: 'store-deleted',
      says: "Changing a store's aisles didn't go through: the store had been removed on another device.",
    },
    {
      intent: REMOVE_STORE,
      reason: 'store-not-found',
      says: "Removing a store didn't go through: the server has no such store.",
    },
  ])(
    "says what $intent.intent tried and why $reason stopped it, with an item's name at hand and without",
    ({ intent, reason, says }) => {
      expect([
        describeRejected({ intent, reason }, 'Milk'),
        describeRejected({ intent, reason }, undefined),
      ]).toEqual([says, says]);
    },
  );

  it('calls the item an item when the device has no name for it', () => {
    expect(
      describeRejected(
        { intent: CHECK_OFF_MILK, reason: 'item-not-found' },
        undefined,
      ),
    ).toBe(
      "Checking off an item didn't go through: the server has no such item.",
    );
  });

  it("names a category this version doesn't know Other, as the list does", () => {
    expect(
      describeRejected(
        { intent: MOVE_MILK_TO_A_NEWER_CATEGORY, reason: 'invalid-mutation' },
        'Milk',
      ),
    ).toBe(
      "Moving Milk to Other didn't go through: the server couldn't read the change.",
    );
  });

  it("calls an intent this version doesn't know a change", () => {
    expect(
      describeRejected(
        { intent: FUTURE_INTENT, reason: 'invalid-mutation' },
        'Milk',
      ),
    ).toBe("A change didn't go through: the server couldn't read the change.");
  });

  it.each([
    {
      reason: 'item-deleted',
      says: "Checking off Milk didn't go through: it had been removed on another device.",
    },
    {
      reason: 'item-not-found',
      says: "Checking off Milk didn't go through: the server has no such item.",
    },
    {
      reason: 'item-exists',
      says: "Checking off Milk didn't go through: it's already on the list.",
    },
    {
      reason: 'invalid-mutation',
      says: "Checking off Milk didn't go through: the server couldn't read the change.",
    },
    {
      reason: 'item-on-hold',
      says: "Checking off Milk didn't go through: the server refused it (item-on-hold).",
    },
  ])('says why for the reason $reason', ({ reason, says }) => {
    expect(describeRejected({ intent: CHECK_OFF_MILK, reason }, 'Milk')).toBe(
      says,
    );
  });
});

describe('describeStapleAdded', () => {
  it.each([
    { tap: 'a new item', kind: 'new', quantity: 1, says: 'Added Milk.' },
    {
      tap: 'one bought item put back',
      kind: 'back',
      quantity: 1,
      says: 'Added Milk.',
    },
    {
      tap: 'a bought item of 3 put back',
      kind: 'back',
      quantity: 3,
      says: 'Added Milk × 3.',
    },
    {
      tap: 'one more of a needed item',
      kind: 'one-more',
      quantity: 2,
      says: 'Milk: now 2 on the list.',
    },
  ] as const)('says "$says" of $tap', ({ kind, quantity, says }) => {
    expect(describeStapleAdded('Milk', { kind, quantity })).toBe(says);
  });
});

describe('describeNoStaples', () => {
  const NO_STAPLES =
    'No staples to show. Whatever you check off shows up here.';

  it.each([
    { typed: '', says: NO_STAPLES },
    { typed: '   ', says: NO_STAPLES },
    {
      typed: ' Kale ',
      says: 'No staple has “Kale” in its name. Add puts it on the list.',
    },
  ])('says "$says" once "$typed" is typed', ({ typed, says }) => {
    expect(describeNoStaples(typed)).toBe(says);
  });
});

describe('describeElsewhere', () => {
  it.each([
    { count: 1, says: 'Not shown: 1 item for another store.' },
    { count: 2, says: 'Not shown: 2 items for other stores.' },
    { count: 11, says: 'Not shown: 11 items for other stores.' },
  ])('says "$says"', ({ count, says }) => {
    expect(describeElsewhere(count)).toBe(says);
  });
});

describe('describeWallNotice', () => {
  it.each([
    {
      device: 'online',
      isOffline: false,
      says: "The wall will say that you're shopping, until you tap Done shopping.",
    },
    {
      device: 'offline',
      isOffline: true,
      says: "No signal, so the wall won't say that you're shopping.",
    },
  ])('says "$says" on a phone that\'s $device', ({ isOffline, says }) => {
    expect(describeWallNotice(isOffline)).toBe(says);
  });
});

describe('describeShopping', () => {
  it.each([
    { storeName: 'Corner Market', says: 'Shopping at Corner Market.' },
    { storeName: undefined, says: 'One of us is shopping.' },
  ])('says "$says"', ({ storeName, says }) => {
    expect(describeShopping(storeName)).toBe(says);
  });
});

describe('describeRefusal', () => {
  it.each<{ readonly reason: GroceryActionReason; readonly says: string }>([
    { reason: 'item-deleted', says: 'That item is no longer on the list.' },
    { reason: 'item-not-found', says: 'That item is no longer on the list.' },
    { reason: 'item-exists', says: 'That item is already on the list.' },
    {
      reason: 'staple-not-found',
      says: 'That staple is no longer in the catalog.',
    },
    { reason: 'store-not-found', says: 'That store has been removed.' },
    { reason: 'store-deleted', says: 'That store has been removed.' },
    { reason: 'store-exists', says: 'That store is there already.' },
    {
      reason: 'not-set-up',
      says: "This device can't change the list until it has a name and has synced once.",
    },
    { reason: 'invalid-input', says: "That value isn't allowed." },
    {
      reason: 'wall-not-told',
      says: "Your trip has started, but the wall couldn't be told, so it won't say that you're shopping.",
    },
  ])('says what $reason means', ({ reason, says }) => {
    expect(describeRefusal(reason)).toBe(says);
  });
});
