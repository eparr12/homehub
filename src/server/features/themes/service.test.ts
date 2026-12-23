import type Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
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
// from the migration.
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
const JULY_4 = {
  key: 'july4',
  name: '4th of July',
  artwork: { type: 'emoji', emoji: '\u{1F386}' },
  quotes: [
    {
      text: 'We hold these truths to be self-evident, that all men are created equal.',
      author: 'The Declaration of Independence',
    },
    {
      text: 'O beautiful for spacious skies, for amber waves of grain.',
      author: 'Katharine Lee Bates',
    },
    {
      text: 'Here once the embattled farmers stood, and fired the shot heard round the world.',
      author: 'Ralph Waldo Emerson',
    },
  ],
};

// The first day of each theme's run, from Dec 20, 2026 to Jan 5, 2028.
const RUNS = [
  '2026-12-20 christmas',
  '2026-12-26 newyear',
  '2027-01-02 winter',
  '2027-03-20 spring',
  '2027-06-21 summer',
  '2027-06-29 july4',
  '2027-07-06 summer',
  '2027-09-22 fall',
  '2027-10-01 halloween',
  '2027-11-01 fall',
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

/** The service on a database's rules, in New York unless a zone is given. */
function serviceOn(
  db: Database.Database,
  clock: () => Temporal.Instant,
  timeZone = NEW_YORK,
): ThemesService {
  return createThemesService({ repo: createThemesRepo(db), clock, timeZone });
}

/** The answer at noon in New York on a date. */
function answerOn(db: Database.Database, date: string): CurrentThemes {
  return serviceOn(db, () => noonOn(date)).current();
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
  it('answers with the theme, the next three holidays and the next midnight, on Dec 23, 2026', async () => {
    const db = await openMigratedDatabase();

    expect(answerOn(db, '2026-12-23')).toStrictEqual({
      theme: CHRISTMAS,
      upcoming: [
        { ...CHRISTMAS, date: '2026-12-25' },
        { ...NEW_YEAR, date: '2027-01-01' },
        { ...JULY_4, date: '2027-07-04' },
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

      const answer = serviceOn(db, clock, timeZone).current();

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

describe('current, as the rules change', () => {
  it("leaves out a rule that's off, and shows and lists it once it's on", async () => {
    const db = await openMigratedDatabase();
    const service = serviceOn(db, () => noonOn('2026-03-30'));
    const off = service.current();

    db.exec("UPDATE theme_rules SET enabled = 1 WHERE key = 'easter'");

    expect([outline(off), outline(service.current())]).toEqual([
      {
        theme: 'spring',
        upcoming: [
          'july4 2026-07-04',
          'halloween 2026-10-31',
          'thanksgiving 2026-11-26',
        ],
      },
      {
        theme: 'easter',
        upcoming: [
          'easter 2026-04-05',
          'july4 2026-07-04',
          'halloween 2026-10-31',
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

  it('answers with no theme, nothing upcoming and still the next midnight when every rule is off', async () => {
    const db = await openMigratedDatabase();
    db.exec('UPDATE theme_rules SET enabled = 0');

    expect(answerOn(db, '2026-12-23')).toStrictEqual({
      theme: null,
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
        'halloween 2026-10-31',
        'thanksgiving 2026-11-26',
        'christmas 2026-12-25',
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
    const before = answerOn(db, '2026-12-23');

    db.exec("UPDATE theme_rules SET lead_days = 366 WHERE key = 'easter'");

    expect(answerOn(db, '2026-12-23')).toEqual(before);
  });
});
