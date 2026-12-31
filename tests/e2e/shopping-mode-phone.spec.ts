import type { APIRequestContext, Locator, Page } from '@playwright/test';
import { z } from 'zod';
import { expect, type OpenDevice, test } from './fixtures.ts';
import { pushItems, pushStore, row, saveDeviceName } from './grocery-list.ts';
import { waitForBothPulls, waitForPulls } from './page-checks.ts';
import { ANY_TEST_SERVER_ORIGIN, TEST_SHORT_NAME } from './test-server.ts';
import { WALL_DEVICE } from './wall-device.ts';

// Shopping Mode from the phone, which is the test's page, to the wall beside
// it, a second device on the test's own server, as in offline-phone.spec.ts.
// Before a test cuts a device's network or loads its page anew, it waits for
// every pull that's still to come, because a request that's cut off is a
// problem that no test expects.

const START_PATH = '/api/shopping/start';
const END_PATH = '/api/shopping/end';
const PULL_EVERYTHING_PATH = '/api/grocery/sync/pull?since=0';
// What the tests read of a pull's answer: the session that's on.
const PULLED = z.object({ shoppingSession: z.unknown().optional() });
const ON_THE_TRIP = 'Shopping at Corner Market';
const ON_THE_BANNER =
  "Shopping at Corner Market.Call before adding urgent items.We're home";
const WALL_WILL_SAY =
  "The wall will say that you're shopping, until you tap Done shopping.";
const WALL_WONT_SAY = "No signal, so the wall won't say that you're shopping.";
const WALL_NOT_TOLD =
  "Your trip has started, but the wall couldn't be told, so it won't say that you're shopping.";
// How many pulls a device has made: two as it loads, and one more by each start
// and end, because the server tells every device of it, the one that sent it
// too.
const PULLS_AFTER_A_START = 3;
const PULLS_AFTER_AN_END = 4;
// The device that ends a session sends the end with a sync, which pulls as well.
const PULLS_AFTER_ITS_OWN_END = 5;
// The widths of a view on a phone, in CSS pixels. On some of them one of the
// two sentences takes a line more than the other, and which ones they are
// depends on the system's font.
const VIEW_WIDTHS = [328, 370, 400, 430, 460];

test.beforeEach(async ({ page: phone, request }) => {
  await pushItems(request, [
    { name: 'Kale', category: 'produce' },
    { name: 'Milk' },
  ]);
  await pushStore(request, 'Corner Market');
  await phone.goto('/');
  await saveDeviceName(phone, `${TEST_SHORT_NAME}-phone`);
  await expect(row(phone, 'Kale')).toBeVisible();
  await waitForBothPulls(phone);
});

test("says on the wall where a phone is shopping, until a tap on We're home there, which opens no card, holds through the wall's reload and leaves the phone its trip", async ({
  page: phone,
  request,
  openDevice,
}) => {
  const { wall, banner } = await openWall(openDevice);
  await startShopping(phone);
  await expect(banner).toHaveText(ON_THE_BANNER);
  expect(await readSession(request)).toBeDefined();

  await banner.getByRole('button').tap();

  await expect(banner).toHaveCount(0);
  await waitForPulls(wall, PULLS_AFTER_ITS_OWN_END);
  await expect(wall.getByRole('dialog')).toHaveCount(0);
  await wall.reload();
  await waitForBothPulls(wall);
  await expect(banner).toHaveCount(0);
  expect(await readSession(request)).toBeUndefined();
  // By now the phone has heard of the end too.
  await waitForPulls(phone, PULLS_AFTER_AN_END);
  await expect(phone.getByRole('heading', { name: ON_THE_TRIP })).toBeVisible();
});

test('takes the banner off the wall once the signal is back, after Done shopping with none', async ({
  page: phone,
  context,
  openDevice,
  expectProblem,
}) => {
  expectProblem(failedRequest(END_PATH));
  const { banner } = await openWall(openDevice);
  await startShopping(phone);
  await expect(banner).toBeVisible();
  await waitForPulls(phone, PULLS_AFTER_A_START);
  const failedEnds = countFailures(phone, END_PATH);
  await context.setOffline(true);

  await button(phone, 'Done shopping').tap();
  await expect.poll(failedEnds).toBeGreaterThan(0);
  await expect(banner).toBeVisible();
  await context.setOffline(false);

  await expect(banner).toHaveCount(0);
});

test("starts a trip with no signal, on a view whose buttons stay where they are as its line changes, says that the wall couldn't be told, and brings no banner once the signal is back", async ({
  page: phone,
  context,
  request,
  openDevice,
  expectProblem,
}) => {
  expectProblem(failedRequest(START_PATH));
  const { card, banner } = await openWall(openDevice);
  await button(phone, 'Go shopping').tap();
  const withASignal = await readAtEachWidth(phone.getByText(WALL_WILL_SAY));
  await context.setOffline(true);
  const withNone = await readAtEachWidth(phone.getByText(WALL_WONT_SAY));
  expect(withNone.buttons).toEqual(withASignal.buttons);
  // Or the buttons would stay where they are with no room kept for the line.
  expect(withNone.lines).not.toEqual(withASignal.lines);

  await startAtTheStore(phone);

  await expect(
    phone.getByRole('alert').filter({ hasText: WALL_NOT_TOLD }),
  ).toBeVisible();
  await expect(phone.getByRole('heading', { name: ON_THE_TRIP })).toBeVisible();
  await context.setOffline(false);
  // What the phone does from now on reaches the wall, and the start, which it
  // asked for once, doesn't.
  await row(phone, 'Milk').tap();
  await expect(card.getByRole('listitem')).toHaveText(['Kale']);
  await expect(banner).toHaveCount(0);
  expect(await readSession(request)).toBeUndefined();
});

/** Opens the wall as a second device, waits until it has settled, and returns it with its Groceries card and the banner on that. */
async function openWall(
  openDevice: OpenDevice,
): Promise<{ wall: Page; card: Locator; banner: Locator }> {
  const wall = await openDevice('wall', WALL_DEVICE);
  await wall.goto('/wall');
  const card = wall.getByRole('region', { name: 'Groceries' });
  await expect(card.getByRole('listitem')).toHaveText(['Kale', 'Milk']);
  await waitForBothPulls(wall);
  const banner = card.getByRole('region', { name: 'Shopping' });
  return { wall, card, banner };
}

/** Starts a trip from the phone's list. */
async function startShopping(phone: Page): Promise<void> {
  await button(phone, 'Go shopping').tap();
  await startAtTheStore(phone);
}

/** Starts a trip from the phone's Go shopping. */
async function startAtTheStore(phone: Page): Promise<void> {
  await button(phone, 'Start shopping at Corner Market').tap();
}

function button(phone: Page, name: string): Locator {
  return phone.getByRole('button', { name, exact: true });
}

/** The session that's on, as the server sends it with every pull, or undefined for none. */
async function readSession(request: APIRequestContext): Promise<unknown> {
  const pulled = await request.get(PULL_EVERYTHING_PATH);
  const body: unknown = await pulled.json();
  return PULLED.parse(body).shoppingSession;
}

/** The problem that a request to that path is with no signal: the browser logs it at its URL. */
function failedRequest(path: string): RegExp {
  return new RegExp(
    `^console error at ${ANY_TEST_SERVER_ORIGIN}${path}: Failed to load resource: `,
  );
}

/** Counts the page's requests to that path that fail from now on. The function it returns reads the count. */
function countFailures(page: Page, path: string): () => number {
  let failures = 0;
  page.on('requestfailed', (request) => {
    if (new URL(request.url()).pathname === path) failures += 1;
  });
  return () => failures;
}

/**
 * How many lines the sentence takes at each of VIEW_WIDTHS, and how far down
 * the screen each of its view's buttons is. The view is given each width for
 * the reading alone, so nothing of it is drawn.
 */
async function readAtEachWidth(sentence: Locator) {
  return sentence.evaluate((line, widths) => {
    const view = line.closest('section');
    if (view === null) throw new Error('The sentence is in no view');
    const text = document.createRange();
    text.selectNodeContents(line);
    const read = widths.map((width) => {
      view.style.width = `${String(width)}px`;
      return {
        lines: text.getClientRects().length,
        buttons: Array.from(view.querySelectorAll('button'), (button) => [
          button.textContent,
          button.getBoundingClientRect().top,
        ]),
      };
    });
    view.style.width = '';
    return {
      lines: read.map(({ lines }) => lines),
      buttons: read.map(({ buttons }) => buttons),
    };
  }, VIEW_WIDTHS);
}
