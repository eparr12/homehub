import { z } from 'zod';
import type { HomeLocation } from '../../config.ts';
import { createAsk } from './ask.ts';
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

const GEOJSON = 'application/geo+json';

/** The forecast at home. */
export interface Forecast {
  readonly hours: readonly ForecastHour[];
  readonly periods: readonly ForecastPeriod[];
}

/**
 * Where the weather comes from. Each function rejects when it can't be had, with
 * an error that never says where the home is, as ask.ts makes them (SEC-7).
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
  const ask = createAsk(fetch);
  const point = `${String(latitude)},${String(longitude)}`;

  function askJson<T>(
    what: string,
    url: string,
    signal: AbortSignal,
    read: (body: unknown) => T,
  ): Promise<T> {
    const readJson = (body: Buffer) => read(parseJson(body));
    return ask({ what, url, accept: GEOJSON, read: readJson }, signal);
  }

  return {
    forecast: async (signal) => {
      // Each time, because the Weather Service moves its grids now and then.
      const { properties: addresses } = await askJson(
        'The point',
        `${API}/points/${point}`,
        signal,
        (body) => pointSchema.parse(body),
      );
      const [hours, periods] = await Promise.all([
        askJson(
          'The hourly forecast',
          addresses.forecastHourly,
          signal,
          readHours,
        ),
        askJson("The week's forecast", addresses.forecast, signal, readPeriods),
      ]);
      return { hours, periods };
    },
    warnings: (signal, now) =>
      askJson(
        'The alerts',
        `${API}/alerts/active?status=actual&point=${point}`,
        signal,
        (body) => readWarnings(body, now),
      ),
  };
}

function parseJson(body: Buffer): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(body));
  } catch {
    // Never the parser's message, which quotes the text.
    throw new Error("It isn't JSON");
  }
}
