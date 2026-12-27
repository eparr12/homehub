import { describe, expect, it } from 'vitest';
import {
  ALEX_HEADERS,
  ANY_NUMBER,
  captureLogs,
  createTestApp,
  readProblem,
} from '../../test-support.ts';
import type { AppDependencies } from '../../app.ts';
import type { CurrentWeather } from './service.ts';

const WEATHER_PATH = '/api/weather';
const MAP_PATH = '/media/weather/map.webp';
const FRAME_PATH = '/media/weather/radar-1798135788000.webp';
const AHEAD_PATH = '/media/weather/ahead-1798135788000-1798136088000.webp';

// Identity's one fixed sentence.
const NO_IDENTITY =
  'The request has no Tailscale identity on the allowed list.';

const WEATHER: CurrentWeather = {
  isSetUp: true,
  forecast: {
    updatedAt: '2026-12-24T18:04:00.537Z',
    hours: [
      {
        startsAt: '2026-12-24T18:00:00.000Z',
        temperature: 34,
        precipitationChance: 40,
        condition: 'snow',
        text: 'Chance Light Snow',
        isDay: true,
      },
    ],
    periods: [],
  },
  warnings: {
    checkedAt: '2026-12-24T18:14:00.537Z',
    active: ['Winter Storm Warning', 'Wind Advisory'].map((event) => ({
      event,
      endsAt: '2026-12-25T12:00:00.000Z',
      instruction: null,
    })),
  },
  radar: {
    mapPath: MAP_PATH,
    frames: [
      {
        at: '2026-12-24T18:04:34.000Z',
        path: '/media/weather/radar-1798135474000.webp',
      },
      { at: '2026-12-24T18:09:48.000Z', path: FRAME_PATH },
    ],
    ahead: [{ at: '2026-12-24T18:14:48.000Z', path: AHEAD_PATH }],
  },
  sun: [],
};

/** A weather that answers WEATHER, and these bytes as the picture of any name. */
function weatherWith(
  picture?: Buffer<ArrayBuffer>,
): AppDependencies['weather'] {
  return { current: () => WEATHER, picture: () => picture };
}

describe('GET /api/weather', () => {
  it("answers 200 with the whole weather, and puts the forecast's time, the number of warnings and the time of the radar's newest picture on the request line", async () => {
    const { log, lines } = captureLogs('debug');
    const app = await createTestApp({
      log,
      weather: weatherWith(),
    });

    const response = await app.request(WEATHER_PATH, { headers: ALEX_HEADERS });

    expect(response.status).toBe(200);
    // Compared raw, so that a field more fails.
    expect(await response.json()).toEqual(WEATHER);
    expect(lines).toEqual([
      {
        level: 'info',
        requestId: response.headers.get('X-Request-Id'),
        user: 'alex',
        forecastAt: '2026-12-24T18:04:00.537Z',
        warnings: 2,
        radarAt: '2026-12-24T18:09:48.000Z',
        method: 'GET',
        path: WEATHER_PATH,
        status: 200,
        durationMs: ANY_NUMBER,
        msg: 'request completed',
      },
    ]);
  });

  // Null, and not left out, so that a line without the fields is one whose
  // request failed.
  it('answers that no location is set up, with null on the request line', async () => {
    const { log, lines } = captureLogs();
    const app = await createTestApp({ log });

    const response = await app.request(WEATHER_PATH, { headers: ALEX_HEADERS });

    expect(await response.json()).toEqual({
      isSetUp: false,
      forecast: null,
      warnings: null,
      radar: null,
      sun: [],
    });
    expect(lines).toMatchObject([
      { forecastAt: null, warnings: null, radarAt: null, status: 200 },
    ]);
  });

  it('answers 401 without an identity', async () => {
    const app = await createTestApp();

    const response = await app.request(WEATHER_PATH);

    expect(response.status).toBe(401);
    expect(await readProblem(response)).toEqual({
      type: 'about:blank',
      title: 'Unauthorized',
      status: 401,
      detail: NO_IDENTITY,
      requestId: response.headers.get('X-Request-Id'),
    });
  });
});

describe('GET /media/weather/:name', () => {
  // Any bytes, because the route hands on what the service has.
  const PICTURE = Buffer.from('a picture');

  it.each([MAP_PATH, FRAME_PATH, AHEAD_PATH])(
    'answers %s with its picture, for the browser to keep for an hour',
    async (path) => {
      const names: string[] = [];
      const app = await createTestApp({
        weather: {
          ...weatherWith(),
          picture: (name) => {
            names.push(name);
            return PICTURE;
          },
        },
      });

      const response = await app.request(path, { headers: ALEX_HEADERS });

      expect(response.status).toBe(200);
      expect(response.headers.get('Content-Type')).toBe('image/webp');
      expect(response.headers.get('Cache-Control')).toBe(
        'private, max-age=3600',
      );
      expect(Buffer.from(await response.arrayBuffer())).toEqual(PICTURE);
      expect(names).toEqual([path.slice('/media/weather/'.length)]);
    },
  );

  // The service has a picture for every name here, so only the route's own
  // check can refuse one.
  it.each([
    'map',
    'map.png',
    'Map.webp',
    'xmap.webp',
    'map.webp.webp',
    'radar.webp',
    'radar-.webp',
    'radar-17981e5.webp',
    'radar-1798135788000.png',
    'radar-1798135788000-1798136088000.webp',
    'ahead-1798136088000.webp',
    '..%2Fmap.webp',
  ])('answers 404 for %s, which is no name of a picture', async (name) => {
    const app = await createTestApp({ weather: weatherWith(PICTURE) });

    const response = await app.request(`/media/weather/${name}`, {
      headers: ALEX_HEADERS,
    });

    expect(response.status).toBe(404);
    expect(await readProblem(response)).toMatchObject({ title: 'Not Found' });
  });

  it("answers 404 for a picture that the server doesn't have", async () => {
    const app = await createTestApp({ weather: weatherWith() });

    const response = await app.request(FRAME_PATH, { headers: ALEX_HEADERS });

    expect(response.status).toBe(404);
    expect(await readProblem(response)).toMatchObject({ title: 'Not Found' });
  });

  it('answers 401 without an identity', async () => {
    const app = await createTestApp({ weather: weatherWith(PICTURE) });

    const response = await app.request(MAP_PATH);

    expect(response.status).toBe(401);
    expect(await readProblem(response)).toMatchObject({ detail: NO_IDENTITY });
  });
});
