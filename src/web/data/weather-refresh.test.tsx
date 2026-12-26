import { renderHook } from '@testing-library/react';
import type { InferResponseType } from 'hono/client';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Problem } from '../../shared/problem.ts';
import {
  type ApiClient,
  ApiClientContext,
  createApiClient,
} from './api-client.ts';
import { AppDataContext } from './app-data.ts';
import { readMeta } from './grocery-db.ts';
import { createTestAppData } from './test-app-data.ts';
import { fakeTimersForDexie } from './test-support.ts';
import { useWeatherRefresh } from './weather-refresh.ts';

const TEST_ORIGIN = 'http://homehub.test';

// Every wait is a literal, so that a slip in a constant fails a test (sync.md,
// A wait is measured on the fake clock against a literal).
const FOUR_SECONDS_MS = 4_000;
const JUST_BEFORE_A_MINUTE_MS = 59_999;
const THE_LAST_MS = 1;
const AN_HOUR_MS = 3_600_000;

// The log's message, as the hook writes it.
const REFRESH_FAILED = 'weather refresh failed';

/** What the route's types say the server answers, so that the samples keep to it. */
type ServerAnswer = InferResponseType<ApiClient['api']['weather']['$get']>;

const FORECAST = {
  updatedAt: '2026-12-24T03:38:00.000Z',
  hours: [
    {
      startsAt: '2026-12-24T03:00:00.000Z',
      temperature: 7,
      precipitationChance: 85,
      condition: 'snow',
      text: 'Light Snow',
      isDay: false,
    },
  ],
  periods: [
    {
      name: 'Tonight',
      startsAt: '2026-12-23T23:00:00.000Z',
      endsAt: '2026-12-24T11:00:00.000Z',
      temperature: -2,
      precipitationChance: 90,
      condition: 'snow',
      text: 'Snow',
      isDay: false,
    },
  ],
} satisfies ServerAnswer['forecast'];
const WARNINGS = {
  checkedAt: '2026-12-24T03:40:00.000Z',
  active: [
    {
      event: 'Blizzard Warning',
      endsAt: '2026-12-24T11:00:00.000Z',
      instruction: 'Stay off the roads.',
    },
  ],
} satisfies ServerAnswer['warnings'];
const RADAR = {
  mapPath: '/media/weather/map.webp',
  frames: [
    {
      at: '2026-12-24T03:29:48.000Z',
      path: '/media/weather/radar-1798082988000.webp',
    },
    {
      at: '2026-12-24T03:35:12.000Z',
      path: '/media/weather/radar-1798083312000.webp',
    },
  ],
  ahead: [
    {
      at: '2026-12-24T03:40:12.000Z',
      path: '/media/weather/ahead-1798083312000-1798083612000.webp',
    },
  ],
} satisfies ServerAnswer['radar'];
const LIGHT = {
  date: '2026-12-24',
  sunrise: '2026-12-24T12:49:05.000Z',
  morningGoldEnds: '2026-12-24T13:37:19.000Z',
  eveningGoldStarts: '2026-12-24T20:54:02.000Z',
  sunset: '2026-12-24T21:41:07.000Z',
};
const ANSWER = {
  isSetUp: true,
  forecast: FORECAST,
  warnings: WARNINGS,
  radar: RADAR,
  sun: [LIGHT],
} satisfies ServerAnswer;
// Two minutes on, with nothing as it was.
const NEXT_ANSWER = {
  isSetUp: true,
  forecast: { ...FORECAST, updatedAt: '2026-12-24T03:40:00.000Z', hours: [] },
  warnings: { checkedAt: '2026-12-24T03:42:00.000Z', active: [] },
  radar: { ...RADAR, frames: RADAR.frames.slice(1) },
  sun: [{ ...LIGHT, date: '2026-12-25' }],
} satisfies ServerAnswer;
const JUST_STARTED = {
  ...NEXT_ANSWER,
  forecast: null,
  warnings: null,
  radar: null,
} satisfies ServerAnswer;
const NO_LOCATION = {
  isSetUp: false,
  forecast: null,
  warnings: null,
  radar: null,
  sun: [],
} satisfies ServerAnswer;
// A flood until further notice, in the far north, where the sun stays down.
const NULLS = {
  ...ANSWER,
  warnings: {
    ...WARNINGS,
    active: [{ event: 'Flood Warning', endsAt: null, instruction: null }],
  },
  sun: [
    {
      date: '2026-12-24',
      sunrise: null,
      morningGoldEnds: null,
      eveningGoldStarts: null,
      sunset: null,
    },
  ],
} satisfies ServerAnswer;
// A newer server's: a field that this version has never heard of at each
// level, and a condition.
const FROM_A_NEWER_SERVER = {
  isSetUp: true,
  forecast: {
    ...FORECAST,
    hours: FORECAST.hours.map((hour) => ({
      ...hour,
      condition: 'aurora',
      wind: 12,
    })),
    periods: FORECAST.periods.map((period) => ({ ...period, wind: 20 })),
    office: 'made up',
  },
  warnings: {
    ...WARNINGS,
    active: WARNINGS.active.map((warning) => ({
      ...warning,
      severity: 'Severe',
    })),
    area: 'made up',
  },
  radar: {
    ...RADAR,
    frames: RADAR.frames.map((frame) => ({ ...frame, station: 'made up' })),
    ahead: RADAR.ahead.map((picture) => ({ ...picture, station: 'made up' })),
    isLate: true,
  },
  sun: [{ ...LIGHT, moonrise: '2026-12-24T22:05:00.000Z' }],
  tide: { isHigh: true },
};

const BUSY: Problem = {
  type: 'about:blank',
  title: 'Service Unavailable',
  status: 503,
  requestId: '8c1d5e2f-6a7b-4c3d-9e0f-1a2b3c4d5e6f',
};

/** What the server gives a request, with the init that carries its signal. */
type Reply = (init?: RequestInit) => Promise<Response>;

function answer(body: object, status = 200): Reply {
  return () => Promise.resolve(Response.json(body, { status }));
}

const NO_ANSWER: Reply = () => Promise.reject(new TypeError('Failed to fetch'));
/** A request that gets nothing until its signal aborts it. */
const HANGS: Reply = (init) =>
  new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => {
      reject(new Error('The request was aborted'));
    });
  });

// fake-indexeddb answers in setImmediate, which these tests leave real (see
// beforeEach), so Dexie moves on in real turns of the event loop while the
// fake clock stands still.
const MAX_TURNS = 1_000;

/** Runs the timers that are due and a real turn until the condition holds, and fails after MAX_TURNS. */
async function until(
  condition: () => boolean | Promise<boolean>,
): Promise<void> {
  for (let turn = 0; turn < MAX_TURNS; turn += 1) {
    await vi.advanceTimersByTimeAsync(0);
    if (await condition()) return;
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
  }
  throw new Error(`The condition didn't hold in ${String(MAX_TURNS)} turns`);
}

/**
 * Renders the hook on a device of its own. Each request gets the next reply,
 * and the last one over and over.
 */
function renderRefresh(replies: readonly Reply[]) {
  const app = createTestAppData();
  const startedAt = Date.now();
  const askedAt: number[] = [];
  const asked: string[] = [];
  const client = createApiClient(TEST_ORIGIN, (input, init) => {
    const reply = replies[askedAt.length] ?? replies.at(-1);
    const { method, url } = new Request(input, init);
    askedAt.push(Date.now() - startedAt);
    asked.push(`${method} ${url}`);
    if (reply === undefined) throw new Error('The test gave no reply');
    return reply(init);
  });
  const { unmount } = renderHook(useWeatherRefresh, {
    wrapper: ({ children }: { readonly children: ReactNode }) => (
      <ApiClientContext value={client}>
        <AppDataContext value={app}>{children}</AppDataContext>
      </ApiClientContext>
    ),
  });
  /** Waits until the hook has done with an answer. The one timer left then is its wait. */
  const untilWaiting = () => until(() => vi.getTimerCount() === 1);
  return {
    db: app.db,
    unmount,
    /** Each request, as its method and its address. */
    asked,
    /** When each went out, in milliseconds since the first render. */
    askedAt,
    kept: () => readMeta(app.db, 'weatherAnswer'),
    untilWaiting,
    /** Runs the clock on to the next request, then until the hook waits again. */
    toNextRequest: async () => {
      const askedBefore = askedAt.length;
      while (askedAt.length === askedBefore) {
        if (vi.getTimerCount() === 0) throw new Error('Nothing asks again');
        await vi.advanceTimersToNextTimerAsync();
      }
      await untilWaiting();
    },
  };
}

/** The same, once the first request is done. */
async function renderFirstRefresh(replies: readonly Reply[]) {
  const wall = renderRefresh(replies);
  await wall.untilWaiting();
  return wall;
}

beforeEach(() => {
  fakeTimersForDexie();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('useWeatherRefresh, when it asks', () => {
  it('asks for the weather at once, and keeps the answer', async () => {
    const wall = await renderFirstRefresh([answer(ANSWER)]);

    expect({
      asked: wall.asked,
      askedAt: wall.askedAt,
      kept: await wall.kept(),
    }).toEqual({
      asked: [`GET ${TEST_ORIGIN}/api/weather`],
      askedAt: [0],
      kept: ANSWER,
    });
  });

  it('asks again a minute after each answer came, and not a millisecond before', async () => {
    const slow = Promise.withResolvers<Response>();
    const wall = renderRefresh([() => slow.promise, answer(NEXT_ANSWER)]);
    await vi.advanceTimersByTimeAsync(FOUR_SECONDS_MS);
    slow.resolve(Response.json(ANSWER));
    await wall.untilWaiting();

    await vi.advanceTimersByTimeAsync(JUST_BEFORE_A_MINUTE_MS);
    const askedBefore = [...wall.askedAt];
    await vi.advanceTimersByTimeAsync(THE_LAST_MS);
    await wall.untilWaiting();
    await wall.toNextRequest();

    expect({
      askedBefore,
      askedAt: wall.askedAt,
      kept: await wall.kept(),
    }).toEqual({
      askedBefore: [0],
      askedAt: [0, 64_000, 124_000],
      kept: NEXT_ANSWER,
    });
  });

  it('asks nothing more once it unmounts between two requests', async () => {
    const wall = await renderFirstRefresh([answer(ANSWER)]);

    wall.unmount();
    await vi.advanceTimersByTimeAsync(AN_HOUR_MS);

    expect(wall.askedAt).toEqual([0]);
  });

  it('asks nothing more once it unmounts during one', async () => {
    const slow = Promise.withResolvers<Response>();
    const wall = renderRefresh([() => slow.promise]);

    wall.unmount();
    slow.resolve(Response.json(ANSWER));
    // Once it's kept, the hook is done with it.
    await until(async () => (await wall.kept()) !== undefined);
    await vi.advanceTimersByTimeAsync(AN_HOUR_MS);

    expect(wall.askedAt).toEqual([0]);
  });
});

describe('useWeatherRefresh, what it keeps', () => {
  it.each([
    { given: 'an answer with nulls in it', body: NULLS },
    { given: 'one from a server that has just started', body: JUST_STARTED },
    { given: 'one from a server without a location', body: NO_LOCATION },
    {
      given:
        'one with fields and a condition that this version has never heard of',
      body: FROM_A_NEWER_SERVER,
    },
    // As after a rollback to a server from before the radar looked ahead. An
    // undefined field isn't in the JSON.
    {
      given: "one whose radar doesn't look ahead",
      body: { ...ANSWER, radar: { ...RADAR, ahead: undefined } },
    },
  ])('keeps all of $given', async ({ body }) => {
    const wall = await renderFirstRefresh([answer(body)]);

    expect(await wall.kept()).toEqual(body);
  });

  // As after a rollback to a server from before it had one.
  it('reads an answer without a radar as one whose radar is null', async () => {
    const wall = await renderFirstRefresh([
      answer({ ...ANSWER, radar: undefined }),
    ]);

    expect(await wall.kept()).toEqual({ ...ANSWER, radar: null });
  });

  // The radar's pictures went with the server that had them, so of a server
  // that has just started its null stays.
  it.each([
    {
      misses: 'the forecast and the warnings',
      body: JUST_STARTED,
      kept: { ...JUST_STARTED, forecast: FORECAST, warnings: WARNINGS },
    },
    {
      misses: 'the forecast alone',
      body: { ...NEXT_ANSWER, forecast: null },
      kept: { ...NEXT_ANSWER, forecast: FORECAST },
    },
    {
      misses: 'the warnings alone',
      body: { ...NEXT_ANSWER, warnings: null },
      kept: { ...NEXT_ANSWER, warnings: WARNINGS },
    },
  ])(
    'has the last ones in the place of $misses that a server which has just started has yet to get',
    async ({ body, kept }) => {
      const wall = await renderFirstRefresh([answer(ANSWER), answer(body)]);

      await wall.toNextRequest();

      expect(await wall.kept()).toEqual(kept);
    },
  );

  it('has nothing old left once the server has lost its location', async () => {
    const wall = await renderFirstRefresh([
      answer(ANSWER),
      answer(NO_LOCATION),
    ]);

    await wall.toNextRequest();

    expect(await wall.kept()).toEqual(NO_LOCATION);
  });
});

describe('useWeatherRefresh, without an answer it can keep', () => {
  it.each([
    { case: 'no answer', reply: NO_ANSWER },
    { case: 'a 503', reply: answer(BUSY, 503) },
    // As it's shaped, but for one instant.
    {
      case: "an answer it can't read",
      reply: answer({
        ...NEXT_ANSWER,
        warnings: { checkedAt: 'soon', active: [] },
      }),
    },
    // And these but for one field, because JSON leaves out an undefined one.
    {
      case: 'an hour without its words',
      reply: answer({
        ...NEXT_ANSWER,
        forecast: {
          ...FORECAST,
          hours: [{ ...FORECAST.hours[0], text: undefined }],
        },
      }),
    },
    {
      case: 'a half-day without its name',
      reply: answer({
        ...NEXT_ANSWER,
        forecast: {
          ...FORECAST,
          periods: [{ ...FORECAST.periods[0], name: undefined }],
        },
      }),
    },
    {
      case: 'a warning without its instruction',
      reply: answer({
        ...NEXT_ANSWER,
        warnings: {
          ...WARNINGS,
          active: [{ ...WARNINGS.active[0], instruction: undefined }],
        },
      }),
    },
    {
      case: "a picture of the radar whose time it can't read",
      reply: answer({
        ...NEXT_ANSWER,
        radar: { ...RADAR, frames: [{ ...RADAR.frames[0], at: 'soon' }] },
      }),
    },
    {
      case: "a picture of the radar's next hour whose time it can't read",
      reply: answer({
        ...NEXT_ANSWER,
        radar: { ...RADAR, ahead: [{ ...RADAR.ahead[0], at: 'soon' }] },
      }),
    },
  ])(
    'keeps the last answer after $case, logs nothing, and asks again a minute later',
    async ({ reply }) => {
      const logError = vi.spyOn(console, 'error');
      const wall = await renderFirstRefresh([answer(ANSWER), reply]);

      await wall.toNextRequest();
      await wall.toNextRequest();

      expect({
        askedAt: wall.askedAt,
        kept: await wall.kept(),
        logged: logError.mock.calls,
      }).toEqual({ askedAt: [0, 60_000, 120_000], kept: ANSWER, logged: [] });
    },
  );

  it('gives up on a request that hangs after 15 s, and asks again a minute later', async () => {
    const wall = renderRefresh([HANGS]);

    await vi.advanceTimersByTimeAsync(74_999);
    const askedBefore = [...wall.askedAt];
    await vi.advanceTimersByTimeAsync(THE_LAST_MS);

    expect({ askedBefore, askedAt: wall.askedAt }).toEqual({
      askedBefore: [0],
      askedAt: [0, 75_000],
    });
  });

  it('logs an answer that the database refuses, once for each try, and keeps the last one', async () => {
    const logError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    const wall = await renderFirstRefresh([
      answer(ANSWER),
      answer(NEXT_ANSWER),
    ]);
    const diskFull = new Error('The disk is full');
    wall.db.meta.hook('updating', () => {
      throw diskFull;
    });

    await wall.toNextRequest();
    await wall.toNextRequest();

    expect({
      askedAt: wall.askedAt,
      kept: await wall.kept(),
      logged: logError.mock.calls,
    }).toEqual({
      askedAt: [0, 60_000, 120_000],
      kept: ANSWER,
      logged: [
        [REFRESH_FAILED, diskFull],
        [REFRESH_FAILED, diskFull],
      ],
    });
  });
});
