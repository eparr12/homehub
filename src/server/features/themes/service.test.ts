import type Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import type { Birthday } from '../../config.ts';
import { openMigratedDatabase } from '../../test-support.ts';
import { createThemesRepo } from './repo.ts';
import {
  createThemesService,
  type CurrentThemes,
  type ThemesService,
} from './service.ts';

// Every instant written out below is from before 2027, where New York's clock
// changes are history. A later day is asked at noon, which Temporal works out,
// so no change to daylight saving can move what a test expects.
const NEW_YORK = 'America/New_York';

// Three of the seeded themes as the screens get them, written out here apart
// from the migrations.
const CHRISTMAS = {
  key: 'christmas',
  name: 'Christmas',
  artwork: { type: 'emoji', emoji: '\u{1F384}' },
  quotes: [
    {
      text: 'I will honour Christmas in my heart, and try to keep it all the year.',
      author: 'Charles Dickens',
    },
    { text: 'God bless us every one!', author: 'Charles Dickens' },
    {
      text: 'Happy Christmas to all, and to all a good night!',
      author: 'Clement Clarke Moore',
    },
    {
      text: 'At Christmas play and make good cheer, for Christmas comes but once a year.',
      author: 'Thomas Tusser',
    },
  ],
};
const NEW_YEAR = {
  key: 'newyear',
  name: "New Year's",
  artwork: { type: 'emoji', emoji: '\u{1F389}' },
  quotes: [
    {
      text: 'Ring out the old, ring in the new, ring, happy bells, across the snow.',
      author: 'Alfred, Lord Tennyson',
    },
    {
      text: 'Should auld acquaintance be forgot, and never brought to mind?',
      author: 'Robert Burns',
    },
    {
      text: 'No one ever regarded the First of January with indifference.',
      author: 'Charles Lamb',
    },
  ],
};
const VALENTINES = {
  key: 'valentines',
  name: "Valentine's Day",
  artwork: { type: 'emoji', emoji: '\u{1F49D}' },
  quotes: [
    {
      text: 'How do I love thee? Let me count the ways.',
      author: 'Elizabeth Barrett Browning',
    },
    {
      text: "O my Luve's like a red, red rose, that's newly sprung in June.",
      author: 'Robert Burns',
    },
    {
      text: 'If I loved you less, I might be able to talk about it more.',
      author: 'Jane Austen',
    },
  ],
};

// Made up, inside Christmas' lead days, and as the screens get it.
const ALEX: Birthday = { name: 'Alex', month: 12, day: 9 };
const ALEX_BIRTHDAY = {
  key: 'birthday',
  name: "Alex's birthday",
  artwork: { type: 'emoji', emoji: '\u{1F382}' },
  quotes: [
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
  ],
};

// The first day of each theme's run, from Dec 20, 2026 to Jan 5, 2028.
const RUNS = [
  '2026-12-20 christmas',
  '2026-12-26 newyear',
  '2027-01-02 winter',
  '2027-02-08 valentines',
  '2027-02-15 presidentsday',
  '2027-02-16 winter',
  '2027-03-15 stpatricks',
  '2027-03-18 winter',
  '2027-03-20 spring',
  '2027-03-22 easter',
  '2027-03-29 spring',
  '2027-05-07 mothersday',
  '2027-05-10 spring',
  '2027-05-29 memorialday',
  '2027-06-01 spring',
  '2027-06-18 fathersday',
  '2027-06-21 summer',
  '2027-06-29 july4',
  '2027-07-06 summer',
  '2027-09-04 laborday',
  '2027-09-07 summer',
  '2027-09-22 fall',
  '2027-10-01 halloween',
  '2027-11-01 fall',
  '2027-11-11 veteransday',
  '2027-11-12 fall',
  '2027-11-19 thanksgiving',
  '2027-11-26 fall',
  '2027-12-01 christmas',
  '2027-12-26 newyear',
  '2028-01-02 winter',
];

/** Noon in New York on a date. */
function noonOn(date: Temporal.PlainDate | string): Temporal.Instant {
  return Temporal.PlainDate.from(date)
    .toZonedDateTime({ timeZone: NEW_YORK, plainTime: '12:00' })
    .toInstant();
}

/**
 * The service on a database's rules, in New York unless a zone is given, and
 * with no birthdays unless some are.
 */
function serviceOn(
  db: Database.Database,
  clock: () => Temporal.Instant,
  {
    timeZone = NEW_YORK,
    birthdays = [],
  }: {
    readonly timeZone?: string;
    readonly birthdays?: readonly Birthday[];
  } = {},
): ThemesService {
  return createThemesService({
    repo: createThemesRepo(db),
    clock,
    timeZone,
    birthdays,
  });
}

/** The answer at noon in New York on a date, with the birthdays given, if any. */
function answerOn(
  db: Database.Database,
  date: string,
  birthdays: readonly Birthday[] = [],
): CurrentThemes {
  return serviceOn(db, () => noonOn(date), { birthdays }).current();
}

/** An answer's theme and what's upcoming, each by its key, and by its date. */
function outline({ theme, upcoming }: CurrentThemes): unknown {
  return {
    theme: theme?.key ?? null,
    upcoming: upcoming.map(({ key, date }) => `${key} ${date}`),
  };
}

describe('current', () => {
  // toStrictEqual, so that a field more, such as a rule's kind or its window,
  // fails, even one that's undefined.
  it('answers with the theme, the active themes, the next three holidays and the next midnight, on Dec 23, 2026', async () => {
    const db = await openMigratedDatabase();

    expect(answerOn(db, '2026-12-23')).toStrictEqual({
      theme: CHRISTMAS,
      active: ['christmas', 'winter'],
      upcoming: [
        { ...CHRISTMAS, date: '2026-12-25' },
        { ...NEW_YEAR, date: '2027-01-01' },
        { ...VALENTINES, date: '2027-02-14' },
      ],
      nextChangeAt: '2026-12-24T05:00:00.000Z',
    });
  });

  it('shows each theme in its turn from Dec 20, 2026 to Jan 5, 2028', async () => {
    const db = await openMigratedDatabase();
    const first = Temporal.PlainDate.from('2026-12-20');
    const { days } = first.until('2028-01-05');

    const themes = Array.from({ length: days + 1 }, (_, day) => {
      const date = first.add({ days: day }).toString();
      return { date, key: answerOn(db, date).theme?.key };
    });

    const firstDays = themes.filter(({ key }, i) => key !== themes[i - 1]?.key);
    expect(firstDays.map(({ date, key }) => `${date} ${String(key)}`)).toEqual(
      RUNS,
    );
  });

  // 9 PM on Oct 31 in New York.
  it.each([
    {
      timeZone: 'America/New_York',
      theme: 'halloween',
      nextChangeAt: '2026-11-01T04:00:00.000Z',
    },
    {
      timeZone: 'UTC',
      theme: 'fall',
      nextChangeAt: '2026-11-02T00:00:00.000Z',
    },
    {
      timeZone: 'America/Los_Angeles',
      theme: 'halloween',
      nextChangeAt: '2026-11-01T07:00:00.000Z',
    },
  ])(
    'shows $theme in $timeZone at 2026-11-01T01:00:00Z, until $nextChangeAt',
    async ({ timeZone, theme, nextChangeAt }) => {
      const db = await openMigratedDatabase();
      const clock = () => Temporal.Instant.from('2026-11-01T01:00:00Z');

      const answer = serviceOn(db, clock, { timeZone }).current();

      expect([answer.theme?.key, answer.nextChangeAt]).toEqual([
        theme,
        nextChangeAt,
      ]);
    },
  );

  it.each([
    {
      at: '2025-12-26T04:59:59.999Z',
      theme: 'christmas',
      nextChangeAt: '2025-12-26T05:00:00.000Z',
    },
    {
      at: '2025-12-26T05:00:00Z',
      theme: 'newyear',
      nextChangeAt: '2025-12-27T05:00:00.000Z',
    },
    // Midnight on Mar 8, a day of 23 hours.
    {
      at: '2026-03-08T05:00:00Z',
      theme: 'winter',
      nextChangeAt: '2026-03-09T04:00:00.000Z',
    },
  ])(
    'shows $theme at $at, until $nextChangeAt',
    async ({ at, theme, nextChangeAt }) => {
      const db = await openMigratedDatabase();

      const answer = serviceOn(db, () => Temporal.Instant.from(at)).current();

      expect([answer.theme?.key, answer.nextChangeAt]).toEqual([
        theme,
        nextChangeAt,
      ]);
    },
  );

  // Each reading is a day after the one before, from Halloween, so an answer
  // that read the clock twice would mix two days.
  it('reads the clock once for an answer, and again for the next', async () => {
    const db = await openMigratedDatabase();
    const readings: Temporal.Instant[] = [];
    const clock = (): Temporal.Instant => {
      const date = Temporal.PlainDate.from('2026-10-31');
      const reading = noonOn(date.add({ days: readings.length }));
      readings.push(reading);
      return reading;
    };
    const service = serviceOn(db, clock);

    const answers = [service.current(), service.current()];

    expect(readings).toHaveLength(2);
    expect(
      answers.map(({ theme, nextChangeAt }) => [theme?.key, nextChangeAt]),
    ).toEqual([
      ['halloween', '2026-11-01T04:00:00.000Z'],
      ['fall', '2026-11-02T05:00:00.000Z'],
    ]);
  });
});

describe('current, the active themes', () => {
  it.each([
    { date: '2026-08-01', case: 'a season alone', active: ['summer'] },
    {
      date: '2026-07-04',
      case: 'a holiday and the season that it hides',
      active: ['july4', 'summer'],
    },
    {
      date: '2026-10-12',
      case: 'two holidays, of which one hides the other, and the season',
      active: ['columbusday', 'fall', 'halloween'],
    },
    {
      date: '2027-01-01',
      case: 'a holiday and a season that began the year before',
      active: ['newyear', 'winter'],
    },
  ])('are those of $case, on $date', async ({ date, active }) => {
    const db = await openMigratedDatabase();

    expect(answerOn(db, date).active).toEqual(active);
  });

  // 9 PM on Oct 31 in New York.
  it.each([
    { timeZone: 'America/New_York', active: ['fall', 'halloween'] },
    { timeZone: 'UTC', active: ['fall'] },
  ])(
    'are those of the day in $timeZone, at 2026-11-01T01:00:00Z',
    async ({ timeZone, active }) => {
      const db = await openMigratedDatabase();
      const clock = () => Temporal.Instant.from('2026-11-01T01:00:00Z');

      expect(serviceOn(db, clock, { timeZone }).current().active).toEqual(
        active,
      );
    },
  );

  it('hold birthday once on a day with two birthdays', async () => {
    const db = await openMigratedDatabase();
    const birthdays = [
      { name: 'Sam', month: 8, day: 1 },
      { name: 'Alex', month: 8, day: 1 },
    ];

    expect(answerOn(db, '2026-08-01', birthdays).active).toEqual([
      'birthday',
      'summer',
    ]);
  });

  // The photo list asks first, because it keeps the rules that it then reads.
  it("hold the theme of a rule that's turned on between two answers", async () => {
    const db = await openMigratedDatabase();
    db.exec("UPDATE theme_rules SET enabled = 0 WHERE key = 'easter'");
    const service = serviceOn(db, () => noonOn('2026-03-30'));
    service.findPhotoThemes('2026-03-30T12:00:00', []);
    const off = service.current().active;

    db.exec("UPDATE theme_rules SET enabled = 1 WHERE key = 'easter'");

    expect([off, service.current().active]).toEqual([
      ['spring'],
      ['easter', 'spring'],
    ]);
  });
});

describe('current, as the rules change', () => {
  it('reads the rules once for an answer, and again for the next', async () => {
    const db = await openMigratedDatabase();
    const repo = createThemesRepo(db);
    const listRules = vi.spyOn(repo, 'listEnabledRules');
    const service = createThemesService({
      repo,
      clock: () => noonOn('2026-12-23'),
      timeZone: NEW_YORK,
      birthdays: [],
    });

    service.current();
    service.current();

    expect(listRules).toHaveBeenCalledTimes(2);
  });

  it("leaves out a rule that's off, and shows and lists it once it's on", async () => {
    const db = await openMigratedDatabase();
    db.exec("UPDATE theme_rules SET enabled = 0 WHERE key = 'easter'");
    const service = serviceOn(db, () => noonOn('2026-03-30'));
    const off = service.current();

    db.exec("UPDATE theme_rules SET enabled = 1 WHERE key = 'easter'");

    expect([outline(off), outline(service.current())]).toEqual([
      {
        theme: 'spring',
        upcoming: [
          'mothersday 2026-05-10',
          'memorialday 2026-05-25',
          'fathersday 2026-06-21',
        ],
      },
      {
        theme: 'easter',
        upcoming: [
          'easter 2026-04-05',
          'mothersday 2026-05-10',
          'memorialday 2026-05-25',
        ],
      },
    ]);
  });

  it('counts a rule tuned since the last answer', async () => {
    const db = await openMigratedDatabase();
    const service = serviceOn(db, () => noonOn('2026-09-30'));
    const before = service.current().theme?.key;

    db.exec("UPDATE theme_rules SET lead_days = 31 WHERE key = 'halloween'");

    expect([before, service.current().theme?.key]).toEqual([
      'fall',
      'halloween',
    ]);
  });

  it('answers with no theme, none active, nothing upcoming and still the next midnight when every rule is off', async () => {
    const db = await openMigratedDatabase();
    db.exec('UPDATE theme_rules SET enabled = 0');

    expect(answerOn(db, '2026-12-23')).toStrictEqual({
      theme: null,
      active: [],
      upcoming: [],
      nextChangeAt: '2026-12-24T05:00:00.000Z',
    });
  });

  it("answers with no theme and three holidays when no season is on, outside every holiday's window", async () => {
    const db = await openMigratedDatabase();
    db.exec("UPDATE theme_rules SET enabled = 0 WHERE kind = 'season'");

    expect(outline(answerOn(db, '2026-08-01'))).toEqual({
      theme: null,
      upcoming: [
        'laborday 2026-09-07',
        'columbusday 2026-10-12',
        'halloween 2026-10-31',
      ],
    });
  });

  // June 31. Summer is neither shown nor listed in December, so this fails when
  // only the rules in the answer are checked, or when a bad one is skipped.
  it("throws, naming the rule, when the schema refuses one that's on", async () => {
    const db = await openMigratedDatabase();
    db.exec(`
      UPDATE theme_rules SET yearly_date = '{"type":"fixed","month":6,"day":31}'
      WHERE key = 'summer'`);

    expect(() => answerOn(db, '2026-12-23')).toThrow(
      'theme rule "summer" is invalid',
    );
  });

  it("answers as it did when the schema refuses only a rule that's off", async () => {
    const db = await openMigratedDatabase();
    db.exec("UPDATE theme_rules SET enabled = 0 WHERE key = 'easter'");
    const before = answerOn(db, '2026-12-23');

    db.exec("UPDATE theme_rules SET lead_days = 366 WHERE key = 'easter'");

    expect(answerOn(db, '2026-12-23')).toEqual(before);
  });
});

describe('current, with birthdays', () => {
  it('answers with the birthday as the theme and as the first of what comes next, on its day', async () => {
    const db = await openMigratedDatabase();

    expect(answerOn(db, '2026-12-09', [ALEX])).toStrictEqual({
      theme: ALEX_BIRTHDAY,
      active: ['birthday', 'christmas', 'fall'],
      upcoming: [
        { ...ALEX_BIRTHDAY, date: '2026-12-09' },
        { ...CHRISTMAS, date: '2026-12-25' },
        { ...NEW_YEAR, date: '2027-01-01' },
      ],
      nextChangeAt: '2026-12-10T05:00:00.000Z',
    });
  });

  it.each(['2026-12-08', '2026-12-10'])(
    'shows christmas on %s, a day off a birthday on Dec 9',
    async (date) => {
      const db = await openMigratedDatabase();

      expect(answerOn(db, date, [ALEX]).theme?.key).toBe('christmas');
    },
  );

  // At the holidays' own priority, the earlier day would win. Inside a
  // holiday's lead days that's the birthday's all the same, so only a trail day
  // shows that a birthday's priority is the higher one.
  it("shows a birthday on Jul 5, the 4th of July's trail day", async () => {
    const db = await openMigratedDatabase();
    const birthday = { name: 'Sam', month: 7, day: 5 };

    expect(answerOn(db, '2026-07-05', [birthday]).theme?.name).toBe(
      "Sam's birthday",
    );
  });

  it('lists two birthdays on one day by name, in the order given, and shows the first', async () => {
    const db = await openMigratedDatabase();
    const birthdays = [
      { name: 'Sam', month: 8, day: 1 },
      { name: 'Alex', month: 8, day: 1 },
    ];

    const { theme, upcoming } = answerOn(db, '2026-08-01', birthdays);

    expect({
      theme: theme?.name,
      upcoming: upcoming.map(({ name, date }) => `${name} ${date}`),
    }).toEqual({
      theme: "Sam's birthday",
      upcoming: [
        "Sam's birthday 2026-08-01",
        "Alex's birthday 2026-08-01",
        'Labor Day 2026-09-07',
      ],
    });
  });
});

describe('findPhotoThemes', () => {
  // The clock stands in July, so that a photo that went by today's rules shows.
  const clock = () => noonOn('2026-07-04');

  it("finds a photo's themes by the stored rules and a birthday", async () => {
    const db = await openMigratedDatabase();
    const service = serviceOn(db, clock, { birthdays: [ALEX] });

    expect(service.findPhotoThemes('2026-12-09T18:30:00', ['Easter'])).toEqual([
      'birthday',
      'christmas',
      'easter',
      'fall',
    ]);
  });

  it.each([
    {
      by: 'day',
      takenLocal: '2026-12-09T18:30:00',
      keywords: [],
      left: 'fall',
    },
    {
      by: 'keyword',
      takenLocal: '2026-08-01T12:00:00',
      keywords: ['christmas'],
      left: 'summer',
    },
  ])(
    "counts a rule that's off for nothing, not even by its $by",
    async ({ takenLocal, keywords, left }) => {
      const db = await openMigratedDatabase();
      db.exec("UPDATE theme_rules SET enabled = 0 WHERE key = 'christmas'");
      const service = serviceOn(db, clock);

      expect(service.findPhotoThemes(takenLocal, keywords)).toEqual([left]);
    },
  );

  // June 31, in a rule that has nothing to do with the photo.
  it('throws, naming the rule, while the schema refuses one, and answers once the row is mended', async () => {
    const db = await openMigratedDatabase();
    const setSummer = db.prepare(
      "UPDATE theme_rules SET yearly_date = ? WHERE key = 'summer'",
    );
    setSummer.run('{"type":"fixed","month":6,"day":31}');
    const service = serviceOn(db, clock);
    const find = () => service.findPhotoThemes('2026-12-09T18:30:00', []);
    expect(find).toThrow('theme rule "summer" is invalid');

    setSummer.run('{"type":"fixed","month":6,"day":21}');

    expect(find()).toEqual(['christmas', 'fall']);
  });
});
