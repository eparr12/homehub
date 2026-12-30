import { describe, expect, it } from 'vitest';
import { groceryItemSchema } from '../../shared/grocery/item.ts';
import { localItemSchema } from './local-item.ts';

// An item as this version's server sends it, with every field.
const PURCHASED = {
  id: '01a222a4-4f0c-7e2a-9c41-b8f05d3e7a26',
  name: 'Eggs',
  category: 'dairy',
  quantity: 2,
  notes: 'Brown, a dozen',
  status: 'purchased',
  addedBy: 'sam',
  device: 'wall',
  addedAt: '2026-11-27T21:30:12.045Z',
  updatedAt: '2026-11-28T16:10:00.000Z',
  purchasedAt: '2026-11-28T16:10:00.000Z',
  isDeleted: false,
} as const;
const NEEDED = {
  ...PURCHASED,
  status: 'needed',
  updatedAt: '2026-11-28T09:15:30.250Z',
  purchasedAt: null,
} as const;
const FOR_A_STORE = {
  ...NEEDED,
  storeId: '01a21c03-6f1d-7e85-9b24-c0d7a3e5f816',
} as const;

// The same instant as PURCHASED's updatedAt, with an offset in place of the Z.
const INSTANT_SPELLED_ANOTHER_WAY = '2026-11-28T11:10:00.000-05:00';

/** A copy of PURCHASED with one field left out. */
function without(field: string): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(PURCHASED).filter(([key]) => key !== field),
  );
}

// What only a newer server sends, once its lists and limits have grown or it
// has a field this version has never heard of, one case each. A phone meets
// such rows after every deploy until Reload is tapped, and keeps them whole.
const FROM_A_NEWER_SERVER = [
  { case: 'a category off the list', item: { ...PURCHASED, category: 'baby' } },
  {
    case: 'a name of 81 characters',
    item: { ...PURCHASED, name: 'n'.repeat(81) },
  },
  { case: 'an empty name', item: { ...PURCHASED, name: '' } },
  {
    case: 'a name with space around it',
    item: { ...PURCHASED, name: ' Eggs ' },
  },
  {
    case: 'notes of 501 characters',
    item: { ...PURCHASED, notes: 'n'.repeat(501) },
  },
  {
    case: 'notes with space around them',
    item: { ...PURCHASED, notes: '\tBrown, a dozen\n' },
  },
  { case: 'a quantity of 150', item: { ...PURCHASED, quantity: 150 } },
  { case: 'a quantity of 0', item: { ...PURCHASED, quantity: 0 } },
  { case: 'a quantity of 1.5', item: { ...PURCHASED, quantity: 1.5 } },
  {
    case: 'a device past its pattern',
    item: { ...PURCHASED, device: 'Kitchen Tablet' },
  },
  {
    case: 'a short name past its pattern',
    item: { ...PURCHASED, addedBy: 'Zoë' },
  },
  { case: 'an ID in another shape', item: { ...PURCHASED, id: 'item-42' } },
  {
    case: "a store's ID in another shape",
    item: { ...PURCHASED, storeId: 'store-42' },
  },
  { case: "an empty store's ID", item: { ...PURCHASED, storeId: '' } },
  ...(['addedAt', 'updatedAt', 'purchasedAt'] as const).map((field) => ({
    case: `${field} spelled another way`,
    item: { ...PURCHASED, [field]: INSTANT_SPELLED_ANOTHER_WAY },
  })),
  {
    case: 'two fields it has never heard of',
    item: { ...PURCHASED, fromNewerServer: true, aisle: 7 },
  },
];

// One field missing or wrong in turn. A value of the wrong type in each
// field, some of them what a coercion would take.
const REFUSED = [
  ...Object.keys(PURCHASED).map((field) => ({
    case: `an item without ${field}`,
    item: without(field),
  })),
  { case: 'a third status', item: { ...PURCHASED, status: 'bought' } },
  { case: 'an empty ID', item: { ...PURCHASED, id: '' } },
  { case: 'an ID as a number', item: { ...PURCHASED, id: 42 } },
  { case: 'a name as null', item: { ...PURCHASED, name: null } },
  { case: 'a category as a number', item: { ...PURCHASED, category: 3 } },
  { case: "a quantity as '12'", item: { ...PURCHASED, quantity: '12' } },
  { case: 'notes as null', item: { ...PURCHASED, notes: null } },
  { case: 'a status as true', item: { ...PURCHASED, status: true } },
  { case: 'an addedBy as a number', item: { ...PURCHASED, addedBy: 7 } },
  { case: 'a device as a list', item: { ...PURCHASED, device: ['wall'] } },
  ...(['addedAt', 'updatedAt', 'purchasedAt'] as const).map((field) => ({
    case: `${field} in milliseconds`,
    item: { ...PURCHASED, [field]: 1_795_882_200_000 },
  })),
  { case: "isDeleted as 'false'", item: { ...PURCHASED, isDeleted: 'false' } },
  { case: 'isDeleted as 0', item: { ...PURCHASED, isDeleted: 0 } },
  // An item says any store by having none, and only an intent says it as null.
  { case: 'a storeId as null', item: { ...PURCHASED, storeId: null } },
  { case: 'a storeId as a number', item: { ...PURCHASED, storeId: 42 } },
];

const NOT_AN_ITEM = [
  { case: 'null', value: null },
  { case: 'text', value: 'Eggs' },
  { case: 'a number', value: 42 },
  { case: 'an array', value: [PURCHASED] },
];

describe('localItemSchema', () => {
  it.each([
    { state: 'checked off', item: PURCHASED },
    { state: 'needed', item: NEEDED },
    { state: 'for a store', item: FOR_A_STORE },
  ])(
    'reads an item of this version, $state, as it came, as the shared item schema does',
    ({ item }) => {
      expect([
        localItemSchema.parse(item),
        groceryItemSchema.parse(item),
      ]).toEqual([item, item]);
    },
  );

  it('has a rule for each field of the shared item and no other', () => {
    expect(Object.keys(localItemSchema.shape).toSorted()).toEqual(
      Object.keys(groceryItemSchema.unwrap().shape).toSorted(),
    );
  });

  it.each(FROM_A_NEWER_SERVER)('keeps $case', ({ item }) => {
    expect(localItemSchema.parse(item)).toEqual(item);
  });

  it.each(REFUSED)('refuses $case', ({ item }) => {
    expect(localItemSchema.safeParse(item).success).toBe(false);
  });

  it.each(NOT_AN_ITEM)('refuses $case in place of an item', ({ value }) => {
    expect(localItemSchema.safeParse(value).success).toBe(false);
  });
});

// The browser runs Zod with jitless set, because the security policy blocks
// eval (src/web/zod-config.ts), while these tests run Node's compiled parsers.
// Nothing in this schema makes the two differ: this is here for Zod updates,
// as it is for the shared schemas.
describe('localItemSchema without compiled parsers', () => {
  it.each([
    { case: 'a checked-off item', item: PURCHASED },
    { case: 'a needed item', item: NEEDED },
    { case: 'an item for a store', item: FOR_A_STORE },
    ...FROM_A_NEWER_SERVER,
    ...REFUSED,
    ...NOT_AN_ITEM.map(({ case: name, value }) => ({
      case: name,
      item: value,
    })),
  ])('gives $case the same answer', ({ item }) => {
    const compiled = localItemSchema.safeParse(item);
    const interpreted = localItemSchema.safeParse(item, { jitless: true });

    expect([interpreted.success, interpreted.data]).toEqual([
      compiled.success,
      compiled.data,
    ]);
  });
});
