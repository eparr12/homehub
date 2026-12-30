import { assert, describe, expect, it } from 'vitest';
import type { ItemIntent, StapleIntent, StoreIntent } from './intents.ts';
import {
  applyStapleIntent,
  isStapleIntent,
  rankStaples,
  type Staple,
  stapleScore,
} from './staples.ts';

// In ID order, so that a pair can be told from its IDs' order.
const LOW_ID = '01a1f3c8-0b5e-7d93-a4f1-6b2c8e7d05f9';
const EGGS_ID = '01a21eea-76cd-7a64-b0d2-5e8c47f19a3b';
const HIGH_ID = '01a222a4-4f0c-7e2a-9c41-b8f05d3e7a26';

// The last purchases below: the newest, and others as long before it as their
// names say.
const NOV_28 = '2026-11-28T16:10:00.000Z';
const TWENTY_TWO_MINUTES_BEFORE = '2026-11-28T15:48:00.000Z';
const A_DAY_BEFORE = '2026-11-27T16:10:00.000Z';
const FIFTY_NINE_DAYS_BEFORE = '2026-09-30T16:10:00.000Z';
const SIXTY_DAYS_BEFORE = '2026-09-29T16:10:00.000Z';
const SIXTY_ONE_DAYS_BEFORE = '2026-09-28T16:10:00.000Z';
const YEARS_BEFORE = '2024-02-03T09:30:00.250Z';

const EGGS: Staple = {
  id: EGGS_ID,
  name: 'Eggs',
  category: 'dairy',
  purchaseCount: 12,
  lastPurchasedAt: NOV_28,
  placement: 'ranked',
};
// Its purchases went to other names.
const NEVER_BOUGHT: Staple = {
  ...EGGS,
  purchaseCount: 0,
  lastPurchasedAt: null,
};
// A device's copy of what only a newer server sends: a placement off this
// version's list, and a field this version has never heard of.
const FROM_A_NEWER_SERVER = {
  ...EGGS,
  placement: 'seasonal',
  season: 'winter',
};

// What every intent below carries. Each names the eggs, by whichever ID.
const CHANGE = {
  mutationId: '01a222eb-abc0-7d58-a2e7-4f19c6b03d8e',
  itemId: EGGS_ID,
  occurredAt: '2026-11-28T18:41:27.530Z',
  device: 'alex-phone',
} as const;
const PIN = { intent: 'PinStaple', ...CHANGE } as const satisfies StapleIntent;
const HIDE = {
  intent: 'HideStaple',
  ...CHANGE,
} as const satisfies StapleIntent;
const RANK = {
  intent: 'RankStaple',
  ...CHANGE,
} as const satisfies StapleIntent;

const STAPLE_INTENTS = [PIN, HIDE, RANK];
const ITEM_INTENTS: readonly ItemIntent[] = [
  {
    intent: 'AddItem',
    ...CHANGE,
    name: 'Eggs',
    category: 'dairy',
    quantity: 2,
    notes: 'Brown, a dozen',
  },
  { intent: 'MarkPurchased', ...CHANGE },
  { intent: 'NeedAgain', ...CHANGE },
  { intent: 'SetQuantity', ...CHANGE, quantity: 4 },
  { intent: 'EditNotes', ...CHANGE, notes: 'Free range' },
  { intent: 'DeleteItem', ...CHANGE },
  { intent: 'RenameItem', ...CHANGE, name: 'Free-range eggs' },
  { intent: 'SetCategory', ...CHANGE, category: 'pantry' },
  {
    intent: 'SetStore',
    ...CHANGE,
    storeId: '01a21c03-6f1d-7e85-9b24-c0d7a3e5f816',
  },
];
const STORES_INTENTS: readonly StoreIntent[] = [
  { intent: 'AddStore', ...CHANGE, name: 'Corner Market', aisleOrder: [] },
  { intent: 'RenameStore', ...CHANGE, name: 'Farm Stand' },
  { intent: 'SetAisleOrder', ...CHANGE, aisleOrder: ['dairy', 'produce'] },
  { intent: 'DeleteStore', ...CHANGE },
];

describe('isStapleIntent', () => {
  it.each([
    ...ITEM_INTENTS.map((intent) => ({ intent, answer: false })),
    ...STORES_INTENTS.map((intent) => ({ intent, answer: false })),
    ...STAPLE_INTENTS.map((intent) => ({ intent, answer: true })),
  ])('answers $answer for $intent.intent', ({ intent, answer }) => {
    expect(isStapleIntent(intent)).toBe(answer);
  });
});

describe('applyStapleIntent', () => {
  // Frozen, as a schema's output is, so a write to the staple it's given throws.
  it.each([
    { from: 'ranked', intent: PIN, to: 'pinned' },
    { from: 'hidden', intent: PIN, to: 'pinned' },
    { from: 'ranked', intent: HIDE, to: 'hidden' },
    { from: 'pinned', intent: HIDE, to: 'hidden' },
    { from: 'pinned', intent: RANK, to: 'ranked' },
    { from: 'hidden', intent: RANK, to: 'ranked' },
  ] as const)(
    'makes a $from staple $to for a $intent.intent, and changes nothing else of it',
    ({ from, intent, to }) => {
      const staple = Object.freeze({ ...EGGS, placement: from });

      expect(applyStapleIntent(staple, intent)).toEqual({
        ok: true,
        staple: { ...EGGS, placement: to },
      });
    },
  );

  // So that the push and an action can tell no change with ===.
  it.each([
    { placement: 'pinned', intent: PIN },
    { placement: 'hidden', intent: HIDE },
    { placement: 'ranked', intent: RANK },
  ] as const)(
    'hands back the very staple it was given for a $intent.intent of one that is $placement already',
    ({ placement, intent }) => {
      const staple: Staple = { ...EGGS, placement };

      const outcome = applyStapleIntent(staple, intent);

      assert(outcome.ok, `applyStapleIntent refused ${intent.intent}`);
      expect(outcome.staple).toBe(staple);
    },
  );

  it.each(STAPLE_INTENTS)(
    'refuses a $intent as staple-not-found when there is no staple',
    (intent) => {
      expect(applyStapleIntent(undefined, intent)).toEqual({
        ok: false,
        reason: 'staple-not-found',
      });
    },
  );

  it.each([
    { intent: PIN, to: 'pinned' },
    { intent: HIDE, to: 'hidden' },
    { intent: RANK, to: 'ranked' },
  ])(
    "makes a newer server's staple $to for a $intent.intent, and keeps a field this version doesn't know",
    ({ intent, to }) => {
      expect(applyStapleIntent(FROM_A_NEWER_SERVER, intent)).toEqual({
        ok: true,
        staple: { ...FROM_A_NEWER_SERVER, placement: to },
      });
    },
  );

  it.each(STAPLE_INTENTS)(
    "throws for a $intent given a staple that isn't the one it names",
    (intent) => {
      expect(() => applyStapleIntent({ ...EGGS, id: HIGH_ID }, intent)).toThrow(
        /isn't the one the intent names/,
      );
    },
  );
});

describe('stapleScore', () => {
  it('scores six purchases that ended 60 days ago as three that ended today', () => {
    const sixBefore = stapleScore({
      ...EGGS,
      purchaseCount: 6,
      lastPurchasedAt: SIXTY_DAYS_BEFORE,
    });
    const threeToday = stapleScore({ ...EGGS, purchaseCount: 3 });

    expect(sixBefore).toBeCloseTo(threeToday, 9);
  });

  it('is minus infinity without a purchase', () => {
    expect(stapleScore(NEVER_BOUGHT)).toBe(Number.NEGATIVE_INFINITY);
  });
});

describe('rankStaples', () => {
  // The one that comes first has the higher ID, except where the ID decides.
  it.each<{ what: string; first: Staple; second: Staple }>([
    {
      what: 'one with a purchase more',
      first: { ...EGGS, id: HIGH_ID, purchaseCount: 13 },
      second: { ...EGGS, id: LOW_ID, purchaseCount: 12 },
    },
    {
      what: 'one with as many purchases, bought last a day later',
      first: { ...EGGS, id: HIGH_ID },
      second: { ...EGGS, id: LOW_ID, lastPurchasedAt: A_DAY_BEFORE },
    },
    // The logarithm of 1 is 0, which a truthiness check takes for no purchase.
    {
      what: 'the one bought 22 minutes later, of two bought once',
      first: { ...EGGS, id: HIGH_ID, purchaseCount: 1 },
      second: {
        ...EGGS,
        id: LOW_ID,
        purchaseCount: 1,
        lastPurchasedAt: TWENTY_TWO_MINUTES_BEFORE,
      },
    },
    {
      what: 'one with twice as many purchases, bought last 59 days earlier',
      first: {
        ...EGGS,
        id: HIGH_ID,
        purchaseCount: 24,
        lastPurchasedAt: FIFTY_NINE_DAYS_BEFORE,
      },
      second: { ...EGGS, id: LOW_ID },
    },
    {
      what: 'one with half as many purchases, bought last 61 days later',
      first: { ...EGGS, id: HIGH_ID, purchaseCount: 6 },
      second: {
        ...EGGS,
        id: LOW_ID,
        lastPurchasedAt: SIXTY_ONE_DAYS_BEFORE,
      },
    },
    {
      what: 'a pinned one with one old purchase, over 50 new ones',
      first: {
        ...EGGS,
        id: HIGH_ID,
        purchaseCount: 1,
        lastPurchasedAt: YEARS_BEFORE,
        placement: 'pinned',
      },
      second: { ...EGGS, id: LOW_ID, purchaseCount: 50 },
    },
    {
      what: 'a pinned one with no purchase, over 50 new ones',
      first: { ...NEVER_BOUGHT, id: HIGH_ID, placement: 'pinned' },
      second: { ...EGGS, id: LOW_ID, purchaseCount: 50 },
    },
    {
      what: 'the pinned one with the higher score, of two',
      first: { ...EGGS, id: HIGH_ID, purchaseCount: 13, placement: 'pinned' },
      second: { ...EGGS, id: LOW_ID, purchaseCount: 12, placement: 'pinned' },
    },
    {
      what: 'the pinned one with the lower ID, of two with no purchase',
      first: { ...NEVER_BOUGHT, id: LOW_ID, placement: 'pinned' },
      second: { ...NEVER_BOUGHT, id: HIGH_ID, placement: 'pinned' },
    },
    {
      what: 'the one with the lower ID, of two with one score',
      first: { ...EGGS, id: LOW_ID },
      second: { ...EGGS, id: HIGH_ID },
    },
  ])('puts $what first, whichever way round they come', ({ first, second }) => {
    expect([
      rankStaples([first, second]),
      rankStaples([second, first]),
    ]).toEqual([
      [first, second],
      [first, second],
    ]);
  });

  it('leaves out a hidden staple, and one with no purchase that nobody pinned, but not one bought once', () => {
    const hidden: Staple = {
      ...EGGS,
      id: HIGH_ID,
      purchaseCount: 50,
      placement: 'hidden',
    };
    const boughtOnce: Staple = { ...EGGS, purchaseCount: 1 };

    expect(
      rankStaples([hidden, boughtOnce, { ...NEVER_BOUGHT, id: LOW_ID }]),
    ).toEqual([boughtOnce]);
  });

  it('ranks a staple by its score when only a newer server knows its placement, and leaves one out that has no purchase', () => {
    const more = { ...EGGS, id: LOW_ID, purchaseCount: 13 };
    const fewer = { ...EGGS, id: HIGH_ID, purchaseCount: 11 };
    const neverBought = {
      ...FROM_A_NEWER_SERVER,
      id: '01a22410-7c2e-7b5a-9e3d-2c8f1a6b0d94',
      purchaseCount: 0,
      lastPurchasedAt: null,
    };

    expect(
      rankStaples([fewer, neverBought, FROM_A_NEWER_SERVER, more]),
    ).toEqual([more, FROM_A_NEWER_SERVER, fewer]);
  });

  it('leaves the list it was given as it was', () => {
    const more = { ...EGGS, id: HIGH_ID, purchaseCount: 13 };
    const staples = [EGGS, more];

    rankStaples(staples);

    expect(staples).toEqual([EGGS, more]);
  });
});
