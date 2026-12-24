import { assert, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { openMigratedDatabase } from '../../test-support.ts';
import { parseStoredTheme } from './rules.ts';

// Made up, as the repo hands a row over, with each JSON column as its text. No
// two of its numbers are alike, so that one read from another column shows.
const HOLIDAY_ROW = {
  key: 'picnic',
  name: 'Picnic Day',
  kind: 'holiday',
  yearly_date: '{"type":"fixed","month":8,"day":1}',
  lead_days: 5,
  trail_days: 2,
  priority: 200,
  artwork: '{"type":"emoji","emoji":"\u{1F9FA}"}',
  quotes: '[{"text":"Bring a blanket.","author":"Alex Example"}]',
};

// Made up. A season has no lead or trail days, because it lasts until the next
// one starts. Its priority isn't the seeded seasons' 10, so a constant shows.
const SEASON_ROW = {
  ...HOLIDAY_ROW,
  key: 'mud',
  name: 'Mud Season',
  kind: 'season',
  yearly_date: '{"type":"fixed","month":4,"day":3}',
  lead_days: null,
  trail_days: null,
  priority: 300,
};

const PICNIC = {
  rule: {
    key: 'picnic',
    kind: 'holiday',
    date: { type: 'fixed', month: 8, day: 1 },
    leadDays: 5,
    trailDays: 2,
    priority: 200,
  },
  name: 'Picnic Day',
  artwork: { type: 'emoji', emoji: '\u{1F9FA}' },
  quotes: [{ text: 'Bring a blanket.', author: 'Alex Example' }],
};

const DATES = [
  { day: 'Jan 1', date: { type: 'fixed', month: 1, day: 1 } },
  { day: 'Feb 29', date: { type: 'fixed', month: 2, day: 29 } },
  { day: 'Apr 30', date: { type: 'fixed', month: 4, day: 30 } },
  { day: 'Dec 31', date: { type: 'fixed', month: 12, day: 31 } },
  {
    day: 'the 1st Monday of January',
    date: { type: 'nthWeekday', month: 1, weekday: 1, n: 1 },
  },
  {
    day: 'the 4th Sunday of December',
    date: { type: 'nthWeekday', month: 12, weekday: 7, n: 4 },
  },
  {
    day: 'the last Monday of January',
    date: { type: 'lastWeekday', month: 1, weekday: 1 },
  },
  {
    day: 'the last Sunday of December',
    date: { type: 'lastWeekday', month: 12, weekday: 7 },
  },
  { day: 'Easter', date: { type: 'easter' } },
];

// Each date with the fields it's refused for. A fixed date in month 0 or 13 is
// refused for its day too, because no such month has that day, so only a
// weekday's date shows that the month's own rule refuses the month.
const REFUSED_DATES = [
  { date: '{"type":"fixed","month":0,"day":1}', at: ['month', 'day'] },
  { date: '{"type":"fixed","month":13,"day":1}', at: ['month', 'day'] },
  { date: '{"type":"fixed","month":1,"day":0}', at: ['day'] },
  { date: '{"type":"fixed","month":1,"day":-1}', at: ['day'] },
  { date: '{"type":"fixed","month":1,"day":32}', at: ['day'] },
  { date: '{"type":"fixed","month":2,"day":30}', at: ['day'] },
  { date: '{"type":"fixed","month":4,"day":31}', at: ['day'] },
  { date: '{"type":"fixed","month":11,"day":31}', at: ['day'] },
  { date: '{"type":"fixed","month":1.5,"day":1}', at: ['month'] },
  { date: '{"type":"fixed","month":1,"day":1.5}', at: ['day'] },
  { date: '{"type":"fixed","month":"1","day":1}', at: ['month'] },
  { date: '{"type":"fixed","month":1,"day":"1"}', at: ['day'] },
  { date: '{"type":"fixed","day":1}', at: ['month'] },
  { date: '{"type":"fixed","month":1}', at: ['day'] },
  {
    date: '{"type":"nthWeekday","month":0,"weekday":4,"n":4}',
    at: ['month'],
  },
  {
    date: '{"type":"nthWeekday","month":13,"weekday":4,"n":4}',
    at: ['month'],
  },
  {
    date: '{"type":"nthWeekday","month":1.5,"weekday":4,"n":4}',
    at: ['month'],
  },
  {
    date: '{"type":"nthWeekday","month":11,"weekday":0,"n":4}',
    at: ['weekday'],
  },
  {
    date: '{"type":"nthWeekday","month":11,"weekday":8,"n":4}',
    at: ['weekday'],
  },
  {
    date: '{"type":"nthWeekday","month":11,"weekday":1.5,"n":4}',
    at: ['weekday'],
  },
  {
    date: '{"type":"nthWeekday","month":11,"weekday":"4","n":4}',
    at: ['weekday'],
  },
  { date: '{"type":"nthWeekday","month":11,"n":4}', at: ['weekday'] },
  { date: '{"type":"nthWeekday","month":11,"weekday":4,"n":0}', at: ['n'] },
  { date: '{"type":"nthWeekday","month":11,"weekday":4,"n":5}', at: ['n'] },
  { date: '{"type":"nthWeekday","month":11,"weekday":4,"n":1.5}', at: ['n'] },
  { date: '{"type":"nthWeekday","month":11,"weekday":4,"n":"4"}', at: ['n'] },
  { date: '{"type":"nthWeekday","month":11,"weekday":4}', at: ['n'] },
  { date: '{"type":"lastWeekday","month":0,"weekday":1}', at: ['month'] },
  { date: '{"type":"lastWeekday","month":13,"weekday":1}', at: ['month'] },
  { date: '{"type":"lastWeekday","weekday":1}', at: ['month'] },
  { date: '{"type":"lastWeekday","month":5,"weekday":0}', at: ['weekday'] },
  { date: '{"type":"lastWeekday","month":5,"weekday":8}', at: ['weekday'] },
  { date: '{"type":"lastWeekday","month":5}', at: ['weekday'] },
  { date: '{"type":"fullMoon","month":8,"day":1}', at: ['type'] },
  { date: '{"month":8,"day":1}', at: ['type'] },
];

/** A holiday's row with these columns in place of its own. */
function holidayWith(columns: Readonly<Record<string, unknown>>): unknown {
  return { ...HOLIDAY_ROW, ...columns };
}

/** The error that a row is refused with. A row that's taken fails the test. */
function refusalOf(row: unknown): Error {
  try {
    parseStoredTheme(row);
  } catch (error) {
    assert(error instanceof Error);
    return error;
  }
  assert.fail('the row was taken');
}

/** What the schema found wrong with a row, from the error's cause. */
function issuesOf(row: unknown): z.ZodError['issues'] {
  const { cause } = refusalOf(row);
  assert(cause instanceof z.ZodError);
  return cause.issues;
}

/** The paths of the values a row is refused for, such as yearly_date.month. */
function refusedAt(row: unknown): string[] {
  return issuesOf(row).map(({ path }) => path.join('.'));
}

describe('parseStoredTheme', () => {
  it("turns a holiday's row into the engine's rule, its name, its artwork and its quotes", () => {
    expect(parseStoredTheme(HOLIDAY_ROW)).toStrictEqual(PICNIC);
  });

  // toStrictEqual, unlike toEqual, tells a field that's undefined from none.
  it("turns a season's row into a rule with no lead or trail days at all", () => {
    expect(parseStoredTheme(SEASON_ROW)).toStrictEqual({
      ...PICNIC,
      rule: {
        key: 'mud',
        kind: 'season',
        date: { type: 'fixed', month: 4, day: 3 },
        priority: 300,
      },
      name: 'Mud Season',
    });
  });

  it('takes every rule that the migrations seed', async () => {
    const db = await openMigratedDatabase();
    const rows = db.prepare('SELECT * FROM theme_rules ORDER BY key').all();

    const keys = rows.map((row) => parseStoredTheme(row).rule.key);

    expect(keys).toEqual([
      'christmas',
      'columbusday',
      'easter',
      'fall',
      'fathersday',
      'halloween',
      'july4',
      'laborday',
      'memorialday',
      'mothersday',
      'newyear',
      'presidentsday',
      'spring',
      'stpatricks',
      'summer',
      'thanksgiving',
      'valentines',
      'veteransday',
      'winter',
    ]);
  });

  it.each(DATES)('takes $day', ({ date }) => {
    const row = holidayWith({ yearly_date: JSON.stringify(date) });

    expect(parseStoredTheme(row).rule.date).toStrictEqual(date);
  });

  it.each([
    { leadDays: 0, trailDays: 365 },
    { leadDays: 365, trailDays: 0 },
  ])(
    'takes $leadDays lead days and $trailDays trail days',
    ({ leadDays, trailDays }) => {
      const row = holidayWith({ lead_days: leadDays, trail_days: trailDays });

      expect(parseStoredTheme(row).rule).toMatchObject({ leadDays, trailDays });
    },
  );

  it.each([0, -5, 1_000_000])('takes a priority of %i', (priority) => {
    expect(parseStoredTheme(holidayWith({ priority })).rule.priority).toBe(
      priority,
    );
  });

  // Zod counts code points, so a basket is one character, though it's two
  // UTF-16 units. The spaces around the name count too, and stay.
  it.each([
    {
      what: 'a key of 32 characters, a name of 40, an emoji of 16 and 20 quotes of 280 by an author of 80',
      key: 'a-z-0-9'.padEnd(32, 'k'),
      name: ` ${'n'.repeat(38)} `,
      artwork: { type: 'emoji', emoji: '\u{1F9FA}'.repeat(16) },
      quotes: Array.from({ length: 20 }, () => ({
        text: 't'.repeat(280),
        author: 'a'.repeat(80),
      })),
    },
    {
      what: 'one character of each, and one quote',
      key: 'k',
      name: 'n',
      artwork: { type: 'emoji', emoji: '\u{26C4}' },
      quotes: [{ text: 't', author: 'a' }],
    },
    {
      what: 'no quotes',
      key: 'quiet',
      name: 'Quiet Day',
      artwork: { type: 'emoji', emoji: '\u{1F92B}' },
      quotes: [],
    },
  ])('takes $what', ({ key, name, artwork, quotes }) => {
    const row = holidayWith({
      key,
      name,
      artwork: JSON.stringify(artwork),
      quotes: JSON.stringify(quotes),
    });

    expect(parseStoredTheme(row)).toStrictEqual({
      rule: { ...PICNIC.rule, key },
      name,
      artwork,
      quotes,
    });
  });

  it("drops a field it doesn't know, in the row and in each column's JSON", () => {
    const row = holidayWith({
      enabled: 1,
      yearly_date: '{"type":"fixed","month":8,"day":1,"year":2026}',
      artwork: '{"type":"emoji","emoji":"\u{1F9FA}","alt":"A basket"}',
      quotes:
        '[{"text":"Bring a blanket.","author":"Alex Example","year":1856}]',
    });

    expect(parseStoredTheme(row)).toStrictEqual(PICNIC);
  });
});

describe('parseStoredTheme, given a row it refuses', () => {
  it('names the rule by its key, with what the schema found as the cause', () => {
    const error = refusalOf({ ...SEASON_ROW, priority: 1.5 });

    expect(error.message).toBe('theme rule "mud" is invalid');
    expect(error.cause).toBeInstanceOf(z.ZodError);
  });

  it.each([
    { what: 'has no key', row: holidayWith({ key: undefined }) },
    { what: 'has a number for a key', row: holidayWith({ key: 4 }) },
    { what: "isn't a row at all", row: undefined },
  ])(
    'says that a rule without a text key is invalid when it $what',
    ({ row }) => {
      expect(refusalOf(row).message).toBe(
        'a theme rule without a text key is invalid',
      );
    },
  );

  it.each(REFUSED_DATES)('refuses the date $date at $at', ({ date, at }) => {
    expect(refusedAt(holidayWith({ yearly_date: date }))).toEqual(
      at.map((field) => `yearly_date.${field}`),
    );
  });

  it("says that Feb 30 isn't a day of the month", () => {
    const issues = issuesOf(
      holidayWith({ yearly_date: '{"type":"fixed","month":2,"day":30}' }),
    );

    expect(issues).toMatchObject([
      { path: ['yearly_date', 'day'], message: 'Not a day of the month' },
    ]);
  });

  // One column wrong in each, and refused for that column alone.
  it.each([
    { what: 'a date that is a list', columns: { yearly_date: '["easter"]' } },
    { what: 'a date that is a string', columns: { yearly_date: '"easter"' } },
    { what: 'lead days of -1', columns: { lead_days: -1 } },
    { what: 'lead days of 366', columns: { lead_days: 366 } },
    { what: 'half a lead day', columns: { lead_days: 0.5 } },
    { what: 'lead days as text', columns: { lead_days: '5' } },
    { what: 'no lead days', columns: { lead_days: null } },
    { what: 'trail days of -1', columns: { trail_days: -1 } },
    { what: 'trail days of 366', columns: { trail_days: 366 } },
    { what: 'half a trail day', columns: { trail_days: 0.5 } },
    { what: 'trail days as text', columns: { trail_days: '2' } },
    { what: 'no trail days', columns: { trail_days: null } },
    { what: 'a kind off the list', columns: { kind: 'birthday' } },
    { what: 'a priority of 1.5', columns: { priority: 1.5 } },
    { what: 'a priority as text', columns: { priority: '200' } },
    { what: 'an empty key', columns: { key: '' } },
    { what: 'a key with a capital', columns: { key: 'Picnic' } },
    { what: 'a key with a space inside', columns: { key: 'picnic day' } },
    { what: 'a key with a space at its end', columns: { key: 'picnic ' } },
    { what: 'a key with an underscore', columns: { key: 'picnic_day' } },
    { what: 'a key of 33 characters', columns: { key: 'k'.repeat(33) } },
    { what: 'an empty name', columns: { name: '' } },
    { what: 'a name of 41 characters', columns: { name: 'n'.repeat(41) } },
    { what: 'a number for a name', columns: { name: 4 } },
    { what: 'artwork that is a list', columns: { artwork: '["kite.webp"]' } },
    { what: 'quotes that are an object', columns: { quotes: '{"en":[]}' } },
    {
      what: '21 quotes',
      columns: {
        quotes: JSON.stringify(
          Array.from({ length: 21 }, () => ({ text: 't', author: 'a' })),
        ),
      },
    },
  ])('refuses a holiday with $what', ({ columns }) => {
    expect(refusedAt(holidayWith(columns))).toEqual(Object.keys(columns));
  });

  it.each([
    { what: '0 lead days', columns: { lead_days: 0 } },
    { what: '0 trail days', columns: { trail_days: 0 } },
  ])('refuses a season with $what', ({ columns }) => {
    expect(refusedAt({ ...SEASON_ROW, ...columns })).toEqual(
      Object.keys(columns),
    );
  });

  // Never with the parser's own message, which quotes the text, because the
  // server logs what's wrong with a rule.
  it.each(['yearly_date', 'artwork', 'quotes'])(
    "refuses a row whose %s isn't JSON, and says so without the text",
    (column) => {
      const issues = issuesOf(holidayWith({ [column]: 'Bring a blanket.' }));

      expect(issues).toMatchObject([{ path: [column], message: 'Not JSON' }]);
    },
  );

  it.each([
    {
      what: 'of an unknown type',
      artwork: { type: 'image', emoji: '\u{1F9FA}' },
      at: 'type',
    },
    { what: 'with no emoji', artwork: { type: 'emoji' }, at: 'emoji' },
    {
      what: 'with an empty emoji',
      artwork: { type: 'emoji', emoji: '' },
      at: 'emoji',
    },
    {
      what: 'with an emoji of 17 characters',
      artwork: { type: 'emoji', emoji: '\u{1F9FA}'.repeat(17) },
      at: 'emoji',
    },
  ])('refuses artwork $what', ({ artwork, at }) => {
    const row = holidayWith({ artwork: JSON.stringify(artwork) });

    expect(refusedAt(row)).toEqual([`artwork.${at}`]);
  });

  // The second quote of two, so that every quote is checked, not the first.
  it.each([
    { what: 'with no text', quote: { author: 'a' }, at: '1.text' },
    { what: 'with no author', quote: { text: 't' }, at: '1.author' },
    {
      what: 'with an empty text',
      quote: { text: '', author: 'a' },
      at: '1.text',
    },
    {
      what: 'with an empty author',
      quote: { text: 't', author: '' },
      at: '1.author',
    },
    {
      what: 'with a text of 281 characters',
      quote: { text: 't'.repeat(281), author: 'a' },
      at: '1.text',
    },
    {
      what: 'with an author of 81 characters',
      quote: { text: 't', author: 'a'.repeat(81) },
      at: '1.author',
    },
    { what: 'that is plain text', quote: 'Bring a blanket.', at: '1' },
  ])('refuses a quote $what', ({ quote, at }) => {
    const row = holidayWith({
      quotes: JSON.stringify([{ text: 't', author: 'a' }, quote]),
    });

    expect(refusedAt(row)).toEqual([`quotes.${at}`]);
  });
});
