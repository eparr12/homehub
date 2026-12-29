import { describe, expect, it } from 'vitest';
import type { LocalStaple } from '../../data/local-staple.ts';
import { testId } from '../../data/test-support.ts';
import {
  listEveryStaple,
  listTopStaples,
  TOP_STAPLES,
} from './staples-view.ts';

const LAST_WEEK = '2026-11-21T11:20:05.120Z';

/** What a test says of a staple. The rest is the same for all of them. */
type StapleFields = Partial<
  Pick<LocalStaple, 'purchaseCount' | 'lastPurchasedAt' | 'placement'>
>;

/** A staple with the nth test ID, ranked, and bought once, last week, unless its test says. */
function staple(
  n: number,
  name: string,
  fields: StapleFields = {},
): LocalStaple {
  return {
    id: testId(n),
    name,
    category: 'pantry',
    purchaseCount: 1,
    lastPurchasedAt: LAST_WEEK,
    placement: 'ranked',
    ...fields,
  };
}

function namesOf(staples: readonly LocalStaple[]): string[] {
  return staples.map(({ name }) => name);
}

describe('listTopStaples', () => {
  // Neither their names, their IDs nor the order given is the ranking's.
  it('lists the staples as rankStaples ranks them, without the hidden ones and one that was never bought', () => {
    const staples = [
      staple(1, 'Rice', { purchaseCount: 3 }),
      staple(2, 'Oats', { purchaseCount: 9, placement: 'hidden' }),
      staple(3, 'Beans', { purchaseCount: 5 }),
      staple(4, 'Salt', { purchaseCount: 0, lastPurchasedAt: null }),
      staple(5, 'Tea', { placement: 'pinned' }),
    ];

    expect(namesOf(listTopStaples(staples, ''))).toEqual([
      'Tea',
      'Beans',
      'Rice',
    ]);
  });

  describe('of 31 staples', () => {
    // Staple 1 is bought most and Vanilla least, and they're given in the
    // reverse of that.
    const best = Array.from({ length: 30 }, (_, index) =>
      staple(index + 1, `Staple ${String(index + 1)}`, {
        purchaseCount: 99 - index,
      }),
    );
    const staples = [staple(31, 'Vanilla'), ...best.toReversed()];

    it('lists the best 30', () => {
      expect(listTopStaples(staples, '')).toEqual(best);
    });

    it("lists the best 30 of those that have what's typed in their name, too", () => {
      expect(listTopStaples(staples, 'a')).toEqual(best);
    });

    it('lists the 31st once a part of its name is typed', () => {
      expect(namesOf(listTopStaples(staples, 'nill'))).toEqual(['Vanilla']);
    });

    it('lists 30 at the most', () => {
      expect(TOP_STAPLES).toBe(30);
    });
  });

  it.each([
    { how: 'with spaces around it', typed: '  milk ' },
    { how: 'in capitals', typed: 'MILK' },
    { how: 'from the middle of a word', typed: 'il' },
  ])(
    "lists only the staples that have what's typed in their name, the best first, for $typed, $how",
    ({ typed }) => {
      const staples = [
        staple(1, 'Milk chocolate'),
        staple(2, 'Eggs', { purchaseCount: 9 }),
        staple(3, 'Oat milk', { purchaseCount: 5 }),
        staple(4, 'Buttermilk', { placement: 'hidden' }),
      ];

      expect(namesOf(listTopStaples(staples, typed))).toEqual([
        'Oat milk',
        'Milk chocolate',
      ]);
    },
  );
});

describe('listEveryStaple', () => {
  // By code unit, every capital would come before apricots. The best of the
  // ranking is carrots, and Bread is ahead of it.
  const STAPLES = [
    staple(1, 'carrots', { purchaseCount: 9 }),
    staple(2, 'Bread', { placement: 'pinned' }),
    staple(3, 'apricots', { purchaseCount: 2 }),
    staple(4, 'Dill', { purchaseCount: 0, lastPurchasedAt: null }),
    staple(5, 'Apples', { placement: 'hidden' }),
    staple(6, 'Éclairs'),
    staple(7, 'Figs', {
      purchaseCount: 0,
      lastPurchasedAt: null,
      placement: 'pinned',
    }),
  ];

  it("lists what rankStaples offers and the hidden staples together, by name, in any letter case and with an accented letter in its letter's place", () => {
    expect(namesOf(listEveryStaple(STAPLES, ''))).toEqual([
      'Apples',
      'apricots',
      'Bread',
      'carrots',
      'Éclairs',
      'Figs',
    ]);
  });

  it("lists only the staples that have what's typed in their name, a hidden one too, in any letter case and without the spaces around it", () => {
    expect(namesOf(listEveryStaple(STAPLES, ' AP '))).toEqual([
      'Apples',
      'apricots',
    ]);
  });
});
