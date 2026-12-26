import { Hono } from 'hono';
import { validator } from 'hono/validator';
import { z } from 'zod';
import { problem } from '../../middleware/errors.ts';
import type { IdentifiedEnv } from '../../middleware/identity.ts';
import { PICTURE_NAME } from './radar.ts';
import type { WeatherService } from './service.ts';

const HTTP_OK = 200;
const HTTP_NOT_FOUND = 404;

// As long as the loop has a frame, and longer than the server has a picture of
// the next hour, so that the wall loads each once however often its card opens.
const CACHE_AN_HOUR = 'private, max-age=3600';

const pictureParamsSchema = z.object({ name: z.string().regex(PICTURE_NAME) });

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
        radarAt: current.radar?.frames.at(-1)?.at ?? null,
      }),
    );
    return c.json(current, HTTP_OK);
  });
}

/**
 * The route of the radar's pictures, for app.ts to mount at
 * WEATHER_PICTURES_PATH below identity, because each has the home in its middle
 * (SEC-3).
 */
export function createWeatherPicturesRoutes(
  weather: Pick<WeatherService, 'picture'>,
) {
  return new Hono<IdentifiedEnv>().get(
    '/:name',
    validator('param', (params, c) => {
      const picture = pictureParamsSchema.safeParse(params);
      if (picture.success) return picture.data;
      return problem(c, HTTP_NOT_FOUND);
    }),
    (c) => {
      const picture = weather.picture(c.req.valid('param').name);
      if (picture === undefined) return problem(c, HTTP_NOT_FOUND);
      return c.body(picture, HTTP_OK, {
        'Content-Type': 'image/webp',
        'Cache-Control': CACHE_AN_HOUR,
      });
    },
  );
}
