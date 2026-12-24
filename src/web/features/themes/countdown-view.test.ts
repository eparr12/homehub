import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Holiday, Quote, ThemeAnswer } from '../../data/theme-answer.ts';
import {
  countDown,
  daysUntil,
  describeDate,
  describeDaysLeft,
  pickQuote,
} from './countdown-view.ts';

// 2028 is a leap year, and Dec 31 comes 365 days after Jan 1.
const DAYS_IN_2028 = 366;
const LAST_DAY_OF_2028 = '2028-12-31';
const DAYS_AFTER_JAN_1 = 365;

const TURN_MS = 20_000;
const THE_LAST_MS = 1;

const SHELLEY: Quote = {
  text: 'If Winter comes, can Spring be far behind?',
  author: 'Percy Bysshe Shelley',
};
const EMERSON: Quote = {
  text: 'Adopt the pace of nature: her secret is patience.',
  author: 'Ralph Waldo Emerson',
};
const DICKENS: Quote = {
  text: 'God bless us every one!',
  author: 'Charles Dickens',
};
const MOORE: Quote = {
  text: 'Happy Christmas to all, and to all a good night!',
  author: 'Clement Clarke Moore',
};
const BURNS: Quote = {
  text: 'Should auld acquaintance be forgot, and never brought to mind?',
  author: 'Robert Burns',
};

const CHRISTMAS: Holiday = {
  name: 'Christmas',
  date: '2026-12-25',
  emoji: '🎄',
  quotes: [DICKENS, MOORE],
};
const NEW_YEAR: Holiday = {
  name: "New Year's",
  date: '2027-01-01',
  emoji: '🎉',
  quotes: [BURNS],
};
const VALENTINES_DAY: Holiday = {
  name: "Valentine's Day",
  date: '2027-02-14',
  emoji: '💌',
  quotes: [],
};

/** A kept answer with this theme's quotes, or with no theme, and these holidays to come. */
function answerWith(
  themeQuotes: readonly Quote[] | null,
  holidays: readonly Holiday[] = [CHRISTMAS, NEW_YEAR],
): ThemeAnswer {
  return {
    theme: themeQuotes && { key: 'winter', quotes: themeQuotes },
    upcoming: holidays.map(({ name, date, emoji, quotes }) => ({
      name,
      date,
      artwork: { type: 'emoji', emoji },
      quotes,
    })),
    nextChangeAt: '2026-12-24T05:00:00.000Z',
  };
}

// On Windows, Node keeps the last zone once TZ is removed, so whatever this
// leaves behind, each test that depends on the zone sets its own.
afterEach(() => {
  vi.unstubAllEnvs();
});

describe('daysUntil', () => {
  it.each([
    {
      over: "a month's end",
      now: '2026-11-28T12:00:00-05:00',
      date: '2026-12-03',
      days: 5,
    },
    {
      over: "a year's end",
      now: '2026-12-29T12:00:00-05:00',
      date: '2027-01-01',
      days: 3,
    },
    {
      over: 'Feb 29, 2028',
      now: '2028-02-27T12:00:00-05:00',
      date: '2028-03-02',
      days: 4,
    },
    {
      over: 'Mar 14, 2027, a day of 23 hours,',
      now: '2027-03-13T12:00:00-05:00',
      date: '2027-03-17',
      days: 4,
    },
    {
      over: 'Nov 7, 2027, a day of 25 hours,',
      now: '2027-11-06T12:00:00-04:00',
      date: '2027-11-11',
      days: 5,
    },
  ])('counts over $over as $days days', ({ now, date, days }) => {
    vi.stubEnv('TZ', 'America/New_York');

    expect(daysUntil(date, Date.parse(now))).toBe(days);
  });

  it.each([
    {
      at: 'the last millisecond of the day before',
      now: '2026-12-24T23:59:59.999-05:00',
      days: 1,
    },
    {
      at: "the day's first millisecond",
      now: '2026-12-25T00:00:00.000-05:00',
      days: 0,
    },
    {
      at: "the day's last millisecond",
      now: '2026-12-25T23:59:59.999-05:00',
      days: 0,
    },
    {
      at: "the next day's first millisecond",
      now: '2026-12-26T00:00:00.000-05:00',
      days: -1,
    },
  ])('is $days at $at', ({ now, days }) => {
    vi.stubEnv('TZ', 'America/New_York');

    expect(daysUntil('2026-12-25', Date.parse(now))).toBe(days);
  });

  it('counts one day fewer from each midnight of 2028 on, and the same until the next', () => {
    vi.stubEnv('TZ', 'America/New_York');
    const daysAfterJan1 = Array.from(
      { length: DAYS_IN_2028 },
      (_, index) => index,
    );
    // The device's own midnights, two of which the clocks' changes put 23 and
    // 25 hours after the one before.
    const midnight = (day: number) => new Date(2028, 0, 1 + day).getTime();

    const counts = daysAfterJan1.map((day) => [
      daysUntil(LAST_DAY_OF_2028, midnight(day)),
      daysUntil(LAST_DAY_OF_2028, midnight(day + 1) - THE_LAST_MS),
    ]);

    expect(counts).toEqual(
      daysAfterJan1.map((day) => [
        DAYS_AFTER_JAN_1 - day,
        DAYS_AFTER_JAN_1 - day,
      ]),
    );
  });

  // One instant, on which it's already Christmas in Auckland.
  it.each([
    { zone: 'Pacific/Auckland', days: 0 },
    { zone: 'UTC', days: 1 },
    { zone: 'America/New_York', days: 1 },
    { zone: 'Pacific/Honolulu', days: 1 },
  ])(
    "counts from the device's own date: $days to Christmas in $zone at noon UTC on Dec 24",
    ({ zone, days }) => {
      vi.stubEnv('TZ', zone);

      expect(daysUntil('2026-12-25', Date.parse('2026-12-24T12:00:00Z'))).toBe(
        days,
      );
    },
  );
});

describe('describeDaysLeft', () => {
  it.each([
    { daysLeft: 0, said: 'Today' },
    { daysLeft: 1, said: 'Tomorrow' },
    { daysLeft: 2, said: '2 days' },
    { daysLeft: 9, said: '9 days' },
    { daysLeft: 365, said: '365 days' },
  ])('says "$said" for $daysLeft', ({ daysLeft, said }) => {
    expect(describeDaysLeft(daysLeft)).toBe(said);
  });
});

describe('describeDate', () => {
  it.each(['Pacific/Honolulu', 'UTC', 'Pacific/Auckland'])(
    'says "Friday, Dec 25" for 2026-12-25 in %s',
    (zone) => {
      vi.stubEnv('TZ', zone);

      expect(describeDate('2026-12-25')).toBe('Friday, Dec 25');
    },
  );
});

describe('countDown', () => {
  it("gives each holiday its days left, today's included", () => {
    vi.stubEnv('TZ', 'America/New_York');
    const answer = answerWith([], [CHRISTMAS, NEW_YEAR, VALENTINES_DAY]);

    const holidays = countDown(answer, Date.parse('2026-12-25T18:00:00-05:00'));

    expect(holidays).toEqual([
      { ...CHRISTMAS, daysLeft: 0 },
      { ...NEW_YEAR, daysLeft: 7 },
      { ...VALENTINES_DAY, daysLeft: 51 },
    ]);
  });

  it("leaves yesterday's holiday out from the midnight after it", () => {
    vi.stubEnv('TZ', 'America/New_York');
    const answer = answerWith([], [CHRISTMAS, NEW_YEAR, VALENTINES_DAY]);

    const holidays = countDown(answer, Date.parse('2026-12-26T00:00:00-05:00'));

    expect(holidays).toEqual([
      { ...NEW_YEAR, daysLeft: 6 },
      { ...VALENTINES_DAY, daysLeft: 50 },
    ]);
  });

  it('comes out empty once every holiday in the answer is past', () => {
    vi.stubEnv('TZ', 'America/New_York');
    const answer = answerWith([], [CHRISTMAS, NEW_YEAR]);

    const holidays = countDown(answer, Date.parse('2027-01-02T00:00:00-05:00'));

    expect(holidays).toEqual([]);
  });
});

describe('pickQuote', () => {
  // The turns count from the epoch, so the first here takes the first quote.
  // Each answer has New Year's to come as well, whose quote isn't due yet.
  it.each([
    {
      given: "the season's quotes, then the holiday's",
      answer: answerWith([SHELLEY, EMERSON]),
      next: CHRISTMAS,
      picked: [SHELLEY, EMERSON, DICKENS, MOORE, SHELLEY, EMERSON],
    },
    {
      given: "a holiday's own, while its theme shows",
      answer: answerWith(CHRISTMAS.quotes),
      next: CHRISTMAS,
      picked: [DICKENS, MOORE, DICKENS, MOORE, DICKENS, MOORE],
    },
    {
      given: "the next holiday's, while no theme shows",
      answer: answerWith(null),
      next: CHRISTMAS,
      picked: [DICKENS, MOORE, DICKENS, MOORE, DICKENS, MOORE],
    },
    {
      given: 'none, while neither has any',
      answer: answerWith([]),
      next: VALENTINES_DAY,
      picked: [
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
      ],
    },
  ])(
    'gives six turns in a row, round and round, $given',
    ({ answer, next, picked }) => {
      const turns = picked.map((_, turn) =>
        pickQuote(answer, next, turn * TURN_MS, TURN_MS),
      );

      expect(turns).toEqual(picked);
    },
  );

  it('keeps a quote until its turn is over', () => {
    const answer = answerWith([SHELLEY, EMERSON]);

    const turn = [TURN_MS, 2 * TURN_MS - THE_LAST_MS, 2 * TURN_MS].map(
      (nowMs) => pickQuote(answer, CHRISTMAS, nowMs, TURN_MS),
    );

    expect(turn).toEqual([EMERSON, EMERSON, DICKENS]);
  });
});
