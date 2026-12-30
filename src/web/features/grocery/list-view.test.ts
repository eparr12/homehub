import { describe, expect, it } from 'vitest';
import { GROCERY_CATEGORIES } from '../../../shared/grocery/fields.ts';
import type { LocalItem } from '../../data/local-item.ts';
import { testId } from '../../data/test-support.ts';
import {
  CATEGORY_LABELS,
  groupByCategory,
  isCategory,
  listedCategory,
} from './categories.ts';
import { groupNeeded, listBought, listNeeded } from './list-view.ts';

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

/** A needed item with the nth test ID. */
function needed(n: number, name: string, category: string): LocalItem {
  return { ...SHARED, id: testId(n), name, category };
}

/** A checked-off item with the nth test ID, checked off at purchasedAt and last changed at updatedAt. */
function bought(
  n: number,
  name: string,
  purchasedAt: string | null,
  updatedAt: string,
): LocalItem {
  return {
    ...SHARED,
    id: testId(n),
    name,
    status: 'purchased',
    purchasedAt,
    updatedAt,
  };
}

// Needed items whose ID order (Butter, Apples, Peas, Spinach, Bagels, Yogurt)
// is neither the categories' order nor the names'. NEEDED gives them in a
// fourth order, so that only the order given passes inside a category.
const BUTTER = needed(1, 'Butter', 'dairy');
const APPLES = needed(2, 'Apples', 'produce');
const PEAS = needed(3, 'Peas', 'frozen');
const SPINACH = needed(4, 'Spinach', 'produce');
const BAGELS = needed(5, 'Bagels', 'bakery');
const YOGURT = needed(6, 'Yogurt', 'dairy');
const NEEDED = [YOGURT, PEAS, SPINACH, BAGELS, BUTTER, APPLES];

// Checked-off items that the latest check-off first puts Coffee, Tea, Rice:
// neither the order of their names, IDs or updatedAt nor the reverse of one,
// and not the order BOUGHT gives them in.
const RICE = bought(
  7,
  'Rice',
  '2026-11-28T09:15:30.250Z',
  '2026-11-29T20:41:00.512Z',
);
const COFFEE = bought(
  8,
  'Coffee',
  '2026-11-29T18:02:11.007Z',
  '2026-11-29T18:02:11.007Z',
);
const TEA = bought(
  9,
  'Tea',
  '2026-11-28T21:47:05.913Z',
  '2026-11-28T21:47:05.913Z',
);
const BOUGHT = [RICE, COFFEE, TEA];

describe('CATEGORY_LABELS', () => {
  it.each([
    { key: 'produce', label: 'Produce' },
    { key: 'bakery', label: 'Bakery' },
    { key: 'deli', label: 'Deli' },
    { key: 'meat', label: 'Meat' },
    { key: 'dairy', label: 'Dairy' },
    { key: 'frozen', label: 'Frozen' },
    { key: 'pantry', label: 'Pantry' },
    { key: 'snacks', label: 'Snacks' },
    { key: 'beverages', label: 'Beverages' },
    { key: 'household', label: 'Household' },
    { key: 'personal-care', label: 'Personal care' },
    { key: 'other', label: 'Other' },
  ] as const)('labels $key as $label', ({ key, label }) => {
    expect(CATEGORY_LABELS[key]).toBe(label);
  });

  it('has a label of its own for every key and for nothing else', () => {
    expect(Object.keys(CATEGORY_LABELS).toSorted()).toEqual(
      GROCERY_CATEGORIES.toSorted(),
    );
  });
});

describe('listedCategory', () => {
  it.each(GROCERY_CATEGORIES)('lists %s under itself', (key) => {
    expect(listedCategory(key)).toBe(key);
  });

  it.each([
    { kind: "a newer server's category, baby", category: 'baby' },
    { kind: 'a key with a capital, Produce', category: 'Produce' },
    { kind: 'a key with a space after it', category: 'produce ' },
    {
      kind: 'a property that every object has, toString',
      category: 'toString',
    },
    { kind: 'no category at all', category: '' },
  ])('lists $kind under other', ({ category }) => {
    expect(listedCategory(category)).toBe('other');
  });
});

describe('isCategory', () => {
  it.each([
    { key: 'produce', is: true },
    { key: 'other', is: true },
    { key: 'baby', is: false },
    { key: 'toString', is: false },
  ])('answers $is for $key', ({ key, is }) => {
    expect(isCategory(key)).toBe(is);
  });
});

describe('groupByCategory', () => {
  // GROCERY_CATEGORIES' order puts them produce, bakery, dairy, frozen.
  it('lists the categories in the order given, each with its items in the order given, and none without an item', () => {
    const order = [
      'frozen',
      'produce',
      'meat',
      'dairy',
      'bakery',
      'other',
    ] as const;

    expect(groupByCategory(NEEDED, order)).toEqual([
      { category: 'frozen', items: [PEAS] },
      { category: 'produce', items: [SPINACH, APPLES] },
      { category: 'dairy', items: [YOGURT, BUTTER] },
      { category: 'bakery', items: [BAGELS] },
    ]);
  });
});

describe('listNeeded', () => {
  it('lists the needed items in the order given, without the checked-off ones', () => {
    expect(listNeeded([YOGURT, RICE, PEAS, COFFEE, SPINACH])).toEqual([
      YOGURT,
      PEAS,
      SPINACH,
    ]);
  });
});

describe('groupNeeded', () => {
  it('lists no category for an empty list', () => {
    expect(groupNeeded([])).toEqual([]);
  });

  it('lists no category when every item is checked off', () => {
    expect(groupNeeded(BOUGHT)).toEqual([]);
  });

  it("lists the categories in GROCERY_CATEGORIES' order, each with its items in the order given, and none without an item", () => {
    expect(groupNeeded(NEEDED)).toEqual([
      { category: 'produce', items: [SPINACH, APPLES] },
      { category: 'bakery', items: [BAGELS] },
      { category: 'dairy', items: [YOGURT, BUTTER] },
      { category: 'frozen', items: [PEAS] },
    ]);
  });

  it("lists an item whose category this version doesn't know under other, in the order given, and leaves the item as it is", () => {
    // IDs that sort Wipes, Matches, Candles, and names that sort Candles,
    // Matches, Wipes, so that only the order given puts Wipes in the middle.
    const candles = needed(14, 'Candles', 'other');
    const wipes = needed(12, 'Wipes', 'baby');
    const matches = needed(13, 'Matches', 'other');

    const groups = groupNeeded([candles, wipes, matches]);

    expect({
      groups,
      isTheSameItem: groups[0]?.items[1] === wipes,
      category: wipes.category,
    }).toEqual({
      groups: [{ category: 'other', items: [candles, wipes, matches] }],
      isTheSameItem: true,
      category: 'baby',
    });
  });
});

describe('listBought', () => {
  it('lists nothing when nothing is checked off', () => {
    expect(listBought(NEEDED)).toEqual([]);
  });

  it('lists the checked-off items, the latest checked off first, without the needed ones', () => {
    expect(listBought([YOGURT, ...BOUGHT, PEAS])).toEqual([COFFEE, TEA, RICE]);
  });

  it('keeps items checked off at one instant in the order given', () => {
    // Three taps in one millisecond, given in an order that neither their
    // names nor their IDs put them in, either way round. Two items can only be
    // in one order or its reverse, which a tie broken by the names from z to a
    // or by the highest ID first matched.
    const milk = bought(11, 'Milk', COFFEE.purchasedAt, COFFEE.updatedAt);
    const eggs = bought(10, 'Eggs', COFFEE.purchasedAt, COFFEE.updatedAt);
    const flour = bought(12, 'Flour', COFFEE.purchasedAt, COFFEE.updatedAt);

    expect(listBought([TEA, milk, eggs, flour])).toEqual([
      milk,
      eggs,
      flour,
      TEA,
    ]);
  });

  it('lists an item with no purchase time last', () => {
    // Which no server writes on a checked-off item. Given first, with the
    // lowest ID and the latest change, so that only its missing time puts it
    // last.
    const salt = bought(0, 'Salt', null, '2026-11-30T07:00:00.000Z');

    expect(listBought([salt, ...BOUGHT])).toEqual([COFFEE, TEA, RICE, salt]);
  });

  it('changes neither the array it was given nor its items', () => {
    const given = [YOGURT, ...BOUGHT];
    const asGiven = structuredClone(given);

    listBought(given);

    expect(given).toEqual(asGiven);
  });
});
