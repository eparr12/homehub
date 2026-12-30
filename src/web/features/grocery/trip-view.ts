import { GROCERY_CATEGORIES } from '../../../shared/grocery/fields.ts';
import type { Trip } from '../../data/grocery-db.ts';
import type { LocalItem } from '../../data/local-item.ts';
import type { LocalStore } from '../../data/local-store.ts';
import {
  type CategoryGroup,
  type GroceryCategory,
  groupByCategory,
  isCategory,
} from './categories.ts';
import { listBought, listNeeded } from './list-view.ts';

// How long a trip goes on by itself: longer than any day of shopping, and over
// by the next one.
const TRIP_HOURS = 12;
const HOUR_MS = 60 * 60 * 1000;

/** What a trip's list shows. */
export interface TripView {
  /** What's left to get there, by category, in the order of the store's aisles. */
  readonly aisles: readonly CategoryGroup<LocalItem>[];
  /** What was checked off since the trip began, the latest first. */
  readonly cart: readonly LocalItem[];
  /** How many needed items it leaves out, because they're for another store. */
  readonly elsewhere: number;
}

/**
 * The store with that ID, or undefined for any store: with no ID, and with one
 * that isn't among the stores, because this device has never heard of it or
 * because it was removed.
 */
export function findStore(
  stores: readonly LocalStore[],
  storeId: string | undefined,
): LocalStore | undefined {
  return stores.find(({ id }) => id === storeId);
}

/**
 * The store of the trip that's on, or undefined with none on: with no trip, 12
 * hours after it began, and once its store is gone. A clock that was set back
 * leaves the trip on.
 */
export function findTripStore(
  trip: Trip | null,
  stores: readonly LocalStore[],
  nowMs: number,
): LocalStore | undefined {
  if (trip === null) return undefined;
  const isOn = nowMs - Date.parse(trip.startedAt) < TRIP_HOURS * HOUR_MS;
  return isOn ? findStore(stores, trip.storeId) : undefined;
}

/**
 * Every category once: first the store's aisles in its order, without a key
 * that this version doesn't know, and then what it leaves out, in the
 * categories' own order.
 */
export function orderAisles(aisleOrder: readonly string[]): GroceryCategory[] {
  return [
    ...new Set([...aisleOrder.filter(isCategory), ...GROCERY_CATEGORIES]),
  ];
}

/** Whether an item is one to get at the store: it's for that one, or for any, as findStore tells them apart. */
export function isToGetAt(
  store: LocalStore,
  item: LocalItem,
  stores: readonly LocalStore[],
): boolean {
  const itemStore = findStore(stores, item.storeId);
  return itemStore === undefined || itemStore.id === store.id;
}

/**
 * What a trip to the store that began at startedAt shows of the items: those
 * to get there, as isToGetAt tells them among the stores.
 */
export function viewTrip(
  items: readonly LocalItem[],
  store: LocalStore,
  stores: readonly LocalStore[],
  startedAt: string,
): TripView {
  const here = items.filter((item) => isToGetAt(store, item, stores));
  const neededHere = listNeeded(here);
  return {
    aisles: groupByCategory(neededHere, orderAisles(store.aisleOrder)),
    // As plain strings, as byLatestPurchase in list-view.ts compares them.
    cart: listBought(here).filter(
      ({ purchasedAt }) => purchasedAt !== null && purchasedAt >= startedAt,
    ),
    elsewhere: listNeeded(items).length - neededHere.length,
  };
}
