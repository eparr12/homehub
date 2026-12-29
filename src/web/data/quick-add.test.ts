import { describe, expect, it } from 'vitest';
import type { LocalItem } from './local-item.ts';
import { chooseQuickAdd, countNeeded } from './quick-add.ts';
import { testId } from './test-support.ts';

// What every item below shares, so that each sets apart only what its test is
// about.
const SHARED: LocalItem = {
  id: testId(1),
  name: 'Milk',
  category: 'dairy',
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
function needed(n: number, name: string, quantity = 1): LocalItem {
  return { ...SHARED, id: testId(n), name, quantity };
}

/** A checked-off item with the nth test ID, checked off at purchasedAt. */
function bought(
  n: number,
  name: string,
  purchasedAt: string | null,
  quantity = 1,
): LocalItem {
  return {
    ...SHARED,
    id: testId(n),
    name,
    quantity,
    status: 'purchased',
    purchasedAt,
  };
}

describe('chooseQuickAdd', () => {
  it('makes a new item on an empty list', () => {
    expect(chooseQuickAdd([], 'Milk')).toEqual({ kind: 'new' });
  });

  it('makes a new item when the name is only a part of the ones on the list', () => {
    const items = [
      needed(1, 'Oat milk'),
      needed(2, 'Milk chocolate'),
      bought(3, 'Buttermilk', '2026-11-28T09:15:30.250Z'),
    ];

    expect(chooseQuickAdd(items, 'Milk')).toEqual({ kind: 'new' });
  });

  it('adds one more of a needed item, though a bought one of its name comes before it', () => {
    const inTheFridge = bought(1, 'Milk', '2026-11-28T09:15:30.250Z');
    const milk = needed(2, 'Milk', 3);

    expect(chooseQuickAdd([inTheFridge, milk], 'Milk')).toEqual({
      kind: 'one-more',
      item: milk,
    });
  });

  // Their IDs and their quantities come in the reverse of the order given.
  it('adds one more of the first of two needed items', () => {
    const first = needed(5, 'Milk', 4);
    const second = needed(3, 'Milk', 2);

    expect(chooseQuickAdd([needed(1, 'Eggs'), first, second], 'Milk')).toEqual({
      kind: 'one-more',
      item: first,
    });
  });

  it('puts a bought item back on the list', () => {
    const milk = bought(2, 'Milk', '2026-11-28T09:15:30.250Z', 2);

    expect(
      chooseQuickAdd([needed(1, 'Eggs'), milk, needed(3, 'Rice')], 'Milk'),
    ).toEqual({ kind: 'back', item: milk });
  });

  // No server writes a checked-off item without its time, and one that came
  // that way counts as bought before any other. The last one bought is in the
  // middle both times, so neither the first nor the last item given passes.
  it.each([
    { where: 'first', order: ['untimed', 'latest', 'earlier'] },
    { where: 'last', order: ['earlier', 'latest', 'untimed'] },
  ] as const)(
    'puts back the last of three to be bought, with one that has no purchase time listed $where',
    ({ order }) => {
      const milks = {
        earlier: bought(1, 'Milk', '2026-11-21T11:20:05.120Z'),
        latest: bought(2, 'Milk', '2026-11-28T09:15:30.250Z'),
        untimed: bought(3, 'Milk', null),
      };

      expect(
        chooseQuickAdd(
          order.map((key) => milks[key]),
          'Milk',
        ),
      ).toEqual({ kind: 'back', item: milks.latest });
    },
  );

  it.each([
    { item: 'Milk', name: 'mILK' },
    { item: 'épinards', name: 'ÉPINARDS' },
  ])('takes $item for $name, in another letter case', ({ item, name }) => {
    const listed = needed(1, item);

    expect(chooseQuickAdd([listed], name)).toEqual({
      kind: 'one-more',
      item: listed,
    });
  });
});

describe('countNeeded', () => {
  it('adds up the quantities of the needed items of that name, in any letter case, and of no other item', () => {
    const items = [
      needed(1, 'Milk', 2),
      needed(2, 'Oat milk', 16),
      bought(3, 'Milk', '2026-11-28T09:15:30.250Z', 8),
      needed(4, 'MILK', 5),
      needed(5, 'Eggs', 32),
    ];

    expect(countNeeded(items, 'milk')).toBe(7);
  });

  it('is 0 when no needed item has the name', () => {
    const items = [
      needed(1, 'Oat milk', 2),
      bought(2, 'Milk', '2026-11-28T09:15:30.250Z', 3),
    ];

    expect(countNeeded(items, 'Milk')).toBe(0);
  });
});
