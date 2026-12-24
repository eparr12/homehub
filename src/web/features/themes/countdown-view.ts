import {
  type Holiday,
  type Quote,
  readHolidays,
  readThemeQuotes,
  type ThemeAnswer,
} from '../../data/theme-answer.ts';

const A_DAY_MS = 86_400_000;

/** A holiday that's still to come, or today. */
export interface CountedHoliday extends Holiday {
  /** The days until it: 0 on its own day. */
  readonly daysLeft: number;
}

/**
 * The days from the device's own date to the holiday's, YYYY-MM-DD: 0 on the
 * day, and below 0 once it's past. It takes both dates at midnight UTC, where
 * every day has 24 hours, so that a day whose clocks change counts as one too.
 */
export function daysUntil(date: string, nowMs: number): number {
  const now = new Date(nowMs);
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  // A date alone reads as midnight UTC.
  return (Date.parse(date) - today) / A_DAY_MS;
}

/**
 * The holidays in a kept answer that are still to come, today's included, the
 * soonest first. A past one is out from the midnight after it, however old the
 * answer is, so a device that can't reach the server never counts past zero.
 */
export function countDown(
  answer: ThemeAnswer,
  nowMs: number,
): CountedHoliday[] {
  return readHolidays(answer)
    .map((holiday) => ({
      ...holiday,
      daysLeft: daysUntil(holiday.date, nowMs),
    }))
    .filter(({ daysLeft }) => daysLeft >= 0);
}

/** How long until a holiday, such as Today, Tomorrow or 9 days. */
export function describeDaysLeft(daysLeft: number): string {
  if (daysLeft === 0) return 'Today';
  if (daysLeft === 1) return 'Tomorrow';
  return `${String(daysLeft)} days`;
}

/** A holiday's date, YYYY-MM-DD, as Friday, Dec 25, in every time zone. */
export function describeDate(date: string): string {
  // Read as midnight UTC and written in UTC, so the device's zone never moves
  // it to the day before.
  return new Date(date).toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

/**
 * The quote whose turn of turnMs it is, from the theme's quotes and then the
 * next holiday's, round and round, or undefined when neither has any. The turn
 * comes from the clock alone, so every screen shows the same quote. While the
 * theme is that holiday's own, its quotes are in the list twice, which gives
 * the same turns as once.
 */
export function pickQuote(
  answer: ThemeAnswer,
  next: Holiday,
  nowMs: number,
  turnMs: number,
): Quote | undefined {
  const quotes = [...readThemeQuotes(answer), ...next.quotes];
  // With no quotes the place is NaN, where no list has anything.
  return quotes[Math.floor(nowMs / turnMs) % quotes.length];
}
