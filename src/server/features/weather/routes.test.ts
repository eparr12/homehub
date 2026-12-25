import { describe, expect, it } from 'vitest';
import {
  ALEX_HEADERS,
  ANY_NUMBER,
  captureLogs,
  createTestApp,
  readProblem,
} from '../../test-support.ts';
import type { CurrentWeather } from './service.ts';

const WEATHER_PATH = '/api/weather';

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
  sun: [],
};

describe('GET /api/weather', () => {
  it("answers 200 with the whole weather, and puts the forecast's time and the number of warnings on the request line", async () => {
    const { log, lines } = captureLogs('debug');
    const app = await createTestApp({
      log,
      weather: { current: () => WEATHER },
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
      sun: [],
    });
    expect(lines).toMatchObject([
      { forecastAt: null, warnings: null, status: 200 },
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
