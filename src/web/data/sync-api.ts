import { z } from 'zod';
import type { GroceryIntent } from '../../shared/grocery/intents.ts';
import { type MeResponse, meResponseSchema } from '../../shared/me.ts';
import { problemSchema } from '../../shared/problem.ts';
import type { StartShopping } from '../../shared/shopping.ts';
import type { ApiClient } from './api-client.ts';
import { localItemSchema } from './local-item.ts';
import { localSessionSchema } from './local-session.ts';
import { localStapleSchema } from './local-staple.ts';
import { localStoreSchema } from './local-store.ts';

/**
 * How long a sync request has, from sending it to the last byte of its
 * answer: three times the 5 s that the server can hold a push while its
 * database is busy (DATA-5's busy_timeout). Lower, and the client gives up on
 * a push the server is still holding; with none, a request through a tailnet
 * whose host is off hangs until the browser gives up, minutes later, and
 * nothing else syncs meanwhile.
 */
export const SYNC_REQUEST_TIMEOUT_MS = 15_000;

const HTTP_OK = 200;
// A 4xx and a 5xx, which the sync tells apart from each other and from the
// rest.
const FIRST_CLIENT_ERROR = 400;
const FIRST_SERVER_ERROR = 500;
const PAST_SERVER_ERRORS = 600;
// What a browser names a request that ran out of time, as the tracked fetch
// reads it (connectivity.ts).
const TIMEOUT_ERROR = 'TimeoutError';
const TIMEOUT_MESSAGE = 'The request ran out of time.';

// A push's answer to one mutation. The reason is any string, because a newer
// server may give one this version doesn't know (SYNC-10).
const pushResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('applied') }),
  z.object({ status: z.literal('duplicate') }),
  z.object({ status: z.literal('rejected'), reason: z.string() }),
]);

// What this version reads of a 200, which is all the sync uses: a field it
// doesn't know is dropped, and a pulled row, staple or store is read loosely
// and kept whole (local-item.ts). A 200 that it still can't read is
// unreadable, never guessed at. They're exported for the test that reads them
// as the browser does, without compiled parsers.
export const pushAnswerSchema = z.object({
  results: z.array(pushResultSchema),
});
export const pullAnswerSchema = z.object({
  items: z.array(localItemSchema),
  cursor: z.int().nonnegative(),
  hasMore: z.boolean(),
  // Missing from the answer of a server from before the staples, which a
  // rollback brings back.
  catalog: z
    .object({
      staples: z.array(localStapleSchema),
      cursor: z.int().nonnegative(),
    })
    .optional(),
  // The same for a server from before the stores.
  stores: z
    .object({
      stores: z.array(localStoreSchema),
      cursor: z.int().nonnegative(),
    })
    .optional(),
  // Missing while nobody is shopping, and from the answer of a server from
  // before the sessions, which are the same to a device.
  shoppingSession: localSessionSchema.optional(),
});
// A start of shopping and an end of it are both answered with the session's
// ID, whether they changed anything or not.
export const shoppingAnswerSchema = z.object({ id: z.string() });

/** A push's 200: one result for each mutation, in the batch's order. */
export type PushAnswer = z.infer<typeof pushAnswerSchema>;

/**
 * A pull's 200: a page of rows, one of staples and every changed store, each
 * with where its next pull starts, whether more rows or staples are waiting,
 * and the shopping session that's on.
 */
export type PullAnswer = z.infer<typeof pullAnswerSchema>;

/** The 200 of a start of shopping, or of an end: the session's ID. */
export type ShoppingAnswer = z.infer<typeof shoppingAnswerSchema>;

/**
 * What a sync request came to (TS-7). It's ok, with the body, for a 200 this
 * version can read; refused for a 4xx, with the problem's request ID when the
 * body is a problem (OBS-5); failed for a 5xx; no-answer when the request got
 * no whole answer in time; and unreadable for a 200 it can't read and any
 * other status.
 */
export type SyncAnswer<Body> =
  | { readonly kind: 'ok'; readonly body: Body }
  | {
      readonly kind: 'refused';
      readonly status: number;
      readonly requestId: string | undefined;
    }
  | { readonly kind: 'failed' }
  | { readonly kind: 'no-answer' }
  | { readonly kind: 'unreadable' };

/**
 * The sync's requests. Each makes one request through the typed client
 * (SRV-3) and settles it into an answer, and none throws for a failed
 * request.
 */
export interface SyncApi {
  /** GET /api/me: who the server takes this device's user to be. */
  readonly me: () => Promise<SyncAnswer<MeResponse>>;
  /** POST /api/grocery/sync/push: the mutations, oldest first. */
  readonly push: (
    mutations: readonly GroceryIntent[],
  ) => Promise<SyncAnswer<PushAnswer>>;
  /**
   * GET /api/grocery/sync/pull: the rows changed after version since, the
   * staples changed after version catalogSince and the stores changed after
   * version storesSince. It always sends all three.
   */
  readonly pull: (
    since: number,
    catalogSince: number,
    storesSince: number,
  ) => Promise<SyncAnswer<PullAnswer>>;
  /** POST /api/shopping/start: the session of the trip that this device is on. */
  readonly startShopping: (
    session: StartShopping,
  ) => Promise<SyncAnswer<ShoppingAnswer>>;
  /** POST /api/shopping/end: the session with that ID, whichever device's it is. */
  readonly endShopping: (id: string) => Promise<SyncAnswer<ShoppingAnswer>>;
}

// What a request settles from: its status, and its whole body as text.
interface Received {
  readonly status: number;
  readonly text: string;
}

// A request through the typed client, with the init that carries its signal.
type SendRequest = (
  init: RequestInit,
) => Promise<{ readonly status: number; text: () => Promise<string> }>;

const FAILED = { kind: 'failed' } as const;
const NO_ANSWER = { kind: 'no-answer' } as const;
const UNREADABLE = { kind: 'unreadable' } as const;

/**
 * Creates the sync's requests over the client from main.tsx (TS-11). Each
 * has timeoutMs, SYNC_REQUEST_TIMEOUT_MS unless a caller passes its own.
 */
export function createSyncApi(
  client: ApiClient,
  timeoutMs = SYNC_REQUEST_TIMEOUT_MS,
): SyncApi {
  const { sync } = client.api.grocery;
  const { shopping } = client.api;
  return {
    me: () =>
      settle(
        (init) => client.api.me.$get(undefined, { init }),
        meResponseSchema,
        timeoutMs,
      ),
    push: (mutations) =>
      settle(
        (init) => sync.push.$post({ json: { mutations } }, { init }),
        pushAnswerSchema,
        timeoutMs,
      ),
    // A query string is text, which the server reads back as digits. The
    // client's type wants since as text, and the other two, which can be left
    // out, as the numbers that their schemas return: all three arrive as digits.
    pull: (since, catalogSince, storesSince) =>
      settle(
        (init) =>
          sync.pull.$get(
            { query: { since: String(since), catalogSince, storesSince } },
            { init },
          ),
        pullAnswerSchema,
        timeoutMs,
      ),
    startShopping: (session) =>
      settle(
        (init) => shopping.start.$post({ json: session }, { init }),
        shoppingAnswerSchema,
        timeoutMs,
      ),
    endShopping: (id) =>
      settle(
        (init) => shopping.end.$post({ json: { id } }, { init }),
        shoppingAnswerSchema,
        timeoutMs,
      ),
  };
}

/** Makes the request and settles it into an answer, within timeoutMs. */
export async function settle<Body>(
  send: SendRequest,
  schema: z.ZodType<Body>,
  timeoutMs: number,
): Promise<SyncAnswer<Body>> {
  const received = await withTimeout(
    (signal) => receive(send, signal),
    timeoutMs,
  );
  return received === undefined ? NO_ANSWER : readAnswer(received, schema);
}

/**
 * Runs a request with a signal that aborts it after timeoutMs. The request
 * reads its whole body before it's done, so that the time covers that too.
 */
export async function withTimeout<Result>(
  request: (signal: AbortSignal) => Promise<Result>,
  timeoutMs: number,
): Promise<Result> {
  // A timer of our own, not AbortSignal.timeout(), which fake timers can't
  // move (TEST-7).
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new DOMException(TIMEOUT_MESSAGE, TIMEOUT_ERROR));
  }, timeoutMs);
  try {
    return await request(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Sends the request and reads its whole body, or answers undefined when no
 * whole answer came: fetch rejects when the network is down or the time runs
 * out, and text() when the body is cut short or the time runs out while it
 * comes. Either way the sync tries again later, so there's nothing to log
 * (OBS-3).
 */
async function receive(
  send: SendRequest,
  signal: AbortSignal,
): Promise<Received | undefined> {
  try {
    const response = await send({ signal });
    return { status: response.status, text: await response.text() };
  } catch {
    return undefined;
  }
}

/** What a whole answer comes to, by its status, and for a 200 by its body. */
function readAnswer<Body>(
  { status, text }: Received,
  schema: z.ZodType<Body>,
): SyncAnswer<Body> {
  if (status === HTTP_OK) {
    const body = schema.safeParse(parseJson(text));
    return body.success ? { kind: 'ok', body: body.data } : UNREADABLE;
  }
  if (status >= FIRST_CLIENT_ERROR && status < FIRST_SERVER_ERROR) {
    // Our server answers every error with a problem, and a proxy's page
    // carries no request ID.
    const problem = problemSchema.safeParse(parseJson(text));
    return { kind: 'refused', status, requestId: problem.data?.requestId };
  }
  if (status >= FIRST_SERVER_ERROR && status < PAST_SERVER_ERRORS) {
    return FAILED;
  }
  // A 201, a 204 or a redirect: no answer this version knows the sync to give.
  return UNREADABLE;
}

/** The text as JSON, or undefined, which no JSON text parses to, when it isn't JSON. */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // Not JSON, such as a proxy's page: the caller's schema refuses undefined.
    return undefined;
  }
}
