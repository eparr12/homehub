import { describe, expect, it } from 'vitest';
import type { Store } from '../../shared/grocery/stores.ts';
import { localStoreSchema } from './local-store.ts';

// A store as this version's server sends it, with every field and no other:
// satisfies holds it to the server's type, so a field that's renamed there
// fails the typecheck here.
const CORNER_MARKET = {
  id: '01a21c03-6f1d-7e85-9b24-c0d7a3e5f816',
  name: 'Corner Market',
  aisleOrder: ['produce', 'bakery', 'frozen'],
  isDeleted: false,
} as const satisfies Store;
// A tombstone, of a store that kept the categories' own order.
const REMOVED = {
  ...CORNER_MARKET,
  aisleOrder: [],
  isDeleted: true,
} as const satisfies Store;

/** A copy of CORNER_MARKET with one field left out. */
function without(field: string): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(CORNER_MARKET).filter(([key]) => key !== field),
  );
}

// What only a newer server sends, once its lists and limits have grown or it
// has a field this version has never heard of, one case each. A phone meets
// such stores after every deploy until Reload is tapped, and keeps them whole.
const FROM_A_NEWER_SERVER = [
  {
    case: 'an aisle off the list',
    store: { ...CORNER_MARKET, aisleOrder: ['garden', 'produce'] },
  },
  {
    case: 'an aisle that comes twice',
    store: { ...CORNER_MARKET, aisleOrder: ['produce', 'bakery', 'produce'] },
  },
  {
    case: 'a name of 41 characters',
    store: { ...CORNER_MARKET, name: 'n'.repeat(41) },
  },
  { case: 'an empty name', store: { ...CORNER_MARKET, name: '' } },
  {
    case: 'a name with space around it',
    store: { ...CORNER_MARKET, name: ' Corner Market ' },
  },
  {
    case: 'an ID in another shape',
    store: { ...CORNER_MARKET, id: 'store-42' },
  },
  {
    case: 'two fields it has never heard of',
    store: { ...CORNER_MARKET, opensAt: '07:00', floors: 2 },
  },
];

// One field missing or wrong in turn. A value of the wrong type in each
// field, some of them what a coercion would take.
const REFUSED = [
  ...Object.keys(CORNER_MARKET).map((field) => ({
    case: `a store without ${field}`,
    store: without(field),
  })),
  { case: 'an empty ID', store: { ...CORNER_MARKET, id: '' } },
  { case: 'an ID as a number', store: { ...CORNER_MARKET, id: 42 } },
  { case: 'a name as null', store: { ...CORNER_MARKET, name: null } },
  {
    case: 'an order as text',
    store: { ...CORNER_MARKET, aisleOrder: '["produce","bakery"]' },
  },
  {
    case: 'an order as an object',
    store: { ...CORNER_MARKET, aisleOrder: { produce: 1, bakery: 2 } },
  },
  {
    case: 'an order with a number in it',
    store: { ...CORNER_MARKET, aisleOrder: ['produce', 2] },
  },
  {
    case: 'an order with null in it',
    store: { ...CORNER_MARKET, aisleOrder: ['produce', null] },
  },
  { case: 'isDeleted as 0', store: { ...CORNER_MARKET, isDeleted: 0 } },
  {
    case: "isDeleted as 'false'",
    store: { ...CORNER_MARKET, isDeleted: 'false' },
  },
];

const NOT_A_STORE = [
  { case: 'null', value: null },
  { case: 'text', value: 'Corner Market' },
  { case: 'a number', value: 42 },
  { case: 'an array', value: [CORNER_MARKET] },
];

describe('localStoreSchema', () => {
  it.each([
    { state: 'with an order of its own', store: CORNER_MARKET },
    { state: 'removed, with no aisle in its order', store: REMOVED },
  ])('reads a store of this version, $state, as it came', ({ store }) => {
    expect(localStoreSchema.parse(store)).toEqual(store);
  });

  it("has a rule for each field of the server's store and no other", () => {
    expect(Object.keys(localStoreSchema.shape).toSorted()).toEqual(
      Object.keys(CORNER_MARKET).toSorted(),
    );
  });

  it.each(FROM_A_NEWER_SERVER)('keeps $case', ({ store }) => {
    expect(localStoreSchema.parse(store)).toEqual(store);
  });

  it.each(REFUSED)('refuses $case', ({ store }) => {
    expect(localStoreSchema.safeParse(store).success).toBe(false);
  });

  it.each(NOT_A_STORE)('refuses $case in place of a store', ({ value }) => {
    expect(localStoreSchema.safeParse(value).success).toBe(false);
  });
});

// As local-item.test.ts does for localItemSchema: the browser runs Zod without
// compiled parsers, and this is here for Zod updates.
describe('localStoreSchema without compiled parsers', () => {
  it.each([
    { case: 'a store', store: CORNER_MARKET },
    { case: 'a removed store', store: REMOVED },
    ...FROM_A_NEWER_SERVER,
    ...REFUSED,
    ...NOT_A_STORE.map(({ case: name, value }) => ({
      case: name,
      store: value,
    })),
  ])('gives $case the same answer', ({ store }) => {
    const compiled = localStoreSchema.safeParse(store);
    const interpreted = localStoreSchema.safeParse(store, { jitless: true });

    expect([interpreted.success, interpreted.data]).toEqual([
      compiled.success,
      compiled.data,
    ]);
  });
});
