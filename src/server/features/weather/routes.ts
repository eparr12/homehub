import { Hono } from 'hono';
import type { IdentifiedEnv } from '../../middleware/identity.ts';
import type { WeatherService } from './service.ts';

const HTTP_OK = 200;

/**
 * The weather's route, for app.ts to mount at /api/weather below identity, so
 * that every request has a user (SEC-3). It reads nothing from the request, so
 * it has nothing to validate (SRV-2).
 */
export function createWeatherRoutes(weather: Pick<WeatherService, 'current'>) {
  return new Hono<IdentifiedEnv>().get('/', (c) => {
    const current = weather.current();
    // Null, and not left out, for what hasn't come yet, so that a line without
    // the fields is one whose request failed.
    c.set(
      'log',
      c.get('log').child({
        forecastAt: current.forecast?.updatedAt ?? null,
        warnings: current.warnings?.active.length ?? null,
      }),
    );
    return c.json(current, HTTP_OK);
  });
}
