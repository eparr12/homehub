import { z } from 'zod';
import type { HomeLocation } from '../../config.ts';
import {
  type ForecastHour,
  type ForecastPeriod,
  readHours,
  readPeriods,
  readWarnings,
  type WarningList,
} from './forecast.ts';

const API = 'https://api.weather.gov';
// Where every forecast is, and the only addresses that an answer can send the
// server to (SEC-5).
const GRIDPOINTS = `${API}/gridpoints/`;

// The API asks each client for a User-Agent of its own, which can be anything.
// Ours has no link, because each address says where the home is, and nobody
// outside should see that beside this public repo (GIT-7).
const HEADERS = {
  'User-Agent': 'HomeHub family dashboard',
  Accept: 'application/geo+json',
};

const REQUEST_TIMEOUT_MS = 20_000;

/** The forecast at home. */
export interface Forecast {
  readonly hours: readonly ForecastHour[];
  readonly periods: readonly ForecastPeriod[];
}

/**
 * Where the weather comes from. Each function rejects when it can't be had,
 * with an error that says what was asked and never where, because that's where
 * the home is and the error goes to the log (SEC-7).
 */
export interface WeatherSource {
  readonly forecast: (signal: AbortSignal) => Promise<Forecast>;
  readonly warnings: (
    signal: AbortSignal,
    now: Temporal.Instant,
  ) => Promise<WarningList>;
}

const pointSchema = z.object({
  properties: z.object({
    forecastHourly: z.string().startsWith(GRIDPOINTS),
    forecast: z.string().startsWith(GRIDPOINTS),
  }),
});

/**
 * Creates the source over the National Weather Service's API
 * (https://www.weather.gov/documentation/services-web-api).
 */
export function createWeatherSource(
  { latitude, longitude }: HomeLocation,
  fetch: typeof globalThis.fetch,
): WeatherSource {
  const point = `${String(latitude)},${String(longitude)}`;

  /** Asks an address and reads its answer. */
  async function ask<T>(
    what: string,
    url: string,
    signal: AbortSignal,
    read: (body: unknown) => T,
  ): Promise<T> {
    const { isOk, status, text } = await request(url, signal).catch(
      (error: unknown) => {
        throw new Error(`${what} didn't answer`, { cause: error });
      },
    );
    if (!isOk) throw new Error(`${what} answered ${String(status)}`);
    try {
      return read(parseJson(text));
    } catch (error) {
      throw new Error(`${what} can't be read`, { cause: error });
    }
  }

  async function request(url: string, signal: AbortSignal) {
    const response = await fetch(url, {
      headers: HEADERS,
      // A redirect would lead past the check of GRIDPOINTS. Unfollowed, it's an
      // answer that isn't a 2xx.
      redirect: 'manual',
      signal: AbortSignal.any([
        signal,
        AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      ]),
    });
    const { ok: isOk, status } = response;
    return { isOk, status, text: await response.text() };
  }

  return {
    forecast: async (signal) => {
      // Each time, because the Weather Service moves its grids now and then.
      const { properties: addresses } = await ask(
        'The point',
        `${API}/points/${point}`,
        signal,
        (body) => pointSchema.parse(body),
      );
      const [hours, periods] = await Promise.all([
        ask('The hourly forecast', addresses.forecastHourly, signal, readHours),
        ask("The week's forecast", addresses.forecast, signal, readPeriods),
      ]);
      return { hours, periods };
    },
    warnings: (signal, now) =>
      ask(
        'The alerts',
        `${API}/alerts/active?status=actual&point=${point}`,
        signal,
        (body) => readWarnings(body, now),
      ),
  };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // Never the parser's message, which quotes the text.
    throw new Error("It isn't JSON");
  }
}
