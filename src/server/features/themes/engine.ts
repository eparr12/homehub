/** How many holidays an answer lists at most. */
export const UPCOMING_HOLIDAYS = 3;

/**
 * A day that comes once a year. The engine trusts the numbers, so whoever
 * reads a rule from outside checks them first (TS-5): Temporal takes month 13
 * for December without a word.
 */
export type YearlyDate =
  // In a year without a Feb 29, a rule for that day falls on Feb 28.
  | { readonly type: 'fixed'; readonly month: number; readonly day: number }
  // The weekday is Temporal's dayOfWeek, 1 for Monday to 7 for Sunday, not
  // Date's getDay(). n is 1 to 4, which every month has.
  | {
      readonly type: 'nthWeekday';
      readonly month: number;
      readonly weekday: number;
      readonly n: number;
    }
  // The last of a weekday in its month, which is its fourth or its fifth. The
  // weekday is Temporal's dayOfWeek here too.
  | {
      readonly type: 'lastWeekday';
      readonly month: number;
      readonly weekday: number;
    }
  // Easter Sunday, the Western one.
  | { readonly type: 'easter' };

/** A season, which starts on its day and lasts until the next one starts. */
export interface SeasonRule {
  readonly key: string;
  readonly kind: 'season';
  readonly date: YearlyDate;
  readonly priority: number;
}

/**
 * A holiday, whose theme can show from leadDays before its day to trailDays
 * after it, both ends included.
 */
export interface HolidayRule {
  readonly key: string;
  readonly kind: 'holiday';
  readonly date: YearlyDate;
  readonly leadDays: number;
  readonly trailDays: number;
  readonly priority: number;
}

/**
 * A rule of the theme engine's table, in docs/project-overview.md under
 * Holiday and seasonal theme engine. No two rules share a key.
 */
export type ThemeRule = SeasonRule | HolidayRule;

// A rule with its day in one year.
interface DatedRule<Rule extends ThemeRule = ThemeRule> {
  readonly rule: Rule;
  readonly date: Temporal.PlainDate;
}

/** A holiday with its next day, today's included. */
export type UpcomingHoliday<Rule extends ThemeRule = ThemeRule> = DatedRule<
  Rule & HolidayRule
>;

/**
 * What resolveTheme answers. Its rules are the objects that came in, so a
 * caller can compare them with ===, and finds on each whatever it carries
 * beside what the engine reads, such as what the screens show of it.
 */
export interface ThemeAnswer<Rule extends ThemeRule = ThemeRule> {
  /**
   * The rule whose theme shows, or undefined when none does, which takes a
   * list with no season.
   */
  readonly theme: Rule | undefined;
  /**
   * The next holidays, the soonest first, each once and whether or not its
   * theme shows.
   */
  readonly upcoming: readonly UpcomingHoliday<Rule>[];
  /** When to ask again: the start of the next local day. */
  readonly nextChangeAt: Temporal.Instant;
}

// Which kind wins between a holiday and a season of one priority.
const KIND_ORDER = { holiday: 0, season: 1 } as const;

/**
 * Answers which theme shows at an instant, which holidays come next and when
 * to ask again.
 *
 * Pure: it reads no clock (TS-8), and neither changes the list of rules nor
 * lets the list's order change the answer. Every comparison is between dates
 * in the time zone given, never UTC's, which would end Halloween at 8 PM in
 * New York.
 */
export function resolveTheme<Rule extends ThemeRule>(
  rules: readonly Rule[],
  instant: Temporal.Instant,
  timeZone: string,
): ThemeAnswer<Rule> {
  const today = instant.toZonedDateTimeISO(timeZone).toPlainDate();
  return {
    theme: listRulesOn(rules, today).toSorted(byPrecedence)[0]?.rule,
    upcoming: listUpcoming(rules.filter(isHoliday), today),
    // Also when tomorrow's theme is today's, because what's upcoming can
    // change at midnight too. From the date, not 24 hours on: a day has 23 or
    // 25 hours when the clocks change.
    nextChangeAt: today.add({ days: 1 }).toZonedDateTime(timeZone).toInstant(),
  };
}

/**
 * Lists the rules whose dates hold a day, each with its own day, in no
 * particular order: the season that the day is in and every holiday whose
 * window holds it, whichever of them would win.
 */
export function listRulesOn<Rule extends ThemeRule>(
  rules: readonly Rule[],
  day: Temporal.PlainDate,
): readonly DatedRule<Rule>[] {
  const holidays = rules
    .filter(isHoliday)
    .flatMap((rule) => datesAround(rule, day.year))
    .filter((holiday) => windowHolds(holiday, day));
  const season = findSeason(rules.filter(isSeason), day);
  return season === undefined ? holidays : [...holidays, season];
}

function isHoliday<Rule extends ThemeRule>(
  rule: Rule,
): rule is Rule & HolidayRule {
  return rule.kind === 'holiday';
}

function isSeason<Rule extends ThemeRule>(
  rule: Rule,
): rule is Rule & SeasonRule {
  return rule.kind === 'season';
}

/** Whether a holiday's window holds a day, both ends included. */
function windowHolds(
  { rule, date }: DatedRule<HolidayRule>,
  day: Temporal.PlainDate,
): boolean {
  const firstDay = date.subtract({ days: rule.leadDays });
  const lastDay = date.add({ days: rule.trailDays });
  return (
    Temporal.PlainDate.compare(firstDay, day) <= 0 &&
    Temporal.PlainDate.compare(day, lastDay) <= 0
  );
}

/** The season that a day is in: the last one to have started, by that day. */
function findSeason<Season extends SeasonRule>(
  seasons: readonly Season[],
  day: Temporal.PlainDate,
): DatedRule<Season> | undefined {
  return seasons
    .flatMap((rule) => datesAround(rule, day.year))
    .filter(({ date }) => Temporal.PlainDate.compare(date, day) <= 0)
    .toSorted(
      (a, b) =>
        Temporal.PlainDate.compare(b.date, a.date) ||
        byPriority(a.rule, b.rule),
    )[0];
}

/** The next UPCOMING_HOLIDAYS holidays, the soonest first. */
function listUpcoming<Holiday extends HolidayRule>(
  holidays: readonly Holiday[],
  today: Temporal.PlainDate,
): DatedRule<Holiday>[] {
  return holidays
    .flatMap((rule) =>
      // Its days come in order, so the first one left is its next.
      datesAround(rule, today.year)
        .filter(({ date }) => Temporal.PlainDate.compare(date, today) >= 0)
        .slice(0, 1),
    )
    .toSorted(
      (a, b) =>
        Temporal.PlainDate.compare(a.date, b.date) ||
        byPriority(a.rule, b.rule),
    )
    .slice(0, UPCOMING_HOLIDAYS);
}

// The order in which rules win: the higher priority, then a holiday over a
// season, then the earlier day, so that a holiday keeps its trail days once
// the next one's lead days have begun, then the key.
function byPrecedence(a: DatedRule, b: DatedRule): number {
  return (
    b.rule.priority - a.rule.priority ||
    KIND_ORDER[a.rule.kind] - KIND_ORDER[b.rule.kind] ||
    Temporal.PlainDate.compare(a.date, b.date) ||
    byKey(a.rule, b.rule)
  );
}

// The order of rules that share a day: the higher priority, then the key.
function byPriority(a: ThemeRule, b: ThemeRule): number {
  return b.priority - a.priority || byKey(a, b);
}

// By code unit, as < compares strings, never by localeCompare, whose order
// follows the locale. No two rules share a key, so there's no tie to answer.
function byKey(a: ThemeRule, b: ThemeRule): number {
  return a.key < b.key ? -1 : 1;
}

/**
 * A rule with its day in the year before, in the year and in the year after,
 * in that order. A holiday's window can reach over New Year's from either
 * side, and a season that started last year can still be the current one.
 */
function datesAround<Rule extends ThemeRule>(
  rule: Rule,
  year: number,
): DatedRule<Rule>[] {
  return [year - 1, year, year + 1].map((yearOfDate) => ({
    rule,
    date: dateIn(yearOfDate, rule.date),
  }));
}

// No default branch: with the explicit return type, a type of date that has
// no case fails the typecheck (TS2366).
function dateIn(year: number, yearly: YearlyDate): Temporal.PlainDate {
  switch (yearly.type) {
    case 'fixed': {
      const { month, day } = yearly;
      // Temporal takes a day past the month's end for its last.
      return Temporal.PlainDate.from({ year, month, day });
    }
    case 'nthWeekday': {
      const { month, weekday, n } = yearly;
      const first = Temporal.PlainDate.from({ year, month, day: 1 });
      const daysToWeekday =
        (weekday - first.dayOfWeek + first.daysInWeek) % first.daysInWeek;
      return first.add({ weeks: n - 1, days: daysToWeekday });
    }
    case 'lastWeekday': {
      const { month, weekday } = yearly;
      const first = Temporal.PlainDate.from({ year, month, day: 1 });
      const last = first.with({ day: first.daysInMonth });
      const daysSinceWeekday =
        (last.dayOfWeek - weekday + last.daysInWeek) % last.daysInWeek;
      return last.subtract({ days: daysSinceWeekday });
    }
    case 'easter':
      return easterSunday(year);
  }
}

/**
 * Easter Sunday by the anonymous Gregorian algorithm. Its letters and numbers
 * are the published ones, so that each line can be checked against it:
 * https://en.wikipedia.org/wiki/Date_of_Easter
 */
function easterSunday(year: number): Temporal.PlainDate {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = Math.floor((h + l - 7 * m + 114) / 31);
  const o = (h + l - 7 * m + 114) % 31;
  return Temporal.PlainDate.from({ year, month: n, day: o + 1 });
}
