import { Hono } from 'hono';
import { validator } from 'hono/validator';
import {
  endShoppingSchema,
  startShoppingSchema,
} from '../../../shared/shopping.ts';
import { problem } from '../../middleware/errors.ts';
import type { IdentifiedEnv } from '../../middleware/identity.ts';
import type { ShoppingService } from './service.ts';

const HTTP_OK = 200;
const HTTP_BAD_REQUEST = 400;
// One fixed sentence each, which echoes nothing from the request. Either 400
// is a client's bug, which SYNC-9 never retries.
const NOT_A_START =
  "The request's body isn't JSON with a session's ID, a store's ID and a device's name.";
const NOT_AN_END = "The request's body isn't JSON with a session's ID.";

/**
 * The routes that start a shopping session and end it, for app.ts to mount at
 * /api/shopping below identity and the body limit, so that every request has a
 * user (SEC-3) and a capped body (SEC-5). Both answer with the session's ID,
 * whether they changed anything or not, so that a phone that got no answer can
 * ask again. What's on comes with the grocery pull.
 */
export function createShoppingRoutes(service: ShoppingService) {
  return new Hono<IdentifiedEnv>()
    .post(
      '/start',
      // As for the push, the validator hands over an empty object for a body
      // whose Content-Type isn't JSON, which the schema refuses (SEC-4), and
      // throws a 400 for JSON that doesn't parse, which app.onError answers.
      validator('json', (body, c) => {
        const start = startShoppingSchema.safeParse(body);
        if (start.success) return start.data;
        return problem(c, HTTP_BAD_REQUEST, NOT_A_START);
      }),
      (c) => {
        const start = c.req.valid('json');
        // From the request's identity alone, as for a push (SEC-3).
        service.start(start, c.get('user').shortName);
        return c.json({ id: start.id }, HTTP_OK);
      },
    )
    .post(
      '/end',
      validator('json', (body, c) => {
        const end = endShoppingSchema.safeParse(body);
        if (end.success) return end.data;
        return problem(c, HTTP_BAD_REQUEST, NOT_AN_END);
      }),
      (c) => {
        const { id } = c.req.valid('json');
        const hasEnded = service.end(id);
        // All that a line says of a trip: where one of us shops stays out of
        // the log, and so do the IDs that would tell (SEC-7, OBS-7).
        c.set('log', c.get('log').child({ hasEnded }));
        return c.json({ id }, HTTP_OK);
      },
    );
}
