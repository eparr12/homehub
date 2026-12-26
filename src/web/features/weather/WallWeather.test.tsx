import { act, type RenderResult, screen, within } from '@testing-library/react';
import type { ComponentType } from 'react';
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
import { WallWeather, WallWeatherTile } from './WallWeather.tsx';

const LOADING = 'Loading the weather…';
const NOT_HERE_YET = 'The weather appears once the server has it.';
const NOT_SET_UP = 'Set HOME_LOCATION on the server to see the weather here.';
const NO_FORECAST = 'No forecast right now.';

// The minute as a literal, so that a slip in the code's own constant fails a
// test.
const JUST_BEFORE_A_MINUTE_MS = 59_999;
const THE_LAST_MS = 1;
const AN_HOUR_MS = 3_600_000;

// 10:40 PM on Dec 23, 2026, a Wednesday, at home in New York.
const NOW = '2026-12-23T22:40:00-05:00';
const AN_HOUR_AGO = '2026-12-23T21:40:00-05:00';
const SIX_HOURS_AGO = '2026-12-23T16:40:00-05:00';
const TWENTY_SECONDS_LATER = '2026-12-23T22:40:20-05:00';

const BLIZZARD: Warning = {
  event: 'Blizzard Warning',
  endsAt: '2026-12-24T06:00:00-05:00',
  instruction: null,
};
const FLOOD: Warning = {
  event: 'Flood Warning',
  endsAt: null,
  instruction: null,
};
const WIND: Warning = {
  event: 'Wind Advisory',
  endsAt: '2026-12-24T18:00:00-05:00',
  instruction: null,
};

/** An hour of a night's snow, with 7° on its thermometer. */
function snowAt(startsAt: string, precipitationChance: number) {
  return {
    startsAt,
    temperature: 7,
    precipitationChance,
    condition: 'snow',
    text: 'Snow',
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
      name: 'Tonight',
      startsAt: '2026-12-23T18:00:00-05:00',
      endsAt: '2026-12-24T06:00:00-05:00',
      temperature: -2,
      precipitationChance: 65,
      condition: 'snow',
      text: 'Snow Likely',
      isDay: false,
    },
    {
      name: 'Thursday',
      startsAt: '2026-12-24T06:00:00-05:00',
      endsAt: '2026-12-24T18:00:00-05:00',
      temperature: 18,
      precipitationChance: 9,
      condition: 'cloudy',
      text: 'Mostly Cloudy',
      isDay: true,
    },
    {
      name: 'Thursday Night',
      startsAt: '2026-12-24T18:00:00-05:00',
      endsAt: '2026-12-25T06:00:00-05:00',
      temperature: -7,
      precipitationChance: 0,
      condition: 'clear',
      text: 'Clear',
      isDay: false,
    },
  ],
};
// 36 hours, the first of which is over, each 1° colder than the one before it.
const HOURS: Forecast['hours'] = Array.from({ length: 36 }, (_, index) => ({
  ...snowAt(
    new Date(
      Date.parse('2026-12-23T21:00:00-05:00') + index * AN_HOUR_MS,
    ).toISOString(),
    [95, 85, 10, 9][index] ?? 0,
  ),
  temperature: 30 - index,
  condition: ['ice', 'snow', 'rain', 'fog', 'clear'][index] ?? 'cloudy',
  text: ['Ice', 'Snow', 'Rain', 'Fog', 'Clear'][index] ?? 'Cloudy',
}));
// A quiet night, as the server answers it.
const ANSWER: WeatherAnswer = {
  isSetUp: true,
  forecast: FORECAST,
  warnings: { checkedAt: NOW, active: [] },
  radar: null,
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
  radar: null,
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

// Whatever has an edge on all four sides.
const EDGED = ['1px_0', '-1px_0', '0_1px', '0_-1px']
  .map((offset) => `[class*="drop-shadow(${offset}_var(--text-muted))"]`)
  .join('');

/** ANSWER with a forecast that came at that instant, as its warnings did. */
function answerOf(instant: string): WeatherAnswer {
  return {
    ...ANSWER,
    forecast: { ...FORECAST, updatedAt: instant },
    warnings: { checkedAt: instant, active: [] },
  };
}

/** A radar with one picture, from that instant. */
function radarAt(instant: string): WeatherAnswer['radar'] {
  return {
    mapPath: '/media/weather/map.webp',
    frames: [{ at: instant, path: '/media/weather/radar-1.webp' }],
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
  Card: ComponentType = WallWeatherTile,
): Promise<{ readonly app: AppData; readonly view: RenderResult }> {
  const clock = createRunningClock(Date.parse(now));
  const app: AppData = { ...createTestAppData(), now: clock.now };
  if (answer !== null) await keepAnswer(app, answer);
  const view = renderInApp(<Card />, app);
  await settleUntil(() => screen.queryByText(LOADING) === null);
  return { app, view };
}

/** Renders the open card as renderCard does the one on the grid. */
async function renderOpenCard(
  answer: WeatherAnswer | null,
  now = NOW,
): Promise<RenderResult> {
  const { view } = await renderCard(answer, now, WallWeather);
  return view;
}

/** Keeps an answer in the wall's database, as useWeatherRefresh does. */
async function keepAnswer(app: AppData, answer: WeatherAnswer): Promise<void> {
  await app.db.meta.put({ key: 'weatherAnswer', value: answer });
}

/** Every text on the card in the page's order, one for each element that has a text of its own. */
function readCard({ container }: Pick<RenderResult, 'container'>) {
  return [...container.querySelectorAll('*')]
    .filter(({ childNodes }) =>
      [...childNodes].some(({ nodeType }) => nodeType === Node.TEXT_NODE),
    )
    .map(({ textContent }) => textContent);
}

/** What each item says of the open card's list, or region with a list, that has this name. */
function readItems(role: 'list' | 'region', name: string): string[] {
  return within(screen.getByRole(role, { name }))
    .getAllByRole('listitem')
    .map((container) => readCard({ container }).join(' '));
}

/** The text of whatever has a class, or all of several, in the page's order. */
function readClass({ container }: RenderResult, selector: string) {
  return [...container.querySelectorAll(selector)].map(
    ({ textContent }) => textContent,
  );
}

beforeEach(() => {
  fakeTimersForDexie();
  vi.stubEnv('TZ', 'America/New_York');
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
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

    expect(readClass(view, EDGED)).toEqual([SNOW_CLOUD]);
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

describe('WallWeather', () => {
  const STAY_HOME = 'Stay off the roads.';
  const BLIZZARD_SAID = 'Blizzard Warning until 6 AM Thu';
  const FLOOD_SAID = 'Flood Warning until further notice';
  const WITH_36_HOURS = {
    ...ANSWER,
    forecast: { ...FORECAST, hours: HOURS },
  };
  const AN_HOUR_OLD = {
    ...ANSWER,
    forecast: { ...FORECAST, updatedAt: AN_HOUR_AGO },
  };

  it('has 24 of 36 hours, from the one that goes on, each with its time, its picture, its temperature and a chance of 10% or more', async () => {
    await renderOpenCard(WITH_36_HOURS);

    const hours = readItems('region', 'Next 24 hours');

    expect([hours.length, ...hours.slice(0, 5), hours.at(-1)]).toEqual([
      24,
      'Now 🌨️ 29° 85%',
      '11 PM 🌧️ 28° 10%',
      '12 AM 🌫️ 27°',
      '1 AM 🌙 26°',
      '2 AM ☁️ 25°',
      '9 PM ☁️ 6°',
    ]);
  });

  it('counts its 24 hours by the clock, and has none as Now, when the one that goes on is missing', async () => {
    const hours = HOURS.filter((_, index) => index !== 1);
    await renderOpenCard({ ...ANSWER, forecast: { ...FORECAST, hours } });

    const shown = readItems('region', 'Next 24 hours');

    expect([shown.length, shown[0], shown.at(-1)]).toEqual([
      23,
      '11 PM 🌧️ 28° 10%',
      '9 PM ☁️ 6°',
    ]);
  });

  it("names each hour's picture by the Weather Service's words for screen readers", async () => {
    await renderOpenCard(WITH_36_HOURS);

    const names = screen
      .getAllByRole('img')
      .map((picture) => picture.getAttribute('aria-label'));

    expect(names.slice(0, 4)).toEqual(['Snow', 'Rain', 'Fog', 'Clear']);
  });

  it('has each day with its name, its picture, its words, its chance, its high and its low', async () => {
    await renderOpenCard(ANSWER);

    expect(readItems('region', 'Next 7 days')).toEqual([
      'Tonight 🌨️ Snow Likely 65% -2°',
      'Thursday ☁️ Mostly Cloudy 18° -7°',
    ]);
  });

  it('has the two most serious of three warnings, without one that has ended, and beside each what to do, when the Weather Service says it', async () => {
    await renderOpenCard(
      answerWarning(
        { ...WIND, endsAt: AN_HOUR_AGO },
        { ...BLIZZARD, instruction: STAY_HOME },
        FLOOD,
        WIND,
      ),
    );

    expect(readItems('list', 'Warnings')).toEqual([
      `${BLIZZARD_SAID} ${STAY_HOME}`,
      FLOOD_SAID,
    ]);
  });

  // As the floods of two rivers are. React logs two children with one key.
  it('has both of two warnings that are alike in every word, and logs no error', async () => {
    const logError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);

    await renderOpenCard(answerWarning(FLOOD, FLOOD));

    expect({
      warnings: readItems('list', 'Warnings'),
      logged: logError.mock.calls,
    }).toEqual({ warnings: [FLOOD_SAID, FLOOD_SAID], logged: [] });
  });

  // Whole cards, as the tile's are.
  it.each<{
    readonly given: string;
    readonly answer: WeatherAnswer | null;
    readonly card: readonly string[];
  }>([
    {
      given: 'a warning and a forecast of six hours ago',
      answer: {
        ...answerWarning(BLIZZARD),
        forecast: { ...FORECAST, updatedAt: SIX_HOURS_AGO },
      },
      card: [BLIZZARD_SAID, 'No forecast since 4:40 PM'],
    },
    {
      given: 'a warning of an hour ago and no forecast',
      answer: {
        ...ANSWER,
        forecast: null,
        warnings: { checkedAt: AN_HOUR_AGO, active: [BLIZZARD] },
      },
      card: [BLIZZARD_SAID, NO_FORECAST, 'Last updated 9:40 PM'],
    },
    {
      given: 'a server without a location',
      answer: NO_LOCATION,
      card: [NOT_SET_UP],
    },
    { given: 'no answer yet', answer: null, card: [NOT_HERE_YET] },
  ])('reads, from the top, for $given: $card', async ({ answer, card }) => {
    expect(readCard(await renderOpenCard(answer))).toEqual(card);
  });

  it.each([
    {
      given: 'a forecast of an hour ago',
      answer: AN_HOUR_OLD,
      lines: ['Last updated 9:40 PM'],
    },
    {
      given: 'a new one beside warnings of an hour ago',
      answer: {
        ...ANSWER,
        warnings: { checkedAt: AN_HOUR_AGO, active: [] },
      },
      lines: ['Last updated 9:40 PM'],
    },
    { given: 'a new one beside new warnings', answer: ANSWER, lines: [] },
  ])('has under the days, for $given: $lines', async ({ answer, lines }) => {
    const texts = readCard(await renderOpenCard(answer));

    // The days end with the last one's low.
    expect(texts.slice(texts.indexOf('-7°') + 1)).toEqual(lines);
  });

  // The radar comes from another service than the forecast, so either can be
  // there without the other.
  it.each<{
    readonly given: string;
    readonly changes: Partial<WeatherAnswer>;
    readonly regions: readonly string[];
  }>([
    {
      given: 'a forecast and a radar',
      changes: { radar: radarAt(NOW) },
      regions: ['Next 24 hours', 'Next 7 days', 'Radar'],
    },
    {
      given: 'a radar and no forecast',
      changes: { radar: radarAt(NOW), forecast: null },
      regions: ['Radar'],
    },
    {
      given: 'a radar and a forecast of six hours ago',
      changes: {
        radar: radarAt(NOW),
        forecast: { ...FORECAST, updatedAt: SIX_HOURS_AGO },
      },
      regions: ['Radar'],
    },
    {
      given: 'a forecast and a radar of an hour ago',
      changes: { radar: radarAt(AN_HOUR_AGO) },
      regions: ['Next 24 hours', 'Next 7 days'],
    },
    {
      given: 'a forecast and no radar',
      changes: {},
      regions: ['Next 24 hours', 'Next 7 days'],
    },
  ])('has these regions for $given: $regions', async ({ changes, regions }) => {
    await renderOpenCard({ ...ANSWER, ...changes });

    expect(
      screen
        .queryAllByRole('region')
        .map((region) => region.getAttribute('aria-label')),
    ).toEqual(regions);
  });

  it('says that the weather loads until the kept answer is read', () => {
    const view = renderInApp(<WallWeather />, createTestAppData());

    expect(readCard(view)).toEqual([LOADING]);
  });

  it('moves on as a minute of the clock begins, and not a millisecond before, so a warning until 10:41 PM goes then', async () => {
    await renderOpenCard(
      answerWarning({ ...BLIZZARD, endsAt: '2026-12-23T22:41:00-05:00' }),
      TWENTY_SECONDS_LATER,
    );

    const lists: number[] = [];
    for (const ms of [JUST_BEFORE_A_MINUTE_MS - 20_000, THE_LAST_MS]) {
      await act(() => vi.advanceTimersByTimeAsync(ms));
      lists.push(screen.queryAllByRole('list', { name: 'Warnings' }).length);
    }

    expect(lists).toEqual([1, 0]);
  });

  // By a class, as the tile's last three tests do.
  it.each<{
    readonly what: string;
    /** An hour old and with a warning, unless it says otherwise. */
    readonly answer?: WeatherAnswer;
    readonly selector: string;
    readonly texts: readonly string[];
  }>([
    {
      what: "each day's low and how old the weather is, and nothing else, in the muted color",
      selector: '.text-text-muted',
      texts: ['-2°', '-7°', 'Last updated 9:40 PM'],
    },
    {
      what: 'how old the weather is as small as on the grid',
      selector: '.text-xl.text-text-muted',
      texts: ['Last updated 9:40 PM'],
    },
    {
      what: 'since when there is no forecast as large as a warning',
      answer: answerOf(SIX_HOURS_AGO),
      selector: '.text-3xl',
      texts: ['No forecast since 4:40 PM'],
    },
    {
      what: 'the edge around every picture',
      selector: EDGED,
      texts: ['🌨️', '🌨️', '🌨️', '🌨️', '☁️'],
    },
    {
      what: "a warning, and not what to do, in the card's pill, larger",
      selector: '.rounded-full.bg-text.text-3xl',
      texts: [BLIZZARD_SAID],
    },
    {
      what: "what to do and each day's words cut at two lines",
      selector: '.line-clamp-2',
      texts: [STAY_HOME, 'Snow Likely', 'Mostly Cloudy'],
    },
    {
      what: 'its hours and its days on panels, rounded, with the border and the raised surface',
      selector:
        '.rounded-3xl.border.border-border.bg-surface-raised > ol > :first-child',
      texts: ['Now🌨️7°40%', 'Tonight🌨️Snow Likely65%-2°'],
    },
  ])('has $what', async ({ answer, selector, texts }) => {
    const warned = {
      ...AN_HOUR_OLD,
      warnings: {
        checkedAt: NOW,
        active: [{ ...BLIZZARD, instruction: STAY_HOME }],
      },
    };

    const view = await renderOpenCard(answer ?? warned);

    expect(readClass(view, selector)).toEqual(texts);
  });
});
