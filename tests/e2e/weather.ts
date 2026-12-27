import type { Page } from '@playwright/test';
import sharp from 'sharp';
import type { CurrentWeather } from '../../src/server/features/weather/service.ts';

// What the specs that need weather on the wall share: made-up answers, and how
// a page gets one in place of the server's, which has no HOME_LOCATION here and
// so asks nobody for the weather. No time in them is a real place's, and nor is
// the map.

type Forecast = NonNullable<CurrentWeather['forecast']>;
type Hour = Forecast['hours'][number];
type Period = Forecast['periods'][number];
type Radar = NonNullable<CurrentWeather['radar']>;

const WEATHER_PATH = '/api/weather';
const PICTURES_PATH = '/media/weather';
const FIVE_MINUTES_MS = 300_000;
const AN_HOUR_MS = 3_600_000;
const HALF_A_DAY_MS = 12 * AN_HOUR_MS;
// As many as the server keeps.
const HOURS = 36;
const HALF_DAYS = 14;
const RADAR_FRAMES = 13;
const PICTURES_AHEAD = 12;
// As the server's pictures are.
const PICTURE_PX = 702;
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
  radar: null,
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

/**
 * A quiet week from CHRISTMAS_EVE on: sunny every day, with no warning, and a
 * radar with one patch of rain on it.
 */
export const SUNNY_WEEK: CurrentWeather = {
  isSetUp: true,
  forecast: {
    updatedAt: '2026-12-24T16:45:00.000Z',
    hours: listHours('2026-12-24T17:00:00.000Z', (hour) => ({
      temperature: 41,
      precipitationChance: 0,
      condition: 'clear',
      // From noon until 5 PM, and from 7 AM on.
      isDay: hour < 5 || hour >= 19,
    })),
    periods: listSunnyHalfDays('2026-12-24T11:00:00.000Z', [
      'Today',
      'Christmas Day',
      'Saturday',
      'Sunday',
      'Monday',
      'Tuesday',
      'Wednesday',
    ]),
  },
  warnings: { checkedAt: '2026-12-24T16:59:00.000Z', active: [] },
  radar: radarUntil('2026-12-24T16:54:27.000Z'),
  sun: [],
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
  radar: radarUntil('2026-12-24T03:39:27.000Z'),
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
 * Has the page get this weather, and the pictures of its radar, in place of the
 * server's. Call it before the page opens, because the wall asks as it loads.
 */
export async function answerWeather(
  page: Page,
  weather: CurrentWeather,
): Promise<void> {
  await page.route(
    (url) => url.pathname === WEATHER_PATH,
    (route) => route.fulfill({ json: weather }),
  );
  const pictures = weather.radar && (await drawRadar(weather.radar));
  for (const [path, body] of pictures ?? []) {
    await page.route(
      (url) => url.pathname === path,
      (route) => route.fulfill({ body, contentType: 'image/webp' }),
    );
  }
}

/** A radar with a picture for each five minutes of the hour until that instant, and of the hour after it. */
function radarUntil(newest: string): Radar {
  return {
    mapPath: `${PICTURES_PATH}/map.webp`,
    frames: Array.from({ length: RADAR_FRAMES }, (_, index) => {
      const at = after(newest, (index + 1 - RADAR_FRAMES) * FIVE_MINUTES_MS);
      const path = `${PICTURES_PATH}/radar-${String(Date.parse(at))}.webp`;
      return { at, path };
    }),
    ahead: Array.from({ length: PICTURES_AHEAD }, (_, index) => {
      const at = after(newest, (index + 1) * FIVE_MINUTES_MS);
      const name = ['ahead', Date.parse(newest), Date.parse(at)].join('-');
      return { at, path: `${PICTURES_PATH}/${name}.webp` };
    }),
  };
}

/**
 * A radar's pictures by their paths, drawn as on no real day: a map with a
 * river and two roads that cross at the home, with a ring around it, which
 * shows when the map isn't as wide as it's high, and on each picture a round
 * patch of rain, further to the right and in another color than on the one
 * before it. The newest has it over the home, whose dot has to show on it. In
 * the next hour it goes on to the right, and keeps the newest's color.
 */
async function drawRadar({
  mapPath,
  frames,
  ahead,
}: Radar): Promise<ReadonlyMap<string, Buffer>> {
  const map = await draw(`
    <rect width="702" height="702" fill="#dfeccb" />
    <path d="M0 520 L702 440 V560 L0 640 Z" fill="#9cc9ee" />
    <path d="M0 351 H702 M351 0 V702" stroke="#b5533c" stroke-width="6" />
    <circle cx="351" cy="351" r="180" fill="none" stroke="#b5533c" stroke-width="6" />
  `);
  const rains = await Promise.all(
    [...frames, ...ahead].map(async ({ path }, index) => {
      const left = String(51 + index * 25);
      const shade = Math.min(index, frames.length - 1);
      const color = `rgb(${String(shade * 20)}, ${String(250 - shade * 15)}, 60)`;
      const rain = await draw(
        `<circle cx="${left}" cy="300" r="90" fill="${color}" />`,
      );
      return [path, rain] as const;
    }),
  );
  return new Map([[mapPath, map], ...rains]);
}

/** A picture of these shapes, as the server keeps one, transparent where none is. */
function draw(shapes: string): Promise<Buffer> {
  const size = String(PICTURE_PX);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">${shapes}</svg>`;
  return sharp(Buffer.from(svg)).webp({ lossless: true }).toBuffer();
}

/** The forecast's hours from that one on, each as describe says, by how many hours come before it. */
function listHours(
  start: string,
  describe: (
    hour: number,
  ) => Pick<Hour, 'temperature' | 'precipitationChance' | 'condition'> &
    Partial<Pick<Hour, 'isDay'>>,
): Hour[] {
  return Array.from({ length: HOURS }, (_, hour) => ({
    startsAt: after(start, hour * AN_HOUR_MS),
    text: 'Made up',
    isDay: false,
    ...describe(hour),
  }));
}

/** A week from that night on, as the server keeps it, with every text at its longest. */
function listLongestHalfDays(start: string): Period[] {
  return Array.from({ length: HALF_DAYS }, (_, index) => {
    const startsAt = after(start, index * HALF_A_DAY_MS);
    const endsAt = after(startsAt, HALF_A_DAY_MS);
    const isDay = index % 2 === 1;
    return {
      ...halfDay(startsAt, endsAt, isDay ? -18 : -12, isDay),
      name: LONGEST_NAME,
      text: LONGEST_WORDS,
      precipitationChance: 100,
    };
  });
}

/** Sunny days of these names from that morning on, each with its night. */
function listSunnyHalfDays(start: string, names: readonly string[]): Period[] {
  const sunny = { condition: 'clear', text: 'Sunny' } as const;
  return names.flatMap((name, index) => {
    const morning = after(start, index * 2 * HALF_A_DAY_MS);
    const evening = after(morning, HALF_A_DAY_MS);
    const nextMorning = after(evening, HALF_A_DAY_MS);
    return [
      { ...halfDay(morning, evening, 45 + index, true), ...sunny, name },
      { ...halfDay(evening, nextMorning, 28 + index, false), ...sunny },
    ];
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

/** The instant that many milliseconds after this one, or before it for fewer than none. */
function after(instant: string, ms: number): string {
  return new Date(Date.parse(instant) + ms).toISOString();
}
