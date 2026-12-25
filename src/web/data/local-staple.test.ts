import { describe, expect, it } from 'vitest';
import type { Staple } from '../../shared/grocery/staples.ts';
import { localStapleSchema } from './local-staple.ts';

// A staple as this version's server sends it, with every field and no other:
// satisfies holds it to the server's type, so a field that's renamed there
// fails the typecheck here.
const BOUGHT = {
  id: '01a1c09e-2b7d-7f16-8a35-c4e90d1b7f62',
  name: 'Eggs',
  category: 'dairy',
  purchaseCount: 12,
  lastPurchasedAt: '2026-11-28T16:10:00.000Z',
  placement: 'ranked',
} as const satisfies Staple;
// Its purchases went to other names.
const NEVER_BOUGHT = {
  ...BOUGHT,
  purchaseCount: 0,
  lastPurchasedAt: null,
  placement: 'pinned',
} as const satisfies Staple;

// The same instant as BOUGHT's lastPurchasedAt, with an offset in place of
// the Z.
const INSTANT_SPELLED_ANOTHER_WAY = '2026-11-28T11:10:00.000-05:00';

/** A copy of BOUGHT with one field left out. */
function without(field: string): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(BOUGHT).filter(([key]) => key !== field),
  );
}

// What only a newer server sends, once its lists and limits have grown or it
// has a field this version has never heard of, one case each. A phone meets
// such staples after every deploy until Reload is tapped, and keeps them
// whole.
const FROM_A_NEWER_SERVER = [
  {
    case: 'a placement off the list',
    staple: { ...BOUGHT, placement: 'seasonal' },
  },
  { case: 'a category off the list', staple: { ...BOUGHT, category: 'baby' } },
  {
    case: 'a name of 81 characters',
    staple: { ...BOUGHT, name: 'n'.repeat(81) },
  },
  {
    case: 'a name with space around it',
    staple: { ...BOUGHT, name: ' Eggs ' },
  },
  { case: 'a count of 12.5', staple: { ...BOUGHT, purchaseCount: 12.5 } },
  { case: 'an ID in another shape', staple: { ...BOUGHT, id: 'staple-42' } },
  {
    case: 'lastPurchasedAt spelled another way',
    staple: { ...BOUGHT, lastPurchasedAt: INSTANT_SPELLED_ANOTHER_WAY },
  },
  {
    case: 'two fields it has never heard of',
    staple: { ...BOUGHT, season: 'winter', everyDays: 9 },
  },
];

// One field missing or wrong in turn. A value of the wrong type in each
// field, some of them what a coercion would take.
const REFUSED = [
  ...Object.keys(BOUGHT).map((field) => ({
    case: `a staple without ${field}`,
    staple: without(field),
  })),
  { case: 'an empty ID', staple: { ...BOUGHT, id: '' } },
  { case: 'an ID as a number', staple: { ...BOUGHT, id: 42 } },
  { case: 'a name as null', staple: { ...BOUGHT, name: null } },
  { case: 'a category as a number', staple: { ...BOUGHT, category: 3 } },
  { case: "a count as '12'", staple: { ...BOUGHT, purchaseCount: '12' } },
  {
    case: 'lastPurchasedAt in milliseconds',
    staple: { ...BOUGHT, lastPurchasedAt: 1_795_882_200_000 },
  },
  { case: 'a placement as null', staple: { ...BOUGHT, placement: null } },
];

const NOT_A_STAPLE = [
  { case: 'null', value: null },
  { case: 'text', value: 'Eggs' },
  { case: 'a number', value: 42 },
  { case: 'an array', value: [BOUGHT] },
];

describe('localStapleSchema', () => {
  it.each([
    { state: 'bought', staple: BOUGHT },
    { state: 'pinned with no purchase', staple: NEVER_BOUGHT },
  ])('reads a staple of this version, $state, as it came', ({ staple }) => {
    expect(localStapleSchema.parse(staple)).toEqual(staple);
  });

  it("has a rule for each field of the server's staple and no other", () => {
    expect(Object.keys(localStapleSchema.shape).toSorted()).toEqual(
      Object.keys(BOUGHT).toSorted(),
    );
  });

  it.each(FROM_A_NEWER_SERVER)('keeps $case', ({ staple }) => {
    expect(localStapleSchema.parse(staple)).toEqual(staple);
  });

  it.each(REFUSED)('refuses $case', ({ staple }) => {
    expect(localStapleSchema.safeParse(staple).success).toBe(false);
  });

  it.each(NOT_A_STAPLE)('refuses $case in place of a staple', ({ value }) => {
    expect(localStapleSchema.safeParse(value).success).toBe(false);
  });
});

// As local-item.test.ts does for localItemSchema: the browser runs Zod without
// compiled parsers, and this is here for Zod updates.
describe('localStapleSchema without compiled parsers', () => {
  it.each([
    { case: 'a staple', staple: BOUGHT },
    { case: 'a staple with no purchase', staple: NEVER_BOUGHT },
    ...FROM_A_NEWER_SERVER,
    ...REFUSED,
    ...NOT_A_STAPLE.map(({ case: name, value }) => ({
      case: name,
      staple: value,
    })),
  ])('gives $case the same answer', ({ staple }) => {
    const compiled = localStapleSchema.safeParse(staple);
    const interpreted = localStapleSchema.safeParse(staple, { jitless: true });

    expect([interpreted.success, interpreted.data]).toEqual([
      compiled.success,
      compiled.data,
    ]);
  });
});
