import type { Locator, Page } from '@playwright/test';
import { z } from 'zod';
import { expect } from './fixtures.ts';

// What the countdown's specs and the themes' share: the answers that they open
// a page with, the open card, and what they read of the countdown on either.

const THEME_PATH = '/api/themes/current';
// What the specs read of the server's own answer: its holidays' names.
const themeAnswerSchema = z.object({
  upcoming: z.array(z.object({ name: z.string() })).nonempty(),
});

/** A quote of one line on every screen. */
export const SHORT_QUOTE = {
  text: 'God bless us every one!',
  author: 'Charles Dickens',
};

/** A made-up quote of 280 characters, by an author of 80. */
export const LONGEST_QUOTE = {
  text: 'The year turns, the lights go up along the street, and somebody always asks how many days are left. '
    .repeat(3)
    .slice(0, 280),
  author:
    'Wilhelmina Theodora Maximiliana of the Upper Valley, in a letter to her brothers',
};

/**
 * An answer whose texts are the longest that the server's rules.ts allows: the
 * quote above, and names of 40 characters, in one word and in several. Every
 * day is a Wednesday, the longest weekday, and on the clock of the instants
 * below the first is Tomorrow, wider than any number of days. The short quote
 * and the longest take turns.
 */
export const LONGEST_ANSWER = {
  theme: { key: 'christmas', quotes: [SHORT_QUOTE, LONGEST_QUOTE] },
  upcoming: [
    longestHoliday('Grandmothersandgrandfathersweddingsunday', '2026-12-30'),
    longestHoliday('The Second Sunday After the First Monday', '2027-11-24'),
    longestHoliday('Midwintercandlelightandlanternsfestivals', '2027-12-22'),
  ],
  nextChangeAt: '2026-12-30T05:00:00.000Z',
};

/** A holiday whose emoji is beside the rest, as readColumns gives it. */
export const STACKED = 'emoji | name days date';

/** A holiday whose days are at the line's end, as readColumns gives it. */
export const IN_LINE = 'emoji | name date | days';

// What a holiday's element holds, in order.
const HOLIDAY_PARTS = ['emoji', 'name', 'days', 'date'];

/** Half a second before the short quote's turn is over, as the longest quote's begins at the instant below. */
export const BEFORE_THE_LONGEST_QUOTE = '2026-12-29T12:00:59.500-05:00';

/** The start of the longest quote's turn, a whole minute, as openWithAnswer asks for. */
export const AT_THE_LONGEST_QUOTE = '2026-12-29T12:01:00.000-05:00';

/** Opens the path, and returns the names of the holidays that the server answers that very page. */
export async function openForItsHolidays(
  page: Page,
  path: string,
): Promise<string[]> {
  const answered = page.waitForResponse(
    (response) => new URL(response.url()).pathname === THEME_PATH,
  );
  await page.goto(path);
  const answer: unknown = await (await answered).json();
  return themeAnswerSchema.parse(answer).upcoming.map(({ name }) => name);
}

/**
 * Opens the path with this answer in place of the server's, on a clock that
 * stands still at that instant, so that the days left and the quote stay as
 * they are, whatever the day of the run and however long the test takes. A
 * quote would otherwise fade for 1.6 s of every 20, while axe finds it too
 * faint.
 *
 * Give it a whole minute, unless the test wants a turn to end: the timers run
 * on, so the countdown's wait for the next turn, measured on the clock that
 * stands still, comes round again and again, and 1 ms before a turn's end it
 * would come round every millisecond.
 */
export async function openWithAnswer(
  page: Page,
  path: string,
  answer: object,
  instant: string,
): Promise<void> {
  await page.clock.setFixedTime(instant);
  await page.route(
    (url) => url.pathname === THEME_PATH,
    (route) => route.fulfill({ json: answer }),
  );
  await page.goto(path);
}

/**
 * Taps the Countdown card and waits until its dialog covers the screen, as
 * wall.spec.ts does: until then it's scaled down from 0.96 (WEB-8), and so is
 * everything in it.
 */
export async function openCountdown(page: Page): Promise<Locator> {
  const dialog = page.getByRole('dialog', { name: 'Countdown' });
  await page.getByRole('button', { name: 'Countdown' }).tap();
  await expect
    .poll(() => dialog.boundingBox())
    .toEqual({ x: 0, y: 0, ...page.viewportSize() });
  return dialog;
}

/**
 * What runs out of the box: each text in it that's wider than its own element,
 * unless an ellipsis ends it, and whatever reaches below the box, a holiday in
 * it or the quote's box, each with how far in CSS pixels. Empty when all of it
 * is inside.
 *
 * Down, it compares the elements' boxes and not scrollHeight, which counts a
 * font's own height too: Windows' emoji font is taller than the line it's in,
 * and would reach 2 px below a later holiday on the card, where nothing shows.
 */
export async function findSpills(box: Locator): Promise<string[]> {
  return box.evaluate((element) => {
    const describe = (part: Element) =>
      part === element
        ? 'the box'
        : `${part.tagName.toLowerCase()} "${part.textContent}"`;
    const wide = [element, ...element.querySelectorAll('*')].flatMap((part) => {
      const right = part.scrollWidth - part.clientWidth;
      const isMeantToBeCut = getComputedStyle(part).textOverflow === 'ellipsis';
      if (right <= 0 || isMeantToBeCut) return [];
      return [`${describe(part)}: ${String(right)} right`];
    });
    const boxes = [
      element,
      ...element.querySelectorAll('li'),
      ...element.querySelectorAll(':has(> figure)'),
    ];
    const tall = boxes.flatMap((part) => {
      const lowest = Math.max(
        ...[...part.querySelectorAll('*')].map(
          (inside) => inside.getBoundingClientRect().bottom,
        ),
      );
      // Rounded, because a centered line can end between two pixels.
      const down = Math.round(lowest - part.getBoundingClientRect().bottom);
      return down > 0 ? [`${describe(part)}: ${String(down)} down`] : [];
    });
    return [...wide, ...tall];
  });
}

/**
 * The texts in the box that can be cut: those whose overflow isn't visible, as
 * truncate and a line clamp make it. The wall's card alone cuts, on purpose.
 * findSpills misses a cut: it takes an ellipsis for meant, and a clamped text
 * is only as tall as the lines it shows.
 */
export async function findCuts(box: Locator): Promise<string[]> {
  return box
    .locator('li > p, blockquote, figcaption')
    .evaluateAll((texts) =>
      texts
        .filter((text) => getComputedStyle(text).overflow !== 'visible')
        .map((text) => `${text.tagName.toLowerCase()} "${text.textContent}"`),
    );
}

/** What each holiday in the box has in its columns, from the left, in the list's order. */
export async function readColumns(box: Locator): Promise<string[]> {
  return box.locator('li').evaluateAll(
    (holidays, parts) =>
      holidays.map((holiday) => {
        const lefts = [...holiday.children].map((part) =>
          Math.round(part.getBoundingClientRect().left),
        );
        return [...new Set(lefts)]
          .toSorted((a, b) => a - b)
          .map((left) => parts.filter((_, n) => lefts[n] === left).join(' '))
          .join(' | ');
      }),
    HOLIDAY_PARTS,
  );
}

function longestHoliday(name: string, date: string) {
  return {
    key: 'longest',
    name,
    date,
    artwork: { type: 'emoji', emoji: '🎄' },
    quotes: [],
  };
}
