import {
  AT_THE_LONGEST_QUOTE,
  findCuts,
  findSpills,
  IN_LINE,
  LONGEST_ANSWER,
  LONGEST_QUOTE,
  openForItsHolidays,
  openWithAnswer,
  readColumns,
  STACKED,
} from './countdown.ts';
import { expect, test } from './fixtures.ts';
import { findViolations, readOverflow } from './page-checks.ts';

// The narrowest phone (WEB-10), as tall as such a phone is.
const NARROWEST_PHONE = { width: 360, height: 740 };

// The days count from the device's own date, so the phone is at home, as the
// server is: elsewhere, a holiday that the server still lists can be past.
test.use({ timezoneId: 'America/New_York' });

// The server reads the real clock, so the test takes the holidays from the
// answer that this very page got, whatever the day (TEST-7).
test('counts down to the holidays that the server answers, with a quote', async ({
  page,
}) => {
  const names = await openForItsHolidays(page, '/holidays');

  const view = page.getByRole('main');
  await expect(view.getByRole('listitem')).toContainText(names);
  await expect(view.getByRole('figure')).toBeVisible();
});

test('shows the longest names and the longest quote whole on a page 360 px wide, which never scrolls sideways, with no axe violation', async ({
  page,
}) => {
  await page.setViewportSize(NARROWEST_PHONE);
  await openWithAnswer(page, '/holidays', LONGEST_ANSWER, AT_THE_LONGEST_QUOTE);
  const view = page.getByRole('main');
  await expect(view.locator('blockquote')).toHaveText(LONGEST_QUOTE.text);

  expect({
    sideways: (await readOverflow(page)).x,
    spills: await findSpills(view),
    cuts: await findCuts(view),
    violations: await findViolations(page),
    columns: await readColumns(view),
  }).toEqual({
    sideways: 0,
    spills: [],
    cuts: [],
    violations: [],
    columns: [STACKED, IN_LINE, IN_LINE],
  });
});
