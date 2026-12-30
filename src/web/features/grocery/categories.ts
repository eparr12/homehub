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
 * Whether the text is exactly one of this version's keys. Matched against
 * GROCERY_CATEGORIES, never looked up in CATEGORY_LABELS, where what every
 * object inherits, such as toString, would pass for a key.
 */
export function isCategory(key: string): key is GroceryCategory {
  return GROCERY_CATEGORIES.some((category) => category === key);
}

/**
 * The category an item is listed under: its own, when it's one that this
 * version knows, and other for anything else, such as a newer server's
 * category, which the item keeps.
 */
export function listedCategory(category: string): GroceryCategory {
  return isCategory(category) ? category : 'other';
}

/**
 * Items or staples by the category they're listed under, in the order of the
 * categories given, or in GROCERY_CATEGORIES' without one, each category's in
 * the order given, and no category without one.
 */
export function groupByCategory<Entry extends { readonly category: string }>(
  entries: readonly Entry[],
  order: readonly GroceryCategory[] = GROCERY_CATEGORIES,
): CategoryGroup<Entry>[] {
  return order.flatMap((category) => {
    const items = entries.filter(
      (entry) => listedCategory(entry.category) === category,
    );
    return items.length === 0 ? [] : [{ category, items }];
  });
}
