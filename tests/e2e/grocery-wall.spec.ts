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
  findSmallTargets,
  findViolations,
  readOverflow,
} from './page-checks.ts';
import { TEST_LOGIN_HEADERS, TEST_SERVER_ORIGIN } from './test-server.ts';

// The wall's touch target (WEB-7).
const WALL_TARGET_PX = 64;
// A made-up login that isn't on the test server's ALLOWED_USERS (GIT-7).
const REFUSED_LOGIN_HEADERS = {
  'Tailscale-User-Login': 'mallory@example.com',
};
// The browser logs each request that the server refuses with a 401, at the
// request's URL.
const REFUSED_BY_THE_SERVER = new RegExp(
  `^console error at ${RegExp.escape(`${TEST_SERVER_ORIGIN}/api/`)}\\S+: Failed to load resource: the server responded with a status of 401 `,
);
const LOGIN_REFUSED =
  "Sync has stopped: this device's Tailscale login isn't allowed to use HomeHub.";
const SYNCED_JUST_NOW = 'Synced just now.';
const NOTHING_TO_BUY = 'Nothing to buy.';
const NAME_MISSING = 'Give the item a name.';
// The edit sheet's widest, max-w-3xl.
const MAX_SHEET_PX = 768;
// The list's columns in the open card.
const LIST_COLUMNS = 3;
const PULL_PATH = '/api/grocery/sync/pull';
// What the test reads of a pull's answer: its items, keeping the rest whole.
const PULL_ANSWER = z.looseObject({ items: z.array(z.unknown()) });
// Every category five times over, 60 items, far more than the open card
// shows at once.
const ROUNDS_OF_CATEGORIES = 5;
// Fixed, so that nothing in the test reads the clock (TEST-7).
const ADDED_AT = '2026-12-05T15:30:00.000Z';

// Every test adds to the one list that the tests share on the server, so each
// names its items with a UUID of its own, reads only those items, and never
// counts the list's rows.

test.beforeEach(async ({ page }) => {
  await page.goto('/wall');
  await expect(page.getByRole('region', { name: 'Groceries' })).toBeVisible();
});

test('adds an item under Dairy from the open card, and names an item on the card once it is closed', async ({
  page,
}) => {
  const name = `Kefir ${v7()}`;
  const dialog = await openGroceries(page);
  const card = page.getByRole('region', { name: 'Groceries' });

  await addItem(dialog, name, 'Dairy');
  await expect(
    dialog
      .getByRole('region', { name: 'Dairy' })
      .getByRole('checkbox', { name, exact: true }),
  ).toBeVisible();
  await dialog.getByRole('button', { name: 'Close' }).tap();

  // Any item: the list that the tests share can hold more than the card shows.
  await expect(card.getByRole('listitem').first()).toBeVisible();
  await expect(card.getByText(NOTHING_TO_BUY)).toHaveCount(0);
});

test("never scrolls the page or spills out of the open card, on the list or on an edit sheet no wider than 768 px, and starts the list in the upper half of the screen, under the add form's controls on one line", async ({
  page,
}) => {
  const name = `Ghee ${v7()}`;
  const viewport = viewportOf(page);
  const dialog = await openGroceries(page);
  const form = addForm(dialog);
  const linesAsOpened = await countLines(formControls(form));
  // An Add with no name asks for one under its field, which moves no control.
  await form.getByRole('button', { name: 'Add', exact: true }).tap();
  await expect(form.getByText(NAME_MISSING)).toBeVisible();
  const linesWithTheQuestion = await countLines(formControls(form));
  await addItem(dialog, name);
  const onTheList = {
    page: await readOverflow(page),
    spill: await readSpill(dialog),
  };
  const firstSection = await dialog.getByRole('region').first().boundingBox();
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
    isFirstSectionInTheUpperHalf:
      firstSection !== null && firstSection.y < viewport.height / 2,
    isRemoveOnTheScreen:
      remove !== null && remove.y + remove.height <= viewport.height,
    isSheetNarrow: sheet !== null && sheet.width <= MAX_SHEET_PX,
  }).toEqual({
    formLines: { asOpened: 1, withTheQuestion: 1 },
    onTheList: { page: { x: 0, y: 0 }, spill: 0 },
    onTheSheet: { page: { x: 0, y: 0 }, spill: 0 },
    isFirstSectionInTheUpperHalf: true,
    isRemoveOnTheScreen: true,
    isSheetNarrow: true,
  });
});

test("gives the add form's controls, a row and its Edit, and the edit sheet's controls 64 px touch targets", async ({
  page,
}) => {
  const name = `Leeks ${v7()}`;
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

test("passes axe on the open card's list and on an edit sheet", async ({
  page,
}) => {
  const name = `Plums ${v7()}`;
  const dialog = await openGroceries(page);
  await addItem(dialog, name);
  const onTheList = await findViolations(page);
  await editButton(dialog, name).tap();
  await expect(editSheet(dialog, name).getByRole('heading')).toBeFocused();

  const onTheEditSheet = await findViolations(page);

  expect({ onTheList, onTheEditSheet }).toEqual({
    onTheList: [],
    onTheEditSheet: [],
  });
});

test('stops the sync in the open card for a login the server refuses, with a 64 px Try again, nothing that scrolls or spills, and no axe violation, and syncs on Try again once the login is allowed', async ({
  page,
  context,
  expectProblem,
}) => {
  expectProblem(REFUSED_BY_THE_SERVER);
  const name = `Figs ${v7()}`;
  const dialog = await openGroceries(page);
  // The first sync opens the event stream as it ends, before the line can say
  // that it synced, so the stream is asked for with the test login, and only
  // the sync's own requests meet the refused one.
  await expect(syncedJustNow(dialog)).toBeVisible();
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
  await expect(syncedJustNow(dialog)).toBeVisible();
  await expect(dialog.getByText(LOGIN_REFUSED)).toHaveCount(0);
  expect({ smallTargets, overflow, spill, violations }).toEqual({
    smallTargets: [],
    overflow: { x: 0, y: 0 },
    spill: 0,
    violations: [],
  });
});

test('scrolls a long list in three columns, which no section breaks across, inside the open card, under the add form, and the page never scrolls', async ({
  page,
}) => {
  // The categories in the list's order, round after round, so that the last
  // item is the last under Other, the last category.
  const id = v7();
  const itemName = (n: number) => `Item ${String(n).padStart(2, '0')} ${id}`;
  const longList = Array.from(
    { length: ROUNDS_OF_CATEGORIES },
    () => GROCERY_CATEGORIES,
  )
    .flat()
    .map((category, index) => madeUpItem(itemName(index + 1), category));
  const dialog = await openGroceries(page);
  await addToTheNextPull(page, longList);
  // Its sync pulls, unless another test's push has made the page pull first.
  await addItem(dialog, `Oats ${id}`);
  const lastEdit = editButton(dialog, itemName(longList.length));
  await expect(lastEdit).toBeAttached();

  await lastEdit.scrollIntoViewIfNeeded();

  await expect(lastEdit).toBeInViewport();
  await expect(
    addForm(dialog).getByRole('textbox', { name: 'Name' }),
  ).toBeInViewport();
  const sections = await readSections(dialog);
  expect({
    page: await readOverflow(page),
    spill: await readSpill(dialog),
    columns: new Set(sections.map((section) => section.left)).size,
    broken: sections
      .filter((section) => section.boxes > 1)
      .map((section) => section.heading),
  }).toEqual({
    page: { x: 0, y: 0 },
    spill: 0,
    columns: LIST_COLUMNS,
    broken: [],
  });
});

/**
 * Taps the Groceries card and waits until its dialog covers the screen, as
 * wall.spec.ts does: until then it's scaled down from 0.96 (WEB-8), and so is
 * everything in it. Then saves the name that the card offers a new device,
 * wall, and waits for the add form.
 */
async function openGroceries(page: Page): Promise<Locator> {
  const dialog = page.getByRole('dialog', { name: 'Groceries' });
  await page.getByRole('button', { name: 'Groceries' }).tap();
  await expect
    .poll(() => dialog.boundingBox())
    .toEqual({ x: 0, y: 0, ...viewportOf(page) });
  await expect(
    dialog.getByRole('textbox', { name: 'Device name' }),
  ).toHaveValue('wall');
  await dialog.getByRole('button', { name: 'Save the name' }).tap();
  await expect(addForm(dialog)).toBeVisible();
  return dialog;
}

/**
 * How far the open card's content reaches past its dialog's box: its
 * scrollHeight less its clientHeight. The dialog is a fixed box, and what
 * leaves a fixed box is no part of the page's overflow, which readOverflow
 * reads.
 */
async function readSpill(dialog: Locator): Promise<number> {
  return dialog.evaluate(
    (element) => element.scrollHeight - element.clientHeight,
  );
}

function viewportOf(page: Page): { width: number; height: number } {
  const viewport = page.viewportSize();
  if (viewport === null) throw new Error('The page has no viewport');
  return viewport;
}

function addForm(dialog: Locator): Locator {
  return dialog.getByRole('form', { name: 'Add an item' });
}

/** The add form's controls, which share a line: Name, Category, the stepper's two buttons, Notes and Add. */
function formControls(form: Locator): Record<string, Locator> {
  return {
    Name: form.getByRole('textbox', { name: 'Name' }),
    Category: form.getByRole('combobox', { name: 'Category' }),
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

/**
 * The list's sections in the open card: each one's heading, the left edge of
 * its first box, and how many boxes it takes, one for each column it's in.
 */
async function readSections(
  dialog: Locator,
): Promise<{ heading: string; left: number; boxes: number }[]> {
  return dialog.getByRole('region').evaluateAll((sections) =>
    sections.map((section) => {
      const boxes = section.getClientRects();
      return {
        heading: section.firstElementChild?.textContent ?? '',
        left: Math.round(boxes[0]?.left ?? Number.NaN),
        boxes: boxes.length,
      };
    }),
  );
}

/** The Edit beside the row of the item with that name. */
function editButton(dialog: Locator, name: string): Locator {
  return dialog.getByRole('button', { name: `Edit ${name}`, exact: true });
}

/** The edit sheet of the item with that name. */
function editSheet(dialog: Locator, name: string): Locator {
  return dialog.getByRole('region', { name: `Edit ${name}`, exact: true });
}

/**
 * The row of the item with that name, a label around its checkbox. The inner
 * locator is the page's, because Playwright looks for it inside each label.
 */
function row(dialog: Locator, name: string): Locator {
  return dialog.locator('label', {
    has: dialog.page().getByRole('checkbox', { name, exact: true }),
  });
}

/** The sync line while it says that the last sync went through just now, with no change waiting. */
function syncedJustNow(dialog: Locator): Locator {
  return dialog.getByText(SYNCED_JUST_NOW, { exact: true });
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
  const form = addForm(dialog);
  await form.getByRole('textbox', { name: 'Name' }).fill(name);
  if (category !== undefined) {
    await form
      .getByRole('combobox', { name: 'Category' })
      .selectOption({ label: category });
  }
  await form.getByRole('button', { name: 'Add', exact: true }).tap();
  await expect(form.getByRole('status')).toHaveText(`Added ${name}.`);
  await expect(row(dialog, name)).toBeVisible();
}

/**
 * Adds the items to the answer of the page's next pull, as if other devices
 * had added them, so that this page alone stores them. Pushed, they would join
 * the list that the tests share, and every later page, a new device, would
 * store them in its first sync, which takes Playwright's WebKit on Windows
 * about 45 ms an item (CLAUDE.md).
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
