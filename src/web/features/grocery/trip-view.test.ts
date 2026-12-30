import { describe, expect, it } from 'vitest';
import type { Trip } from '../../data/grocery-db.ts';
import type { LocalItem } from '../../data/local-item.ts';
import type { LocalStore } from '../../data/local-store.ts';
import { testId } from '../../data/test-support.ts';
import {
  findStore,
  findTripStore,
  orderAisles,
  viewTrip,
} from './trip-view.ts';

// When the trip began, and the times around it and its end, as literals.
const STARTED_AT = '2026-11-28T16:10:00.250Z';
const A_DAY_BEFORE_THE_TRIP = '2026-11-27T16:10:00.250Z';
const A_MS_BEFORE_THE_TRIP = '2026-11-28T16:10:00.249Z';
const A_MS_BEFORE_ITS_12_HOURS = '2026-11-29T04:10:00.249Z';
const AFTER_12_HOURS = '2026-11-29T04:10:00.250Z';

// The stores that this device has, as useStores answers them. Its aisles are
// in an order that's neither the categories' nor its reverse.
const CORNER_MARKET: LocalStore = {
  id: '01a21c03-6f1d-7e85-9b24-c0d7a3e5f816',
  name: 'Corner Market',
  aisleOrder: ['frozen', 'produce', 'dairy'],
  isDeleted: false,
};
const FARM_STAND: LocalStore = {
  id: '01a21c04-2b8e-7a13-8f56-1e9c4d7b0a62',
  name: 'Farm Stand',
  aisleOrder: [],
  isDeleted: false,
};
const STORES = [CORNER_MARKET, FARM_STAND];
// One that isn't among them: removed, or never heard of here.
const NO_STORES_ID = '01a21c07-5e9d-7a68-8f3b-4c1d8e6a2f74';

const TRIP: Trip = { storeId: CORNER_MARKET.id, startedAt: STARTED_AT };

// What every item below shares, so that each sets apart only what its test is
// about.
const SHARED: LocalItem = {
  id: testId(1),
  name: 'Rice',
  category: 'pantry',
  quantity: 1,
  notes: '',
  status: 'needed',
  addedBy: 'sam',
  device: 'wall',
  addedAt: '2026-11-27T21:30:12.045Z',
  updatedAt: '2026-11-27T21:30:12.045Z',
  purchasedAt: null,
  isDeleted: false,
};

/** A needed item with the nth test ID, for the store with that ID or for any. */
function needed(
  n: number,
  name: string,
  category: string,
  storeId?: string,
): LocalItem {
  return { ...SHARED, id: testId(n), name, category, storeId };
}

/** A checked-off item with the nth test ID, for the store with that ID or for any. */
function bought(
  n: number,
  name: string,
  purchasedAt: string | null,
  storeId?: string,
): LocalItem {
  return {
    ...SHARED,
    id: testId(n),
    name,
    status: 'purchased',
    purchasedAt,
    storeId,
  };
}

/** What the trip to Corner Market shows of these items. */
function viewTripOf(items: readonly LocalItem[]) {
  return viewTrip(items, CORNER_MARKET, STORES, STARTED_AT);
}

describe('findStore', () => {
  it.each([
    { what: 'a store that this device has', storeId: FARM_STAND.id },
    { what: 'one that it has first', storeId: CORNER_MARKET.id },
  ])('finds $what', ({ storeId }) => {
    expect(findStore(STORES, storeId)?.id).toBe(storeId);
  });

  it.each([
    { what: 'any store', storeId: undefined },
    { what: "a store that this device doesn't have", storeId: NO_STORES_ID },
  ])('finds none for $what', ({ storeId }) => {
    expect(findStore(STORES, storeId)).toBeUndefined();
  });
});

describe('findTripStore', () => {
  it.each([
    { when: 'as it begins', now: STARTED_AT },
    {
      when: 'a millisecond less than 12 hours after it began',
      now: A_MS_BEFORE_ITS_12_HOURS,
    },
    // As once a device's clock that ran a day ahead has been put right.
    {
      when: 'by a clock that was set back to the day before it began',
      now: A_DAY_BEFORE_THE_TRIP,
    },
  ])("finds the trip's store $when", ({ now }) => {
    expect(findTripStore(TRIP, STORES, Date.parse(now))).toBe(CORNER_MARKET);
  });

  it.each([
    { why: 'with no trip', trip: null, now: STARTED_AT },
    { why: '12 hours after it began', trip: TRIP, now: AFTER_12_HOURS },
    {
      why: 'once its store is gone',
      trip: { ...TRIP, storeId: NO_STORES_ID },
      now: STARTED_AT,
    },
    {
      why: "for a trip whose start this version can't read",
      trip: { ...TRIP, startedAt: 'last Tuesday' },
      now: STARTED_AT,
    },
  ])('finds none $why', ({ trip, now }) => {
    expect(findTripStore(trip, STORES, Date.parse(now))).toBeUndefined();
  });
});

describe('orderAisles', () => {
  it.each([
    {
      order: 'no order',
      aisleOrder: [],
      aisles: [
        'produce',
        'bakery',
        'deli',
        'meat',
        'dairy',
        'frozen',
        'pantry',
        'snacks',
        'beverages',
        'household',
        'personal-care',
        'other',
      ],
    },
    {
      order: 'an order of three',
      aisleOrder: ['household', 'produce', 'frozen'],
      aisles: [
        'household',
        'produce',
        'frozen',
        'bakery',
        'deli',
        'meat',
        'dairy',
        'pantry',
        'snacks',
        'beverages',
        'personal-care',
        'other',
      ],
    },
    {
      order: 'an order of all twelve',
      aisleOrder: [
        'other',
        'dairy',
        'frozen',
        'produce',
        'personal-care',
        'bakery',
        'deli',
        'beverages',
        'meat',
        'snacks',
        'household',
        'pantry',
      ],
      aisles: [
        'other',
        'dairy',
        'frozen',
        'produce',
        'personal-care',
        'bakery',
        'deli',
        'beverages',
        'meat',
        'snacks',
        'household',
        'pantry',
      ],
    },
    {
      order:
        "an order with a key that this version doesn't know, and one twice",
      aisleOrder: ['dairy', 'baby', 'bakery', 'dairy'],
      aisles: [
        'dairy',
        'bakery',
        'produce',
        'deli',
        'meat',
        'frozen',
        'pantry',
        'snacks',
        'beverages',
        'household',
        'personal-care',
        'other',
      ],
    },
  ])(
    "lists every category once, the store's own first and then the rest in the categories' order, for $order",
    ({ aisleOrder, aisles }) => {
      expect(orderAisles(aisleOrder)).toEqual(aisles);
    },
  );
});

describe('viewTrip', () => {
  it("lists what's needed for its store and for any by category, in the store's order and then the categories', each in the order given", () => {
    const yogurt = needed(1, 'Yogurt', 'dairy', CORNER_MARKET.id);
    const bagels = needed(2, 'Bagels', 'bakery');
    const apples = needed(3, 'Apples', 'produce', CORNER_MARKET.id);
    const peas = needed(4, 'Peas', 'frozen');
    const butter = needed(5, 'Butter', 'dairy');
    const beef = needed(6, 'Beef', 'meat', CORNER_MARKET.id);

    const view = viewTripOf([yogurt, bagels, apples, peas, butter, beef]);

    expect(view).toEqual({
      aisles: [
        { category: 'frozen', items: [peas] },
        { category: 'produce', items: [apples] },
        { category: 'dairy', items: [yogurt, butter] },
        { category: 'bakery', items: [bagels] },
        { category: 'meat', items: [beef] },
      ],
      cart: [],
      elsewhere: 0,
    });
  });

  it("counts what's needed for another store, and shows neither that nor what was bought for it", () => {
    const milk = needed(1, 'Milk', 'dairy');
    const honey = needed(2, 'Honey', 'pantry', FARM_STAND.id);
    const eggs = needed(3, 'Eggs', 'dairy', FARM_STAND.id);
    const jam = bought(4, 'Jam', AFTER_12_HOURS, FARM_STAND.id);

    const view = viewTripOf([honey, milk, jam, eggs]);

    expect(view).toEqual({
      aisles: [{ category: 'dairy', items: [milk] }],
      cart: [],
      elsewhere: 2,
    });
  });

  it("shows an item for a store that this device doesn't have, or that was removed, as one for any", () => {
    const milk = needed(1, 'Milk', 'dairy', NO_STORES_ID);
    const eggs = bought(2, 'Eggs', STARTED_AT, NO_STORES_ID);

    const view = viewTripOf([milk, eggs]);

    expect(view).toEqual({
      aisles: [{ category: 'dairy', items: [milk] }],
      cart: [eggs],
      elsewhere: 0,
    });
  });

  it('puts in the cart what was checked off at the very start of the trip or since, the latest first, and nothing from a millisecond before', () => {
    const tea = bought(1, 'Tea', A_MS_BEFORE_THE_TRIP);
    const rice = bought(2, 'Rice', STARTED_AT);
    const coffee = bought(3, 'Coffee', '2026-11-28T16:41:07.018Z');
    const flour = bought(4, 'Flour', '2026-11-28T16:22:54.903Z');
    // Which no server writes on a checked-off item.
    const salt = bought(5, 'Salt', null);

    const view = viewTripOf([tea, rice, salt, coffee, flour]);

    expect(view).toEqual({
      aisles: [],
      cart: [coffee, flour, rice],
      elsewhere: 0,
    });
  });
});
