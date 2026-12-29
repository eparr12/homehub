import type { APIRequestContext, Locator, Page } from '@playwright/test';
import { v7 } from 'uuid';
import { z } from 'zod';
import { GROCERY_CATEGORIES } from '../../src/shared/grocery/fields.ts';
import type { Staple } from '../../src/shared/grocery/staples.ts';
import { expect, test } from './fixtures.ts';
import {
  addForm,
  addFromTheForm,
  type ItemToPush,
  openGroceries,
  pushItems,
} from './grocery-list.ts';
import {
  countCutRings,
  findSmallTargets,
  findViolations,
  openCard,
  type Overflow,
  readOverflow,
  readSpill,
} from './page-checks.ts';

// The wall's touch target (WEB-7), and a staple's height, whatever its name.
const WALL_TARGET_PX = 64;
const NO_OVERFLOW: Overflow = { x: 0, y: 0 };
// Too low for a whole grid.
const LOW_WINDOW = { width: 1920, height: 800 };
const PULL_PATH = '/api/grocery/sync/pull';
// What the tests read of a pull's answer, keeping the rest whole.
const PULL_ANSWER = z.looseObject({
  catalog: z.looseObject({
    staples: z.array(
      z.looseObject({ name: z.string(), placement: z.string() }),
    ),
  }),
});
// Fixed, so that nothing in a test reads the clock (TEST-7).
const BOUGHT_AT = '2026-12-05T15:30:00.000Z';

const BOUGHT_BEFORE: readonly ItemToPush[] = [
  { name: 'Apples', category: 'produce' },
  { name: 'Bagels', category: 'bakery' },
  { name: 'Butter', category: 'dairy' },
  { name: 'Rice', category: 'pantry' },
  { name: 'Soap', category: 'household' },
];

// Three letters short of the 80 that the server allows, so that a number fits
// after them, in the widest letter and with no space to break at: too long for
// two lines on a staple's button, for two of the status line's and for one
// beside the add form's heading.
const LONG_NAME = 'W'.repeat(77);
// 30 staples: a crowd of Produce, bought most often, a third of them with that
// name and a number, and one or more of every category. No other mix fills the
// grid higher, and without the rule that keeps a heading with its first staple
// this one parts two of them. Most mixes with a crowd part none, so in one of
// those the rule could go unseen.
const CROWD = 15;
const THIRTY = [
  ...Array.from({ length: CROWD }, (_, index) =>
    madeUpStaple({
      name: `${index % 3 === 0 ? LONG_NAME : 'Pears'} ${String(index + 1)}`,
      category: 'produce',
      purchaseCount: 20,
    }),
  ),
  ...GROCERY_CATEGORIES.map((category) =>
    madeUpStaple({ name: `The ${category} one`, category, purchaseCount: 10 }),
  ),
  ...[
    { name: 'Another dairy one', category: 'dairy' as const },
    { name: 'Another beverages one', category: 'beverages' as const },
    { name: 'A third beverages one', category: 'beverages' as const },
  ].map((staple) => madeUpStaple({ ...staple, purchaseCount: 10 })),
];
// The 31st, bought least often.
const QUINOA = madeUpStaple({
  name: 'Quinoa',
  category: 'pantry',
  purchaseCount: 1,
});
const THIRTY_ONE = [QUINOA, ...THIRTY];

test('puts five staples on the list with one tap each, and one more of the last, and names them on the card once it is closed', async ({
  page,
  request,
}) => {
  await pushItems(
    request,
    BOUGHT_BEFORE.map((item) => ({ ...item, isBought: true })),
  );
  await page.goto('/wall');
  const dialog = await openGroceries(page);
  const staples = findStaples(dialog);

  for (const { name } of BOUGHT_BEFORE) {
    await staples.getByRole('button', { name, exact: true }).tap();
  }
  await staples.getByRole('button', { name: 'Soap 1 on the list' }).tap();

  await expect(staples.getByRole('status')).toHaveText(
    'Soap: now 2 on the list.',
  );
  const needed = ['Apples', 'Bagels', 'Butter', 'Rice', 'Soap × 2'];
  const unchecked = page.getByRole('checkbox', { checked: false });
  await expect(dialog.locator('label', { has: unchecked })).toHaveText(needed);
  await dialog.getByRole('button', { name: 'Close' }).tap();
  await expect(
    page.getByRole('region', { name: 'Groceries' }).getByRole('listitem'),
  ).toHaveText(needed);
});

test('fits 30 staples of every category on the open card, each name on two lines at most and each heading above its first staple, and finds the 31st by a part of its name', async ({
  page,
}) => {
  await answerWithStaples(page, THIRTY_ONE);
  await page.goto('/wall');
  const dialog = await openGroceries(page);
  const staples = findStaples(dialog);
  await expect(staples.getByRole('listitem')).toHaveCount(THIRTY.length);

  const grid = {
    page: await readOverflow(page),
    spill: await readSpill(dialog),
    frame: await readFrame(staples),
    cutRings: await countCutRings(dialog),
    heights: await readHeights(staples.getByRole('listitem')),
    parted: await findPartedHeadings(staples),
    quinoa: await staples.getByRole('button', { name: QUINOA.name }).count(),
  };
  await addForm(dialog).getByRole('textbox', { name: 'Name' }).fill('uino');

  await expect(staples.getByRole('listitem')).toHaveText([QUINOA.name]);
  expect(grid).toEqual({
    page: NO_OVERFLOW,
    spill: 0,
    frame: NO_OVERFLOW,
    cutRings: 0,
    heights: [WALL_TARGET_PX],
    parted: [],
    quinoa: 0,
  });
});

test('keeps the staples where they are, for the longest names, as the add form says what it added, and as a tap says so and gives its button another look', async ({
  page,
}) => {
  await answerWithStaples(page, [
    madeUpStaple({ name: LONG_NAME, category: 'dairy' }),
  ]);
  await page.goto('/wall');
  const dialog = await openGroceries(page);
  const staples = findStaples(dialog);
  const button = staples.getByRole('button', { name: LONG_NAME });
  const readPlaces = async () => ({
    frame: await findFrame(staples).boundingBox(),
    button: await button.boundingBox(),
    name: await readCorner(button.getByText(LONG_NAME, { exact: true })),
  });
  const before = await readPlaces();

  await addFromTheForm(dialog, 'M'.repeat(LONG_NAME.length));
  const afterTheForm = await readPlaces();
  await button.tap();
  await expect(staples.getByRole('status')).toHaveText(`Added ${LONG_NAME}.`);
  await expect(button).toHaveAccessibleName(`${LONG_NAME} 1 on the list`);

  expect({ afterTheForm, afterTheTap: await readPlaces() }).toEqual({
    afterTheForm: before,
    afterTheTap: before,
  });
});

test('scrolls the rows of 31 staples, and in a low window the grid, inside the open card, under the add form, and the page never scrolls', async ({
  page,
}) => {
  await answerWithStaples(page, THIRTY_ONE);
  await page.goto('/wall');
  const dialog = await openGroceries(page);
  const staples = findStaples(dialog);
  // Needed, so that its button has the words for a screen reader alone too.
  const last = staples.getByRole('button', { name: /^The other one/ });
  await last.tap();
  await staples.getByRole('button', { name: 'Edit staples' }).tap();
  const lastRow = staples.getByRole('button', { name: 'Hide The other one' });
  await lastRow.scrollIntoViewIfNeeded();
  await expect(lastRow).toBeInViewport({ ratio: 1 });
  const done = staples.getByRole('button', { name: 'Done' });
  await expect(done).toBeInViewport({ ratio: 1 });
  const onTheRows = await readScrolling(dialog);
  await done.tap();

  await page.setViewportSize(LOW_WINDOW);

  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport({ ratio: 1 });
  const inTheFrameAlone = {
    page: NO_OVERFLOW,
    spill: 0,
    sideways: 0,
    doesScrollDown: true,
  };
  expect({ onTheRows, onTheLowGrid: await readScrolling(dialog) }).toEqual({
    onTheRows: inTheFrameAlone,
    onTheLowGrid: inTheFrameAlone,
  });
});

test("gives a staple, Edit staples and each of the rows' buttons 64 px touch targets, and passes axe on the grid and on the rows", async ({
  page,
}) => {
  await answerWithStaples(page, [
    madeUpStaple({ name: 'Eggs', category: 'dairy' }),
    madeUpStaple({ name: 'Milk', category: 'dairy', placement: 'pinned' }),
    madeUpStaple({ name: 'Kefir', category: 'dairy', placement: 'hidden' }),
  ]);
  await page.goto('/wall');
  const dialog = await openGroceries(page);
  const staples = findStaples(dialog);
  const button = (name: string) =>
    staples.getByRole('button', { name, exact: true });
  await button('Milk').tap();
  await expect(button('Milk 1 on the list')).toBeVisible();
  const onTheGrid = {
    small: await findSmallTargets(
      {
        Eggs: button('Eggs'),
        'Milk, needed': button('Milk 1 on the list'),
        'Edit staples': button('Edit staples'),
      },
      WALL_TARGET_PX,
    ),
    violations: await findViolations(page),
  };

  await button('Edit staples').tap();

  const names = ['Pin Eggs', 'Hide Eggs', 'Unpin Milk', 'Show Kefir', 'Done'];
  expect({
    onTheGrid,
    onTheRows: {
      small: await findSmallTargets(
        Object.fromEntries(names.map((name) => [name, button(name)])),
        WALL_TARGET_PX,
      ),
      violations: await findViolations(page),
    },
  }).toEqual({
    onTheGrid: { small: [], violations: [] },
    onTheRows: { small: [], violations: [] },
  });
});

test('hides and pins a staple with its button and every row in its place, keeps both through a reload, once the server has them, and shows the hidden staple again on Show', async ({
  page,
  request,
}) => {
  // On two lines, so that its row grows once Pinned is under them.
  const apples = 'Apples from the orchard by the lake, the big red ones';
  await pushItems(
    request,
    [apples, 'Beets', 'Chard', 'Leeks', 'Onions'].map((name) => ({
      name,
      category: 'produce',
      isBought: true,
    })),
  );
  await page.goto('/wall');
  const dialog = await openGroceries(page);
  const staples = findStaples(dialog);
  const button = (name: string) => staples.getByRole('button', { name });
  const shown = staples.getByRole('listitem');
  await button('Edit staples').tap();
  const before = {
    button: await button('Hide Beets').boundingBox(),
    columns: await readLefts(shown),
  };
  await button('Hide Beets').tap();
  const afterHide = await button('Show Beets').boundingBox();
  await button(`Pin ${apples}`).tap();
  await expect
    .poll(() => readPlacements(request))
    .toMatchObject({ [apples]: 'pinned', Beets: 'hidden', Chard: 'ranked' });
  const after = { button: afterHide, columns: await readLefts(shown) };

  await page.reload();

  await openCard(page, 'Groceries');
  const theRest = ['Chard', 'Leeks', 'Onions'];
  await expect(shown).toHaveText([apples, ...theRest]);
  await button('Edit staples').tap();
  await expect(shown).toHaveText([
    `${apples} PinnedUnpinHide`,
    'Beets HiddenShow',
    ...theRest.map((name) => `${name}PinHide`),
  ]);
  await button('Show Beets').tap();
  await button('Done').tap();
  await expect(shown).toHaveText([apples, 'Beets', ...theRest]);
  expect(after).toEqual(before);
});

/** The staples in the open card: the grid, or the rows in its place. */
function findStaples(dialog: Locator): Locator {
  return dialog.getByRole('region', { name: 'Staples' });
}

/** A staple as a pull brings it, with an ID made for this run. */
function madeUpStaple({
  name,
  category,
  purchaseCount = 1,
  placement = 'ranked',
}: Pick<Staple, 'name' | 'category'> &
  Partial<Pick<Staple, 'purchaseCount' | 'placement'>>): Staple {
  return {
    id: v7(),
    name,
    category,
    purchaseCount,
    lastPurchasedAt: BOUGHT_AT,
    placement,
  };
}

/**
 * Adds the staples to the answer of the page's first pull, as if the server
 * had counted them: a push takes 25 mutations at most, and an item that's been
 * bought is two, so pushItems would need three to make 31 staples. Call it
 * before the page opens.
 */
async function answerWithStaples(
  page: Page,
  staples: readonly Staple[],
): Promise<void> {
  await page.route(
    (url) => url.pathname === PULL_PATH,
    async (route) => {
      const response = await route.fetch();
      const answer = PULL_ANSWER.parse(await response.json());
      await route.fulfill({
        response,
        json: { ...answer, catalog: { ...answer.catalog, staples } },
      });
    },
    { times: 1 },
  );
}

/** Each staple's placement by its name, as the server has them. */
async function readPlacements(
  request: APIRequestContext,
): Promise<Record<string, string>> {
  const pulled = await request.get(PULL_PATH, {
    params: { since: 0, catalogSince: 0 },
  });
  const { catalog } = PULL_ANSWER.parse(await pulled.json());
  return Object.fromEntries(
    catalog.staples.map(({ name, placement }) => [name, placement]),
  );
}

/** How far the staples' frame can scroll each way: 0 by 0 while it shows all it holds. */
async function readFrame(staples: Locator): Promise<Overflow> {
  return findFrame(staples).evaluate((frame) => ({
    x: frame.scrollWidth - frame.clientWidth,
    y: frame.scrollHeight - frame.clientHeight,
  }));
}

/** What the page and the open card run over by, and whether the staples' frame scrolls down, which is all that may. */
async function readScrolling(dialog: Locator) {
  const { x, y } = await readFrame(findStaples(dialog));
  return {
    page: await readOverflow(dialog.page()),
    spill: await readSpill(dialog),
    sideways: x,
    doesScrollDown: y > 0,
  };
}

/** The frame that holds the grid or the rows, under the title's line. */
function findFrame(staples: Locator): Locator {
  return staples.locator(':scope > :last-child');
}

/** Where an element's top left corner is. Its width can change with what's beside it. */
async function readCorner(element: Locator): Promise<{ x: number; y: number }> {
  return element.evaluate((shown) => {
    const { x, y } = shown.getBoundingClientRect();
    return { x, y };
  });
}

/** Where each element starts from the left, which says in which column it is. */
async function readLefts(elements: Locator): Promise<number[]> {
  return elements.evaluateAll((all) =>
    all.map((element) => element.getBoundingClientRect().left),
  );
}

/** The heights that the elements have between them, each once. */
async function readHeights(elements: Locator): Promise<number[]> {
  const heights = await elements.evaluateAll((all) =>
    all.map((element) => element.getBoundingClientRect().height),
  );
  return [...new Set(heights)];
}

/**
 * The categories whose heading isn't in the column of their first staple,
 * right above it.
 */
async function findPartedHeadings(staples: Locator): Promise<string[]> {
  return staples.getByRole('heading', { level: 4 }).evaluateAll((headings) =>
    headings
      .filter((heading) => {
        const { left, bottom } = heading.getBoundingClientRect();
        const first = heading.nextElementSibling?.querySelector('button');
        const box = first?.getBoundingClientRect();
        return box?.left !== left || box.top < bottom;
      })
      .map((heading) => heading.textContent),
  );
}
