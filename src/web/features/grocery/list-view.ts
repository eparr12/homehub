import type { LocalItem } from '../../data/local-item.ts';
import { type CategoryGroup, groupByCategory } from './categories.ts';

/** The needed items, in the order given. */
export function listNeeded(items: readonly LocalItem[]): LocalItem[] {
  return items.filter((item) => item.status === 'needed');
}

/**
 * The needed items by category, as groupByCategory groups them. An item whose
 * category this version doesn't know is listed under other as it is.
 */
export function groupNeeded(
  items: readonly LocalItem[],
): CategoryGroup<LocalItem>[] {
  return groupByCategory(listNeeded(items));
}

/**
 * The checked-off items, the latest checked off first, two of one instant in
 * the order given, and one with no purchase time last.
 */
export function listBought(items: readonly LocalItem[]): LocalItem[] {
  return items
    .filter((item) => item.status === 'purchased')
    .toSorted(byLatestPurchase);
}

/**
 * The items of a list's rows as they are now, each in its row's place: a row
 * stays put for a moment after a tap, by its item as it was before
 * (use-steady-rows.ts).
 */
export function asTheyAre(
  placed: readonly LocalItem[],
  items: readonly LocalItem[],
): LocalItem[] {
  const now = new Map(items.map((item) => [item.id, item]));
  return placed.map((item) => now.get(item.id) ?? item);
}

// Instants compare as plain strings, by code unit, which at their one
// spelling's width is their order in time. Never localeCompare, which sorts
// punctuation before digits (CLAUDE.md). toSorted() keeps two that compare
// equal in the order given.
function byLatestPurchase(a: LocalItem, b: LocalItem): number {
  if (a.purchasedAt === b.purchasedAt) return 0;
  if (a.purchasedAt === null) return 1;
  if (b.purchasedAt === null) return -1;
  return a.purchasedAt > b.purchasedAt ? -1 : 1;
}
