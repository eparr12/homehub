import type { APIRequestContext, Locator, Page } from '@playwright/test';
import { v7 } from 'uuid';
import { openWithAnswer } from './countdown.ts';
import { expect, test } from './fixtures.ts';
import {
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
  CLEAN_SCAN,
  findSmallTargets,
  readOverflow,
  readSpill,
  readTargetAt,
  scanPage,
  tapTwice,
  uncoverCards,
  waitForBothPulls,
} from './page-checks.ts';
import { answerWith, CHRISTMAS_EVE, findTheme } from './themes.ts';

const START_PATH = '/api/shopping/start';
const CALL_FIRST = 'Call before adding urgent items.';
const WERE_HOME = "We're home";
// The wall's touch target (WEB-7).
const WALL_TARGET_PX = 64;
// The banner's distance from the card's edges, and the card's border.
const FROM_THE_EDGE_PX = 16 + 1;
const MOST_OF_THE_CARD = 0.75;
// The slowest that a second tap still counts for a quick one: just inside the
// half second for which the banner keeps its place.
const QUICK_TAPS_APART_MS = 450;
// One more than the card names, so that it shows every line that it can.
const TEN_ITEMS = Array.from({ length: 10 }, (_, index) => ({
  name: `Item ${String(index + 1).padStart(2, '0')}`,
  category: 'produce' as const,
}));
// What reportBanner says of the banner with the longest name, wherever it is.
const WELL_PLACED = {
  height: 72,
  isInside: true,
  liesOver: [],
  cutOff: [`Shopping at ${LONGEST_STORE_NAME}.`],
  smallTargets: [],
};

test("says where one of us is shopping, in the open Groceries card and on the card, with a store name of 40 characters, inside both, over none of their words and with none of them moved, with a We're home of 64 px whose focus ring is in the banner's text color, nothing that scrolls or spills and no axe violation", async ({
  page,
  request,
}) => {
  await pushItems(request, TEN_ITEMS);
  const storeId = await pushStore(request, LONGEST_STORE_NAME);
  const card = await openWallOnChristmasEve(page);
  await expect(card.getByText('and 1 more')).toBeVisible();
  const onTheCard = await readTexts(card);
  const dialog = await openGroceries(page);
  await expect(row(dialog, 'Item 10')).toBeVisible();
  await expect(storeField(dialog)).toBeVisible();
  const inTheOpenCard = await readTexts(dialog);

  await startShopping(request, storeId);

  await waitForBanner(dialog);
  expect(await reportBanner(dialog)).toEqual(WELL_PLACED);
  expect(await readTexts(dialog)).toEqual(inTheOpenCard);
  expect({
    page: await readOverflow(page),
    spill: await readSpill(dialog),
    scan: await scanPage(page),
  }).toEqual({ page: { x: 0, y: 0 }, spill: 0, scan: CLEAN_SCAN });

  await dialog.getByRole('button', { name: 'Close' }).tap();

  await expect(card.getByRole('button', { name: 'Groceries' })).toBeFocused();
  await waitForBanner(card);
  expect(await reportBanner(card)).toEqual(WELL_PLACED);
  expect(await readTexts(card)).toEqual(onTheCard);
  expect(await readCorner(card)).toEqual({
    fromTheTop: FROM_THE_EDGE_PX,
    fromTheRight: FROM_THE_EDGE_PX,
    isTooWide: false,
  });
  const banner = findBanner(card);
  const textColor = await banner.evaluate(
    (element) => getComputedStyle(element).color,
  );
  await page.keyboard.press('Tab');
  await expect(wereHome(banner)).toBeFocused();
  await expect(wereHome(banner)).toHaveCSS('outline-style', 'solid');
  await expect(wereHome(banner)).toHaveCSS('outline-color', textColor);
  await uncoverCards(page);
  expect({
    page: await readOverflow(page),
    scan: await scanPage(page),
  }).toEqual({ page: { x: 0, y: 0 }, scan: CLEAN_SCAN });
});

test("ends the session with a tap on We're home, and opens nothing with a second one at the same place 450 ms after it, where a third opens the card once the banner has gone", async ({
  page,
  request,
}) => {
  const storeId = await pushStore(request, 'Corner Market');
  await page.goto('/wall');
  await waitForBothPulls(page);
  await startShopping(request, storeId);
  const card = findCard(page);
  // Until the first tap, the card has a banner that a screen reader finds.
  const withoutBanner = card.filter({ hasNot: findBanner(page) });

  const place = await tapTwice(
    wereHome(findBanner(card)),
    QUICK_TAPS_APART_MS,
    withoutBanner,
  );

  await expect.poll(() => readTargetAt(page, place)).toBe('');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.touchscreen.tap(place.x, place.y);
  await expect(page.getByRole('dialog', { name: 'Groceries' })).toBeVisible();
});

test('shows the Groceries card with its banner, in the christmas theme, as its screenshot does', async ({
  page,
  request,
}) => {
  await pushItems(request, [
    { name: 'Kale', category: 'produce' },
    { name: 'Rolls', category: 'bakery', quantity: 2 },
    { name: 'Milk' },
  ]);
  const storeId = await pushStore(request, 'Corner Market');
  await startShopping(request, storeId);

  const card = await openWallOnChristmasEve(page);

  await waitForBanner(card);
  await expect(findBanner(card)).toHaveText(
    `Shopping at Corner Market.${CALL_FIRST}${WERE_HOME}`,
  );
  await expect(card.getByRole('listitem')).toHaveText([
    'Kale',
    'Rolls × 2',
    'Milk',
  ]);
  await expect(syncLine(card, SYNCED_JUST_NOW)).toBeVisible();
  await expect(card).toHaveScreenshot('shopping-banner.png');
});

/** The wall's Groceries card. */
function findCard(page: Page): Locator {
  return page.getByRole('region', { name: 'Groceries' });
}

/** The banner on the card or in the open card. */
function findBanner(frame: Page | Locator): Locator {
  return frame.getByRole('region', { name: 'Shopping' });
}

function wereHome(banner: Locator): Locator {
  return banner.getByRole('button', { name: WERE_HOME });
}

/**
 * Opens the wall in the christmas theme and returns its Groceries card, on a
 * clock that stands still, because axe finds the countdown's quote too faint
 * as it fades. That clock is before the session's end, which the server takes
 * from the real one.
 */
async function openWallOnChristmasEve(page: Page): Promise<Locator> {
  const themes = answerWith(findTheme('christmas'));
  await openWithAnswer(page, '/wall', themes, CHRISTMAS_EVE);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'christmas');
  return findCard(page);
}

/** Starts a session at that store, as the phone of whoever is out does. */
async function startShopping(
  request: APIRequestContext,
  storeId: string,
): Promise<void> {
  const started = await request.post(START_PATH, {
    data: { id: v7(), storeId, device: 'other-phone' },
  });
  expect(started.status()).toBe(200);
}

/**
 * Waits until the banner takes a tap, half a second after it came: until then
 * axe looks through it, as a tap goes through it.
 */
async function waitForBanner(frame: Locator): Promise<void> {
  await wereHome(findBanner(frame)).tap({ trial: true });
}

/**
 * How the banner lies in its frame, which is the card or the open card: its
 * height, whether it's inside, which of the frame's texts it lies over, which of
 * its own an ellipsis cuts off, and We're home if it's under 64 px.
 */
async function reportBanner(frame: Locator) {
  const banner = findBanner(frame);
  const box = await readBox(banner);
  const edge = await readBox(frame);
  const texts = await readTexts(frame);
  return {
    height: box.bottom - box.top,
    isInside:
      box.left >= edge.left &&
      box.top >= edge.top &&
      box.right <= edge.right &&
      box.bottom <= edge.bottom,
    liesOver: texts
      .filter(
        (text) =>
          text.left < box.right &&
          text.right > box.left &&
          text.top < box.bottom &&
          text.bottom > box.top,
      )
      .map(({ text }) => text),
    cutOff: await banner
      .getByRole('paragraph')
      .evaluateAll((lines) =>
        lines
          .filter(({ scrollWidth, clientWidth }) => scrollWidth > clientWidth)
          .map(({ textContent }) => textContent),
      ),
    smallTargets: await findSmallTargets(
      { [WERE_HOME]: wereHome(banner) },
      WALL_TARGET_PX,
    ),
  };
}

/** How far the banner is from the card's top right corner, and whether it's wider than three quarters of the card. */
async function readCorner(card: Locator) {
  const box = await readBox(findBanner(card));
  const edge = await readBox(card);
  const width = box.right - box.left;
  return {
    fromTheTop: box.top - edge.top,
    fromTheRight: edge.right - box.right,
    isTooWide: width > MOST_OF_THE_CARD * (edge.right - edge.left),
  };
}

/** The element's box on the screen, in CSS pixels. */
async function readBox(element: Locator) {
  return element.evaluate((drawn) => {
    const { left, top, right, bottom } = drawn.getBoundingClientRect();
    return { left, top, right, bottom };
  });
}

/** Each text on the card or in the open card but the banner's, in the page's order, and where it's drawn. */
async function readTexts(frame: Locator) {
  return frame.evaluate((element) =>
    [...element.querySelectorAll('*')]
      .filter(
        (part) =>
          part.closest('[aria-label="Shopping"]') === null &&
          [...part.childNodes].some(
            ({ nodeType }) => nodeType === Node.TEXT_NODE,
          ),
      )
      .map((part) => {
        const text = document.createRange();
        text.selectNodeContents(part);
        const { left, top, right, bottom } = text.getBoundingClientRect();
        return { text: part.textContent, left, top, right, bottom };
      }),
  );
}
