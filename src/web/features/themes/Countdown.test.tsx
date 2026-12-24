import { act, isInaccessible, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import type { AppData } from '../../data/app-data.ts';
import { createTestAppData } from '../../data/test-app-data.ts';
import {
  createRunningClock,
  fakeTimersForDexie,
} from '../../data/test-support.ts';
import type { ThemeAnswer } from '../../data/theme-answer.ts';
import { renderInApp, settleUntil } from '../grocery/test-support.tsx';
import { PhoneHolidays } from './PhoneHolidays.tsx';
import { WallCountdown, WallCountdownTile } from './WallCountdown.tsx';

const LOADING = 'Loading the holidays…';
const NOTHING_TO_COUNT =
  'The next holidays appear once this device reaches the server.';
// A quote's whole style once it has faded in: the fade moves opacity alone.
const WHOLE = 'opacity: 1;';

const A_DAY_MS = 86_400_000;
// A quote's turn as a literal, so that a slip in the code's own constant fails
// a test.
const A_TURN_MS = 20_000;
const THIRTEEN_SECONDS_MS = 13_000;
const THE_LAST_MS = 1;
// How far run() moves the timers at a time.
const A_READING_MS = 100;

// Two quotes by one author, which only their words tell apart.
const BLESS_US = {
  text: 'God bless us every one!',
  author: 'Charles Dickens',
};
const HONOUR_CHRISTMAS = {
  text: 'I will honour Christmas in my heart, and try to keep it all the year.',
  author: 'Charles Dickens',
};
const AULD_ACQUAINTANCE = {
  text: 'Should auld acquaintance be forgot, and never brought to mind?',
  author: 'Robert Burns',
};
const CHRISTMAS = {
  key: 'christmas',
  name: 'Christmas',
  date: '2026-12-25',
  artwork: { type: 'emoji', emoji: '🎄' },
  quotes: [BLESS_US, HONOUR_CHRISTMAS],
};
const NEW_YEAR = {
  key: 'newyear',
  name: "New Year's",
  date: '2027-01-01',
  artwork: { type: 'emoji', emoji: '🎉' },
  quotes: [AULD_ACQUAINTANCE],
};
const VALENTINES_DAY = {
  key: 'valentines',
  name: "Valentine's Day",
  date: '2027-02-14',
  artwork: { type: 'emoji', emoji: '💌' },
  quotes: [],
};
const ANSWER: ThemeAnswer = {
  theme: CHRISTMAS,
  upcoming: [CHRISTMAS, NEW_YEAR, VALENTINES_DAY],
  nextChangeAt: '2026-12-24T05:00:00.000Z',
};
const NEW_YEAR_ANSWER: ThemeAnswer = {
  theme: NEW_YEAR,
  upcoming: [NEW_YEAR, VALENTINES_DAY],
  nextChangeAt: '2026-12-27T05:00:00.000Z',
};
// Made up (GIT-7), and both on the one day.
const ALEX = {
  key: 'birthday',
  name: "Alex's birthday",
  date: '2027-05-14',
  artwork: { type: 'emoji', emoji: '🎂' },
  quotes: [],
};
const SAM = { ...ALEX, name: "Sam's birthday" };
// Only a newer server sends artwork of another type.
const PI_DAY = {
  key: 'pi-day',
  name: 'Pi Day',
  date: '2027-03-14',
  artwork: { type: 'image', path: '/media/art/pie.webp', alt: 'A pie' },
  quotes: [],
};

const SCREENS = [
  { place: "the wall's card", Screen: WallCountdownTile },
  { place: 'the open card', Screen: WallCountdown },
  { place: "the phone's view", Screen: PhoneHolidays },
];

/**
 * A device at home, in New York, whose clock reads that instant and runs on
 * with the fake timers, and which has kept that answer, or none.
 */
async function createDevice(now: string, answer: ThemeAnswer | null) {
  vi.stubEnv('TZ', 'America/New_York');
  const clock = createRunningClock(Date.parse(now));
  const app: AppData = { ...createTestAppData(), now: clock.now };
  if (answer !== null) await keepAnswer(app, answer);
  return { app, clock };
}

/** Keeps an answer in the device's database, as the refresher does. */
async function keepAnswer(app: AppData, answer: ThemeAnswer): Promise<void> {
  await app.db.meta.put({ key: 'themeAnswer', value: answer });
}

/** Renders a screen of the device, and waits until it has read its database. */
async function renderScreen(ui: ReactElement, app: AppData): Promise<void> {
  renderInApp(ui, app);
  await settleUntil(() => screen.queryByText(LOADING) === null);
}

/**
 * Runs the timers on, at most 100 ms at a time: React draws what they did only
 * as an act() ends, and Motion fades a quote only from the moment it's drawn.
 */
async function run(ms: number): Promise<void> {
  for (let left = ms; left > 0; left -= A_READING_MS) {
    await act(() => vi.advanceTimersByTimeAsync(Math.min(left, A_READING_MS)));
  }
}

/** The holidays as the ordered list has them: each one's emoji, name, days and date. */
function readList(): string[][] {
  return [...document.querySelectorAll('ol > li')].map((item) =>
    [...item.children].map((part) => part.textContent),
  );
}

/** The quotes in the page, a fading one too: each one's text, the author under it and its style. */
function readQuotes() {
  return screen.queryAllByRole('figure').map((figure) => {
    const [text = '', author = ''] = [...figure.children].map(
      (part) => part.textContent,
    );
    return { text, author, style: figure.style.cssText };
  });
}

/** What a screen reader reads out as it changes. */
function readLiveRegions(): string[] {
  return [...document.querySelectorAll('[role="status"], [aria-live]')].map(
    (region) => region.textContent,
  );
}

/**
 * Runs the timers on and reads the quotes every 100 ms: what showed, one after
 * another, and for how long.
 */
async function watchQuotes(ms: number) {
  const shown: { quotes: string[]; ms: number }[] = [];
  for (let elapsed = 0; elapsed < ms; elapsed += A_READING_MS) {
    await run(A_READING_MS);
    const quotes = readQuotes().map(({ text, style }) =>
      style === WHOLE ? text : `${text} (fading)`,
    );
    const last = shown.at(-1);
    if (last?.quotes.join() === quotes.join()) {
      last.ms += A_READING_MS;
    } else {
      shown.push({ quotes, ms: A_READING_MS });
    }
  }
  return shown;
}

// One fake clock for the whole file, because jsdom and Motion each keep one
// frame loop for the page (CLAUDE.md).
beforeAll(() => {
  fakeTimersForDexie();
});

afterAll(() => {
  vi.useRealTimers();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe.each(SCREENS)('the countdown on $place', ({ Screen }) => {
  it('says that it is loading until the database is read, then lists the holidays with a quote, which no screen reader reads out by itself', async () => {
    const { app } = await createDevice('2026-12-23T14:00:00-05:00', ANSWER);
    renderInApp(<Screen />, app);
    const atFirst = readLiveRegions();

    await settleUntil(() => screen.queryByRole('list') !== null);

    expect({
      atFirst,
      liveRegions: readLiveRegions(),
      holidays: readList(),
      quotes: readQuotes(),
    }).toEqual({
      atFirst: [LOADING],
      liveRegions: [],
      holidays: [
        ['🎄', 'Christmas', '2 days', 'Friday, Dec 25'],
        ['🎉', "New Year's", '9 days', 'Friday, Jan 1'],
        ['💌', "Valentine's Day", '53 days', 'Sunday, Feb 14'],
      ],
      quotes: [{ ...BLESS_US, style: WHOLE }],
    });
  });

  it.each([
    { when: 'no answer is kept', now: '2026-12-23T14:00:00-05:00', kept: null },
    {
      when: 'every holiday in the kept answer is past',
      now: '2027-02-15T00:00:00-05:00',
      kept: ANSWER,
    },
  ])(
    'says that the holidays appear once the device reaches the server, with no quote, while $when',
    async ({ now, kept }) => {
      const { app } = await createDevice(now, kept);

      await renderScreen(<Screen />, app);

      expect({
        sentence: screen.queryByText(NOTHING_TO_COUNT) !== null,
        list: screen.queryByRole('list'),
        quotes: readQuotes(),
      }).toEqual({ sentence: true, list: null, quotes: [] });
    },
  );

  // From the start of a turn, so that the first quote has the whole of it. Each
  // fade takes 0.8 s, and its last reading is the next quote's first, or whole.
  it('shows a quote for 20 s, then fades it out, and only then fades the next one in', async () => {
    const { app } = await createDevice('2026-12-23T14:00:00-05:00', ANSWER);
    await renderScreen(<Screen />, app);

    const shown = await watchQuotes(22_000);

    expect(shown).toEqual([
      { quotes: [BLESS_US.text], ms: 20_000 },
      { quotes: [`${BLESS_US.text} (fading)`], ms: 700 },
      { quotes: [`${HONOUR_CHRISTMAS.text} (fading)`], ms: 800 },
      { quotes: [HONOUR_CHRISTMAS.text], ms: 500 },
    ]);
  });
});

describe('the countdown', () => {
  it('counts down over three midnights without a new answer: 2 days, Tomorrow, Today, and then the next holiday first', async () => {
    const { app, clock } = await createDevice(
      '2026-12-23T23:59:40-05:00',
      ANSWER,
    );
    await renderScreen(<WallCountdownTile />, app);
    const readFirst = () => readList()[0]?.slice(1, 3).join(': ');

    const readings = [readFirst()];
    for (let midnight = 0; midnight < 3; midnight += 1) {
      await run(A_TURN_MS - THE_LAST_MS);
      readings.push(readFirst());
      await run(THE_LAST_MS);
      readings.push(readFirst());
      // To 23:59:40 again: a day of fake timers would run for minutes.
      clock.advance(A_DAY_MS - A_TURN_MS);
    }

    expect(readings).toEqual([
      'Christmas: 2 days',
      'Christmas: 2 days',
      'Christmas: Tomorrow',
      'Christmas: Tomorrow',
      'Christmas: Today',
      'Christmas: Today',
      "New Year's: 6 days",
    ]);
  });

  it('follows a new answer as it is kept', async () => {
    const { app } = await createDevice('2026-12-26T00:00:05-05:00', null);
    await renderScreen(<PhoneHolidays />, app);

    await keepAnswer(app, NEW_YEAR_ANSWER);
    await settleUntil(() => screen.queryByRole('list') !== null);

    expect(readList()).toEqual([
      ['🎉', "New Year's", '6 days', 'Friday, Jan 1'],
      ['💌', "Valentine's Day", '50 days', 'Sunday, Feb 14'],
    ]);
  });

  it('takes its quotes from the next holiday once the one before it is past, without a new answer', async () => {
    const { app } = await createDevice('2026-12-26T09:00:00-05:00', {
      ...ANSWER,
      theme: null,
    });

    await renderScreen(<WallCountdownTile />, app);

    expect(readQuotes()).toEqual([{ ...AULD_ACQUAINTANCE, style: WHOLE }]);
  });

  it('shows the holidays alone while neither the theme nor the next one has a quote', async () => {
    const { app } = await createDevice('2027-02-13T09:00:00-05:00', {
      ...ANSWER,
      theme: null,
      upcoming: [VALENTINES_DAY],
    });

    await renderScreen(<WallCountdownTile />, app);

    expect({ holidays: readList(), quotes: readQuotes() }).toEqual({
      holidays: [['💌', "Valentine's Day", 'Tomorrow', 'Sunday, Feb 14']],
      quotes: [],
    });
  });

  // 13 s into a turn, so that turns counted from each card's own start would
  // change the two quotes 13 s apart.
  it('shows one quote on the card and on the open card, whenever each was opened', async () => {
    const { app } = await createDevice('2026-12-23T14:00:00-05:00', ANSWER);
    await renderScreen(<WallCountdownTile />, app);
    await run(THIRTEEN_SECONDS_MS);
    await renderScreen(<WallCountdown />, app);

    const readings = [readQuotes()];
    for (let turn = 0; turn < 2; turn += 1) {
      await run(A_TURN_MS);
      readings.push(readQuotes());
    }

    expect(readings).toEqual(
      [BLESS_US, HONOUR_CHRISTMAS, BLESS_US].map((quote) => [
        { ...quote, style: WHOLE },
        { ...quote, style: WHOLE },
      ]),
    );
  });

  // React warns in the console of two elements with one key.
  it('lists two birthdays on one day, which share a key and a date', async () => {
    const warn = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { app } = await createDevice('2027-05-13T09:00:00-04:00', {
      ...ANSWER,
      upcoming: [ALEX, SAM],
    });

    await renderScreen(<PhoneHolidays />, app);

    expect({ holidays: readList(), warnings: warn.mock.calls }).toEqual({
      holidays: [
        ['🎂', "Alex's birthday", 'Tomorrow', 'Friday, May 14'],
        ['🎂', "Sam's birthday", 'Tomorrow', 'Friday, May 14'],
      ],
      warnings: [],
    });
  });

  it('hides the emoji from a screen reader, because the name says it all', async () => {
    const { app } = await createDevice('2026-12-23T14:00:00-05:00', ANSWER);

    await renderScreen(<PhoneHolidays />, app);

    expect(
      ['🎄', 'Christmas'].map((text) => isInaccessible(screen.getByText(text))),
    ).toEqual([true, false]);
  });

  // An empty first cell, because without one the grid would move the name to
  // the emoji's place.
  it("keeps the emoji's place for a holiday with artwork of another type", async () => {
    const { app } = await createDevice('2027-03-05T09:00:00-05:00', {
      ...ANSWER,
      upcoming: [PI_DAY],
    });

    await renderScreen(<PhoneHolidays />, app);

    expect(readList()).toEqual([['', 'Pi Day', '9 days', 'Sunday, Mar 14']]);
  });
});
