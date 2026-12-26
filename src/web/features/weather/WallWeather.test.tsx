import { act, type RenderResult, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppData } from '../../data/app-data.ts';
import { createTestAppData } from '../../data/test-app-data.ts';
import {
  createRunningClock,
  fakeTimersForDexie,
} from '../../data/test-support.ts';
import type {
  Forecast,
  Warning,
  WeatherAnswer,
} from '../../data/weather-answer.ts';
import { renderInApp, settleUntil } from '../grocery/test-support.tsx';
import { WallWeatherTile } from './WallWeather.tsx';

const LOADING = 'Loading the weather…';
const NOT_HERE_YET = 'The weather appears once the server has it.';
const NOT_SET_UP = 'Set HOME_LOCATION on the server to see the weather here.';

// The minute as a literal, so that a slip in the code's own constant fails a
// test.
const JUST_BEFORE_A_MINUTE_MS = 59_999;
const THE_LAST_MS = 1;

// 10:40 PM on Dec 23, 2026, a Wednesday, at home in New York.
const NOW = '2026-12-23T22:40:00-05:00';
const AN_HOUR_AGO = '2026-12-23T21:40:00-05:00';
const SIX_HOURS_AGO = '2026-12-23T16:40:00-05:00';
const TWENTY_SECONDS_LATER = '2026-12-23T22:40:20-05:00';

const BLIZZARD: Warning = {
  event: 'Blizzard Warning',
  endsAt: '2026-12-24T06:00:00-05:00',
};
const FLOOD: Warning = { event: 'Flood Warning', endsAt: null };
const WIND: Warning = {
  event: 'Wind Advisory',
  endsAt: '2026-12-24T18:00:00-05:00',
};

/** An hour of a night's snow, with 7° on its thermometer. */
function snowAt(startsAt: string, precipitationChance: number) {
  return {
    startsAt,
    temperature: 7,
    precipitationChance,
    condition: 'snow',
    isDay: false,
  };
}

const FORECAST: Forecast = {
  updatedAt: NOW,
  hours: [
    snowAt('2026-12-23T22:00:00-05:00', 40),
    snowAt('2026-12-23T23:00:00-05:00', 85),
    snowAt('2026-12-24T00:00:00-05:00', 20),
  ],
  periods: [
    {
      startsAt: '2026-12-23T18:00:00-05:00',
      endsAt: '2026-12-24T06:00:00-05:00',
      temperature: -2,
      isDay: false,
    },
    {
      startsAt: '2026-12-24T06:00:00-05:00',
      endsAt: '2026-12-24T18:00:00-05:00',
      temperature: 18,
      isDay: true,
    },
  ],
};
// A quiet night, as the server answers it.
const ANSWER: WeatherAnswer = {
  isSetUp: true,
  forecast: FORECAST,
  warnings: { checkedAt: NOW, active: [] },
  sun: [
    {
      sunrise: '2026-12-23T07:48:40-05:00',
      morningGoldEnds: '2026-12-23T08:36:55-05:00',
      eveningGoldStarts: '2026-12-23T15:53:21-05:00',
      sunset: '2026-12-23T16:40:12-05:00',
    },
    {
      sunrise: '2026-12-24T07:49:05-05:00',
      morningGoldEnds: '2026-12-24T08:37:19-05:00',
      eveningGoldStarts: '2026-12-24T15:54:02-05:00',
      sunset: '2026-12-24T16:41:07-05:00',
    },
  ],
};
const JUST_STARTED: WeatherAnswer = {
  ...ANSWER,
  forecast: null,
  warnings: null,
};
const NO_LOCATION: WeatherAnswer = {
  isSetUp: false,
  forecast: null,
  warnings: null,
  sun: [],
};

// What the lines of the card say of each part of ANSWER.
const TIME = '10:40 PM';
const DAY = 'Wednesday, Dec 23';
const SNOW_CLOUD = '🌨️';
const DEGREES = '7°';
const HIGH_AND_LOW = 'Low -2° · Tomorrow 18°';
const SNOW = 'Snow until 12 AM Thu · 85%';
const DRY = 'No rain or snow in the next 12 hours';
const LIGHT = 'Sunrise 7:49 AM · golden until 8:37 AM';

/** ANSWER with a forecast that came at that instant, as its warnings did. */
function answerOf(instant: string): WeatherAnswer {
  return {
    ...ANSWER,
    forecast: { ...FORECAST, updatedAt: instant },
    warnings: { checkedAt: instant, active: [] },
  };
}

/** ANSWER with these warnings in force. */
function answerWarning(...active: Warning[]): WeatherAnswer {
  return { ...ANSWER, warnings: { checkedAt: NOW, active } };
}

/** Renders the card on a wall whose clock starts at that instant and runs on, and which has kept that answer, or none. */
async function renderCard(
  answer: WeatherAnswer | null,
  now = NOW,
): Promise<{ readonly app: AppData; readonly view: RenderResult }> {
  const clock = createRunningClock(Date.parse(now));
  const app: AppData = { ...createTestAppData(), now: clock.now };
  if (answer !== null) await keepAnswer(app, answer);
  const view = renderInApp(<WallWeatherTile />, app);
  await settleUntil(() => screen.queryByText(LOADING) === null);
  return { app, view };
}

/** Keeps an answer in the wall's database, as useWeatherRefresh does. */
async function keepAnswer(app: AppData, answer: WeatherAnswer): Promise<void> {
  await app.db.meta.put({ key: 'weatherAnswer', value: answer });
}

/** Every text on the card in the page's order, one for each element that has a text of its own. */
function readCard({ container }: RenderResult): (string | null)[] {
  return [...container.querySelectorAll('*')]
    .filter(({ childNodes }) =>
      [...childNodes].some(({ nodeType }) => nodeType === Node.TEXT_NODE),
    )
    .map(({ textContent }) => textContent);
}

beforeEach(() => {
  fakeTimersForDexie();
  vi.stubEnv('TZ', 'America/New_York');
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('WallWeatherTile', () => {
  // Whole cards, so that a line which shouldn't be there shows too.
  it.each<{
    readonly given: string;
    readonly answer: WeatherAnswer | null;
    readonly card: readonly string[];
  }>([
    {
      given: 'a day with nothing wrong',
      answer: ANSWER,
      card: [TIME, DAY, SNOW_CLOUD, DEGREES, HIGH_AND_LOW, SNOW, LIGHT],
    },
    {
      given: 'a clear night',
      answer: {
        ...ANSWER,
        forecast: {
          ...FORECAST,
          hours: [
            { ...snowAt('2026-12-23T22:00:00-05:00', 0), condition: 'clear' },
          ],
        },
      },
      card: [TIME, DAY, '🌙', DEGREES, HIGH_AND_LOW, DRY, LIGHT],
    },
    {
      given: 'one warning',
      answer: answerWarning(BLIZZARD),
      card: [
        TIME,
        DAY,
        SNOW_CLOUD,
        DEGREES,
        HIGH_AND_LOW,
        'Blizzard Warning until 6 AM Thu',
        SNOW,
        LIGHT,
      ],
    },
    {
      given: 'three warnings, of which the most serious has no end',
      answer: answerWarning(FLOOD, BLIZZARD, WIND),
      card: [
        TIME,
        DAY,
        SNOW_CLOUD,
        DEGREES,
        HIGH_AND_LOW,
        'Flood Warning until further notice',
        '+2',
        SNOW,
        LIGHT,
      ],
    },
    {
      given: 'a forecast of an hour ago',
      answer: answerOf(AN_HOUR_AGO),
      card: [
        TIME,
        DAY,
        SNOW_CLOUD,
        DEGREES,
        HIGH_AND_LOW,
        SNOW,
        LIGHT,
        'Last updated 9:40 PM',
      ],
    },
    {
      given: 'a forecast of six hours ago',
      answer: answerOf(SIX_HOURS_AGO),
      card: [TIME, DAY, LIGHT, 'No forecast since 4:40 PM'],
    },
    {
      given: 'a forecast without this hour',
      answer: {
        ...ANSWER,
        forecast: { ...FORECAST, hours: FORECAST.hours.slice(1) },
      },
      card: [TIME, DAY, HIGH_AND_LOW, 'Snow from 11 PM · 85%', LIGHT],
    },
    {
      given: 'a sun with no light left in the answer',
      answer: { ...ANSWER, sun: ANSWER.sun.slice(0, 1) },
      card: [TIME, DAY, SNOW_CLOUD, DEGREES, HIGH_AND_LOW, SNOW],
    },
    {
      given: 'a server that has just started',
      answer: JUST_STARTED,
      card: [TIME, DAY, NOT_HERE_YET],
    },
    {
      given: 'a server that has warnings and no forecast yet, an hour ago',
      answer: {
        ...JUST_STARTED,
        warnings: { checkedAt: AN_HOUR_AGO, active: [BLIZZARD] },
      },
      card: [
        TIME,
        DAY,
        'Blizzard Warning until 6 AM Thu',
        NOT_HERE_YET,
        LIGHT,
        'Last updated 9:40 PM',
      ],
    },
    {
      given: 'a server without a location',
      answer: NO_LOCATION,
      card: [TIME, DAY, NOT_SET_UP],
    },
    {
      given: 'no answer yet',
      answer: null,
      card: [TIME, DAY, NOT_HERE_YET],
    },
  ])('reads, from the top, for $given: $card', async ({ answer, card }) => {
    const { view } = await renderCard(answer);

    expect(readCard(view)).toEqual(card);
  });

  it('has the time and the day while the weather loads', () => {
    const app = {
      ...createTestAppData(),
      now: createRunningClock(Date.parse(NOW)).now,
    };

    const view = renderInApp(<WallWeatherTile />, app);

    expect(readCard(view)).toEqual([TIME, DAY, LOADING]);
  });

  it('moves on as each minute of the clock begins, and not a millisecond before, with what the time ends', async () => {
    const { view } = await renderCard(
      answerWarning({ ...WIND, endsAt: '2026-12-23T22:41:00-05:00' }),
      TWENTY_SECONDS_LATER,
    );

    const cards: (string | null)[][] = [];
    for (const ms of [JUST_BEFORE_A_MINUTE_MS - 20_000, THE_LAST_MS]) {
      await act(() => vi.advanceTimersByTimeAsync(ms));
      cards.push(readCard(view));
    }

    const rest = [DAY, SNOW_CLOUD, DEGREES, HIGH_AND_LOW];
    expect(cards).toEqual([
      [TIME, ...rest, 'Wind Advisory until 10:41 PM', SNOW, LIGHT],
      ['10:41 PM', ...rest, SNOW, LIGHT],
    ]);
  });

  // A screen reader reads out what fills a live region that's already there.
  it('puts a warning into a region with role status that was there without one', async () => {
    const { app } = await renderCard(ANSWER);
    const region = screen.getByRole('status');
    const before = region.textContent;

    await keepAnswer(app, answerWarning(BLIZZARD, WIND));
    await settleUntil(() => region.textContent !== '');

    expect({ before, after: region.textContent }).toEqual({
      before: '',
      after: 'Blizzard Warning until 6 AM Thu+1',
    });
  });

  it('has that region before there is any weather, too', async () => {
    const { app } = await renderCard(null);
    const region = screen.getByRole('status');

    await keepAnswer(app, answerWarning(BLIZZARD));
    await settleUntil(() => region.textContent !== '');

    expect(region.textContent).toBe('Blizzard Warning until 6 AM Thu');
  });

  // jsdom draws nothing and lays nothing out, so the next three read a class.
  it("has an edge of 1 px on each side in the muted text's color around the picture alone", async () => {
    const { view } = await renderCard(ANSWER);
    const sides = ['1px_0', '-1px_0', '0_1px', '0_-1px'].map(
      (offset) => `[class*="drop-shadow(${offset}_var(--text-muted))"]`,
    );

    // Whatever has all four of them.
    const edged = view.container.querySelectorAll(sides.join(''));

    expect([...edged].map((part) => part.textContent)).toEqual([SNOW_CLOUD]);
  });

  it("has a warning alone in the offline badge's colors", async () => {
    const { view } = await renderCard(answerWarning(BLIZZARD, WIND));

    const inThoseColors = view.container.querySelectorAll('.bg-text');

    expect([...inThoseColors].map((part) => part.textContent)).toEqual([
      'Blizzard Warning until 6 AM Thu',
    ]);
  });

  // A name can be longer than any that weather-wall.spec.ts measures, and a
  // second line of it would push the last one off the card.
  it("cuts each line at the bottom where it's too long for one", async () => {
    const { view } = await renderCard({
      ...answerOf(AN_HOUR_AGO),
      warnings: { checkedAt: AN_HOUR_AGO, active: [BLIZZARD] },
    });

    const cut = view.container.querySelectorAll('.truncate');

    expect([...cut].map((line) => line.textContent)).toEqual([
      'Blizzard Warning until 6 AM Thu',
      SNOW,
      LIGHT,
      'Last updated 9:40 PM',
    ]);
  });
});
