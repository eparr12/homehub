import { describe, expect, it } from 'vitest';
import {
  type HolidayRule,
  listRulesOn,
  resolveTheme,
  type SeasonRule,
  type ThemeAnswer,
  type ThemeRule,
  UPCOMING_HOLIDAYS,
  type YearlyDate,
} from './engine.ts';

// Every instant written out below is from before 2027, where New York's clock
// changes are history. A later year is asked at noon on a date, which Temporal
// works out, so no change to daylight saving can move what a test expects.
const NEW_YORK = 'America/New_York';

// Nine of the rules in the overview's table, under Holiday and seasonal theme
// engine.
const SPRING: SeasonRule = {
  key: 'spring',
  kind: 'season',
  date: { type: 'fixed', month: 3, day: 20 },
  priority: 10,
};
const SUMMER: SeasonRule = {
  key: 'summer',
  kind: 'season',
  date: { type: 'fixed', month: 6, day: 21 },
  priority: 10,
};
const FALL: SeasonRule = {
  key: 'fall',
  kind: 'season',
  date: { type: 'fixed', month: 9, day: 22 },
  priority: 10,
};
const WINTER: SeasonRule = {
  key: 'winter',
  kind: 'season',
  date: { type: 'fixed', month: 12, day: 21 },
  priority: 10,
};
const HALLOWEEN: HolidayRule = {
  key: 'halloween',
  kind: 'holiday',
  date: { type: 'fixed', month: 10, day: 31 },
  leadDays: 30,
  trailDays: 0,
  priority: 100,
};
const THANKSGIVING: HolidayRule = {
  key: 'thanksgiving',
  kind: 'holiday',
  date: { type: 'nthWeekday', month: 11, weekday: 4, n: 4 },
  leadDays: 6,
  trailDays: 0,
  priority: 100,
};
const CHRISTMAS: HolidayRule = {
  key: 'christmas',
  kind: 'holiday',
  date: { type: 'fixed', month: 12, day: 25 },
  leadDays: 24,
  trailDays: 0,
  priority: 100,
};
const NEW_YEAR: HolidayRule = {
  key: 'newyear',
  kind: 'holiday',
  date: { type: 'fixed', month: 1, day: 1 },
  leadDays: 6,
  trailDays: 0,
  priority: 100,
};
const JULY_4: HolidayRule = {
  key: 'july4',
  kind: 'holiday',
  date: { type: 'fixed', month: 7, day: 4 },
  leadDays: 5,
  trailDays: 1,
  priority: 100,
};
const HOLIDAYS = [HALLOWEEN, THANKSGIVING, CHRISTMAS, NEW_YEAR, JULY_4];
const RULES: readonly ThemeRule[] = [SPRING, SUMMER, FALL, WINTER, ...HOLIDAYS];

const EASTER: HolidayRule = {
  key: 'easter',
  kind: 'holiday',
  date: { type: 'easter' },
  leadDays: 2,
  trailDays: 1,
  priority: 100,
};
// A made-up holiday inside Halloween's October, whose day comes first and whose
// key comes last, so that only its day can put it ahead.
const PARADE: HolidayRule = {
  key: 'parade',
  kind: 'holiday',
  date: { type: 'fixed', month: 10, day: 15 },
  leadDays: 2,
  trailDays: 2,
  priority: 100,
};
// A made-up holiday of one day, in no other holiday's window. The tests below
// give it another key, date or priority.
const PICNIC: HolidayRule = {
  key: 'picnic',
  kind: 'holiday',
  date: { type: 'fixed', month: 8, day: 1 },
  leadDays: 0,
  trailDays: 0,
  priority: 100,
};

// Midnights in New York that change the theme: at 04:00Z in daylight saving
// time, and at 05:00Z in standard time.
const MIDNIGHTS = [
  { midnight: '2026-10-01T04:00:00Z', before: 'fall', after: 'halloween' },
  { midnight: '2026-11-01T04:00:00Z', before: 'halloween', after: 'fall' },
  { midnight: '2026-07-06T04:00:00Z', before: 'july4', after: 'summer' },
  { midnight: '2025-12-26T05:00:00Z', before: 'christmas', after: 'newyear' },
  { midnight: '2026-01-02T05:00:00Z', before: 'newyear', after: 'winter' },
];

const DAYS = [
  { date: '2026-03-19', theme: 'winter', day: 'the day before spring' },
  { date: '2026-03-20', theme: 'spring', day: "spring's first day" },
  { date: '2026-06-20', theme: 'spring', day: 'the day before summer' },
  { date: '2026-06-21', theme: 'summer', day: "summer's first day" },
  { date: '2026-06-28', theme: 'summer', day: 'six days before Jul 4' },
  { date: '2026-06-29', theme: 'july4', day: 'its first lead day' },
  { date: '2026-07-04', theme: 'july4', day: 'its day' },
  { date: '2026-07-05', theme: 'july4', day: 'its trail day' },
  { date: '2026-07-06', theme: 'summer', day: 'two days after Jul 4' },
  { date: '2026-09-21', theme: 'summer', day: 'the day before fall' },
  { date: '2026-09-22', theme: 'fall', day: "fall's first day" },
  { date: '2026-09-30', theme: 'fall', day: 'the day before October' },
  { date: '2026-10-01', theme: 'halloween', day: 'its first lead day' },
  { date: '2026-10-31', theme: 'halloween', day: 'its day' },
  { date: '2026-11-01', theme: 'fall', day: 'the day after Halloween' },
  { date: '2026-11-02', theme: 'fall', day: 'two days after Halloween' },
  { date: '2026-11-30', theme: 'fall', day: 'the day before December' },
  { date: '2026-12-01', theme: 'christmas', day: 'its first lead day' },
  { date: '2026-12-20', theme: 'christmas', day: 'the day before winter' },
  { date: '2026-12-21', theme: 'christmas', day: "winter's first day" },
  { date: '2026-12-25', theme: 'christmas', day: 'its day' },
  { date: '2026-12-26', theme: 'newyear', day: 'its first lead day' },
  { date: '2026-12-31', theme: 'newyear', day: "New Year's Eve" },
  { date: '2027-01-01', theme: 'newyear', day: 'its day' },
  { date: '2027-01-02', theme: 'winter', day: "the day after New Year's" },
  { date: '2028-11-30', theme: 'fall', day: "November's fifth Thursday" },
  // Years that a read of the real clock, even for the year alone, gets wrong.
  { date: '1999-10-31', theme: 'halloween', day: 'long past' },
  { date: '2031-07-04', theme: 'july4', day: 'years ahead' },
];

// In November of each year: the day before Thanksgiving's first lead day, that
// day, Thanksgiving and the day after it.
const THANKSGIVINGS = [
  { year: 2026, before: 19, firstLeadDay: 20, day: 26, after: 27 },
  { year: 2027, before: 18, firstLeadDay: 19, day: 25, after: 26 },
  { year: 2028, before: 16, firstLeadDay: 17, day: 23, after: 24 },
  { year: 2029, before: 15, firstLeadDay: 16, day: 22, after: 23 },
  { year: 2030, before: 21, firstLeadDay: 22, day: 28, after: 29 },
];

const NEXT_CHANGES = [
  // Halloween, at 9 PM and in its last millisecond.
  { at: '2026-11-01T01:00:00Z', nextChangeAt: '2026-11-01T04:00:00Z' },
  { at: '2026-11-01T03:59:59.999Z', nextChangeAt: '2026-11-01T04:00:00Z' },
  // Nov 1, a day of 25 hours, at midnight and at both of its 1:30 AMs.
  { at: '2026-11-01T04:00:00Z', nextChangeAt: '2026-11-02T05:00:00Z' },
  { at: '2026-11-01T05:30:00Z', nextChangeAt: '2026-11-02T05:00:00Z' },
  { at: '2026-11-01T06:30:00Z', nextChangeAt: '2026-11-02T05:00:00Z' },
  // Mar 7's last millisecond, then Mar 8, a day of 23 hours, at midnight and
  // at 3:30 AM, half an hour after the clocks went forward.
  { at: '2026-03-08T04:59:59.999Z', nextChangeAt: '2026-03-08T05:00:00Z' },
  { at: '2026-03-08T05:00:00Z', nextChangeAt: '2026-03-09T04:00:00Z' },
  { at: '2026-03-08T07:30:00Z', nextChangeAt: '2026-03-09T04:00:00Z' },
];

const UPCOMING = [
  {
    date: '2026-10-31',
    why: "a holiday's own day counts",
    upcoming: [
      'halloween 2026-10-31',
      'thanksgiving 2026-11-26',
      'christmas 2026-12-25',
    ],
  },
  {
    date: '2026-11-27',
    why: "next year's follow this year's",
    upcoming: [
      'christmas 2026-12-25',
      'newyear 2027-01-01',
      'july4 2027-07-04',
    ],
  },
  {
    date: '2026-12-26',
    why: "this year's have all passed",
    upcoming: [
      'newyear 2027-01-01',
      'july4 2027-07-04',
      'halloween 2027-10-31',
    ],
  },
  {
    date: '2027-01-01',
    why: "New Year's is today",
    upcoming: [
      'newyear 2027-01-01',
      'july4 2027-07-04',
      'halloween 2027-10-31',
    ],
  },
  {
    date: '2027-01-02',
    why: "New Year's was yesterday",
    upcoming: [
      'july4 2027-07-04',
      'halloween 2027-10-31',
      'thanksgiving 2027-11-25',
    ],
  },
];

// Rules that compete on a date, and the one whose theme shows. Zed sorts
// before alpha by code unit, where localeCompare puts it after.
const CONTESTS: {
  readonly wins: string;
  readonly why: string;
  readonly date: string;
  readonly rules: readonly ThemeRule[];
}[] = [
  {
    wins: 'parade',
    why: 'a holiday above Halloween in priority',
    date: '2026-10-15',
    rules: [...RULES, { ...PARADE, priority: 200 }],
  },
  {
    wins: 'halloween',
    why: 'over a holiday below it in priority whose day comes first',
    date: '2026-10-15',
    rules: [...RULES, { ...PARADE, priority: 50 }],
  },
  {
    wins: 'Zed',
    why: 'the first key of two holidays on one day at one priority',
    date: '2026-08-01',
    rules: [
      { ...PICNIC, key: 'alpha' },
      { ...PICNIC, key: 'Zed' },
    ],
  },
  {
    wins: 'picnic',
    why: "a holiday at the season's priority, though the season's day came first",
    date: '2026-08-01',
    rules: [...RULES, { ...PICNIC, priority: SUMMER.priority }],
  },
  {
    wins: 'summer',
    why: 'which started last year, with no season since',
    date: '2026-03-01',
    rules: [SUMMER],
  },
  {
    wins: 'winter',
    why: 'the later of two seasons that started last year',
    date: '2026-03-01',
    rules: [SUMMER, WINTER],
  },
  {
    wins: 'spring',
    why: 'the later season, over an earlier one above it in priority',
    date: '2026-04-01',
    rules: [SPRING, { ...WINTER, priority: 20 }],
  },
  {
    wins: 'zest',
    why: 'the higher priority of two seasons that start on one day',
    date: '2026-04-01',
    rules: [
      { ...SPRING, key: 'bloom' },
      { ...SPRING, key: 'zest', priority: 20 },
    ],
  },
  {
    wins: 'Zed',
    why: 'the first key of two seasons that start on one day at one priority',
    date: '2026-04-01',
    rules: [
      { ...SPRING, key: 'alpha' },
      { ...SPRING, key: 'Zed' },
    ],
  },
];

// The keys of every rule whose dates hold a day, whichever of them shows.
const RULES_ON_DAYS: {
  readonly day: string;
  readonly keys: readonly string[];
  readonly why: string;
  readonly rules?: readonly ThemeRule[];
}[] = [
  { day: '2026-08-01', keys: ['summer'], why: 'a day with no holiday' },
  {
    day: '2026-09-30',
    keys: ['fall'],
    why: "the day before Halloween's lead days",
  },
  {
    day: '2026-10-01',
    keys: ['fall', 'halloween'],
    why: 'the first of them, with the season that it hides',
  },
  { day: '2026-07-05', keys: ['july4', 'summer'], why: "Jul 4's trail day" },
  { day: '2026-07-06', keys: ['summer'], why: 'the day after it' },
  {
    day: '2026-10-15',
    keys: ['fall', 'halloween', 'parade'],
    why: "a day in two holidays' windows",
    rules: [...RULES, PARADE],
  },
  {
    day: '2026-12-26',
    keys: ['newyear', 'winter'],
    why: "New Year's first lead day, in the old year",
  },
  {
    day: '2027-01-01',
    keys: ['newyear', 'winter'],
    why: "New Year's, in a season that began the year before",
  },
  { day: '2026-03-19', keys: ['winter'], why: 'the day before spring' },
  { day: '2026-03-20', keys: ['spring'], why: "spring's first day" },
  {
    day: '2026-08-01',
    keys: ['picnic', 'summer'],
    why: "with a holiday below the season's priority",
    rules: [...RULES, { ...PICNIC, priority: SUMMER.priority - 1 }],
  },
  { day: '2026-08-01', keys: [], why: 'with no rules', rules: [] },
];

// Weekdays as Temporal's dayOfWeek counts them, 1 for Monday to 7 for Sunday.
// Date's getDay() has 4 for Thursday and 1 for Monday too, so only a Sunday, 0
// there, tells the two apart.
const NTH_WEEKDAYS = [
  { n: 4, weekday: 4, month: 11, date: '2026-11-26', name: '4th Thursday' },
  // A November of five Thursdays.
  { n: 4, weekday: 4, month: 11, date: '2028-11-23', name: '4th Thursday' },
  // The earliest and the latest that a first one can be.
  { n: 1, weekday: 4, month: 11, date: '2029-11-01', name: '1st Thursday' },
  { n: 1, weekday: 4, month: 11, date: '2030-11-07', name: '1st Thursday' },
  { n: 1, weekday: 1, month: 9, date: '2026-09-07', name: '1st Monday' },
  { n: 2, weekday: 7, month: 5, date: '2026-05-10', name: '2nd Sunday' },
  // A month that starts on a Sunday.
  { n: 1, weekday: 7, month: 11, date: '2026-11-01', name: '1st Sunday' },
];

// The last of a weekday is its month's fourth or its fifth.
const LAST_WEEKDAYS = [
  // May's fourth Monday, then a fifth, which is the month's last day.
  { weekday: 1, month: 5, date: '2026-05-25', name: 'Monday' },
  { weekday: 1, month: 5, date: '2027-05-31', name: 'Monday' },
  // Six days before the month's last day, a Sunday, as early as a last one gets.
  { weekday: 1, month: 1, date: '2027-01-25', name: 'Monday' },
  // A February of 29 days, on its last day and six days before it.
  { weekday: 2, month: 2, date: '2028-02-29', name: 'Tuesday' },
  { weekday: 3, month: 2, date: '2028-02-23', name: 'Wednesday' },
  // A February of 28 days, which has four of each weekday.
  { weekday: 7, month: 2, date: '2027-02-28', name: 'Sunday' },
  // The year's last day.
  { weekday: 5, month: 12, date: '2027-12-31', name: 'Friday' },
];

// Mar 22 is the earliest that Easter can be and Apr 25 the latest. 1954, 1981,
// 2049 and 2076 are the years that a shorter form of the algorithm puts a week
// late. In 2033 the algorithm's a is 0, and in 2040 its month has just turned to
// April: each catches slips that the other years let through.
const EASTER_SUNDAYS = [
  '1818-03-22',
  '1954-04-18',
  '1981-04-19',
  '2000-04-23',
  '2011-04-24',
  '2024-03-31',
  '2025-04-20',
  '2026-04-05',
  '2027-03-28',
  '2033-04-17',
  '2038-04-25',
  '2040-04-01',
  '2049-04-18',
  '2076-04-19',
  '2285-03-22',
];

/** The key of the theme at an instant, in New York unless a zone is given. */
function themeAt(
  instant: Temporal.Instant,
  timeZone = NEW_YORK,
): string | undefined {
  return resolveTheme(RULES, instant, timeZone).theme?.key;
}

/** The answer at noon on a date in New York. */
function answerOn(
  date: string,
  rules: readonly ThemeRule[] = RULES,
): ThemeAnswer {
  const noon = Temporal.PlainDate.from(date)
    .toZonedDateTime({ timeZone: NEW_YORK, plainTime: '12:00' })
    .toInstant();
  return resolveTheme(rules, noon, NEW_YORK);
}

/** The key of the theme at noon on a date in New York. */
function themeOn(
  date: string,
  rules: readonly ThemeRule[] = RULES,
): string | undefined {
  return answerOn(date, rules).theme?.key;
}

/** The upcoming holidays, each as its key and its date, in their order. */
function keysAndDates({ upcoming }: ThemeAnswer): string[] {
  return upcoming.map(({ rule, date }) => `${rule.key} ${date.toString()}`);
}

/**
 * The day a yearly date has in a year: a made-up holiday's next one, asked on
 * Jan 1, before which no day of that year comes.
 */
function dayIn(year: string, date: YearlyDate): string | undefined {
  const { upcoming } = answerOn(`${year}-01-01`, [{ ...PICNIC, date }]);
  return upcoming[0]?.date.toString();
}

/** The year of a date, as its text begins. */
function yearOf(date: string): string {
  return date.slice(0, 4);
}

describe('resolveTheme', () => {
  it.each(MIDNIGHTS)(
    'shows $before up to the last millisecond before $midnight, and $after from then on',
    ({ midnight, before, after }) => {
      const start = Temporal.Instant.from(midnight);
      const lastMillisecond = start.subtract({ milliseconds: 1 });

      expect([themeAt(lastMillisecond), themeAt(start)]).toEqual([
        before,
        after,
      ]);
    },
  );

  it.each([
    { at: '2026-11-01T01:00:00Z', theme: 'halloween', local: '9 PM on Oct 31' },
    { at: '2026-01-02T01:00:00Z', theme: 'newyear', local: '8 PM on Jan 1' },
  ])(
    'still shows $theme at $local, when the UTC date is already the next day',
    ({ at, theme }) => {
      expect(themeAt(Temporal.Instant.from(at))).toBe(theme);
    },
  );

  it.each(DAYS)('shows $theme on $date, $day', ({ date, theme }) => {
    expect(themeOn(date)).toBe(theme);
  });

  it.each(THANKSGIVINGS)(
    'shows thanksgiving from Nov $firstLeadDay to Nov $day in $year, and fall on either side',
    ({ year, before, firstLeadDay, day, after }) => {
      const themes = [before, firstLeadDay, day, after].map((dayOfNovember) =>
        themeOn(`${String(year)}-11-${String(dayOfNovember)}`),
      );

      expect(themes).toEqual(['fall', 'thanksgiving', 'thanksgiving', 'fall']);
    },
  );

  it.each([
    // 7 AM on Oct 31 in New York.
    { timeZone: 'Pacific/Auckland', midnight: '2026-10-31T11:00:00Z' },
    { timeZone: 'Asia/Kolkata', midnight: '2026-10-31T18:30:00Z' },
  ])(
    'ends Halloween at $midnight in $timeZone, its own midnight',
    ({ timeZone, midnight }) => {
      const start = Temporal.Instant.from(midnight);
      const lastMillisecond = start.subtract({ milliseconds: 1 });

      expect([
        themeAt(lastMillisecond, timeZone),
        themeAt(start, timeZone),
      ]).toEqual(['halloween', 'fall']);
    },
  );

  it("shows fall in UTC at 9 PM on Oct 31 in New York, until UTC's next midnight", () => {
    const instant = Temporal.Instant.from('2026-11-01T01:00:00Z');

    const { theme, nextChangeAt } = resolveTheme(RULES, instant, 'UTC');

    expect([theme?.key, nextChangeAt.toString()]).toEqual([
      'fall',
      '2026-11-02T00:00:00Z',
    ]);
  });

  it.each([
    { kind: 'holiday', date: '2026-10-31', rule: HALLOWEEN },
    { kind: 'season', date: '2026-08-01', rule: SUMMER },
  ])(
    "answers a $kind's theme with the rule it was given, not a copy",
    ({ date, rule }) => {
      expect(answerOn(date).theme).toBe(rule);
    },
  );

  it('shows no theme with no rules', () => {
    expect(themeOn('2026-10-31', [])).toBeUndefined();
  });

  it('answers the same with the nine rules in reverse order', () => {
    const answers = (rules: readonly ThemeRule[]) =>
      DAYS.map(({ date }) => ({
        date,
        theme: themeOn(date, rules),
        upcoming: keysAndDates(answerOn(date, rules)),
      }));

    expect(answers(RULES.toReversed())).toEqual(answers(RULES));
  });

  it('changes neither the list it was given nor a rule in it', () => {
    // A write to a frozen object throws in a module.
    const frozen = Object.freeze(
      RULES.map((rule) =>
        Object.freeze({ ...rule, date: Object.freeze({ ...rule.date }) }),
      ),
    );

    answerOn('2026-10-31', frozen);

    expect(frozen).toEqual(RULES);
  });
});

describe.each([
  { order: 'as given', arrange: (rules: readonly ThemeRule[]) => rules },
  {
    order: 'reversed',
    arrange: (rules: readonly ThemeRule[]) => rules.toReversed(),
  },
])(
  'resolveTheme, when rules compete, with their list $order',
  ({ arrange }) => {
    it.each(CONTESTS)('shows $wins, $why', ({ wins, date, rules }) => {
      expect(themeOn(date, arrange(rules))).toBe(wins);
    });

    it("shows a holiday from its lead days through its trail days inside a later holiday's lead days, at one priority", () => {
      const rules = arrange([...RULES, PARADE]);

      const themes = [12, 13, 14, 15, 16, 17, 18].map((day) =>
        themeOn(`2026-10-${String(day)}`, rules),
      );

      expect(themes).toEqual([
        'halloween',
        'parade',
        'parade',
        'parade',
        'parade',
        'parade',
        'halloween',
      ]);
    });

    it("shows christmas to the end of 3 trail days, though newyear's lead days have begun, and newyear the day after", () => {
      const rules = arrange(
        RULES.map((rule) =>
          rule === CHRISTMAS ? { ...CHRISTMAS, trailDays: 3 } : rule,
        ),
      );

      const themes = ['2026-12-26', '2026-12-28', '2026-12-29'].map((date) =>
        themeOn(date, rules),
      );

      expect(themes).toEqual(['christmas', 'christmas', 'newyear']);
    });

    it("lists a holiday below the season's priority, and never shows its theme", () => {
      const belowSummer = { ...PICNIC, priority: SUMMER.priority - 1 };

      const answer = answerOn('2026-08-01', arrange([...RULES, belowSummer]));

      expect([answer.theme?.key, keysAndDates(answer)[0]]).toEqual([
        'summer',
        'picnic 2026-08-01',
      ]);
    });

    it('shows no theme with holidays alone, outside every window', () => {
      expect(themeOn('2026-08-01', arrange(HOLIDAYS))).toBeUndefined();
    });
  },
);

describe("resolveTheme's nextChangeAt", () => {
  it.each(NEXT_CHANGES)(
    'is $nextChangeAt, the next midnight in New York, at $at',
    ({ at, nextChangeAt }) => {
      const answer = resolveTheme(RULES, Temporal.Instant.from(at), NEW_YORK);

      expect(answer.nextChangeAt.toString()).toBe(nextChangeAt);
    },
  );

  it('is the next midnight with no rules at all', () => {
    const instant = Temporal.Instant.from('2026-11-01T01:00:00Z');

    const answer = resolveTheme([], instant, NEW_YORK);

    expect(answer.nextChangeAt.toString()).toBe('2026-11-01T04:00:00Z');
  });
});

describe("resolveTheme's upcoming", () => {
  it.each(UPCOMING)('lists $upcoming on $date: $why', ({ date, upcoming }) => {
    expect(keysAndDates(answerOn(date))).toEqual(upcoming);
  });

  it("lists what comes next while a holiday's theme shows on its trail day", () => {
    const answer = answerOn('2026-07-05');

    expect([answer.theme?.key, ...keysAndDates(answer)]).toEqual([
      'july4',
      'halloween 2026-10-31',
      'thanksgiving 2026-11-26',
      'christmas 2026-12-25',
    ]);
  });

  it.each([
    { at: '2026-11-01T03:59:59.999Z', first: 'halloween 2026-10-31' },
    { at: '2026-11-01T04:00:00Z', first: 'thanksgiving 2026-11-26' },
  ])('begins with $first at $at', ({ at, first }) => {
    const answer = resolveTheme(RULES, Temporal.Instant.from(at), NEW_YORK);

    expect(keysAndDates(answer)[0]).toBe(first);
  });

  it('lists three holidays and no more with Easter as a tenth rule', () => {
    expect(keysAndDates(answerOn('2027-01-02', [...RULES, EASTER]))).toEqual([
      'easter 2027-03-28',
      'july4 2027-07-04',
      'halloween 2027-10-31',
    ]);
  });

  it("lists two holidays once each, one of them next year's", () => {
    const answer = answerOn('2026-08-01', [JULY_4, HALLOWEEN]);

    expect(keysAndDates(answer)).toEqual([
      'halloween 2026-10-31',
      'july4 2027-07-04',
    ]);
  });

  it.each([
    { list: 'seasons alone', rules: [SPRING, SUMMER, FALL, WINTER] },
    { list: 'no rules', rules: [] },
  ])('lists nothing with $list', ({ rules }) => {
    expect(answerOn('2026-08-01', rules).upcoming).toEqual([]);
  });

  it('lists holidays on one day by priority, then by key', () => {
    // Given in an order that is neither the expected one nor its reverse.
    const rules = [
      { ...PICNIC, key: 'alpha', priority: 50 },
      { ...PICNIC, key: 'mid' },
      { ...PICNIC, key: 'Zed', priority: 50 },
    ];

    expect(keysAndDates(answerOn('2026-08-01', rules))).toEqual([
      'mid 2026-08-01',
      'Zed 2026-08-01',
      'alpha 2026-08-01',
    ]);
  });

  it('lists a holiday as the rule it was given, not a copy', () => {
    expect(answerOn('2026-10-31').upcoming[0]?.rule).toBe(HALLOWEEN);
  });
});

describe('listRulesOn', () => {
  // Sorted here, because the list promises no order.
  it.each(RULES_ON_DAYS)(
    'lists $keys on $day, $why',
    ({ day, keys, rules = RULES }) => {
      const listed = listRulesOn(rules, Temporal.PlainDate.from(day));

      expect(listed.map(({ rule }) => rule.key).toSorted()).toEqual(keys);
    },
  );
});

describe('UPCOMING_HOLIDAYS', () => {
  it('is 3', () => {
    expect(UPCOMING_HOLIDAYS).toBe(3);
  });
});

describe("a rule's yearly date", () => {
  it.each(NTH_WEEKDAYS)(
    'puts the $name of month $month on $date',
    ({ n, weekday, month, date }) => {
      const yearlyDate = { type: 'nthWeekday', month, weekday, n } as const;

      expect(dayIn(yearOf(date), yearlyDate)).toBe(date);
    },
  );

  it.each(LAST_WEEKDAYS)(
    'puts the last $name of month $month on $date',
    ({ weekday, month, date }) => {
      const yearlyDate = { type: 'lastWeekday', month, weekday } as const;

      expect(dayIn(yearOf(date), yearlyDate)).toBe(date);
    },
  );

  it.each(['2027-02-28', '2028-02-29'])('puts Feb 29 on %s', (date) => {
    const yearlyDate = { type: 'fixed', month: 2, day: 29 } as const;

    expect(dayIn(yearOf(date), yearlyDate)).toBe(date);
  });

  it.each(EASTER_SUNDAYS)('puts Easter Sunday on %s', (date) => {
    expect(dayIn(yearOf(date), { type: 'easter' })).toBe(date);
  });

  it("shows Easter's theme from 2 lead days before Apr 5, 2026 to 1 trail day after it", () => {
    const themes = [2, 3, 4, 5, 6, 7].map((day) =>
      themeOn(`2026-04-0${String(day)}`, [...RULES, EASTER]),
    );

    expect(themes).toEqual([
      'spring',
      'easter',
      'easter',
      'easter',
      'easter',
      'spring',
    ]);
  });

  it("shows a Dec 30 holiday's theme through its trail days into January", () => {
    const rules = [
      {
        ...PICNIC,
        date: { type: 'fixed', month: 12, day: 30 },
        trailDays: 5,
      } as const,
    ];

    const themes = ['2026-12-29', '2026-12-30', '2027-01-04', '2027-01-05'].map(
      (date) => themeOn(date, rules),
    );

    expect(themes).toEqual([undefined, 'picnic', 'picnic', undefined]);
  });
});
