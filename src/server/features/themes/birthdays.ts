import type { Birthday } from '../../config.ts';
import type { HolidayRule } from './engine.ts';
import type { Artwork, Quote, ShownTheme } from './rules.ts';

// The key that the screens and the log get, the same for every birthday: one
// palette is enough, and the log never says whose day it is.
const BIRTHDAY_KEY = 'birthday';
// Above every holiday's 100. At one priority the earlier day wins, so a
// holiday would keep its trail days from a birthday, such as the 4th of July's
// on Jul 5.
const BIRTHDAY_PRIORITY = 200;
const BIRTHDAY_ARTWORK: Artwork = { type: 'emoji', emoji: '🎂' };
const BIRTHDAY_QUOTES: readonly Quote[] = [
  {
    text: "The world is so full of a number of things, I'm sure we should all be as happy as kings.",
    author: 'Robert Louis Stevenson',
  },
  {
    text: 'Grow old along with me! The best is yet to be.',
    author: 'Robert Browning',
  },
  {
    text: "And only one for birthday presents, you know. There's glory for you!",
    author: 'Lewis Carroll',
  },
];

/** A birthday's rule, which carries what the screens show of it. */
interface BirthdayRule extends HolidayRule {
  readonly shown: ShownTheme;
}

/**
 * Makes each birthday a holiday of one day for the engine. No two rules may
 * share a key, so each one's own is its place in the list.
 */
export function createBirthdayRules(
  birthdays: readonly Birthday[],
): readonly BirthdayRule[] {
  return birthdays.map(({ name, month, day }, index) => ({
    key: `${BIRTHDAY_KEY}-${String(index + 1)}`,
    kind: 'holiday',
    date: { type: 'fixed', month, day },
    leadDays: 0,
    trailDays: 0,
    priority: BIRTHDAY_PRIORITY,
    shown: {
      key: BIRTHDAY_KEY,
      name: `${name}'s birthday`,
      artwork: BIRTHDAY_ARTWORK,
      quotes: BIRTHDAY_QUOTES,
    },
  }));
}
