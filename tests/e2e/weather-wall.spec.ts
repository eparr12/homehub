import type { Locator, Page } from '@playwright/test';
import { findSpills, openWithAnswer } from './countdown.ts';
import { expect, test } from './fixtures.ts';
import {
  CLEAN_SCAN,
  findSmallTargets,
  findViolations,
  openCard,
  readOverflow,
  readSpill,
  scanPage,
  uncoverCards,
} from './page-checks.ts';
import { answerWith, findTheme } from './themes.ts';
import {
  answerWeather,
  AT_THE_LONGEST_WEATHER,
  LONGEST_WEATHER,
} from './weather.ts';

// A card's border and its padding, which no text runs into. A number of its own
// and not read from the card, because a card that lost its padding would then
// have nothing to run into.
const ROOM_PX = 33;
// Everything the card can say, in order. The title is for screen readers alone.
const LONGEST_TEXTS = [
  'Weather',
  '10:44 PM',
  'Wednesday, Dec 23',
  '🌨️',
  '-12°',
  'Low -12° · Tomorrow -18°',
  'Severe Thunderstorm Warning until 10:45 PM Thu',
  '+3',
  'Rain and snow for the next day · 100%',
  'Sunrise 10:49 AM · golden until 11:37 AM',
  'Last updated 5:44 PM',
];
// What a browser's own bars can leave of the wall's 1080 px, which is too low
// for the longest card.
const LOW_WINDOW = { width: 1920, height: 1003 };
const STATUS_LINE_PX = 48;
// The wall's touch target (WEB-7).
const WALL_TARGET_PX = 64;

// The card's time and moments are the device's own, so the wall is at home.
test.use({ timezoneId: 'America/New_York' });

test('keeps every line of the Weather card whole and clear of its edge, with all of them there at their longest, on a page that never scrolls and has no axe violation', async ({
  page,
}) => {
  const card = await openLongestCard(page);

  const texts = await measureTexts(card);
  await uncoverCards(page);

  expect({
    texts: texts.map(({ text }) => text),
    tooFar: texts.filter(
      ({ right, bottom }) => Math.min(right, bottom) < ROOM_PX,
    ),
    page: await readOverflow(page),
    violations: await findViolations(page),
  }).toEqual({
    texts: LONGEST_TEXTS,
    tooFar: [],
    page: { x: 0, y: 0 },
    violations: [],
  });
});

test("keeps the status line at the bottom of a window that's too low for the longest Weather card, whose lines all stay on it", async ({
  page,
}) => {
  await page.setViewportSize(LOW_WINDOW);
  const card = await openLongestCard(page);

  const line = await page.getByRole('region', { name: 'Status' }).boundingBox();
  const texts = await measureTexts(card);

  expect({
    line: { top: line?.y, height: line?.height },
    offTheCard: texts.filter(({ bottom }) => bottom < 0),
  }).toEqual({
    line: { top: LOW_WINDOW.height - STATUS_LINE_PX, height: STATUS_LINE_PX },
    offTheCard: [],
  });
});

test('opens with a tap on two warnings, 24 hours, 7 days and how old they are, each text at its longest, with nothing that scrolls, runs over or is out of line, no axe violation, and Close alone to tap', async ({
  page,
}) => {
  await openLongestCard(page);

  const dialog = await openCard(page, 'Weather');

  const warnings = dialog.getByRole('list', { name: 'Warnings' });
  const hours = dialog.getByRole('region', { name: 'Next 24 hours' });
  const week = dialog.getByRole('region', { name: 'Next 7 days' });
  await expect(warnings.getByRole('listitem')).toHaveCount(2);
  await expect(hours.getByRole('listitem')).toHaveCount(24);
  await expect(week.getByRole('listitem')).toHaveCount(7);
  await expect(dialog.getByText('Last updated 5:44 PM')).toBeVisible();
  // The last hours have no picture, and the first day, a night, has no high.
  const temperatures = hours.locator('li > :nth-child(3)');
  const lows = week.locator('li > :last-child');
  expect({
    lines: [
      await countLines(temperatures, 'top'),
      await countLines(lows, 'right'),
    ],
    page: await readOverflow(page),
    card: await readSpill(dialog),
    hours: await findSpills(hours),
    week: await findSpills(week),
    smallTargets: await findSmallTargets(
      { Close: dialog.getByRole('button') },
      WALL_TARGET_PX,
    ),
    scan: await scanPage(page),
  }).toEqual({
    lines: [1, 1],
    page: { x: 0, y: 0 },
    card: 0,
    hours: [],
    week: [],
    smallTargets: [],
    scan: CLEAN_SCAN,
  });
});

/** How many places these parts have that edge at: 1 when they're all in line. */
async function countLines(
  parts: Locator,
  edge: 'top' | 'right',
): Promise<number> {
  const places = await parts.evaluateAll(
    (all, side) => all.map((part) => part.getBoundingClientRect()[side]),
    edge,
  );
  return new Set(places).size;
}

/** Opens the wall with every line of the Weather card there, each at its longest, and returns the card. */
async function openLongestCard(page: Page): Promise<Locator> {
  await answerWeather(page, LONGEST_WEATHER);
  const themes = answerWith(findTheme('christmas'));
  await openWithAnswer(page, '/wall', themes, AT_THE_LONGEST_WEATHER);
  const card = page.getByRole('region', { name: 'Weather' });
  await expect(card.getByText('Last updated')).toBeVisible();
  return card;
}

/**
 * Each text on the card, in the page's order, and how far before the card's
 * edge it ends, to the right and down, in CSS pixels. By the text's own box:
 * its element's ends at the padding even when an ellipsis cuts the text.
 */
async function measureTexts(card: Locator) {
  return card.evaluate((element) => {
    const edge = element.getBoundingClientRect();
    return [...element.querySelectorAll('*')]
      .filter((part) =>
        [...part.childNodes].some(
          ({ nodeType }) => nodeType === Node.TEXT_NODE,
        ),
      )
      .map((part) => {
        const text = document.createRange();
        text.selectNodeContents(part);
        const { right, bottom } = text.getBoundingClientRect();
        return {
          text: part.textContent,
          right: edge.right - right,
          bottom: edge.bottom - bottom,
        };
      });
  });
}
