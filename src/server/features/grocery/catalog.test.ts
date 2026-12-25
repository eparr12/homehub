import { describe, expect, it } from 'vitest';
import type { StapleIntent } from '../../../shared/grocery/intents.ts';
import type { GroceryItem } from '../../../shared/grocery/item.ts';
import type { Staple } from '../../../shared/grocery/staples.ts';
import { countIds, openMigratedDatabase, testId } from '../../test-support.ts';
import {
  type Catalog,
  type ChangeOutcome,
  createCatalog,
  type PushStamp,
} from './catalog.ts';
import {
  type CatalogRepo,
  type ChangedStaple,
  createCatalogRepo,
} from './catalog-repo.ts';

// More than any test here stores.
const PAGE_SIZE = 500;

const BOUGHT_AT = '2026-11-28T16:08:41.530Z';

// The push that carries the changes, two days after the check-offs, as from a
// phone that had no signal.
const PUSH: PushStamp = {
  syncVersion: 2,
  processedAt: Temporal.Instant.from('2026-11-30T09:15:02.537Z'),
};

const NEEDED: GroceryItem = {
  id: '019ad3c2-5e10-7a3b-8c4d-9e0f1a2b3c4d',
  name: 'Eggs',
  category: 'dairy',
  // Twelve of them are one purchase.
  quantity: 12,
  notes: 'Brown, free range',
  status: 'needed',
  addedBy: 'sam',
  device: 'wall',
  addedAt: '2026-11-27T21:30:12.045Z',
  updatedAt: '2026-11-27T21:30:12.045Z',
  purchasedAt: null,
  isDeleted: false,
};
const BOUGHT: GroceryItem = {
  ...NEEDED,
  status: 'purchased',
  purchasedAt: BOUGHT_AT,
  updatedAt: BOUGHT_AT,
};

// When BOUGHT is changed again: never a purchase's time.
const CHANGED_AT = '2026-11-29T20:00:00.000Z';
const RENAMED: GroceryItem = {
  ...BOUGHT,
  name: 'Duck eggs',
  updatedAt: CHANGED_AT,
};

// What a first purchase of BOUGHT makes.
const FIRST_PURCHASE: Staple = {
  id: testId(1),
  name: 'Eggs',
  category: 'dairy',
  purchaseCount: 1,
  lastPurchasedAt: BOUGHT_AT,
  placement: 'ranked',
};

// The staple of BOUGHT's name, in another spelling and another category, and
// bought last more than 12 hours after BOUGHT was. When the item's own
// purchase is the last, the 12 hours hide one that's counted twice.
const EGGS: Staple = {
  id: 'staple-eggs',
  name: 'EGGS',
  category: 'other',
  purchaseCount: 4,
  lastPurchasedAt: '2026-11-29T18:20:00.250Z',
  placement: 'pinned',
};

// Another staple in the catalog, which no intent below names.
const MILK: Staple = {
  id: 'staple-milk',
  name: 'Milk',
  category: 'dairy',
  purchaseCount: 9,
  lastPurchasedAt: '2026-11-22T11:45:30.125Z',
  placement: 'ranked',
};

const HIDE_EGGS: StapleIntent = {
  intent: 'HideStaple',
  mutationId: testId(9),
  itemId: EGGS.id,
  occurredAt: '2026-11-30T09:14:41.530Z',
  device: 'alex-phone',
};

interface Change {
  readonly before: GroceryItem | undefined;
  readonly after: GroceryItem;
}

/** The check-off of an item, NEEDED unless another is given, at this time. */
function checkOff(purchasedAt: string, item: GroceryItem = NEEDED): Change {
  return {
    before: item,
    after: {
      ...item,
      status: 'purchased',
      purchasedAt,
      updatedAt: purchasedAt,
    },
  };
}

/** A catalog that holds `staples`, each at version 1. */
async function openCatalog(staples: readonly Staple[]): Promise<{
  readonly repo: CatalogRepo;
  readonly catalog: Catalog;
}> {
  const repo = createCatalogRepo(await openMigratedDatabase());
  for (const staple of staples) repo.upsert(staple, 1);
  return { repo, catalog: createCatalog({ repo, newId: countIds() }) };
}

/**
 * Every staple once the catalog has followed the changes, one after another in
 * one push. The version tells which staples it wrote: it finds each of
 * `staples` at version 1, and the push is version 2.
 */
async function follow(
  changes: readonly Change[],
  staples: readonly Staple[] = [],
  push = PUSH,
): Promise<readonly ChangedStaple[]> {
  const { repo, catalog } = await openCatalog(staples);
  for (const { before, after } of changes) {
    catalog.followItem(before, after, push);
  }
  return repo.listChangedSince(0, PAGE_SIZE);
}

/** What placing a staple at version 2 answers, and every staple after it. */
async function place(
  intent: StapleIntent,
  staples: readonly Staple[],
): Promise<{
  readonly outcome: ChangeOutcome;
  readonly staples: readonly ChangedStaple[];
}> {
  const { repo, catalog } = await openCatalog(staples);
  const outcome = catalog.place(intent, 2);
  return { outcome, staples: repo.listChangedSince(0, PAGE_SIZE) };
}

describe('followItem, for a check-off', () => {
  it("starts a ranked staple at 1 for a name with none, with an ID from newId and the item's name, category and time", async () => {
    expect(await follow([checkOff(BOUGHT_AT)])).toEqual([
      { syncVersion: 2, staple: FIRST_PURCHASE },
    ]);
  });

  it.each(['ranked', 'pinned', 'hidden'] as const)(
    "adds a purchase to a %s staple, which takes the item's spelling and category and keeps its ID and its placement",
    async (placement) => {
      const staple: Staple = {
        ...EGGS,
        lastPurchasedAt: '2026-11-14T15:00:00.000Z',
        placement,
      };

      expect(await follow([checkOff(BOUGHT_AT)], [staple])).toEqual([
        {
          syncVersion: 2,
          staple: {
            ...FIRST_PURCHASE,
            id: 'staple-eggs',
            purchaseCount: 5,
            placement,
          },
        },
      ]);
    },
  );

  // The staple's count was 4. Counted or not, it takes the item's spelling and
  // category and keeps the later time.
  it.each([
    {
      what: '12 hours after the last one',
      last: '2026-11-28T04:08:41.530Z',
      purchaseCount: 5,
      lastPurchasedAt: BOUGHT_AT,
    },
    {
      what: 'a millisecond less than 12 hours after it',
      last: '2026-11-28T04:08:41.531Z',
      purchaseCount: 4,
      lastPurchasedAt: BOUGHT_AT,
    },
    {
      what: 'a millisecond less than 12 hours before it',
      last: '2026-11-29T04:08:41.529Z',
      purchaseCount: 4,
      lastPurchasedAt: '2026-11-29T04:08:41.529Z',
    },
    {
      what: '12 hours before it',
      last: '2026-11-29T04:08:41.530Z',
      purchaseCount: 5,
      lastPurchasedAt: '2026-11-29T04:08:41.530Z',
    },
  ])(
    'makes the count $purchaseCount for a purchase $what',
    async ({ last, purchaseCount, lastPurchasedAt }) => {
      const staple = { ...EGGS, lastPurchasedAt: last };

      expect(await follow([checkOff(BOUGHT_AT)], [staple])).toEqual([
        {
          syncVersion: 2,
          staple: {
            ...EGGS,
            name: 'Eggs',
            category: 'dairy',
            purchaseCount,
            lastPurchasedAt,
          },
        },
      ]);
    },
  );

  it("counts a check-off that's taken back and made again as one purchase", async () => {
    const staples = await follow([
      { before: NEEDED, after: BOUGHT },
      { before: BOUGHT, after: { ...NEEDED, updatedAt: CHANGED_AT } },
      checkOff('2026-11-28T16:20:00.000Z'),
    ]);

    expect(staples).toEqual([
      {
        syncVersion: 2,
        staple: {
          ...FIRST_PURCHASE,
          lastPurchasedAt: '2026-11-28T16:20:00.000Z',
        },
      },
    ]);
  });

  it('makes the count 1 again, and gives the time, for a staple at 0', async () => {
    const atZero = { ...EGGS, purchaseCount: 0, lastPurchasedAt: null };

    expect(await follow([checkOff(BOUGHT_AT)], [atZero])).toEqual([
      {
        syncVersion: 2,
        staple: { ...FIRST_PURCHASE, id: 'staple-eggs', placement: 'pinned' },
      },
    ]);
  });
});

// A device's clock can run ahead, and a purchase in the future would rank its
// staple too high until its day came.
describe("followItem, for a purchase that's later than its push", () => {
  // On a whole second, which Temporal's default toString() writes with no
  // fraction: as text, that sorts after every fraction of its second.
  it.each([
    {
      what: 'days ahead',
      processedAt: '2026-11-30T09:15:02.537Z',
      purchasedAt: '2026-12-04T08:00:00.000Z',
      lastPurchasedAt: '2026-11-30T09:15:02.537Z',
    },
    {
      what: 'a quarter of a second ahead of a push on a whole second',
      processedAt: '2026-11-30T09:15:00.000Z',
      purchasedAt: '2026-11-30T09:15:00.250Z',
      lastPurchasedAt: '2026-11-30T09:15:00.000Z',
    },
  ])(
    "takes the push's time for one $what",
    async ({ processedAt, purchasedAt, lastPurchasedAt }) => {
      const push = {
        ...PUSH,
        processedAt: Temporal.Instant.from(processedAt),
      };

      expect(await follow([checkOff(purchasedAt)], [], push)).toEqual([
        { syncVersion: 2, staple: { ...FIRST_PURCHASE, lastPurchasedAt } },
      ]);
    },
  );

  // Ten hours after the staple's last one by the push, and twenty by the
  // device.
  it("measures the 12 hours from the push's time too", async () => {
    const staple = { ...EGGS, lastPurchasedAt: '2026-11-29T23:15:02.537Z' };

    expect(
      await follow([checkOff('2026-11-30T19:15:02.537Z')], [staple]),
    ).toEqual([
      {
        syncVersion: 2,
        staple: {
          ...EGGS,
          name: 'Eggs',
          category: 'dairy',
          lastPurchasedAt: '2026-11-30T09:15:02.537Z',
        },
      },
    ]);
  });

  it("takes the push's time when the item is renamed, too", async () => {
    const inTheFuture = {
      ...BOUGHT,
      purchasedAt: '2026-12-04T08:00:00.000Z',
    };

    expect(
      await follow([
        { before: inTheFuture, after: { ...inTheFuture, name: 'Duck eggs' } },
      ]),
    ).toEqual([
      {
        syncVersion: 2,
        staple: {
          ...FIRST_PURCHASE,
          name: 'Duck eggs',
          lastPurchasedAt: '2026-11-30T09:15:02.537Z',
        },
      },
    ]);
  });
});

describe("followItem, for a bought item that's renamed", () => {
  it("takes a purchase from the old name's staple, which keeps the rest, and starts the new name's with it", async () => {
    expect(await follow([{ before: BOUGHT, after: RENAMED }], [EGGS])).toEqual([
      { syncVersion: 2, staple: { ...FIRST_PURCHASE, name: 'Duck eggs' } },
      { syncVersion: 2, staple: { ...EGGS, purchaseCount: 3 } },
    ]);
  });

  // The new name's count was 7.
  it.each([
    {
      what: 'a week after the last one there',
      last: '2026-11-21T16:08:41.530Z',
      purchaseCount: 8,
      lastPurchasedAt: BOUGHT_AT,
    },
    {
      what: 'five hours before the last one there',
      last: '2026-11-28T21:08:41.530Z',
      purchaseCount: 7,
      lastPurchasedAt: '2026-11-28T21:08:41.530Z',
    },
  ])(
    'gives a purchase to a known name as a check-off would, for one $what',
    async ({ last, purchaseCount, lastPurchasedAt }) => {
      const duckEggs: Staple = {
        id: 'staple-duck-eggs',
        name: 'DUCK EGGS',
        category: 'deli',
        purchaseCount: 7,
        lastPurchasedAt: last,
        placement: 'hidden',
      };

      expect(
        await follow([{ before: BOUGHT, after: RENAMED }], [EGGS, duckEggs]),
      ).toEqual([
        {
          syncVersion: 2,
          staple: {
            ...duckEggs,
            name: 'Duck eggs',
            category: 'dairy',
            purchaseCount,
            lastPurchasedAt,
          },
        },
        { syncVersion: 2, staple: { ...EGGS, purchaseCount: 3 } },
      ]);
    },
  );

  // Two cartons bought on one trip are one purchase, which the first rename
  // takes, and with it the time. A count below 0 would fail its CHECK, and
  // with it the push and every retry.
  it('leaves the old name at 0 with no time once both of two items bought together are renamed', async () => {
    const second = checkOff('2026-11-28T17:00:00.000Z');

    const staples = await follow([
      { before: NEEDED, after: BOUGHT },
      second,
      { before: BOUGHT, after: RENAMED },
      { before: second.after, after: { ...second.after, name: 'Quail eggs' } },
    ]);

    expect(staples).toEqual([
      {
        syncVersion: 2,
        staple: { ...FIRST_PURCHASE, purchaseCount: 0, lastPurchasedAt: null },
      },
      {
        syncVersion: 2,
        staple: { ...FIRST_PURCHASE, id: testId(2), name: 'Duck eggs' },
      },
      {
        syncVersion: 2,
        staple: {
          ...FIRST_PURCHASE,
          id: testId(3),
          name: 'Quail eggs',
          lastPurchasedAt: '2026-11-28T17:00:00.000Z',
        },
      },
    ]);
  });

  // An older image, after a rollback, counts nothing.
  it('counts the purchase of an item that no staple has, bought while an older image ran', async () => {
    expect(await follow([{ before: BOUGHT, after: RENAMED }])).toEqual([
      { syncVersion: 2, staple: { ...FIRST_PURCHASE, name: 'Duck eggs' } },
    ]);
  });

  // Typed with Caps Lock on, and put right, so more than one letter changes.
  const RESPELLED: Change = {
    before: { ...BOUGHT, name: 'eGGS' },
    after: { ...BOUGHT, updatedAt: CHANGED_AT },
  };

  it('only respells the staple for a name that differs in letter case alone', async () => {
    expect(await follow([RESPELLED], [EGGS])).toEqual([
      { syncVersion: 2, staple: { ...EGGS, name: 'Eggs' } },
    ]);
  });

  it('makes no staple for a name that differs in letter case alone when no staple has it', async () => {
    expect(await follow([RESPELLED])).toEqual([]);
  });

  // The table's NOCASE folds the letters A to Z alone, so it's another name.
  it("moves the purchase for a name that differs in an accented letter's case", async () => {
    const spinach: Staple = { ...EGGS, name: 'Épinards' };
    const before = { ...BOUGHT, name: 'Épinards' };
    const after = { ...before, name: 'épinards', updatedAt: CHANGED_AT };

    expect(await follow([{ before, after }], [spinach])).toEqual([
      { syncVersion: 2, staple: { ...FIRST_PURCHASE, name: 'épinards' } },
      { syncVersion: 2, staple: { ...spinach, purchaseCount: 3 } },
    ]);
  });
});

describe('followItem, for a bought item that moves to another category', () => {
  const after: GroceryItem = {
    ...BOUGHT,
    category: 'pantry',
    updatedAt: CHANGED_AT,
  };

  it('moves its staple there, and changes nothing else of it', async () => {
    expect(await follow([{ before: BOUGHT, after }], [EGGS])).toEqual([
      { syncVersion: 2, staple: { ...EGGS, category: 'pantry' } },
    ]);
  });

  it('makes no staple when none has its name', async () => {
    expect(await follow([{ before: BOUGHT, after }])).toEqual([]);
  });
});

describe('followItem, for anything else', () => {
  it.each<{ what: string; change: Change }>([
    { what: 'an added item', change: { before: undefined, after: NEEDED } },
    {
      what: "a bought item that's put back on the list",
      change: { before: BOUGHT, after: NEEDED },
    },
    {
      what: "a bought item that's removed",
      change: { before: BOUGHT, after: { ...BOUGHT, isDeleted: true } },
    },
    {
      what: 'another quantity of a bought item',
      change: { before: BOUGHT, after: { ...BOUGHT, quantity: 6 } },
    },
    {
      what: 'other notes on a bought item',
      change: { before: BOUGHT, after: { ...BOUGHT, notes: 'White' } },
    },
    {
      what: "a needed item that's renamed",
      change: { before: NEEDED, after: { ...NEEDED, name: 'Duck eggs' } },
    },
    {
      what: "a needed item that's respelled",
      change: { before: NEEDED, after: { ...NEEDED, name: 'eggs' } },
    },
    {
      what: 'a needed item that moves to another category',
      change: { before: NEEDED, after: { ...NEEDED, category: 'pantry' } },
    },
    {
      what: "a needed item that's removed",
      change: { before: NEEDED, after: { ...NEEDED, isDeleted: true } },
    },
  ])('leaves the catalog as it was for $what', async ({ change }) => {
    expect(await follow([change], [EGGS])).toEqual([
      { syncVersion: 1, staple: EGGS },
    ]);
  });
});

// What each intent makes of a staple is staples.test.ts's to test.
describe('place', () => {
  it("stores the staple that an intent moved, at the push's version, and leaves the others at theirs", async () => {
    expect(await place(HIDE_EGGS, [EGGS, MILK])).toEqual({
      outcome: { ok: true, isChange: true },
      staples: [
        { syncVersion: 1, staple: MILK },
        { syncVersion: 2, staple: { ...EGGS, placement: 'hidden' } },
      ],
    });
  });

  it('stores nothing for a staple that is there already, which keeps its version', async () => {
    const hidden: Staple = { ...EGGS, placement: 'hidden' };

    expect(await place(HIDE_EGGS, [hidden])).toEqual({
      outcome: { ok: true, isChange: false },
      staples: [{ syncVersion: 1, staple: hidden }],
    });
  });

  it('refuses an intent for a staple that nobody has bought as staple-not-found, and makes none', async () => {
    expect(await place(HIDE_EGGS, [MILK])).toEqual({
      outcome: { ok: false, reason: 'staple-not-found' },
      staples: [{ syncVersion: 1, staple: MILK }],
    });
  });
});
