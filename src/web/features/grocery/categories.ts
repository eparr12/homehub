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
