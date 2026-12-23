import type { APIRequestContext, Locator, Page } from '@playwright/test';
import { v7 } from 'uuid';
import { z } from 'zod';
import type { GroceryIntent } from '../../src/shared/grocery/intents.ts';
import { expect, type OpenDevice, test } from './fixtures.ts';
import {
  findSmallTargets,
  findViolations,
  waitForBothPulls,
} from './page-checks.ts';
import { ANY_TEST_SERVER_ORIGIN, TEST_SHORT_NAME } from './test-server.ts';
import { WALL_DEVICE } from './wall-device.ts';

// The offline scenarios of SYNC-11, each with a phone, which is the test's
// page, and the wall, a second device, on the test's own server. They run in
// the phone projects, by this file's name. In the iphone project that makes
// the wall a WebKit one, which no wall is, but it's the only place where a
// phone's offline path meets WebKit.
//
// No test here fakes a clock, and none sleeps. Before each tap, a test waits
// for what the step before it changes on the screen, because a tap that was
// aimed before the page moved misses. And before it cuts a device's network
// or fails its requests, it waits for both of the device's pulls: a pull that
// was still to come would fail first, and the first push would then wait for
// the retry.

// The phone's touch target (WEB-7).
const PHONE_TARGET_PX = 48;
const MILK = 'Milk';
const EGGS = 'Eggs';
const PUSH_PATH = '/api/grocery/sync/push';
const PULL_PATH = '/api/grocery/sync/pull';
const PULL_EVERYTHING_PATH = `${PULL_PATH}?since=0`;
// Fixed, so that arranging the list reads no clock (TEST-7).
const ADDED_AT = '2026-12-05T15:30:00.000Z';
const SYNCED_JUST_NOW = 'Synced just now.';
const OFFLINE = 'Offline, last synced just now.';
const ONE_WAITING = `${OFFLINE} 1 change waiting to go out, made just now.`;
const TWO_WAITING = `${OFFLINE} 2 changes waiting to go out, the oldest made just now.`;
// Offline, the browser logs each request that the phone's sync makes, at its
// URL: a push, or a pull, such as the one that the server's event stream asks
// for when the wall changes the list. Chromium says
// net::ERR_INTERNET_DISCONNECTED, and WebKit "WebKit encountered an internal
// error".
const PHONE_OFFLINE = new RegExp(
  `^console error at ${ANY_TEST_SERVER_ORIGIN}/api/grocery/sync/\\S+: Failed to load resource: `,
);
// The wall's requests that the test fails, at any path under /api/, because
// the status tile's read of /api/health can fall due too.
const WALL_UNREACHABLE = new RegExp(
  `^wall: console error at ${ANY_TEST_SERVER_ORIGIN}/api/\\S+: Failed to load resource: `,
);
// After a fourth failure in a row the next try is 8 s away, so once the phone
// is back, only the browser's online event can bring its check-offs to the
// wall within WALL_LIMIT_MS. After fewer, the next try alone could.
const FAILED_PUSHES_BEFORE_COMING_BACK = 4;
// They go out about 0.3, 1.3, 3.3 and 7.3 s after the first check-off.
const FAILED_PUSHES_LIMIT_MS = 15_000;
// How soon the wall shows what a phone checked off, once the phone is back
// (build-plan step 2.7).
const WALL_LIMIT_MS = 5_000;
// The wall waits 1, 2, 4 and then 8 s after its failures in a row, and its two
// adds end within the first three waits, so its next try is at most 4 s away.
const PHONE_LIMIT_MS = 10_000;
// What the server holds of an item, as far as the tests read it.
const PULLED = z.object({
  items: z.array(z.object({ name: z.string(), isDeleted: z.boolean() })),
});
// Twice every other test's limit. A scenario opens two devices, the first one
// waits 7 s by design, and another session's checks on the same machine, which
// are usual, have made them take up to 2.4 times as long. It's only room to
// finish in: what a scenario asserts is its own limits, above.
const SCENARIO_LIMIT_MS = 60_000;

test.describe.configure({ timeout: SCENARIO_LIMIT_MS });

test('shows on the wall both items that a phone checked off offline, within 5 s of the phone coming back online', async ({
  page: phone,
  context,
  request,
  openDevice,
  expectProblem,
}) => {
  expectProblem(PHONE_OFFLINE);
  await pushItems(request, [MILK, EGGS]);
  await openPhone(phone);
  const wall = await openWall(openDevice);
  for (const name of [MILK, EGGS]) {
    await expect(checkbox(phone, name)).not.toBeChecked();
    await expect(checkbox(wall, name)).not.toBeChecked();
  }
  await waitForBothPulls(phone);
  const failedPushes = countFailures(phone, [PUSH_PATH]);
  await context.setOffline(true);
  await expect(syncLine(phone, OFFLINE)).toBeVisible();
  await row(phone, MILK).tap();
  // Checking Milk off moves Eggs' row up a row's height, and the line that
  // says a change waits is one line longer, so the next tap waits for both.
  await expect(bought(phone, MILK)).toBeChecked();
  await expect(syncLine(phone, ONE_WAITING)).toBeVisible();
  await row(phone, EGGS).tap();
  await expect(syncLine(phone, TWO_WAITING)).toBeVisible();
  await expect
    .poll(failedPushes, { timeout: FAILED_PUSHES_LIMIT_MS })
    .toBeGreaterThanOrEqual(FAILED_PUSHES_BEFORE_COMING_BACK);

  await context.setOffline(false);

  // Together, so that the limit is one for both.
  await Promise.all(
    [MILK, EGGS].map((name) =>
      expect(bought(wall, name)).toBeChecked({ timeout: WALL_LIMIT_MS }),
    ),
  );
  await expect(syncLine(phone, SYNCED_JUST_NOW)).toBeVisible();
});

test("shows on a phone both items that the wall added while it couldn't reach the server, once the wall has tried again by itself", async ({
  page: phone,
  openDevice,
  expectProblem,
  browserName,
}) => {
  // WebKit logs a request that a route aborts as information, "Web Inspector
  // blocked <url> from loading", and not as an error, so there the wall has no
  // problem to expect.
  if (browserName !== 'webkit') expectProblem(WALL_UNREACHABLE);
  await openPhone(phone);
  const wall = await openWall(openDevice);
  await expect(phone.getByText('The list is empty.')).toBeVisible();
  const wallPage = wall.page();
  await waitForBothPulls(wallPage);
  const failedPushes = countFailures(wallPage, [PUSH_PATH]);
  // As when the server is down on the wall's own machine: the browser stays
  // online, and no event says when the server is back.
  await wallPage
    .context()
    .route(isApiUrl, (route) => route.abort('connectionrefused'));
  await addOnTheWall(wall, MILK);
  await addOnTheWall(wall, EGGS);
  await expect.poll(failedPushes).toBeGreaterThan(0);
  await expect(syncLine(wall, TWO_WAITING)).toBeVisible();

  await wallPage.context().unroute(isApiUrl);

  await Promise.all(
    [MILK, EGGS].map((name) =>
      expect(row(phone, name)).toBeVisible({ timeout: PHONE_LIMIT_MS }),
    ),
  );
  await expect(syncLine(wall, SYNCED_JUST_NOW)).toBeVisible();
});

test("says on a phone that's back online that checking off an item didn't go through, because the wall had removed it meanwhile", async ({
  page: phone,
  context,
  request,
  openDevice,
  expectProblem,
}) => {
  expectProblem(PHONE_OFFLINE);
  await pushItems(request, [MILK]);
  await openPhone(phone);
  const wall = await openWall(openDevice);
  await expect(checkbox(phone, MILK)).toBeVisible();
  await expect(checkbox(wall, MILK)).toBeVisible();
  await waitForBothPulls(phone);
  // A pull can be the first to fail: the removal's event still reaches the
  // offline phone through its open stream, and asks for one.
  const failedSyncs = countFailures(phone, [PUSH_PATH, PULL_PATH]);
  await context.setOffline(true);
  await expect(syncLine(phone, OFFLINE)).toBeVisible();
  await removeOnTheWall(wall, MILK);
  await expect
    .poll(() => readServerItems(request))
    .toEqual([{ name: MILK, isDeleted: true }]);
  await row(phone, MILK).tap();
  await expect(syncLine(phone, ONE_WAITING)).toBeVisible();
  await expect.poll(failedSyncs).toBeGreaterThan(0);

  await context.setOffline(false);

  const refused = phone.getByRole('region', {
    name: "Changes that didn't go through",
  });
  await expect(refused.getByRole('paragraph')).toHaveText([
    `Checking off ${MILK} didn't go through: it had been removed on another device.`,
  ]);
  await expect(syncLine(phone, SYNCED_JUST_NOW)).toBeVisible();
  // Not exact, so that a row of the item's under any name is counted.
  await expect(phone.getByRole('checkbox', { name: MILK })).toHaveCount(0);
  expect({
    smallTargets: await findSmallTargets(
      { Dismiss: refused.getByRole('button', { name: 'Dismiss' }) },
      PHONE_TARGET_PX,
    ),
    violations: await findViolations(phone),
  }).toEqual({ smallTargets: [], violations: [] });
});

/** Adds the items to the server's list, in that order, as another device would. */
async function pushItems(
  request: APIRequestContext,
  names: readonly string[],
): Promise<void> {
  const mutations = names.map((name): GroceryIntent => ({
    intent: 'AddItem',
    mutationId: v7(),
    itemId: v7(),
    occurredAt: ADDED_AT,
    device: 'other-phone',
    name,
    category: 'dairy',
    quantity: 1,
    notes: '',
  }));
  const pushed = await request.post(PUSH_PATH, { data: { mutations } });
  const answer: unknown = await pushed.json();
  expect(answer).toMatchObject({
    results: mutations.map(() => ({ status: 'applied' })),
  });
}

/** Every item that the server holds, deleted ones too, in the order they last changed. */
async function readServerItems(
  request: APIRequestContext,
): Promise<{ name: string; isDeleted: boolean }[]> {
  const pulled = await request.get(PULL_EVERYTHING_PATH);
  const body: unknown = await pulled.json();
  return PULLED.parse(body).items;
}

/**
 * Opens the phone's list and names the device, as grocery-phone.spec.ts
 * does: the form offers phone until the first sync brings the short name.
 */
async function openPhone(phone: Page): Promise<void> {
  await phone.goto('/');
  await expect(phone.getByRole('textbox', { name: 'Device name' })).toHaveValue(
    `${TEST_SHORT_NAME}-phone`,
  );
  await phone.getByRole('button', { name: 'Save the name' }).tap();
  await expect(
    phone.getByRole('button', { name: 'Add an item' }),
  ).toBeVisible();
}

/**
 * Opens the wall as a second device, opens its Groceries card, waits until
 * the card covers the screen and names the device, as grocery-wall.spec.ts
 * does. Returns the open card, whose page() is the wall's page.
 */
async function openWall(openDevice: OpenDevice): Promise<Locator> {
  const page = await openDevice('wall', WALL_DEVICE);
  await page.goto('/wall');
  const card = page.getByRole('dialog', { name: 'Groceries' });
  await page.getByRole('button', { name: 'Groceries' }).tap();
  await expect
    .poll(() => card.boundingBox())
    .toEqual({ x: 0, y: 0, ...WALL_DEVICE.viewport });
  await expect(card.getByRole('textbox', { name: 'Device name' })).toHaveValue(
    'wall',
  );
  await card.getByRole('button', { name: 'Save the name' }).tap();
  await expect(card.getByRole('form', { name: 'Add an item' })).toBeVisible();
  return card;
}

/** Adds an item on the wall from its name alone, and waits until the form says it did. */
async function addOnTheWall(wall: Locator, name: string): Promise<void> {
  const form = wall.getByRole('form', { name: 'Add an item' });
  await form.getByRole('textbox', { name: 'Name' }).fill(name);
  await form.getByRole('button', { name: 'Add', exact: true }).tap();
  await expect(form.getByRole('status')).toHaveText(`Added ${name}.`);
}

/** Removes an item on the wall from its edit sheet. */
async function removeOnTheWall(wall: Locator, name: string): Promise<void> {
  await wall.getByRole('button', { name: `Edit ${name}`, exact: true }).tap();
  await wall
    .getByRole('region', { name: `Edit ${name}`, exact: true })
    .getByRole('button', { name: 'Remove from the list' })
    .tap();
}

/** The checkbox of the item with that name, on a device's page or in the wall's open card. */
function checkbox(screen: Page | Locator, name: string): Locator {
  return screen.getByRole('checkbox', { name, exact: true });
}

/** The same, once the item is listed under Bought. */
function bought(screen: Page | Locator, name: string): Locator {
  return checkbox(screen.getByRole('region', { name: 'Bought' }), name);
}

/** The phone's row of the item with that name, a label around its checkbox, which a tap anywhere on it checks off. */
function row(phone: Page, name: string): Locator {
  return phone.locator('label', { has: checkbox(phone, name) });
}

/** The sync line while it says exactly that. The wall's tile has one too, under its open card. */
function syncLine(screen: Page | Locator, sentence: string): Locator {
  return screen.getByText(sentence, { exact: true });
}

/** Counts the page's requests to those paths that fail from now on. The function it returns reads the count. */
function countFailures(page: Page, paths: readonly string[]): () => number {
  let failures = 0;
  page.on('requestfailed', (request) => {
    if (paths.includes(new URL(request.url()).pathname)) failures += 1;
  });
  return () => failures;
}

/** Whether a URL is one of the server's own, under /api/. */
function isApiUrl(url: URL): boolean {
  return url.pathname.startsWith('/api/');
}
