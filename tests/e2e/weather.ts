import type { Page } from '@playwright/test';
import type { CurrentWeather } from '../../src/server/features/weather/service.ts';

// What the specs that need weather on the wall share: made-up answers, and how
// a page gets one in place of the server's, which has no HOME_LOCATION here and
// so asks nobody for the weather. No time in them is a real place's.

type Forecast = NonNullable<CurrentWeather['forecast']>;
type Hour = Forecast['hours'][number];
type Period = Forecast['periods'][number];

const WEATHER_PATH = '/api/weather';
const AN_HOUR_MS = 3_600_000;
const HALF_A_DAY_MS = 12 * AN_HOUR_MS;
// As many as the server keeps.
const HOURS = 36;
const HALF_DAYS = 14;
// What the Weather Service calls the third Monday in February.
const LONGEST_NAME = "Washington's Birthday";
// Neither has a limit, so both are longer than the two lines that they get.
const LONGEST_WORDS =
  'Chance Freezing Rain then Showers And Thunderstorms Likely '.repeat(5);
const LONGEST_INSTRUCTION =
  'Stay off the roads, or keep a flashlight, food and water in the car. '.repeat(
    6,
  );

/**
 * The weather at noon at home on Christmas Eve, which is CHRISTMAS_EVE in
 * themes.ts: cloudy, with snow from 5 PM on, under a warning. It's so new that
 * the card doesn't say how old it is.
 */
export const SNOW_ON_CHRISTMAS_EVE: CurrentWeather = {
  isSetUp: true,
  forecast: {
    updatedAt: '2026-12-24T16:45:00.000Z',
    hours: listHours('2026-12-24T17:00:00.000Z', (hour) =>
      hour < 5
        ? { temperature: 31, precipitationChance: 15, condition: 'cloudy' }
        : { temperature: 26, precipitationChance: 90, condition: 'snow' },
    ),
    periods: [
      halfDay('2026-12-24T17:00:00.000Z', '2026-12-24T23:00:00.000Z', 33, true),
      halfDay(
        '2026-12-24T23:00:00.000Z',
        '2026-12-25T11:00:00.000Z',
        24,
        false,
      ),
      halfDay('2026-12-25T11:00:00.000Z', '2026-12-25T23:00:00.000Z', 28, true),
    ],
  },
  warnings: {
    checkedAt: '2026-12-24T16:59:00.000Z',
    active: [warning('Winter Storm Warning', '2026-12-25T18:00:00.000Z')],
  },
  sun: [
    {
      date: '2026-12-24',
      sunrise: '2026-12-24T12:30:00.000Z',
      morningGoldEnds: '2026-12-24T13:15:00.000Z',
      eveningGoldStarts: '2026-12-24T21:00:00.000Z',
      sunset: '2026-12-24T21:45:00.000Z',
    },
  ],
};

/** 10:44 PM at home, a whole minute, as openWithAnswer asks for. */
export const AT_THE_LONGEST_WEATHER = '2026-12-23T22:44:00.000-05:00';

/**
 * An answer with which every line is on the card at once at the instant above,
 * each as long as it gets: the forecast is five hours old, and the sun is up as
 * late as it is near the Arctic Circle. The open card has as much as it can
 * hold, with every text at its longest there too, and its last hours have no
 * picture, because their words name no weather that the server knows.
 */
export const LONGEST_WEATHER: CurrentWeather = {
  isSetUp: true,
  forecast: {
    updatedAt: '2026-12-23T22:44:00.000Z',
    hours: listHours('2026-12-23T22:00:00.000Z', (hour) => ({
      temperature: -12,
      precipitationChance: 100,
      condition: hour < 12 ? 'snow' : hour < 24 ? 'rain' : 'unknown',
    })),
    periods: listLongestHalfDays('2026-12-23T23:00:00.000Z'),
  },
  warnings: {
    checkedAt: '2026-12-24T03:43:00.000Z',
    active: [
      {
        ...warning('Severe Thunderstorm Warning', '2026-12-25T03:45:00.000Z'),
        instruction: LONGEST_INSTRUCTION,
      },
      {
        ...warning('Tropical Storm Warning', null),
        instruction: LONGEST_INSTRUCTION,
      },
      warning('Winter Weather Advisory', '2026-12-25T03:45:00.000Z'),
      warning('Flood Watch', null),
    ],
  },
  sun: [
    {
      date: '2026-12-24',
      sunrise: '2026-12-24T15:49:00.000Z',
      morningGoldEnds: '2026-12-24T16:37:00.000Z',
      eveningGoldStarts: '2026-12-24T17:01:00.000Z',
      sunset: '2026-12-24T17:49:00.000Z',
    },
  ],
};

/**
 * Has the page get this weather in place of the server's. Call it before the
 * page opens, because the wall asks as it loads.
 */
export async function answerWeather(
  page: Page,
  weather: CurrentWeather,
): Promise<void> {
  await page.route(
    (url) => url.pathname === WEATHER_PATH,
    (route) => route.fulfill({ json: weather }),
  );
}

/** The forecast's hours from that one on, each as describe says, by how many hours come before it. */
function listHours(
  start: string,
  describe: (
    hour: number,
  ) => Pick<Hour, 'temperature' | 'precipitationChance' | 'condition'>,
): Hour[] {
  return Array.from({ length: HOURS }, (_, hour) => ({
    startsAt: new Date(Date.parse(start) + hour * AN_HOUR_MS).toISOString(),
    text: 'Made up',
    isDay: false,
    ...describe(hour),
  }));
}

/** A week from that night on, as the server keeps it, with every text at its longest. */
function listLongestHalfDays(start: string): Period[] {
  return Array.from({ length: HALF_DAYS }, (_, index) => {
    const startMs = Date.parse(start) + index * HALF_A_DAY_MS;
    const isDay = index % 2 === 1;
    return {
      ...halfDay(
        new Date(startMs).toISOString(),
        new Date(startMs + HALF_A_DAY_MS).toISOString(),
        isDay ? -18 : -12,
        isDay,
      ),
      name: LONGEST_NAME,
      text: LONGEST_WORDS,
      precipitationChance: 100,
    };
  });
}

/** A day with its high, or a night with its low. */
function halfDay(
  startsAt: string,
  endsAt: string,
  temperature: number,
  isDay: boolean,
): Period {
  return {
    name: 'Made up',
    startsAt,
    endsAt,
    temperature,
    precipitationChance: 0,
    condition: 'cloudy',
    text: 'Made up',
    isDay,
  };
}

function warning(event: string, endsAt: string | null) {
  return { event, endsAt, instruction: null };
}
