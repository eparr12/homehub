import type { Locator, Page } from '@playwright/test';
import { HEALTH_PATH, type HealthResponse } from '../../src/shared/health.ts';
import { openCountdown, openWithAnswer } from './countdown.ts';
import { expect, test } from './fixtures.ts';
import { SYNCED_JUST_NOW } from './grocery-list.ts';
import { CLEAN_SCAN, scanPage } from './page-checks.ts';
import {
  answerWith,
  CHRISTMAS_EVE,
  findTheme,
  FIRST_DAYS_LEFT,
  type Theme,
  THEMES,
} from './themes.ts';
import { answerWeather, SNOW_ON_CHRISTMAS_EVE } from './weather.ts';

// A made-up commit, and a photo check a minute before CHRISTMAS_EVE, so that the
// status line says the same whatever is tested, and nothing on it follows the
// server's clock.
const HEALTHY: HealthResponse = {
  status: 'ok',
  database: 'ok',
  version: '0123456789abcdef0123456789abcdef01234567',
  photoScan: { finishedAt: '2026-12-24T16:59:00.000Z', failedFiles: 0 },
};
// What the clock and the weather have on the Weather card, each on a line of its
// own.
const TIME = '12:00 PM';
const LIGHT = 'Golden hour 4 PM · sunset 4:45 PM';
// The titles that the wall shows. Each card's button lies over its title.
const SHOWN_TITLES = ['Countdown', 'Groceries'];
// Only a screen reader finds these.
const UNSEEN_TITLES = /^(Photos|Weather)$/;
const STOPPED = 'This card stopped working.';

// The days count from the device's own date, so the wall is at home.
test.use({ timezoneId: 'America/New_York' });

for (const theme of THEMES) {
  test(`shows the wall in the ${theme.key} theme as its screenshot does, with no axe violation and no text that axe can't judge`, async ({
    page,
  }) => {
    await openWall(page, theme);

    await expect(firstDaysLeft(card(page, 'Countdown'))).toHaveCSS(
      'color',
      theme.accent,
    );
    await expect(card(page, 'Weather')).toContainText(LIGHT);
    await expect(page).toHaveScreenshot(['themes', `${theme.key}.png`]);
    await uncoverCards(page);
    expect(await scanPage(page)).toEqual(CLEAN_SCAN);
  });
}

test("gives the accent to every title that a card shows, to the time, and to the open Countdown card's title and its first holiday's days", async ({
  page,
}) => {
  // A dark theme, whose accent is nowhere near its text.
  const { accent } = await openWall(page, findTheme('stpatricks'));
  const titles = page
    .getByRole('main')
    .getByRole('heading', { level: 2 })
    .filter({ hasNotText: UNSEEN_TITLES });
  const time = card(page, 'Weather').getByText(TIME, { exact: true });

  await expect(titles).toHaveText(SHOWN_TITLES);
  for (const text of [...(await titles.all()), time]) {
    await expect(text).toHaveCSS('color', accent);
  }
  const dialog = await openCountdown(page);

  await expect(dialog.getByRole('heading')).toHaveCSS('color', accent);
  await expect(firstDaysLeft(dialog)).toHaveCSS('color', accent);
});

test('gives the accent to the title of a card that stopped working', async ({
  page,
  expectProblem,
}) => {
  // React logs what the card threw.
  expectProblem(/^console error.*: on purpose/);
  // The Weather card writes a date this way too, and stops as well. The others
  // go on.
  await page.addInitScript(() => {
    Date.prototype.toLocaleDateString = () => {
      throw new Error('on purpose');
    };
  });

  const { accent } = await openWall(page, findTheme('stpatricks'));

  const stopped = card(page, 'Countdown');
  await expect(stopped.getByText(STOPPED)).toBeVisible();
  await expect(stopped.getByRole('heading')).toHaveCSS('color', accent);
});

test('shows the open Countdown card as its screenshot does', async ({
  page,
}) => {
  await openWall(page, findTheme('christmas'));

  const dialog = await openCountdown(page);

  await expect(firstDaysLeft(dialog)).toBeVisible();
  await expect(page).toHaveScreenshot('open-countdown.png');
});

// Why the themes' tests above can trust a clean scan: it names a text that axe
// can't judge, and it reports one that's too faint.
test("names the texts that a card's button covers, in the christmas theme, as ones that axe can't judge", async ({
  page,
}) => {
  await openWall(page, findTheme('christmas'));
  await expect(firstDaysLeft(card(page, 'Countdown'))).toBeVisible();

  const { unjudged } = await scanPage(page);

  const unjudgedHtml = unjudged.map(({ html }) => html);
  for (const text of [...SHOWN_TITLES, FIRST_DAYS_LEFT]) {
    expect(unjudgedHtml).toContainEqual(expect.stringContaining(`>${text}<`));
  }
});

test("reports a text that's too faint, in the christmas theme, as a violation", async ({
  page,
}) => {
  await openWall(page, findTheme('christmas'));
  // Through the element's style, which the Content Security Policy allows.
  await page.locator('html').evaluate((html) => {
    html.style.setProperty('--text-muted', 'var(--border)');
  });

  const { violations } = await scanPage(page);

  expect(violations.map(({ id }) => id)).toEqual(['color-contrast']);
});

/**
 * Opens the wall in the theme on Christmas Eve, with snow on its way, and waits
 * until it wears it and shows what it goes on showing, all but the countdown and
 * the weather, which each test that needs them waits for itself. Returns the
 * theme.
 */
async function openWall(page: Page, theme: Theme): Promise<Theme> {
  await page.route(
    (url) => url.pathname === HEALTH_PATH,
    (route) => route.fulfill({ json: HEALTHY }),
  );
  await answerWeather(page, SNOW_ON_CHRISTMAS_EVE);
  await openWithAnswer(page, '/wall', answerWith(theme), CHRISTMAS_EVE);
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme.key);
  await expect(card(page, 'Photos').getByRole('status')).toContainText(
    'No photos yet.',
  );
  await expect(card(page, 'Groceries').getByRole('paragraph')).toHaveText([
    SYNCED_JUST_NOW,
    'Nothing to buy.',
  ]);
  await expect(page.getByRole('region', { name: 'Status' })).toContainText(
    'Version 0123456',
  );
  return theme;
}

function card(page: Page, title: string): Locator {
  return page.getByRole('region', { name: title });
}

/** The first holiday's days left, on the card or on the open card. */
function firstDaysLeft(screen: Locator): Locator {
  return screen.getByText(FIRST_DAYS_LEFT, { exact: true });
}

/**
 * Hides the buttons that cover the cards. They show nothing, but axe takes the
 * texts under them for hidden behind something, and judges none.
 */
async function uncoverCards(page: Page): Promise<void> {
  await page
    .getByRole('main')
    .getByRole('button')
    .evaluateAll((buttons: HTMLElement[]) => {
      for (const button of buttons) button.hidden = true;
    });
}
