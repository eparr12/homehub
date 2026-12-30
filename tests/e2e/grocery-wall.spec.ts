import type { Locator, Page } from '@playwright/test';
import { v7 } from 'uuid';
import { z } from 'zod';
import { GROCERY_CATEGORIES } from '../../src/shared/grocery/fields.ts';
import {
  groceryItemSchema,
  type GroceryItem,
} from '../../src/shared/grocery/item.ts';
import { expect, test } from './fixtures.ts';
import {
  addForm,
  addFromTheForm,
  editButton,
  editSheet,
  LONGEST_STORE_NAME,
  openGroceries,
  pushItems,
  pushStore,
  row,
  storeField,
  SYNCED_JUST_NOW,
  syncLine,
} from './grocery-list.ts';
import {
  countCutRings,
  findSmallTargets,
  findViolations,
  readOverflow,
  readSpill,
  readTargetAt,
  tapTwice,
  waitForBothPulls,
} from './page-checks.ts';
import { ANY_TEST_SERVER_ORIGIN, TEST_LOGIN_HEADERS } from './test-server.ts';

// The wall's touch target (WEB-7).
const WALL_TARGET_PX = 64;
// A made-up login that isn't on the test server's ALLOWED_USERS (GIT-7).
const REFUSED_LOGIN_HEADERS = {
  'Tailscale-User-Login': 'mallory@example.com',
};
// The browser logs each request that the server refuses with a 401, at the
// request's URL.
const REFUSED_BY_THE_SERVER = new RegExp(
  `^console error at ${ANY_TEST_SERVER_ORIGIN}/api/\\S+: Failed to load resource: the server responded with a status of 401 `,
);
const LOGIN_REFUSED =
  "Sync has stopped: this device's Tailscale login isn't allowed to use HomeHub.";
const NOTHING_TO_BUY = 'Nothing to buy.';
const NAME_MISSING = 'Give the item a name.';
// The edit sheet's widest, max-w-3xl.
const MAX_SHEET_PX = 768;
const PULL_PATH = '/api/grocery/sync/pull';
// What the test reads of a pull's answer: its items, keeping the rest whole.
const PULL_ANSWER = z.looseObject({ items: z.array(z.unknown()) });
// Every category five times over, 60 items, far more than the open card
// shows at once.
const ROUNDS_OF_CATEGORIES = 5;
// Fixed, so that nothing in the test reads the clock (TEST-7).
const ADDED_AT = '2026-12-05T15:30:00.000Z';
// As someone taps twice on purpose. The phones' tests try other times too.
const QUICK_TAPS_APART_MS = 250;
// Thirty staples, enough for one to come where an edit sheet's Save was: ten to
// a push, which takes 25 mutations, because an item that's bought takes two.
const PUSHES_OF_STAPLES = [1, 2, 3].map((push) =>
  Array.from({ length: 10 }, (_, index) => ({
    name: `Staple ${String(push)}${String(index)}`,
    category: 'pantry' as const,
    isBought: true,
  })),
);

test.beforeEach(async ({ page }) => {
  await page.goto('/wall');
  await expect(page.getByRole('region', { name: 'Groceries' })).toBeVisible();
});

test('adds an item under Dairy from the open card, and names it, and no other, on the card once it is closed', async ({
  page,
}) => {
  const name = 'Kefir';
  const dialog = await openGroceries(page);
  const card = page.getByRole('region', { name: 'Groceries' });

  await addItem(dialog, name, 'Dairy');
  await expect(
    dialog
      .getByRole('region', { name: 'Dairy' })
      .getByRole('checkbox', { name, exact: true }),
  ).toBeVisible();
  await dialog.getByRole('button', { name: 'Close' }).tap();

  await expect(card.getByRole('listitem')).toHaveText([name]);
  await expect(card.getByText(NOTHING_TO_BUY)).toHaveCount(0);
});

test('checks off one item with two taps at one place on its row, and nothing with two on Save, where a staple comes, which no tap adds', async ({
  page,
  request,
}) => {
  for (const staples of PUSHES_OF_STAPLES) await pushItems(request, staples);
  await pushItems(request, [
    { name: 'Kale', category: 'produce' },
    { name: 'Leeks', category: 'produce' },
    { name: 'Pears', category: 'produce' },
    { name: 'Yams', category: 'produce' },
  ]);
  const dialog = await openGroceries(page);
  const leeksCheckedOff = dialog.getByRole('checkbox', {
    name: 'Leeks',
    checked: true,
  });

  await tapTwice(row(dialog, 'Leeks'), QUICK_TAPS_APART_MS, leeksCheckedOff);
  await editButton(dialog, 'Pears').tap();
  const save = editSheet(dialog, 'Pears').getByRole('button', { name: 'Save' });
  const place = await tapTwice(save, QUICK_TAPS_APART_MS, addForm(dialog));

  await expect.poll(() => readTargetAt(page, place)).toMatch(/^Staple \d\d$/);
  // One tap more, on a row that neither second tap can have met, shows once
  // whatever those did does.
  await row(dialog, 'Yams').tap();
  const unchecked = page.getByRole('checkbox', { checked: false });
  await expect(dialog.locator('label', { has: unchecked })).toHaveText([
    'Kale',
    'Pears',
  ]);
});

test("never scrolls the page or spills out of the open card, on the list or on an edit sheet no wider than 768 px, and starts the list, with the staples on its left, in the upper half of the screen, under the add form's controls on one line, with a store name of 40 characters", async ({
  page,
  request,
}) => {
  const name = 'Ghee';
  await pushStore(request, LONGEST_STORE_NAME);
  const viewport = viewportOf(page);
  const dialog = await openGroceries(page);
  const form = addForm(dialog);
  // Waits for the store, which the first pull brings.
  await storeField(form).selectOption({ label: LONGEST_STORE_NAME });
  const linesAsOpened = await countLines(formControls(form));
  // An Add with no name asks for one under its field, which moves no control.
  await form.getByRole('button', { name: 'Add', exact: true }).tap();
  await expect(form.getByText(NAME_MISSING)).toBeVisible();
  const linesWithTheQuestion = await countLines(formControls(form));
  await addFromTheForm(dialog, name);
  await expect(row(dialog, `${name} ${LONGEST_STORE_NAME}`)).toBeVisible();
  const onTheList = {
    page: await readOverflow(page),
    spill: await readSpill(dialog),
  };
  // The staples start where the list does, and end before it.
  const list = await dialog
    .getByRole('region', { name: 'Produce' })
    .boundingBox();
  const staples = await dialog
    .getByRole('region', { name: 'Staples' })
    .boundingBox();
  await editButton(dialog, name).tap();
  const edit = editSheet(dialog, name);
  await expect(edit.getByRole('heading')).toBeFocused();

  const onTheSheet = {
    page: await readOverflow(page),
    spill: await readSpill(dialog),
  };
  const remove = await edit
    .getByRole('button', { name: 'Remove from the list' })
    .boundingBox();
  const sheet = await edit.boundingBox();

  expect({
    formLines: {
      asOpened: linesAsOpened,
      withTheQuestion: linesWithTheQuestion,
    },
    onTheList,
    onTheSheet,
    isListInTheUpperHalf: list !== null && list.y < viewport.height / 2,
    areStaplesOnItsLeft:
      staples !== null &&
      list !== null &&
      staples.y === list.y &&
      staples.x + staples.width <= list.x,
    isRemoveOnTheScreen:
      remove !== null && remove.y + remove.height <= viewport.height,
    isSheetNarrow: sheet !== null && sheet.width <= MAX_SHEET_PX,
  }).toEqual({
    formLines: { asOpened: 1, withTheQuestion: 1 },
    onTheList: { page: { x: 0, y: 0 }, spill: 0 },
    onTheSheet: { page: { x: 0, y: 0 }, spill: 0 },
    isListInTheUpperHalf: true,
    areStaplesOnItsLeft: true,
    isRemoveOnTheScreen: true,
    isSheetNarrow: true,
  });
});

test("gives the add form's controls, a row and its Edit, and the edit sheet's controls 64 px touch targets", async ({
  page,
  request,
}) => {
  const name = 'Leeks';
  await pushStore(request, 'Corner Market');
  const dialog = await openGroceries(page);
  const onTheForm = await findSmallTargets(
    formControls(addForm(dialog)),
    WALL_TARGET_PX,
  );
  await addItem(dialog, name);
  const theRow = await findSmallTargets(
    { [name]: row(dialog, name), [`Edit ${name}`]: editButton(dialog, name) },
    WALL_TARGET_PX,
  );
  await editButton(dialog, name).tap();
  const edit = editSheet(dialog, name);

  const onTheEditSheet = await findSmallTargets(
    {
      Name: edit.getByRole('textbox', { name: 'Name' }),
      Category: edit.getByRole('combobox', { name: 'Category' }),
      Store: storeField(edit),
      Notes: edit.getByRole('textbox', { name: 'Notes' }),
      'One fewer': edit.getByRole('button', { name: 'One fewer' }),
      'One more': edit.getByRole('button', { name: 'One more' }),
      Save: edit.getByRole('button', { name: 'Save' }),
      Cancel: edit.getByRole('button', { name: 'Cancel' }),
      'Remove from the list': edit.getByRole('button', {
        name: 'Remove from the list',
      }),
    },
    WALL_TARGET_PX,
  );

  expect([...onTheForm, ...theRow, ...onTheEditSheet]).toEqual([]);
});

test("passes axe on the open card's list, whose frame cuts off no focus ring, and on an edit sheet", async ({
  page,
}) => {
  const name = 'Plums';
  const dialog = await openGroceries(page);
  await addItem(dialog, name);
  const onTheList = {
    violations: await findViolations(page),
    cutRings: await countCutRings(dialog),
  };
  await editButton(dialog, name).tap();
  await expect(editSheet(dialog, name).getByRole('heading')).toBeFocused();

  const onTheEditSheet = await findViolations(page);

  expect({ onTheList, onTheEditSheet }).toEqual({
    onTheList: { violations: [], cutRings: 0 },
    onTheEditSheet: [],
  });
});

test('stops the sync in the open card for a login the server refuses, with a 64 px Try again, nothing that scrolls or spills, and no axe violation, and syncs on Try again once the login is allowed', async ({
  page,
  context,
  expectProblem,
}) => {
  expectProblem(REFUSED_BY_THE_SERVER);
  const name = 'Figs';
  const dialog = await openGroceries(page);
  // So that the first request to meet the refused login is the add's push,
  // which goes out after the add's tap. The stop that it brings moves the form
  // down, and a tap that was aimed before the move misses.
  await waitForBothPulls(page);
  // In place of the config's headers, not beside them.
  await context.setExtraHTTPHeaders(REFUSED_LOGIN_HEADERS);
  await addItem(dialog, name);
  // The dialog's, not the tile's, which says the same under the open card.
  const stop = dialog.getByRole('alert').filter({ hasText: LOGIN_REFUSED });
  const tryAgain = stop.getByRole('button', { name: 'Try again' });
  await expect(tryAgain).toBeVisible();
  const smallTargets = await findSmallTargets(
    { 'Try again': tryAgain },
    WALL_TARGET_PX,
  );
  const overflow = await readOverflow(page);
  const spill = await readSpill(dialog);
  const violations = await findViolations(page);
  await context.setExtraHTTPHeaders(TEST_LOGIN_HEADERS);

  await tryAgain.tap();

  // Only once the added item has gone out: until then, the line says that a
  // change is waiting.
  await expect(syncLine(dialog, SYNCED_JUST_NOW)).toBeVisible();
  await expect(dialog.getByText(LOGIN_REFUSED)).toHaveCount(0);
  expect({ smallTargets, overflow, spill, violations }).toEqual({
    smallTargets: [],
    overflow: { x: 0, y: 0 },
    spill: 0,
    violations: [],
  });
});

test('scrolls a long list in one column inside the open card, under the add form and beside the staples, and the page never scrolls', async ({
  page,
}) => {
  // The categories in the list's order, round after round, so that the last
  // item is the last under Other, the last category.
  const itemName = (n: number) => `Item ${String(n).padStart(2, '0')}`;
  const longList = Array.from(
    { length: ROUNDS_OF_CATEGORIES },
    () => GROCERY_CATEGORIES,
  )
    .flat()
    .map((category, index) => madeUpItem(itemName(index + 1), category));
  const dialog = await openGroceries(page);
  await addToTheNextPull(page, longList);
  // Its sync pulls, unless the pull that the event stream's opening asks for
  // comes first.
  await addItem(dialog, 'Oats');
  const lastEdit = editButton(dialog, itemName(longList.length));
  await expect(lastEdit).toBeAttached();

  await lastEdit.scrollIntoViewIfNeeded();

  await expect(lastEdit).toBeInViewport();
  await expect(
    addForm(dialog).getByRole('textbox', { name: 'Name' }),
  ).toBeInViewport();
  await expect(
    dialog.getByRole('button', { name: 'Edit staples' }),
  ).toBeInViewport();
  expect({
    page: await readOverflow(page),
    spill: await readSpill(dialog),
    columns: await countColumns(dialog),
  }).toEqual({
    page: { x: 0, y: 0 },
    spill: 0,
    columns: 1,
  });
});

function viewportOf(page: Page): { width: number; height: number } {
  const viewport = page.viewportSize();
  if (viewport === null) throw new Error('The page has no viewport');
  return viewport;
}

/** The add form's controls once there's a store, which share a line: Name, Category, Store, the stepper's two buttons, Notes and Add. */
function formControls(form: Locator): Record<string, Locator> {
  return {
    Name: form.getByRole('textbox', { name: 'Name' }),
    Category: form.getByRole('combobox', { name: 'Category' }),
    Store: storeField(form),
    'One fewer': form.getByRole('button', { name: 'One fewer' }),
    'One more': form.getByRole('button', { name: 'One more' }),
    Notes: form.getByRole('textbox', { name: 'Notes' }),
    Add: form.getByRole('button', { name: 'Add', exact: true }),
  };
}

/**
 * How many lines the controls sit on: one while each starts and ends where
 * the others do.
 */
async function countLines(controls: Record<string, Locator>): Promise<number> {
  const boxes = await Promise.all(
    Object.values(controls).map((control) => control.boundingBox()),
  );
  const edges = boxes.map((box) =>
    box === null
      ? 'not shown'
      : `${String(Math.round(box.y))} ${String(Math.round(box.y + box.height))}`,
  );
  return new Set(edges).size;
}

/** How many columns the list's rows are in: one while each row starts where the others do. */
async function countColumns(dialog: Locator): Promise<number> {
  const lefts = await dialog
    .getByRole('checkbox')
    .evaluateAll((boxes) =>
      boxes.map((box) => box.getBoundingClientRect().left),
    );
  return new Set(lefts).size;
}

/**
 * Adds an item from its name, and a category by its label, through the add
 * form, and waits until the form says it added it and its row shows.
 */
async function addItem(
  dialog: Locator,
  name: string,
  category?: string,
): Promise<void> {
  await addFromTheForm(dialog, name, category);
  await expect(row(dialog, name)).toBeVisible();
}

/**
 * Adds the items to the answer of the page's next pull, as if other devices
 * had added them. A push takes 25 mutations at most, so pushing the long list
 * would take three requests.
 */
async function addToTheNextPull(
  page: Page,
  items: readonly GroceryItem[],
): Promise<void> {
  await page.route(
    (url) => url.pathname === PULL_PATH,
    async (route) => {
      const response = await route.fetch();
      const body: unknown = await response.json();
      const answer = PULL_ANSWER.parse(body);
      await route.fulfill({
        response,
        json: { ...answer, items: [...answer.items, ...items] },
      });
    },
    { times: 1 },
  );
}

/** Another device's needed item, as a pull brings it, with an ID made for this run. */
function madeUpItem(
  name: string,
  category: (typeof GROCERY_CATEGORIES)[number],
): GroceryItem {
  return groceryItemSchema.parse({
    id: v7(),
    name,
    category,
    quantity: 1,
    notes: '',
    status: 'needed',
    addedBy: 'sam',
    device: 'other-phone',
    addedAt: ADDED_AT,
    updatedAt: ADDED_AT,
    purchasedAt: null,
    isDeleted: false,
  });
}
