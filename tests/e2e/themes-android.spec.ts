import { openWithAnswer } from './countdown.ts';
import { expect, test } from './fixtures.ts';
import {
  pushItems,
  saveDeviceName,
  SYNCED_JUST_NOW,
  syncLine,
} from './grocery-list.ts';
import { CLEAN_SCAN, scanPage } from './page-checks.ts';
import { TEST_SHORT_NAME } from './test-server.ts';
import {
  answerWith,
  CHRISTMAS_EVE,
  FIRST_DAYS_LEFT,
  THEMES,
} from './themes.ts';

// The phone's side of every theme, on android alone: both our phones are, and
// an axe test of one phone page takes about 14 s in WebKit on Windows.

const TO_BUY = 'Milk';
const BOUGHT = 'Eggs';

// The days count from the device's own date, so the phone is at home.
test.use({ timezoneId: 'America/New_York' });

for (const theme of THEMES) {
  test(`shows the grocery list in the ${theme.key} theme as its screenshot does, its checkboxes light and in the theme's color, with no axe violation and no text that axe can't judge`, async ({
    page,
    request,
  }) => {
    // Before the page opens, so that nothing on it moves. Two to buy, because
    // only two rows of one section have a line between them, and one of them
    // with a quantity and notes, so that everything a row can show is there.
    await pushItems(request, [
      { name: TO_BUY },
      { name: 'Yogurt', quantity: 2, notes: 'Plain' },
      { name: BOUGHT, isBought: true },
    ]);
    await openWithAnswer(page, '/', answerWith(theme), CHRISTMAS_EVE);
    await saveDeviceName(page, `${TEST_SHORT_NAME}-phone`);

    await expect(page.locator('html')).toHaveAttribute('data-theme', theme.key);
    // The line has a live query of its own, which can answer after the list's.
    await expect(syncLine(page, SYNCED_JUST_NOW)).toBeVisible();
    for (const name of [TO_BUY, BOUGHT]) {
      const checkbox = page.getByRole('checkbox', { name, exact: true });
      await expect(checkbox).toBeChecked({ checked: name === BOUGHT });
      await expect(checkbox).toHaveCSS('color-scheme', 'light');
      await expect(checkbox).toHaveCSS('accent-color', theme.accent);
    }
    await expect(page).toHaveScreenshot(['groceries', `${theme.key}.png`]);
    expect(await scanPage(page)).toEqual(CLEAN_SCAN);
  });

  test(`shows the holidays in the ${theme.key} theme as their screenshot does, with no axe violation and no text that axe can't judge`, async ({
    page,
  }) => {
    await openWithAnswer(page, '/holidays', answerWith(theme), CHRISTMAS_EVE);

    await expect(page.locator('html')).toHaveAttribute('data-theme', theme.key);
    await expect(page.getByText(FIRST_DAYS_LEFT, { exact: true })).toHaveCSS(
      'color',
      theme.accent,
    );
    await expect(page).toHaveScreenshot(['holidays', `${theme.key}.png`]);
    expect(await scanPage(page)).toEqual(CLEAN_SCAN);
  });
}
