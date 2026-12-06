import { GROCERY_CATEGORIES } from '../../../shared/grocery/fields.ts';
import type { LocalItem } from '../../data/local-item.ts';
import { type GroceryCategory, listedCategory } from './categories.ts';

/** A category and its needed items, which the list shows under its label. */
export interface CategoryGroup {
  readonly category: GroceryCategory;
  readonly items: readonly LocalItem[];
}

/** The needed items, in the order given. */
export function listNeeded(items: readonly LocalItem[]): LocalItem[] {
  return items.filter((item) => item.status === 'needed');
}

/**
 * The needed items by category, in GROCERY_CATEGORIES' order, each category's
 * in the order given, and no category without one. An item whose category
 * this version doesn't know is listed under other as it is.
 */
export function groupNeeded(items: readonly LocalItem[]): CategoryGroup[] {
  const needed = listNeeded(items);
  return GROCERY_CATEGORIES.flatMap((category) => {
    const inCategory = needed.filter(
      (item) => listedCategory(item.category) === category,
    );
    return inCategory.length === 0 ? [] : [{ category, items: inCategory }];
  });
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
