import { GROCERY_CATEGORIES } from '../../../shared/grocery/fields.ts';

/** A category this version knows: a key of the shared GROCERY_CATEGORIES. */
export type GroceryCategory = (typeof GROCERY_CATEGORIES)[number];

/** What the screens call each category. */
export const CATEGORY_LABELS: Readonly<Record<GroceryCategory, string>> = {
  produce: 'Produce',
  bakery: 'Bakery',
  deli: 'Deli',
  meat: 'Meat',
  dairy: 'Dairy',
  frozen: 'Frozen',
  pantry: 'Pantry',
  snacks: 'Snacks',
  beverages: 'Beverages',
  household: 'Household',
  'personal-care': 'Personal care',
  other: 'Other',
};

/** What a screen lists under one category, such as its needed items or its staples. */
export interface CategoryGroup<Entry> {
  readonly category: GroceryCategory;
  readonly items: readonly Entry[];
}

/**
 * The category an item is listed under: its own, when it's exactly one of
 * this version's keys, and other for anything else, such as a newer server's
 * category, which the item keeps. Matched against GROCERY_CATEGORIES, never
 * looked up in CATEGORY_LABELS, where what every object inherits, such as
 * toString, would pass for a key.
 */
export function listedCategory(category: string): GroceryCategory {
  return GROCERY_CATEGORIES.find((key) => key === category) ?? 'other';
}

/**
 * Items or staples by the category they're listed under, in
 * GROCERY_CATEGORIES' order, each category's in the order given, and no
 * category without one.
 */
export function groupByCategory<Entry extends { readonly category: string }>(
  entries: readonly Entry[],
): CategoryGroup<Entry>[] {
  return GROCERY_CATEGORIES.flatMap((category) => {
    const items = entries.filter(
      (entry) => listedCategory(entry.category) === category,
    );
    return items.length === 0 ? [] : [{ category, items }];
  });
}
