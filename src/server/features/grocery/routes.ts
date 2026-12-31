import { Hono } from 'hono';
import { validator } from 'hono/validator';
import {
  MAX_PUSH_MUTATIONS,
  pullQuerySchema,
  pushRequestSchema,
} from '../../../shared/grocery/sync.ts';
import { problem } from '../../middleware/errors.ts';
import type { IdentifiedEnv } from '../../middleware/identity.ts';
import type { GroceryService, PushResult } from './service.ts';

const HTTP_OK = 200;
const HTTP_BAD_REQUEST = 400;
// One fixed sentence each, which echoes nothing from the request. Either 400
// is a client's bug, which SYNC-9 never retries.
const NOT_A_BATCH = `The request's body isn't a JSON batch of 1 to ${String(MAX_PUSH_MUTATIONS)} mutations.`;
const NOT_A_VERSION =
  "The request's query doesn't give since, or a catalogSince or a storesSince, once and as a version in digits.";

type ResultCounts = Record<PushResult['status'], number>;

/**
 * The grocery sync's routes, for app.ts to mount at /api/grocery below
 * identity and the body limit, so that every request has a user (SEC-3) and
 * a capped body (SEC-5). Each validates, calls the service and answers
 * (ARCH-5), and puts its counts on the request's log line (OBS-7).
 */
export function createGroceryRoutes(service: GroceryService) {
  return new Hono<IdentifiedEnv>()
    .post(
      '/sync/push',
      // The validator hands over an empty object for a body whose
      // Content-Type isn't JSON, which the schema refuses (SEC-4), and throws
      // a 400 for JSON that doesn't parse, which app.onError answers.
      validator('json', (body, c) => {
        const request = pushRequestSchema.safeParse(body);
        if (request.success) return request.data;
        return problem(c, HTTP_BAD_REQUEST, NOT_A_BATCH);
      }),
      (c) => {
        const { mutations } = c.req.valid('json');
        // Counts only, never the batch: names and notes are the family's own
        // words (SEC-7). The batch's size goes on before the push, so that a
        // push that fails still shows it, on the error's line and on the
        // request's line (OBS-7).
        c.set('log', c.get('log').child({ mutations: mutations.length }));
        // From the request's identity alone: nothing in a body says who made
        // a change (SEC-3).
        const { syncVersion, results, changes } = service.push(
          mutations,
          c.get('user').shortName,
        );
        c.set(
          'log',
          c.get('log').child({
            syncVersion,
            ...countResults(results),
            changes,
          }),
        );
        // The results in the batch's order, which is how a client matches
        // them up, and changes stays on the server.
        return c.json({ syncVersion, results }, HTTP_OK);
      },
    )
    .get(
      '/sync/pull',
      validator('query', (query, c) => {
        const request = pullQuerySchema.safeParse(query);
        if (request.success) return request.data;
        return problem(c, HTTP_BAD_REQUEST, NOT_A_VERSION);
      }),
      (c) => {
        const { since, catalogSince, storesSince } = c.req.valid('query');
        const { items, cursor, hasMore, catalog, stores, shoppingSession } =
          service.pull(since, catalogSince, storesSince);
        // For a pull that didn't ask for the staples or the stores, both pino
        // and JSON leave out what's undefined, and JSON the session while
        // nobody is shopping.
        c.set(
          'log',
          c.get('log').child({
            since,
            items: items.length,
            staples: catalog?.staples.length,
            stores: stores?.stores.length,
            cursor,
            hasMore,
          }),
        );
        return c.json(
          { items, cursor, hasMore, catalog, stores, shoppingSession },
          HTTP_OK,
        );
      },
    );
}

/** How many of a push's results have each status. */
function countResults(results: readonly PushResult[]): ResultCounts {
  const counts: ResultCounts = { applied: 0, duplicate: 0, rejected: 0 };
  for (const { status } of results) {
    counts[status] += 1;
  }
  return counts;
}
