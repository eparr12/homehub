import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GroceryIntent } from '../../shared/grocery/intents.ts';
import {
  pullQuerySchema,
  pushRequestSchema,
} from '../../shared/grocery/sync.ts';
import type { MeResponse } from '../../shared/me.ts';
import type { Problem } from '../../shared/problem.ts';
import {
  endShoppingSchema,
  type ShoppingSession,
  type StartShopping,
  startShoppingSchema,
} from '../../shared/shopping.ts';
import { createApiClient } from './api-client.ts';
import type { LocalItem } from './local-item.ts';
import type { LocalStaple } from './local-staple.ts';
import type { LocalStore } from './local-store.ts';
import {
  createSyncApi,
  pullAnswerSchema,
  pushAnswerSchema,
  shoppingAnswerSchema,
  SYNC_REQUEST_TIMEOUT_MS,
  type SyncAnswer,
  type SyncApi,
} from './sync-api.ts';

const TEST_ORIGIN = 'http://homehub.test';
// How long the server can hold a push while its database is busy: DATA-5's
// busy_timeout.
const SERVER_BUSY_TIMEOUT_MS = 5_000;
const HTTP_CREATED = 201;
const HTTP_BAD_REQUEST = 400;
// What Hono's requestId middleware makes: a UUIDv4.
const REQUEST_ID = '3f2b8c1e-5d4a-4e6f-9b7c-0a1d2e3f4a5b';
// A timeout of a test's own, which no default is.
const OWN_TIMEOUT_MS = 2_500;
const NO_ANSWER = { kind: 'no-answer' } as const;
const FAILED = { kind: 'failed' } as const;
const UNREADABLE = { kind: 'unreadable' } as const;

const CLIENT_ERRORS = [400, 401, 404, 413, 421, 499];
const SERVER_ERRORS = [500, 502, 503, 599];
// Neither a 200 nor an error: no content, a redirect, and the last status
// below the 4xx.
const OTHER_STATUSES = [204, 302, 399];

const EGGS_ID = '01a222a4-4f0c-7e2a-9c41-b8f05d3e7a26';
const BREAD_ID = '01a222f1-3c2d-7a4e-8b5f-6c7d8e9fa0b1';

// Three changes as the outbox holds them, each as groceryIntentSchema returns
// it, so the shared push schema reads each back as it is.
const CHECK_OFF_EGGS = {
  intent: 'MarkPurchased',
  mutationId: '01a222f0-8d1e-7c3b-9a2f-5e4d3c2b1a09',
  itemId: EGGS_ID,
  occurredAt: '2026-11-28T16:10:00.000Z',
  device: 'alex-phone',
} as const satisfies GroceryIntent;
const ADD_BREAD = {
  intent: 'AddItem',
  mutationId: '01a222f2-6e5f-7d4c-ab3e-2f1a0b9c8d7e',
  itemId: BREAD_ID,
  occurredAt: '2026-11-28T16:10:02.537Z',
  device: 'alex-phone',
  name: 'Bread',
  category: 'bakery',
  quantity: 3,
  notes: 'Sourdough',
} as const satisfies GroceryIntent;
const SET_EGGS_QUANTITY = {
  intent: 'SetQuantity',
  mutationId: '01a222f3-1a2b-7c3d-8e4f-5a6b7c8d9e0f',
  itemId: EGGS_ID,
  occurredAt: '2026-11-28T16:10:04.081Z',
  device: 'alex-phone',
  quantity: 4,
} as const satisfies GroceryIntent;

const ME: MeResponse = { shortName: 'alex', displayName: 'Alex' };

// The server's answer to the three changes: each status, and a rejection with
// a reason that only a newer server gives.
const PUSH_RESULTS = [
  { status: 'applied' },
  { status: 'duplicate' },
  { status: 'rejected', reason: 'item-on-hold' },
];
const PUSHED = { syncVersion: 1043, results: PUSH_RESULTS };
// The same results from a newer server that adds a field of its own to each,
// which this version drops.
const RESULTS_WITH_NEW_FIELDS = [
  { status: 'applied', syncVersion: 1043 },
  { status: 'duplicate', appliedAt: '2026-11-28T16:10:01.204Z' },
  { status: 'rejected', reason: 'item-on-hold', itemId: EGGS_ID },
];

// A row as this version's server sends it.
const EGGS: LocalItem = {
  id: EGGS_ID,
  name: 'Eggs',
  category: 'dairy',
  quantity: 2,
  notes: 'Brown, a dozen',
  status: 'needed',
  addedBy: 'sam',
  device: 'wall',
  addedAt: '2026-11-27T21:30:12.045Z',
  updatedAt: '2026-11-28T09:15:30.250Z',
  purchasedAt: null,
  isDeleted: false,
};
// A row that only a newer server sends: a category off this version's list,
// and a field this version has never heard of.
const BREAD_FROM_A_NEWER_SERVER = {
  ...EGGS,
  id: BREAD_ID,
  name: 'Bread',
  category: 'baby',
  aisle: 7,
};
// A staple as this version's server sends it, and one that only a newer
// server sends: a category and a placement off this version's lists, and a
// field this version has never heard of.
const EGGS_STAPLE: LocalStaple = {
  id: '01a1c09e-2b7d-7f16-8a35-c4e90d1b7f62',
  name: 'Eggs',
  category: 'dairy',
  purchaseCount: 12,
  lastPurchasedAt: '2026-11-21T11:20:05.120Z',
  placement: 'ranked',
};
const WIPES_STAPLE_FROM_A_NEWER_SERVER = {
  ...EGGS_STAPLE,
  id: '01a1c09e-4c8a-7d21-9b60-7e5f3a2c1d84',
  name: 'Wipes',
  category: 'baby',
  placement: 'seasonal',
  everyDays: 9,
};
// A store as this version's server sends it, and one that only a newer server
// sends: an aisle off this version's list, and a field this version has never
// heard of.
const CORNER_MARKET: LocalStore = {
  id: '01a21c03-6f1d-7e85-9b24-c0d7a3e5f816',
  name: 'Corner Market',
  aisleOrder: ['produce', 'bakery', 'frozen'],
  isDeleted: false,
};
const FARM_STAND_FROM_A_NEWER_SERVER = {
  ...CORNER_MARKET,
  id: '01a21c05-2a9e-7b43-8f60-d5e1c7b2a948',
  name: 'Farm Stand',
  aisleOrder: ['garden', 'produce'],
  opensAt: '07:00',
};
// The session that's on, as this version's server sends it: satisfies holds it
// to the server's type, so a field that's renamed there fails the typecheck
// here.
const SESSION = {
  id: '01a222e8-4b1c-7d3a-9e52-7c0f6a8b1d24',
  storeId: CORNER_MARKET.id,
  expiresAt: '2026-11-28T18:06:19.204Z',
} as const satisfies ShoppingSession;
// A start of shopping as the phone sends it, and the answer to it, which an
// end of the same session gets too.
const START: StartShopping = {
  id: SESSION.id,
  storeId: SESSION.storeId,
  device: 'alex-phone',
};
const STARTED = { id: SESSION.id };
// Nobody is shopping, which the server says by leaving the session out.
const PAGE = {
  items: [EGGS],
  cursor: 1043,
  hasMore: false,
  catalog: { staples: [EGGS_STAPLE], cursor: 988 },
  stores: { stores: [CORNER_MARKET], cursor: 656 },
};

/** A copy of value with one field left out. */
function without(value: object, field: string): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(value).filter(([key]) => key !== field),
  );
}

/** The problem our server answers an error with, at that status (SRV-4). */
function problemAt(status: number): Problem {
  return {
    type: 'about:blank',
    title: 'Refused',
    status,
    requestId: REQUEST_ID,
  };
}

/** The API over a fetch that answers each request with a new response from answer(). */
function apiAnswering(answer: () => Response): SyncApi {
  return createSyncApi(
    createApiClient(TEST_ORIGIN, () => Promise.resolve(answer())),
  );
}

/** The API over a fetch that keeps each request it's sent, as a server reads it. */
function recordingApi(answer: () => Response) {
  const requests: Request[] = [];
  const api = createSyncApi(
    createApiClient(TEST_ORIGIN, (input, init) => {
      requests.push(new Request(input, init));
      return Promise.resolve(answer());
    }),
  );
  return { api, requests };
}

/** The one request that the API sent. */
function onlyRequest(requests: readonly Request[]): Request {
  const [request, ...others] = requests;
  if (request === undefined || others.length > 0) {
    throw new Error(`Expected one request, not ${String(requests.length)}`);
  }
  return request;
}

/**
 * A fetch that never answers and, as a browser's does, rejects with its
 * signal's reason once the signal aborts. It keeps each request's signal in
 * signals, and without one it never settles.
 */
function hangingFetch(signals: AbortSignal[] = []): typeof fetch {
  return (_input, init) =>
    new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal;
      if (!signal) return;
      signals.push(signal);
      signal.addEventListener('abort', () => {
        reject(signal.reason as Error);
      });
    });
}

const encoder = new TextEncoder();

/** A response whose body starts as JSON and breaks off, as a dropped connection leaves it. */
function cutShort(status: number): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode('{"results":['));
      controller.error(new TypeError('terminated'));
    },
  });
  return new Response(body, { status });
}

/**
 * A fetch that answers a 200 at once with a body that starts and then stops
 * coming, until the request's signal aborts it, as a browser's does.
 */
function stallingFetch(): typeof fetch {
  return (_input, init) => {
    const signal = init?.signal;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('{"items":['));
        signal?.addEventListener('abort', () => {
          controller.error(signal.reason);
        });
      },
    });
    return Promise.resolve(new Response(body));
  };
}

/** Lets a test see a promise's value once it has settled, and undefined before. */
function watch<T>(promise: Promise<T>): () => T | undefined {
  let value: T | undefined;
  // Voided: the test reads the value through the function this returns, and
  // no sync request rejects.
  void promise.then((settled) => {
    value = settled;
  });
  return () => value;
}

/** Lets pending requests settle and timers due within ms fire. */
async function advance(ms: number): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
}

interface RequestCase {
  readonly request: string;
  readonly send: (api: SyncApi) => Promise<SyncAnswer<unknown>>;
  /** A 200's body as the server sends it, and what the request reads of it. */
  readonly sent: object;
  readonly read: object;
}

const REQUESTS: readonly RequestCase[] = [
  { request: 'me', send: (api) => api.me(), sent: ME, read: ME },
  {
    request: 'a push',
    send: (api) => api.push([CHECK_OFF_EGGS, ADD_BREAD, SET_EGGS_QUANTITY]),
    sent: PUSHED,
    read: { results: PUSH_RESULTS },
  },
  {
    request: 'a pull',
    send: (api) => api.pull(1042, 987, 655),
    sent: PAGE,
    read: PAGE,
  },
  {
    request: 'a start of shopping',
    send: (api) => api.startShopping(START),
    sent: STARTED,
    read: STARTED,
  },
  {
    request: 'an end of shopping',
    send: (api) => api.endShopping(SESSION.id),
    sent: STARTED,
    read: STARTED,
  },
];

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('createSyncApi, what each request sends', () => {
  it('sends a push as a POST of JSON to /api/grocery/sync/push, whose body the shared schema reads back as the mutations it was given', async () => {
    const { api, requests } = recordingApi(() => Response.json(PUSHED));

    await api.push([CHECK_OFF_EGGS, ADD_BREAD]);

    const request = onlyRequest(requests);
    expect({
      method: request.method,
      url: request.url,
      contentType: request.headers.get('Content-Type'),
      body: pushRequestSchema.parse(await request.json()),
    }).toEqual({
      method: 'POST',
      url: 'http://homehub.test/api/grocery/sync/push',
      contentType: 'application/json',
      body: { mutations: [CHECK_OFF_EGGS, ADD_BREAD] },
    });
  });

  it('sends a pull as a GET of /api/grocery/sync/pull?since=1042&catalogSince=987&storesSince=655, whose query the shared schema reads back', async () => {
    const { api, requests } = recordingApi(() => Response.json(PAGE));

    await api.pull(1042, 987, 655);

    const request = onlyRequest(requests);
    const query = new URL(request.url).searchParams;
    expect({
      method: request.method,
      url: request.url,
      query: pullQuerySchema.parse(Object.fromEntries(query)),
    }).toEqual({
      method: 'GET',
      url: 'http://homehub.test/api/grocery/sync/pull?since=1042&catalogSince=987&storesSince=655',
      query: { since: 1042, catalogSince: 987, storesSince: 655 },
    });
  });

  // A new device's cursors are 0, which a check for a falsy value would send
  // as since= or leave out. The server answers either for since with a 400,
  // which stops the sync at the device's first pull, a missing catalogSince
  // with no staples and a missing storesSince with no stores.
  it("sends a pull from 0, 0 and 0, a new device's first, as /api/grocery/sync/pull?since=0&catalogSince=0&storesSince=0", async () => {
    const { api, requests } = recordingApi(() => Response.json(PAGE));

    await api.pull(0, 0, 0);

    expect(onlyRequest(requests).url).toBe(
      'http://homehub.test/api/grocery/sync/pull?since=0&catalogSince=0&storesSince=0',
    );
  });

  it('sends a start of shopping as a POST of JSON to /api/shopping/start, whose body the shared schema reads back as it was given', async () => {
    const { api, requests } = recordingApi(() => Response.json(STARTED));

    await api.startShopping(START);

    const request = onlyRequest(requests);
    expect({
      method: request.method,
      url: request.url,
      contentType: request.headers.get('Content-Type'),
      body: startShoppingSchema.parse(await request.json()),
    }).toEqual({
      method: 'POST',
      url: 'http://homehub.test/api/shopping/start',
      contentType: 'application/json',
      body: START,
    });
  });

  it("sends an end of shopping as a POST of JSON to /api/shopping/end, whose body the shared schema reads back as the session's ID", async () => {
    const { api, requests } = recordingApi(() => Response.json(STARTED));

    await api.endShopping(SESSION.id);

    const request = onlyRequest(requests);
    expect({
      method: request.method,
      url: request.url,
      contentType: request.headers.get('Content-Type'),
      body: endShoppingSchema.parse(await request.json()),
    }).toEqual({
      method: 'POST',
      url: 'http://homehub.test/api/shopping/end',
      contentType: 'application/json',
      body: { id: SESSION.id },
    });
  });

  it('sends me as a GET of /api/me', async () => {
    const { api, requests } = recordingApi(() => Response.json(ME));

    await api.me();

    const request = onlyRequest(requests);
    expect({ method: request.method, url: request.url }).toEqual({
      method: 'GET',
      url: 'http://homehub.test/api/me',
    });
  });
});

describe("createSyncApi, a push's 200", () => {
  it("reads each status and a reason this version doesn't know, and drops the sync version", async () => {
    const api = apiAnswering(() => Response.json(PUSHED));

    const answer = await api.push([
      CHECK_OFF_EGGS,
      ADD_BREAD,
      SET_EGGS_QUANTITY,
    ]);

    expect(answer).toEqual({ kind: 'ok', body: { results: PUSH_RESULTS } });
  });

  // A result refused for a field it doesn't know would make every answer of a
  // newer server unreadable, which stops the sync.
  it("drops a field this version doesn't know from each result, whatever its status", async () => {
    const api = apiAnswering(() =>
      Response.json({ ...PUSHED, results: RESULTS_WITH_NEW_FIELDS }),
    );

    const answer = await api.push([
      CHECK_OFF_EGGS,
      ADD_BREAD,
      SET_EGGS_QUANTITY,
    ]);

    expect(answer).toEqual({ kind: 'ok', body: { results: PUSH_RESULTS } });
  });

  it.each([
    {
      case: 'a fourth status',
      body: { ...PUSHED, results: [{ status: 'deferred' }] },
    },
    {
      case: 'a rejection without a reason',
      body: { ...PUSHED, results: [{ status: 'rejected' }] },
    },
    {
      case: 'a reason that is a number',
      body: { ...PUSHED, results: [{ status: 'rejected', reason: 404 }] },
    },
    { case: 'no results', body: without(PUSHED, 'results') },
  ])('is unreadable with $case', async ({ body }) => {
    const api = apiAnswering(() => Response.json(body));

    expect(await api.push([CHECK_OFF_EGGS])).toEqual(UNREADABLE);
  });
});

describe("createSyncApi, a pull's 200", () => {
  it("keeps a newer server's row whole and drops a field of the page it doesn't know", async () => {
    const page = {
      items: [EGGS, BREAD_FROM_A_NEWER_SERVER],
      cursor: 1043,
      hasMore: true,
      catalog: PAGE.catalog,
      stores: PAGE.stores,
    };
    const api = apiAnswering(() =>
      Response.json({ ...page, fromNewerServer: { holds: 'anything' } }),
    );

    expect(await api.pull(1042, 987, 655)).toEqual({ kind: 'ok', body: page });
  });

  it("keeps a newer server's staple whole and drops a field of the catalog it doesn't know", async () => {
    const catalog = {
      staples: [EGGS_STAPLE, WIPES_STAPLE_FROM_A_NEWER_SERVER],
      cursor: 988,
    };
    const api = apiAnswering(() =>
      Response.json({ ...PAGE, catalog: { ...catalog, total: 212 } }),
    );

    expect(await api.pull(1042, 987, 655)).toEqual({
      kind: 'ok',
      body: { ...PAGE, catalog },
    });
  });

  it("keeps a newer server's store whole and drops a field of the stores it doesn't know", async () => {
    const stores = {
      stores: [CORNER_MARKET, FARM_STAND_FROM_A_NEWER_SERVER],
      cursor: 656,
    };
    const api = apiAnswering(() =>
      Response.json({ ...PAGE, stores: { ...stores, total: 2 } }),
    );

    expect(await api.pull(1042, 987, 655)).toEqual({
      kind: 'ok',
      body: { ...PAGE, stores },
    });
  });

  it("reads the session that's on, and drops a field of it that it doesn't know", async () => {
    const api = apiAnswering(() =>
      Response.json({
        ...PAGE,
        shoppingSession: { ...SESSION, fromNewerServer: true },
      }),
    );

    expect(await api.pull(1042, 987, 655)).toEqual({
      kind: 'ok',
      body: { ...PAGE, shoppingSession: SESSION },
    });
  });

  // A newer server may write each of the three another way, and one refused for
  // it would stop every device's sync.
  it('reads a session by the type of its fields alone', async () => {
    const shoppingSession = {
      id: 'session-7',
      storeId: 'store-3',
      expiresAt: '2026-11-28T13:06:19-05:00',
    };
    const api = apiAnswering(() => Response.json({ ...PAGE, shoppingSession }));

    expect(await api.pull(1042, 987, 655)).toEqual({
      kind: 'ok',
      body: { ...PAGE, shoppingSession },
    });
  });

  // What a rollback brings back: refused, it would stop every device's sync.
  it.each([
    { field: 'catalog', before: 'the staples' },
    { field: 'stores', before: 'the stores' },
  ])(
    'reads a page with no $field, as a server from before $before answers',
    async ({ field }) => {
      const page = without(PAGE, field);
      const api = apiAnswering(() => Response.json(page));

      expect(await api.pull(1042, 987, 655)).toEqual({
        kind: 'ok',
        body: page,
      });
    },
  );

  it('reads the empty page of a server with no rows, at cursors 0, 0 and 0', async () => {
    const empty = {
      items: [],
      cursor: 0,
      hasMore: false,
      catalog: { staples: [], cursor: 0 },
      stores: { stores: [], cursor: 0 },
    };
    const api = apiAnswering(() => Response.json(empty));

    expect(await api.pull(0, 0, 0)).toEqual({ kind: 'ok', body: empty });
  });

  it.each([
    { case: 'no items', body: without(PAGE, 'items') },
    { case: 'hasMore as text', body: { ...PAGE, hasMore: 'false' } },
    {
      case: 'a row with a third status',
      body: { ...PAGE, items: [{ ...EGGS, status: 'bought' }] },
    },
    {
      case: 'a row with no name',
      body: { ...PAGE, items: [without(EGGS, 'name')] },
    },
    {
      case: 'a quantity as text',
      body: { ...PAGE, items: [{ ...EGGS, quantity: '2' }] },
    },
    { case: 'an empty id', body: { ...PAGE, items: [{ ...EGGS, id: '' }] } },
    { case: 'no cursor', body: without(PAGE, 'cursor') },
    { case: 'a cursor below 0', body: { ...PAGE, cursor: -1 } },
    { case: 'a cursor with a fraction', body: { ...PAGE, cursor: 1042.5 } },
    { case: 'a cursor as text', body: { ...PAGE, cursor: '1043' } },
    { case: 'no hasMore', body: without(PAGE, 'hasMore') },
    { case: 'a catalog of null', body: { ...PAGE, catalog: null } },
    {
      case: 'a catalog without staples',
      body: { ...PAGE, catalog: without(PAGE.catalog, 'staples') },
    },
    {
      case: 'a catalog without a cursor',
      body: { ...PAGE, catalog: without(PAGE.catalog, 'cursor') },
    },
    {
      case: "a catalog's cursor below 0",
      body: { ...PAGE, catalog: { ...PAGE.catalog, cursor: -1 } },
    },
    {
      case: 'a staple with no name',
      body: {
        ...PAGE,
        catalog: { ...PAGE.catalog, staples: [without(EGGS_STAPLE, 'name')] },
      },
    },
    { case: 'stores of null', body: { ...PAGE, stores: null } },
    {
      case: 'the stores as a bare list',
      body: { ...PAGE, stores: [CORNER_MARKET] },
    },
    {
      case: 'stores without a list of them',
      body: { ...PAGE, stores: without(PAGE.stores, 'stores') },
    },
    {
      case: 'stores without a cursor',
      body: { ...PAGE, stores: without(PAGE.stores, 'cursor') },
    },
    {
      case: "the stores' cursor below 0",
      body: { ...PAGE, stores: { ...PAGE.stores, cursor: -1 } },
    },
    {
      case: "the stores' cursor with a fraction",
      body: { ...PAGE, stores: { ...PAGE.stores, cursor: 655.5 } },
    },
    {
      case: "the stores' cursor as text",
      body: { ...PAGE, stores: { ...PAGE.stores, cursor: '656' } },
    },
    {
      case: 'a store with no name',
      body: {
        ...PAGE,
        stores: { ...PAGE.stores, stores: [without(CORNER_MARKET, 'name')] },
      },
    },
    {
      case: 'a store whose aisles are text',
      body: {
        ...PAGE,
        stores: {
          ...PAGE.stores,
          stores: [{ ...CORNER_MARKET, aisleOrder: 'produce' }],
        },
      },
    },
    { case: 'a session of null', body: { ...PAGE, shoppingSession: null } },
    ...Object.keys(SESSION).map((field) => ({
      case: `a session without ${field}`,
      body: { ...PAGE, shoppingSession: without(SESSION, field) },
    })),
    {
      case: 'a session with an empty id',
      body: { ...PAGE, shoppingSession: { ...SESSION, id: '' } },
    },
    {
      case: "a session's id as a number",
      body: { ...PAGE, shoppingSession: { ...SESSION, id: 42 } },
    },
    {
      case: "a session's store as null",
      body: { ...PAGE, shoppingSession: { ...SESSION, storeId: null } },
    },
    {
      case: "a session's expiry as a number",
      body: {
        ...PAGE,
        shoppingSession: { ...SESSION, expiresAt: 1_795_889_179_204 },
      },
    },
  ])('is unreadable with $case', async ({ body }) => {
    const api = apiAnswering(() => Response.json(body));

    expect(await api.pull(1042, 987, 655)).toEqual(UNREADABLE);
  });
});

describe("createSyncApi, me's 200", () => {
  it("reads the short name and the display name and drops a field it doesn't know", async () => {
    const api = apiAnswering(() =>
      Response.json({ ...ME, pronouns: 'they/them' }),
    );

    expect(await api.me()).toEqual({ kind: 'ok', body: ME });
  });

  it('is unreadable without a short name', async () => {
    const api = apiAnswering(() => Response.json(without(ME, 'shortName')));

    expect(await api.me()).toEqual(UNREADABLE);
  });
});

describe('createSyncApi, the 200 of a start of shopping and of an end', () => {
  const REQUESTS_OF_A_SESSION = [
    { request: 'a start', send: (api: SyncApi) => api.startShopping(START) },
    { request: 'an end', send: (api: SyncApi) => api.endShopping(SESSION.id) },
  ];

  it.each(REQUESTS_OF_A_SESSION)(
    "drops a field that it doesn't know from the answer to $request",
    async ({ send }) => {
      const api = apiAnswering(() =>
        Response.json({ ...STARTED, fromNewerServer: true }),
      );

      expect(await send(api)).toEqual({ kind: 'ok', body: STARTED });
    },
  );

  it.each(REQUESTS_OF_A_SESSION)(
    'is unreadable without an ID, for $request',
    async ({ send }) => {
      const api = apiAnswering(() => Response.json({ hasStarted: true }));

      expect(await send(api)).toEqual(UNREADABLE);
    },
  );
});

describe.each(REQUESTS)('createSyncApi, $request', ({ send, sent, read }) => {
  it('is ok, with what it reads, for a 200', async () => {
    const api = apiAnswering(() => Response.json(sent));

    expect(await send(api)).toEqual({ kind: 'ok', body: read });
  });

  it("is unreadable for a 200 whose body isn't JSON", async () => {
    const api = apiAnswering(
      () =>
        new Response('<h1>HomeHub</h1>', {
          headers: { 'Content-Type': 'text/html' },
        }),
    );

    expect(await send(api)).toEqual(UNREADABLE);
  });

  it('is unreadable for a 201 that carries a body a 200 could', async () => {
    const api = apiAnswering(() =>
      Response.json(sent, { status: HTTP_CREATED }),
    );

    expect(await send(api)).toEqual(UNREADABLE);
  });

  it.each(OTHER_STATUSES)('is unreadable for a %i', async (status) => {
    const api = apiAnswering(() => new Response(null, { status }));

    expect(await send(api)).toEqual(UNREADABLE);
  });

  it.each(CLIENT_ERRORS)(
    'is refused, with the status and the request ID, for a %i problem',
    async (status) => {
      const api = apiAnswering(() =>
        Response.json(problemAt(status), {
          status,
          headers: { 'Content-Type': 'application/problem+json' },
        }),
      );

      expect(await send(api)).toEqual({
        kind: 'refused',
        status,
        requestId: REQUEST_ID,
      });
    },
  );

  it.each([
    {
      case: 'a page',
      answer: () =>
        new Response('<h1>400 Bad Request</h1>', {
          status: HTTP_BAD_REQUEST,
          headers: { 'Content-Type': 'text/html' },
        }),
    },
    {
      case: 'JSON that is no problem',
      answer: () =>
        Response.json(
          { error: 'Bad Request', requestId: REQUEST_ID },
          { status: HTTP_BAD_REQUEST },
        ),
    },
    {
      case: 'empty',
      answer: () => new Response(null, { status: HTTP_BAD_REQUEST }),
    },
  ])(
    'is refused, with the status and no request ID, for a 400 whose body is $case',
    async ({ answer }) => {
      const api = apiAnswering(answer);

      expect(await send(api)).toEqual({
        kind: 'refused',
        status: HTTP_BAD_REQUEST,
        requestId: undefined,
      });
    },
  );

  it.each(SERVER_ERRORS)('has failed for a %i', async (status) => {
    const api = apiAnswering(() =>
      Response.json(problemAt(status), { status }),
    );

    expect(await send(api)).toEqual(FAILED);
  });

  it('gets no answer when fetch rejects', async () => {
    const api = createSyncApi(
      createApiClient(TEST_ORIGIN, () =>
        Promise.reject(new TypeError('Failed to fetch')),
      ),
    );

    expect(await send(api)).toEqual(NO_ANSWER);
  });

  it.each([200, 400])(
    'gets no answer when the body of a %i is cut short',
    async (status) => {
      const api = apiAnswering(() => cutShort(status));

      expect(await send(api)).toEqual(NO_ANSWER);
    },
  );

  it('is still waiting at 14,999 ms and gets no answer at 15,000 ms', async () => {
    const api = createSyncApi(createApiClient(TEST_ORIGIN, hangingFetch()));
    const answer = watch(send(api));

    await advance(14_999);
    const atLastMillisecond = answer();
    await advance(1);

    expect([atLastMillisecond, answer()]).toEqual([undefined, NO_ANSWER]);
  });

  it('aborts its request with a DOMException named TimeoutError when its time runs out', async () => {
    const signals: AbortSignal[] = [];
    const api = createSyncApi(
      createApiClient(TEST_ORIGIN, hangingFetch(signals)),
    );
    const answered = send(api);

    await advance(15_000);
    await answered;

    const reason: unknown = signals[0]?.reason;
    expect(reason).toBeInstanceOf(DOMException);
    expect(reason).toHaveProperty('name', 'TimeoutError');
  });

  it('gets no answer when its body stops coming until its time runs out', async () => {
    const api = createSyncApi(createApiClient(TEST_ORIGIN, stallingFetch()));
    const answer = watch(send(api));

    await advance(14_999);
    const atLastMillisecond = answer();
    await advance(1);

    expect([atLastMillisecond, answer()]).toEqual([undefined, NO_ANSWER]);
  });

  it('runs out of time at the timeout it is given', async () => {
    const api = createSyncApi(
      createApiClient(TEST_ORIGIN, hangingFetch()),
      OWN_TIMEOUT_MS,
    );
    const answer = watch(send(api));

    await advance(OWN_TIMEOUT_MS - 1);
    const atLastMillisecond = answer();
    await advance(1);

    expect([atLastMillisecond, answer()]).toEqual([undefined, NO_ANSWER]);
  });

  it('stops its timer once the answer is in', async () => {
    const api = apiAnswering(() => Response.json(sent));

    await send(api);

    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('SYNC_REQUEST_TIMEOUT_MS', () => {
  it('is at least three times the 5 s that the server can hold a push while its database is busy', () => {
    expect(SYNC_REQUEST_TIMEOUT_MS).toBeGreaterThanOrEqual(
      3 * SERVER_BUSY_TIMEOUT_MS,
    );
  });
});

// The browser runs Zod with jitless set, because the security policy blocks
// eval (src/web/zod-config.ts), while these tests run Node's compiled parsers.
// Nothing in these schemas makes the two differ: this is here for Zod updates,
// as it is for the shared schemas and localItemSchema.
describe("the answers' schemas without compiled parsers", () => {
  it.each([
    { case: "a push's answer", schema: pushAnswerSchema, body: PUSHED },
    {
      case: "a push's answer whose results carry fields this version doesn't know",
      schema: pushAnswerSchema,
      body: { ...PUSHED, results: RESULTS_WITH_NEW_FIELDS },
    },
    {
      case: "a push's answer with a fourth status",
      schema: pushAnswerSchema,
      body: { ...PUSHED, results: [{ status: 'deferred' }] },
    },
    { case: "a pull's page", schema: pullAnswerSchema, body: PAGE },
    {
      case: "a pull's page with a newer server's row",
      schema: pullAnswerSchema,
      body: { ...PAGE, items: [BREAD_FROM_A_NEWER_SERVER] },
    },
    {
      case: "a pull's page with a newer server's staple",
      schema: pullAnswerSchema,
      body: {
        ...PAGE,
        catalog: {
          ...PAGE.catalog,
          staples: [WIPES_STAPLE_FROM_A_NEWER_SERVER],
        },
      },
    },
    {
      case: "a pull's page with no catalog",
      schema: pullAnswerSchema,
      body: without(PAGE, 'catalog'),
    },
    {
      case: "a pull's page with a catalog of null",
      schema: pullAnswerSchema,
      body: { ...PAGE, catalog: null },
    },
    {
      case: "a pull's page with a newer server's store",
      schema: pullAnswerSchema,
      body: {
        ...PAGE,
        stores: { ...PAGE.stores, stores: [FARM_STAND_FROM_A_NEWER_SERVER] },
      },
    },
    {
      case: "a pull's page with no stores",
      schema: pullAnswerSchema,
      body: without(PAGE, 'stores'),
    },
    {
      case: "a pull's page with stores of null",
      schema: pullAnswerSchema,
      body: { ...PAGE, stores: null },
    },
    {
      case: "a pull's page with a cursor as text",
      schema: pullAnswerSchema,
      body: { ...PAGE, cursor: '1043' },
    },
    {
      case: "a pull's page with a session",
      schema: pullAnswerSchema,
      body: { ...PAGE, shoppingSession: SESSION },
    },
    {
      case: "a pull's page with a newer server's session",
      schema: pullAnswerSchema,
      body: {
        ...PAGE,
        shoppingSession: { ...SESSION, fromNewerServer: true },
      },
    },
    {
      case: "a pull's page with a session of null",
      schema: pullAnswerSchema,
      body: { ...PAGE, shoppingSession: null },
    },
    {
      case: 'the answer to a start of shopping',
      schema: shoppingAnswerSchema,
      body: STARTED,
    },
    {
      case: 'the answer to a start of shopping with no ID',
      schema: shoppingAnswerSchema,
      body: {},
    },
  ])('gives $case the same answer', ({ schema, body }) => {
    const compiled = schema.safeParse(body);
    const interpreted = schema.safeParse(body, { jitless: true });

    expect([interpreted.success, interpreted.data]).toEqual([
      compiled.success,
      compiled.data,
    ]);
  });
});
