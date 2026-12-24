import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBirthdayRules } from './birthdays.ts';
import type { HolidayRule, SeasonRule, ThemeRule } from './engine.ts';
import { createFindPhotoThemes, type FindPhotoThemes } from './photo-themes.ts';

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

// Made up, on one day in fall.
const BIRTHDAYS = [
  { name: 'Alex', month: 11, day: 7 },
  { name: 'Sam', month: 11, day: 7 },
];

// In no holiday's window.
const A_FALL_DAY = '2026-11-15T10:20:30';

/** A stored rule as the service hands it on, shown under its own key. */
function shown(rule: ThemeRule) {
  return { ...rule, shown: { key: rule.key } };
}

/** Finds themes by four stored rules, out of order, and two birthdays. */
function createFinder(): FindPhotoThemes {
  return createFindPhotoThemes([
    ...[WINTER, THANKSGIVING, FALL, CHRISTMAS].map(shown),
    ...createBirthdayRules(BIRTHDAYS),
  ]);
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("a photo's themes, by the time it was taken", () => {
  it.each([
    {
      takenLocal: '2026-11-30T23:59:59',
      themes: ['fall'],
      second: "the last before Christmas's lead days",
    },
    {
      takenLocal: '2026-12-01T00:00:00',
      themes: ['christmas', 'fall'],
      second: 'the first of them',
    },
    {
      takenLocal: '2026-12-25T23:59:59',
      themes: ['christmas', 'winter'],
      second: "Christmas Day's last",
    },
    {
      takenLocal: '2026-12-26T00:00:00',
      themes: ['winter'],
      second: 'the first after it',
    },
  ])(
    "are $themes at $takenLocal by the camera's clock, $second",
    ({ takenLocal, themes }) => {
      // Far from UTC, so that a day that went through the server's own zone
      // shows on CI too, which runs on UTC.
      vi.stubEnv('TZ', 'Pacific/Auckland');

      expect(createFinder()(takenLocal, [])).toEqual(themes);
    },
  );

  it('are birthday, once, on a day that two birthdays share', () => {
    expect(createFinder()('2026-11-07T18:30:00', [])).toEqual([
      'birthday',
      'fall',
    ]);
  });
});

describe("a photo's themes, by its keywords", () => {
  it('have the theme that a keyword names in another letter case', () => {
    expect(createFinder()(A_FALL_DAY, ['Lake', 'ChristMAS'])).toEqual([
      'christmas',
      'fall',
    ]);
  });

  it.each([
    { keyword: 'christmas tree', why: 'which only starts with a key' },
    { keyword: 'xmas', why: 'which is no key' },
    { keyword: '', why: 'an empty one' },
    { keyword: 'birthday-1', why: "a birthday rule's own key" },
  ])("gain nothing from the keyword '$keyword', $why", ({ keyword }) => {
    expect(createFinder()(A_FALL_DAY, [keyword])).toEqual(['fall']);
  });

  it('have a theme once that the day and two keywords all give', () => {
    const themes = createFinder()('2026-12-10T08:00:00', [
      'Christmas',
      'CHRISTMAS',
    ]);

    expect(themes).toEqual(['christmas', 'fall']);
  });

  it('are those of its keywords alone for a photo with no date', () => {
    expect(createFinder()(null, ['Winter', 'Birthday'])).toEqual([
      'birthday',
      'winter',
    ]);
  });
});

describe('the themes of several photos', () => {
  // One finder for them all, as the service has. Thanksgiving is on Nov 26 in
  // 2026 and on Nov 25 in 2027.
  it("are each photo's own, on one day, on another of its month and on its date a year later", () => {
    const findThemes = createFinder();

    const themes = [
      findThemes('2026-11-26T12:00:00', ['Winter']),
      findThemes('2026-11-26T19:45:00', []),
      findThemes('2026-11-15T12:00:00', []),
      findThemes('2027-11-26T12:00:00', []),
      findThemes('2026-12-26T12:00:00', []),
    ];

    expect(themes).toEqual([
      ['fall', 'thanksgiving', 'winter'],
      ['fall', 'thanksgiving'],
      ['fall'],
      ['fall'],
      ['winter'],
    ]);
  });
});
