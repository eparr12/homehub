import type { Locator, Page } from '@playwright/test';
import {
  AT_THE_LONGEST_QUOTE,
  BEFORE_THE_LONGEST_QUOTE,
  findCuts,
  findSpills,
  IN_LINE,
  LONGEST_ANSWER,
  LONGEST_QUOTE,
  openForItsHolidays,
  openWithAnswer,
  readColumns,
  SHORT_QUOTE,
  STACKED,
} from './countdown.ts';
import { expect, test } from './fixtures.ts';
import { findViolations, readOverflow } from './page-checks.ts';

// The days count from the device's own date, so the wall is at home, as the
// server is: elsewhere, a holiday that the server still lists can be past.
test.use({ timezoneId: 'America/New_York' });

// The server reads the real clock, so the test takes the holidays from the
// answer that this very page got, whatever the day (TEST-7).
test('counts down to the holidays that the server answers, with a quote, on the card and on the open card', async ({
  page,
}) => {
  const names = await openForItsHolidays(page, '/wall');
  await expect(card(page).getByRole('listitem')).toContainText(names);
  await expect(card(page).getByRole('figure')).toBeVisible();

  const dialog = await openCountdown(page);

  await expect(dialog.getByRole('listitem')).toContainText(names);
  await expect(dialog.getByRole('figure')).toBeVisible();
});

test('keeps the longest names and the longest quote inside the card, with no axe violation', async ({
  page,
}) => {
  await openWithAnswer(page, '/wall', LONGEST_ANSWER, AT_THE_LONGEST_QUOTE);
  await expect(quote(card(page))).toHaveText(LONGEST_QUOTE.text);

  expect({
    page: await readOverflow(page),
    spills: await findSpills(card(page)),
    violations: await findViolations(page),
    columns: await readColumns(card(page)),
  }).toEqual({
    page: { x: 0, y: 0 },
    spills: [],
    violations: [],
    columns: [STACKED, IN_LINE, IN_LINE],
  });
});

test('shows the longest names and the longest quote whole on the open card, the next holiday beside the two later ones, with no axe violation', async ({
  page,
}) => {
  await openWithAnswer(page, '/wall', LONGEST_ANSWER, AT_THE_LONGEST_QUOTE);
  const dialog = await openCountdown(page);
  await expect(quote(dialog)).toHaveText(LONGEST_QUOTE.text);

  const [next, second, third] = await readPlaces(dialog);
  expect({
    page: await readOverflow(page),
    spills: await findSpills(dialog),
    cuts: await findCuts(dialog),
    violations: await findViolations(page),
    columns: await readColumns(dialog),
    isNextBesideTheOthers:
      next !== undefined &&
      second !== undefined &&
      next.x + next.width < second.x &&
      next.y === second.y,
    areTheOthersInAColumn: second?.x === third?.x,
  }).toEqual({
    page: { x: 0, y: 0 },
    spills: [],
    cuts: [],
    violations: [],
    columns: [STACKED, STACKED, STACKED],
    isNextBesideTheOthers: true,
    areTheOthersInAColumn: true,
  });
});

test('moves no holiday when a longer quote takes its turn, on the card or on the open card', async ({
  page,
}) => {
  await openWithAnswer(page, '/wall', LONGEST_ANSWER, BEFORE_THE_LONGEST_QUOTE);
  const dialog = await openCountdown(page);
  for (const screen of [card(page), dialog]) {
    await expect(quote(screen)).toHaveText(SHORT_QUOTE.text);
  }
  const before = [await readPlaces(card(page)), await readPlaces(dialog)];

  await page.clock.setFixedTime(AT_THE_LONGEST_QUOTE);

  for (const screen of [card(page), dialog]) {
    await expect(quote(screen)).toHaveText(LONGEST_QUOTE.text);
  }
  expect([await readPlaces(card(page)), await readPlaces(dialog)]).toEqual(
    before,
  );
});

/** The Countdown card on the grid, which the open card covers without taking it away. */
function card(page: Page): Locator {
  return page
    .getByRole('main', { includeHidden: true })
    .getByRole('region', { name: 'Countdown', includeHidden: true });
}

/** The quote alone, without its author. */
function quote(screen: Locator): Locator {
  return screen.locator('blockquote');
}

/**
 * Taps the Countdown card and waits until its dialog covers the screen, as
 * wall.spec.ts does: until then it's scaled down from 0.96 (WEB-8), and so is
 * everything in it.
 */
async function openCountdown(page: Page): Promise<Locator> {
  const dialog = page.getByRole('dialog', { name: 'Countdown' });
  await page.getByRole('button', { name: 'Countdown' }).tap();
  await expect
    .poll(() => dialog.boundingBox())
    .toEqual({ x: 0, y: 0, ...page.viewportSize() });
  return dialog;
}

/** Where each holiday is drawn, in the list's order. */
async function readPlaces(screen: Locator) {
  return screen.locator('li').evaluateAll((holidays) =>
    holidays.map((holiday) => {
      const { x, y, width, height } = holiday.getBoundingClientRect();
      return { x, y, width, height };
    }),
  );
}
