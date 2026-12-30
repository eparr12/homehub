import type { APIRequestContext, Locator, Page } from '@playwright/test';
import { z } from 'zod';
import { expect, test } from './fixtures.ts';
import {
  LONGEST_STORE_NAME,
  pushItems,
  pushStore,
  row,
  saveDeviceName,
  SYNCED_JUST_NOW,
  syncLine,
} from './grocery-list.ts';
import {
  findSmallTargets,
  findViolations,
  readOverflow,
  readTargetAt,
  tapTwice,
  waitForBothPulls,
} from './page-checks.ts';
import { ANY_TEST_SERVER_ORIGIN, TEST_SHORT_NAME } from './test-server.ts';

// The narrowest that the phone's layout works on (WEB-10), and its touch
// target (WEB-7).
const SMALLEST_PHONE = { width: 360, height: 640 };
const PHONE_TARGET_PX = 48;
// As someone taps twice on purpose. grocery-phone.spec.ts tries other times.
const QUICK_TAPS_APART_MS = 250;
// With no signal the browser logs each request that the page makes, at its URL:
// the sync's, and as the page loads the theme's and the photo list's too. The
// sync goes on trying, so the reload can come in the middle of a request, which
// WebKit then calls an uncaught error.
const NO_SIGNAL = new RegExp(
  [
    `^console error at ${ANY_TEST_SERVER_ORIGIN}/api/\\S+: Failed to load resource: `,
    '^uncaught error: \\S+/api/grocery/sync/\\S+ due to access control checks\\.$',
  ].join('|'),
);
const PULL_STORES_PATH = '/api/grocery/sync/pull?since=0&storesSince=0';
// What a test reads of the stores that the server holds.
const PULLED = z.object({
  stores: z.object({
    stores: z.array(
      z.object({ name: z.string(), aisleOrder: z.array(z.string()) }),
    ),
  }),
});
// Whatever a tap can land on in a view: a row is a label around its checkbox.
const CONTROLS =
  'button, select, textarea, input:not([type="checkbox"]), label:has(input)';

test.beforeEach(async ({ page, request }) => {
  await pushItems(request, [
    { name: 'Kale', category: 'produce' },
    { name: 'Milk' },
    { name: 'Rolls', category: 'bakery' },
  ]);
  await page.goto('/');
  await saveDeviceName(page, `${TEST_SHORT_NAME}-phone`);
  await expect(row(page, 'Kale')).toBeVisible();
});

test('makes a store and shops there with no signal, through a second tap on Start shopping, where Done shopping comes, and through a reload, and sends the store once the signal is back', async ({
  page,
  context,
  request,
  expectProblem,
}) => {
  expectProblem(NO_SIGNAL);
  const headings = page.getByRole('main').getByRole('heading', { level: 2 });
  const doneShopping = button(page, 'Done shopping');
  await waitForBothPulls(page);
  // The worker answers the reload.
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await context.setOffline(true);

  await button(page, 'Go shopping').tap();
  await button(page, 'Add a store').tap();
  await fillStoreSheet(page, 'Corner Market', ['Dairy', 'Produce']);
  await button(page, 'Save').tap();
  const place = await tapTwice(
    button(page, 'Start shopping at Corner Market'),
    QUICK_TAPS_APART_MS,
    doneShopping,
  );
  await expect.poll(() => readTargetAt(page, place)).toBe('Done shopping');
  await expect(headings).toHaveText([
    'Shopping at Corner Market',
    'Dairy',
    'Produce',
    'Bakery',
  ]);
  await row(page, 'Milk').tap();
  const withMilkInTheCart = [
    'Shopping at Corner Market',
    'Produce',
    'Bakery',
    'In the cart',
  ];
  await expect(headings).toHaveText(withMilkInTheCart);
  await page.reload();
  await expect(headings).toHaveText(withMilkInTheCart);
  await doneShopping.tap();
  await expect(button(page, 'Go shopping')).toBeFocused();
  await context.setOffline(false);

  await expect(syncLine(page, SYNCED_JUST_NOW)).toBeVisible();
  expect(await readServerStores(request)).toEqual([
    { name: 'Corner Market', aisleOrder: ['dairy', 'produce'] },
  ]);
});

test.describe('on the smallest phone', () => {
  test.use({ viewport: SMALLEST_PHONE });

  test("gives every control 48 px, never scrolls sideways and passes axe on Go shopping, on a store's sheet while it asks for a name and on a trip, with a store name of 40 characters, and moves no aisle as it gets its number", async ({
    page,
    request,
  }) => {
    const start = button(page, `Start shopping at ${LONGEST_STORE_NAME}`);
    // Its Start is one line tall, where the long name's is 48 px by its text alone.
    await pushStore(request, 'Deli');
    await pushStore(request, LONGEST_STORE_NAME);

    await button(page, 'Go shopping').tap();
    await expect(start).toBeVisible();
    await checkView(page, 'Go shopping');

    await button(page, `Edit ${LONGEST_STORE_NAME}`).tap();
    const aislesUntouched = await readAislePlaces(page);
    await fillStoreSheet(page, '', ['Personal care']);
    expect(await readAislePlaces(page)).toEqual(aislesUntouched);
    await button(page, 'Save').tap();
    await expect(page.getByText('Give the store a name.')).toBeVisible();
    await checkView(page, `Edit ${LONGEST_STORE_NAME}`);

    await button(page, 'Cancel').tap();
    await start.tap();
    await expect(
      page.getByRole('heading', { name: `Shopping at ${LONGEST_STORE_NAME}` }),
    ).toBeFocused();
    await row(page, 'Milk').tap();
    await expect(
      page.getByRole('region', { name: 'In the cart' }),
    ).toBeVisible();
    await checkView(page, `Shopping at ${LONGEST_STORE_NAME}`);
  });
});

function button(page: Page, name: string): Locator {
  return page.getByRole('button', { name, exact: true });
}

/** Gives the open sheet's store that name, and taps the aisles in that order. */
async function fillStoreSheet(
  page: Page,
  name: string,
  aisles: readonly string[],
): Promise<void> {
  await page.getByRole('textbox', { name: 'Name' }).fill(name);
  for (const aisle of aisles) await button(page, aisle).tap();
}

/**
 * Where each aisle's name begins on the open sheet: in its group, because a tap
 * can scroll the page, and to a tenth of a pixel, because the subtraction isn't
 * exact.
 */
function readAislePlaces(page: Page): Promise<(string | number)[][]> {
  const aisles = page.getByRole('group', { name: 'Aisles' });
  return aisles.evaluate((group) => {
    const from = group.getBoundingClientRect();
    return Array.from(
      group.querySelectorAll('button > :last-child'),
      (name) => {
        const { x, y } = name.getBoundingClientRect();
        const place = [x - from.x, y - from.y];
        return [name.textContent, ...place.map((px) => Number(px.toFixed(1)))];
      },
    );
  });
}

/**
 * Checks the view with that heading for what no view may have: a target that's
 * too small (WEB-7), a page that scrolls sideways (WEB-10) and a violation of
 * axe's (WEB-11). Before the next tap, because in Chromium one that's made
 * while the page scrolls sideways lands beside its button.
 */
async function checkView(page: Page, heading: string): Promise<void> {
  await expect(
    page.getByRole('heading', { name: heading, exact: true }),
  ).toBeVisible();
  const controls = await page.getByRole('main').locator(CONTROLS).all();
  const targets = await Promise.all(
    controls.map(async (control, index): Promise<[string, Locator]> => [
      `${String(index + 1)} ${(await control.textContent()) ?? ''}`,
      control,
    ]),
  );
  const overflow = await readOverflow(page);
  expect({
    heading,
    smallTargets: await findSmallTargets(
      Object.fromEntries(targets),
      PHONE_TARGET_PX,
    ),
    sideways: overflow.x,
    violations: await findViolations(page),
  }).toEqual({ heading, smallTargets: [], sideways: 0, violations: [] });
}

/** The stores that the server holds, removed ones too, in the order they last changed. */
async function readServerStores(
  request: APIRequestContext,
): Promise<{ name: string; aisleOrder: string[] }[]> {
  const pulled = await request.get(PULL_STORES_PATH);
  const body: unknown = await pulled.json();
  return PULLED.parse(body).stores.stores;
}
