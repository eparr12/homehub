import type { Locator, Page } from '@playwright/test';
import { v7 } from 'uuid';
import { expect, test } from './fixtures.ts';
import {
  findSmallTargets,
  findViolations,
  readOverflow,
} from './page-checks.ts';
import {
  TEST_LOGIN_HEADERS,
  TEST_SERVER_ORIGIN,
  TEST_SHORT_NAME,
} from './test-server.ts';

// The phone's touch target (WEB-7).
const PHONE_TARGET_PX = 48;
// A made-up login that isn't on the test server's ALLOWED_USERS (GIT-7).
const REFUSED_LOGIN_HEADERS = {
  'Tailscale-User-Login': 'mallory@example.com',
};
// The browser logs each request that the server refuses with a 401, at the
// request's URL, in the same words in Chromium and WebKit.
const REFUSED_BY_THE_SERVER = new RegExp(
  `^console error at ${RegExp.escape(`${TEST_SERVER_ORIGIN}/api/`)}\\S+: Failed to load resource: the server responded with a status of 401 `,
);
const LOGIN_REFUSED =
  "Sync has stopped: this device's Tailscale login isn't allowed to use HomeHub.";
// The ID that Hono's requestId middleware gives the refused request, a UUID.
const REQUEST_LINE = /^Request [\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/;
const SYNCED_JUST_NOW = 'Synced just now.';
// With a space and a UUID's 36 characters, it makes a name of 80, the longest
// that nameSchema takes, and the run alone is wider than a phone's screen.
const UNBROKEN_RUN = 'W'.repeat(43);
const NAME_MISSING = 'Give the item a name.';
// Long enough to outlast an add many times over in either engine: one takes
// about 10 ms in Chromium and 200 in Playwright's WebKit on Windows.
const STORM_MS = 1_000;

// Every test adds to the one list that the tests share on the server, so each
// names its item with a UUID of its own, reads only that item, and never
// counts the list's rows.

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  // The form offers phone until the page's first sync brings the short name.
  await expect(page.getByRole('textbox', { name: 'Device name' })).toHaveValue(
    `${TEST_SHORT_NAME}-phone`,
  );
  await page.getByRole('button', { name: 'Save the name' }).tap();
  await expect(addAnItem(page)).toBeVisible();
});

test('adds an item under Produce, then moves it under Bought once it is checked off', async ({
  page,
}) => {
  const name = `Kale ${v7()}`;
  const produce = page.getByRole('region', { name: 'Produce' });
  const bought = page.getByRole('region', { name: 'Bought' });

  await addItem(page, name);
  await expect(
    produce.getByRole('checkbox', { name, exact: true }),
  ).not.toBeChecked();
  await row(page, name).tap();

  await expect(
    bought.getByRole('checkbox', { name, exact: true }),
  ).toBeChecked();
  await expect(
    produce.getByRole('checkbox', { name, exact: true }),
  ).toHaveCount(0);
});

test('adds an item once while Add is clicked in every task for a second', async ({
  page,
}) => {
  const name = `Pears ${v7()}`;
  await addAnItem(page).tap();
  const form = sheet(page);
  await form.getByRole('textbox', { name: 'Name' }).fill(name);

  await clickInEveryTask(
    form.getByRole('button', { name: 'Add', exact: true }),
    STORM_MS,
  );
  await backToTheList(page).tap();

  await expect(row(page, name)).toHaveCount(1);
});

test('makes an item 2 with the notes "Sliced" from its edit sheet, shows both on its row, and removes it', async ({
  page,
}) => {
  const name = `Melon ${v7()}`;
  const produce = page.getByRole('region', { name: 'Produce' });
  await addItem(page, name);
  await editButton(page, name).tap();
  const edit = editSheet(page, name);
  await edit.getByRole('button', { name: 'One more' }).tap();
  await edit.getByRole('textbox', { name: 'Notes' }).fill('Sliced');
  await edit.getByRole('button', { name: 'Save' }).tap();

  // The list shows its old rows until its live query answers.
  await expect(
    produce.getByRole('checkbox', { name: `${name} × 2 Sliced`, exact: true }),
  ).toBeVisible();
  await expect(editButton(page, name)).toBeFocused();
  await editButton(page, name).tap();
  await editSheet(page, name)
    .getByRole('button', { name: 'Remove from the list' })
    .tap();

  await expect(addAnItem(page)).toBeFocused();
  // Not exact, so that a row of the item's under any name is counted.
  await expect(page.getByRole('checkbox', { name })).toHaveCount(0);
});

test('renames an item and moves it under Bakery from its edit sheet, and shows it there under its new name with its Edit focused', async ({
  page,
}) => {
  // One UUID in both names, which share no word, so that the old name
  // matches no row under the new one.
  const id = v7();
  const name = `Buns ${id}`;
  const renamed = `Rolls ${id}`;
  const bakery = page.getByRole('region', { name: 'Bakery' });
  await addItem(page, name);
  await editButton(page, name).tap();
  const edit = editSheet(page, name);
  await edit.getByRole('textbox', { name: 'Name' }).fill(renamed);
  await edit
    .getByRole('combobox', { name: 'Category' })
    .selectOption({ label: 'Bakery' });

  await edit.getByRole('button', { name: 'Save' }).tap();

  // The list shows its old rows until its live query answers.
  await expect(
    bakery.getByRole('checkbox', { name: renamed, exact: true }),
  ).toBeVisible();
  await expect(editButton(page, renamed)).toBeFocused();
  // Not exact, so that a row of the item's under its old name is counted.
  await expect(page.getByRole('checkbox', { name })).toHaveCount(0);
});

test('gives "Add an item", a row and its Edit, and both sheets\' controls 48 px touch targets', async ({
  page,
}) => {
  const name = `Leeks ${v7()}`;
  const onTheList = await findSmallTargets(
    { 'Add an item': addAnItem(page) },
    PHONE_TARGET_PX,
  );
  await addAnItem(page).tap();
  const form = sheet(page);
  const onTheSheet = await findSmallTargets(
    {
      Name: form.getByRole('textbox', { name: 'Name' }),
      Category: form.getByRole('combobox', { name: 'Category' }),
      'One fewer': form.getByRole('button', { name: 'One fewer' }),
      'One more': form.getByRole('button', { name: 'One more' }),
      Notes: form.getByRole('textbox', { name: 'Notes' }),
      Add: form.getByRole('button', { name: 'Add', exact: true }),
      'Back to the list': backToTheList(page),
    },
    PHONE_TARGET_PX,
  );
  await addFromTheSheet(page, name);
  await backToTheList(page).tap();
  const theRow = await findSmallTargets(
    { [name]: row(page, name), [`Edit ${name}`]: editButton(page, name) },
    PHONE_TARGET_PX,
  );
  await editButton(page, name).tap();
  const edit = editSheet(page, name);

  const onTheEditSheet = await findSmallTargets(
    {
      Name: edit.getByRole('textbox', { name: 'Name' }),
      Category: edit.getByRole('combobox', { name: 'Category' }),
      'One fewer': edit.getByRole('button', { name: 'One fewer' }),
      'One more': edit.getByRole('button', { name: 'One more' }),
      Notes: edit.getByRole('textbox', { name: 'Notes' }),
      Save: edit.getByRole('button', { name: 'Save' }),
      Cancel: edit.getByRole('button', { name: 'Cancel' }),
      'Remove from the list': edit.getByRole('button', {
        name: 'Remove from the list',
      }),
    },
    PHONE_TARGET_PX,
  );

  expect([...onTheList, ...onTheSheet, ...theRow, ...onTheEditSheet]).toEqual(
    [],
  );
});

test('never scrolls sideways with a name of 80 characters, on either sheet or in the list', async ({
  page,
}) => {
  const name = `${UNBROKEN_RUN} ${v7()}`;
  await addAnItem(page).tap();
  await addFromTheSheet(page, name);

  const onTheSheet = await readOverflow(page);

  // Each checked before the next tap: in Chromium, while the page scrolls
  // sideways, Playwright's tap lands on the sheet around the button, and the
  // test would time out there instead of saying how far it scrolls.
  expect({ length: name.length, onTheSheet: onTheSheet.x }).toEqual({
    length: 80,
    onTheSheet: 0,
  });
  await backToTheList(page).tap();
  await expect(row(page, name)).toBeVisible();
  const onTheList = await readOverflow(page);
  expect(onTheList.x).toBe(0);
  await editButton(page, name).tap();
  await expect(editSheet(page, name).getByRole('heading')).toBeFocused();
  const onTheEditSheet = await readOverflow(page);
  expect(onTheEditSheet.x).toBe(0);
});

test('passes axe on the list, and on either sheet while it asks for a name', async ({
  page,
}) => {
  const name = `Plums ${v7()}`;
  await addItem(page, name);
  await expect(row(page, name)).toBeVisible();
  const onTheList = await findViolations(page);
  await addAnItem(page).tap();
  await sheet(page).getByRole('button', { name: 'Add', exact: true }).tap();
  await expect(sheet(page).getByRole('alert')).toHaveText(NAME_MISSING);
  const onTheSheet = await findViolations(page);
  await backToTheList(page).tap();
  await editButton(page, name).tap();
  const edit = editSheet(page, name);
  await edit.getByRole('textbox', { name: 'Name' }).fill('');
  await edit.getByRole('button', { name: 'Save' }).tap();
  await expect(edit.getByRole('alert')).toHaveText(NAME_MISSING);

  const onTheEditSheet = await findViolations(page);

  expect({ onTheList, onTheSheet, onTheEditSheet }).toEqual({
    onTheList: [],
    onTheSheet: [],
    onTheEditSheet: [],
  });
});

test("stops the sync for a login the server refuses, says why with the request's ID and a 48 px Try again, and syncs on Try again once the login is allowed", async ({
  page,
  context,
  expectProblem,
}) => {
  expectProblem(REFUSED_BY_THE_SERVER);
  const name = `Figs ${v7()}`;
  // The first sync opens the event stream as it ends, before the line can say
  // that it synced, so the stream is asked for with the test login, and only
  // the sync's own requests meet the refused one.
  await expect(syncedJustNow(page)).toBeVisible();
  // In place of the config's headers, not beside them.
  await context.setExtraHTTPHeaders(REFUSED_LOGIN_HEADERS);
  await addItem(page, name);
  const stop = page.getByRole('alert').filter({ hasText: LOGIN_REFUSED });
  await expect(stop.getByRole('paragraph')).toHaveText([
    LOGIN_REFUSED,
    REQUEST_LINE,
  ]);
  const tryAgain = stop.getByRole('button', { name: 'Try again' });
  const smallTargets = await findSmallTargets(
    { 'Try again': tryAgain },
    PHONE_TARGET_PX,
  );
  const violations = await findViolations(page);
  await context.setExtraHTTPHeaders(TEST_LOGIN_HEADERS);

  await tryAgain.tap();

  // Only once the added item has gone out: until then, the line says that a
  // change is waiting.
  await expect(syncedJustNow(page)).toBeVisible();
  await expect(page.getByText(LOGIN_REFUSED)).toHaveCount(0);
  expect({ smallTargets, violations }).toEqual({
    smallTargets: [],
    violations: [],
  });
});

function addAnItem(page: Page): Locator {
  return page.getByRole('button', { name: 'Add an item' });
}

function sheet(page: Page): Locator {
  return page.getByRole('form', { name: 'Add an item' });
}

/** The Edit beside the row of the item with that name. */
function editButton(page: Page, name: string): Locator {
  return page.getByRole('button', { name: `Edit ${name}`, exact: true });
}

/** The edit sheet of the item with that name. */
function editSheet(page: Page, name: string): Locator {
  return page.getByRole('region', { name: `Edit ${name}`, exact: true });
}

function backToTheList(page: Page): Locator {
  return page.getByRole('button', { name: 'Back to the list' });
}

/** The sync line while it says that the last sync went through just now, with no change waiting. */
function syncedJustNow(page: Page): Locator {
  return page.getByText(SYNCED_JUST_NOW, { exact: true });
}

/** The row of the item with that name, a label around its checkbox. */
function row(page: Page, name: string): Locator {
  return page.locator('label', {
    has: page.getByRole('checkbox', { name, exact: true }),
  });
}

/** Types the name on the open sheet, taps Add, and waits until it says it added it. */
async function addFromTheSheet(page: Page, name: string): Promise<void> {
  const form = sheet(page);
  await form.getByRole('textbox', { name: 'Name' }).fill(name);
  await form.getByRole('button', { name: 'Add', exact: true }).tap();
  await expect(form.getByRole('status')).toHaveText(`Added ${name}.`);
}

/**
 * Clicks the button once in every task for that long, each task a message on
 * a MessageChannel. So a click lands between an add's end and React drawing
 * the emptied form, where a guard held in a ref would already be let go. Each
 * task clicks once: React draws only between tasks, so two clicks in one task
 * add twice even with the guard, and no finger or key makes them.
 */
async function clickInEveryTask(button: Locator, forMs: number): Promise<void> {
  await button.evaluate(
    (element: HTMLElement, stormMs: number) =>
      new Promise<void>((resolve) => {
        const end = performance.now() + stormMs;
        const channel = new MessageChannel();
        channel.port1.onmessage = () => {
          if (performance.now() >= end) {
            channel.port1.close();
            resolve();
            return;
          }
          element.click();
          channel.port2.postMessage(null);
        };
        channel.port2.postMessage(null);
      }),
    forMs,
  );
}

/** Adds an item from its name alone through the sheet, and goes back to the list. */
async function addItem(page: Page, name: string): Promise<void> {
  await addAnItem(page).tap();
  await addFromTheSheet(page, name);
  await backToTheList(page).tap();
}
