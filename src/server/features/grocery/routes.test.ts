import type Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { GroceryIntent } from '../../../shared/grocery/intents.ts';
import {
  type GroceryItem,
  groceryItemSchema,
} from '../../../shared/grocery/item.ts';
import type { Staple } from '../../../shared/grocery/staples.ts';
import type { Store } from '../../../shared/grocery/stores.ts';
import { API_BODY_LIMIT_BYTES, type AppType } from '../../app.ts';
import {
  ALEX_HEADERS,
  ANY_NUMBER,
  captureLogs,
  createTestApp,
  openMigratedDatabase,
  readProblem,
  TEST_INSTANT,
  testId,
} from '../../test-support.ts';
import { createChangeNotifier } from '../events/notifier.ts';
import { createCatalogRepo } from './catalog-repo.ts';
import { createGroceryRepo } from './repo.ts';
import { createStoresRepo } from './stores-repo.ts';

const PUSH_PATH = '/api/grocery/sync/push';
const PULL_PATH = '/api/grocery/sync/pull';
const EVENTS_PATH = '/api/events';

// Each 400's one fixed sentence, which echoes nothing from the request.
const NOT_A_BATCH =
  "The request's body isn't a JSON batch of 1 to 25 mutations.";
const NOT_A_VERSION =
  "The request's query doesn't give since, or a catalogSince or a storesSince, once and as a version in digits.";

// Zoë's identity headers, as Serve sends a login and a name that aren't
// ASCII. Her display name, Zoë Example, isn't her short name, zoe.
const ZOE_HEADERS = {
  'Tailscale-User-Login': '=?utf-8?q?zo=C3=AB@example.com?=',
  'Tailscale-User-Name': '=?utf-8?q?Zo=C3=AB_Example?=',
} as const;

// Someone who sends nothing, named in a body to claim a change.
const SAM = 'sam';

const REFUSAL = 'refused by the test';

/** A UUIDv7 that sorts by `n`, for item `n`. */
function itemId(n: number): string {
  return `019ad3c2-5e10-7a3b-8c4d-${n.toString(16).padStart(12, '0')}`;
}

/** A UUIDv7 for store `n`, unlike any item's ID or any staple's. */
function storeId(n: number): string {
  return `019ad3c2-8c00-7e2f-9a3b-${n.toString(16).padStart(12, '0')}`;
}

/** A UUIDv7 for mutation `n`, unlike any item's ID. */
function mutationId(n: number): string {
  return `019ad3c2-6a00-7b1c-9d2e-${n.toString(16).padStart(12, '0')}`;
}

const ADD_MILK = {
  intent: 'AddItem',
  mutationId: mutationId(1),
  itemId: itemId(1),
  occurredAt: '2026-11-28T16:05:00.000Z',
  device: 'alex-phone',
  name: 'Milk',
  category: 'dairy',
  quantity: 1,
  notes: '',
} as const satisfies GroceryIntent;

const ADD_EGGS = {
  intent: 'AddItem',
  mutationId: mutationId(2),
  itemId: itemId(2),
  occurredAt: '2026-11-28T16:05:30.250Z',
  device: 'wall',
  name: 'Eggs',
  category: 'dairy',
  quantity: 12,
  notes: 'Brown, free range',
} as const satisfies GroceryIntent;

const ADD_BREAD = {
  intent: 'AddItem',
  mutationId: mutationId(3),
  itemId: itemId(3),
  occurredAt: '2026-11-28T16:06:12.537Z',
  device: 'sam-phone',
  name: 'Bread',
  category: 'bakery',
  quantity: 2,
  notes: 'Sliced',
} as const satisfies GroceryIntent;

const DELETE_BREAD = {
  intent: 'DeleteItem',
  mutationId: mutationId(4),
  itemId: ADD_BREAD.itemId,
  occurredAt: '2026-11-28T16:07:45.120Z',
  device: 'alex-phone',
} as const satisfies GroceryIntent;

const MARK_MILK = {
  intent: 'MarkPurchased',
  mutationId: mutationId(5),
  itemId: ADD_MILK.itemId,
  occurredAt: '2026-11-28T16:08:41.530Z',
  device: 'sam-phone',
} as const satisfies GroceryIntent;

const SET_EGGS_QUANTITY = {
  intent: 'SetQuantity',
  mutationId: mutationId(6),
  itemId: ADD_EGGS.itemId,
  occurredAt: '2026-11-28T16:08:52.004Z',
  device: 'wall',
  quantity: 6,
} as const satisfies GroceryIntent;

const EDIT_EGGS_NOTES = {
  intent: 'EditNotes',
  mutationId: mutationId(7),
  itemId: ADD_EGGS.itemId,
  occurredAt: '2026-11-28T16:09:03.771Z',
  device: 'wall',
  notes: 'White, large',
} as const satisfies GroceryIntent;

// Once MARK_MILK applies, the list already shows this: applied, no change.
const MARK_MILK_AGAIN = {
  ...MARK_MILK,
  mutationId: mutationId(8),
  occurredAt: '2026-11-28T16:09:15.000Z',
} as const satisfies GroceryIntent;

// A check-off of an item that was never added: item-not-found.
const MARK_UNKNOWN = {
  intent: 'MarkPurchased',
  mutationId: mutationId(9),
  itemId: itemId(9),
  occurredAt: '2026-11-28T16:09:20.300Z',
  device: 'sam-phone',
} as const satisfies GroceryIntent;

// A check-off of bread after DELETE_BREAD: item-deleted.
const MARK_BREAD = {
  intent: 'MarkPurchased',
  mutationId: mutationId(10),
  itemId: ADD_BREAD.itemId,
  occurredAt: '2026-11-28T16:09:27.640Z',
  device: 'sam-phone',
} as const satisfies GroceryIntent;

// Milk added again, as something else, under a new mutation ID: item-exists.
const ADD_MILK_AGAIN = {
  ...ADD_MILK,
  mutationId: mutationId(11),
  occurredAt: '2026-11-28T16:09:33.218Z',
  name: 'Oat milk',
} as const satisfies GroceryIntent;

// An intent the schema doesn't know, as a newer app could send one.
const FUTURE_INTENT = {
  intent: 'FutureIntent',
  mutationId: mutationId(12),
  itemId: ADD_EGGS.itemId,
  occurredAt: '2026-11-28T16:09:41.905Z',
  device: 'wall',
};

const DELETE_MILK = {
  intent: 'DeleteItem',
  mutationId: mutationId(13),
  itemId: ADD_MILK.itemId,
  occurredAt: '2026-11-28T16:09:58.877Z',
  device: 'zoe-phone',
} as const satisfies GroceryIntent;

// Made up, as every store in a test is: ours are in no file (GIT-7).
const ADD_MARKET = {
  intent: 'AddStore',
  mutationId: mutationId(14),
  itemId: storeId(1),
  occurredAt: '2026-11-28T16:09:44.110Z',
  device: 'alex-phone',
  name: 'Corner Market',
  aisleOrder: ['produce', 'bakery', 'frozen'],
} as const satisfies GroceryIntent;

const RENAME_MARKET = {
  intent: 'RenameStore',
  mutationId: mutationId(15),
  itemId: ADD_MARKET.itemId,
  occurredAt: '2026-11-28T16:09:51.462Z',
  device: 'sam-phone',
  name: 'Farm Stand',
} as const satisfies GroceryIntent;

const ADD_APPLES_AT_MARKET = {
  intent: 'AddItem',
  mutationId: mutationId(16),
  itemId: itemId(4),
  occurredAt: '2026-11-28T16:09:55.019Z',
  device: 'alex-phone',
  name: 'Apples',
  category: 'produce',
  quantity: 6,
  notes: '',
  storeId: ADD_MARKET.itemId,
} as const satisfies GroceryIntent;

// The item ADD_MILK builds when Alex pushes it.
const MILK: GroceryItem = {
  id: itemId(1),
  name: 'Milk',
  category: 'dairy',
  quantity: 1,
  notes: '',
  status: 'needed',
  addedBy: 'alex',
  device: 'alex-phone',
  addedAt: '2026-11-28T16:05:00.000Z',
  updatedAt: '2026-11-28T16:05:00.000Z',
  purchasedAt: null,
  isDeleted: false,
};

// MILK once MARK_MILK checks it off, and the staple that makes, under the
// first ID that the app's newId gives.
const MILK_CHECKED_OFF: GroceryItem = {
  ...MILK,
  status: 'purchased',
  updatedAt: MARK_MILK.occurredAt,
  purchasedAt: MARK_MILK.occurredAt,
};
const MILK_STAPLE: Staple = {
  id: testId(1),
  name: 'Milk',
  category: 'dairy',
  purchaseCount: 1,
  lastPurchasedAt: MARK_MILK.occurredAt,
  placement: 'ranked',
};

// The store ADD_MARKET adds, and the item ADD_APPLES_AT_MARKET builds when
// Alex pushes it.
const MARKET: Store = {
  id: storeId(1),
  name: 'Corner Market',
  aisleOrder: ['produce', 'bakery', 'frozen'],
  isDeleted: false,
};
const APPLES_AT_MARKET: GroceryItem = {
  id: itemId(4),
  name: 'Apples',
  category: 'produce',
  quantity: 6,
  notes: '',
  status: 'needed',
  addedBy: 'alex',
  device: 'alex-phone',
  addedAt: '2026-11-28T16:09:55.019Z',
  updatedAt: '2026-11-28T16:09:55.019Z',
  purchasedAt: null,
  isDeleted: false,
  storeId: storeId(1),
};

// A tombstone keeps every field but the two a delete sets (SYNC-6).
const MILK_DELETED: GroceryItem = {
  ...MILK,
  updatedAt: DELETE_MILK.occurredAt,
  isDeleted: true,
};

// A row that only a newer image's schema would take: a category this image's
// schema doesn't list, and a name and a quantity past its limits. After a
// rollback, an older image pulls the rows that a newer one wrote.
const FROM_A_NEWER_IMAGE: GroceryItem = {
  ...MILK,
  category: 'pet-supplies' as string as GroceryItem['category'],
  name: 'n'.repeat(81),
  quantity: 100,
};

const APPLIED = { status: 'applied' } as const;
const DUPLICATE = { status: 'duplicate' } as const;

// Each kind of answer once: applied, rejected as unreadable, rejected by
// applyIntent, and duplicate.
const BATCH_OF_EVERY_ANSWER = [ADD_MILK, FUTURE_INTENT, MARK_UNKNOWN, ADD_MILK];

// What a later push in these tests builds on: three items, one deleted.
const FIRST_BATCH = [ADD_MILK, ADD_EGGS, ADD_BREAD, DELETE_BREAD];

// After FIRST_BATCH, a push whose counts differ from each other and from its
// version, 2, so that a count left out, swapped or taken from another shows.
const MIXED_BATCH = [
  MARK_MILK, // applied, a change
  SET_EGGS_QUANTITY, // applied, a change
  EDIT_EGGS_NOTES, // applied, a change
  MARK_MILK_AGAIN, // applied, no change
  ADD_MILK, // duplicate
  MARK_UNKNOWN, // item-not-found
  MARK_BREAD, // item-deleted
  ADD_MILK_AGAIN, // item-exists
  FUTURE_INTENT, // invalid-mutation
  42, // invalid-mutation
];

// The pull's answer, read only as far as a test needs its items.
const pulledItemsSchema = z.object({ items: z.array(z.unknown()) });

/** A push's answer to a mutation it rejected for this reason. */
function rejected(reason: string): unknown {
  return { status: 'rejected', reason };
}

/**
 * Sends `body` as JSON to the push, from Alex unless `headers` name someone
 * else.
 */
async function push(
  app: AppType,
  body: unknown,
  headers: Readonly<Record<string, string>> = ALEX_HEADERS,
): Promise<Response> {
  return app.request(PUSH_PATH, {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { ...headers, 'Content-Type': 'application/json' },
  });
}

/** Pulls as Alex, with a query such as ?since=0. */
async function pull(app: AppType, query: string): Promise<Response> {
  return app.request(`${PULL_PATH}${query}`, { headers: ALEX_HEADERS });
}

/** A response's status and its body, raw, so that an extra field shows. */
async function readAnswer(
  response: Response,
): Promise<{ readonly status: number; readonly body: unknown }> {
  const body: unknown = await response.json();
  return { status: response.status, body };
}

/**
 * The answer to a push of ADD_MILK alone: version 1 and applied, unless an
 * earlier request took a version or added the milk.
 */
async function pushMilk(app: AppType): Promise<unknown> {
  return (await push(app, { mutations: [ADD_MILK] })).json();
}

/** A refusal's status and its Problem Details, raw, once its media type is checked. */
async function readRefusal(
  response: Response,
): Promise<{ readonly status: number; readonly problem: unknown }> {
  return { status: response.status, problem: await readProblem(response) };
}

/**
 * The refusal a test expects: a problem with no type of its own, the
 * request's ID, and a detail only when one is given, since toEqual takes an
 * undefined detail as none.
 */
function refusal(
  response: Response,
  status: number,
  title: string,
  detail?: string,
): unknown {
  return {
    status,
    problem: {
      type: 'about:blank',
      title,
      status,
      detail,
      requestId: response.headers.get('X-Request-Id'),
    },
  };
}

/**
 * The largest mutation the schemas take, as sync.test.ts works it out: an
 * AddItem for a store, at every limit, with a name and notes of a control
 * character, which JSON writes in six bytes. Each `n` has IDs of its own, so
 * that a batch of them all applies.
 */
function largestMutation(n: number): GroceryIntent {
  return {
    intent: 'AddItem',
    mutationId: mutationId(n),
    itemId: itemId(n),
    occurredAt: '2026-11-28T14:52:03.212Z',
    device: 'd'.repeat(32),
    name: '\u0001'.repeat(80),
    category: 'personal-care',
    quantity: 99,
    notes: '\u0001'.repeat(500),
    storeId: storeId(n),
  };
}

/** A push's body of `count` largest mutations. */
function largestBatch(count: number): unknown {
  return {
    mutations: Array.from({ length: count }, (_, index) =>
      largestMutation(index + 1),
    ),
  };
}

/** How many bytes a body takes as the JSON a client sends. */
function jsonBytes(body: unknown): number {
  return new TextEncoder().encode(JSON.stringify(body)).byteLength;
}

/** Every string in a value, at any depth, but the empty one, which every text holds. */
function stringsIn(value: unknown): string[] {
  if (typeof value === 'string') return value === '' ? [] : [value];
  if (typeof value !== 'object' || value === null) return [];
  return Object.values(value).flatMap(stringsIn);
}

/** Stores items 1 to `count` through the repo, item n at version n. */
function storeItems(db: Database.Database, count: number): GroceryItem[] {
  const repo = createGroceryRepo(db);
  const items = Array.from({ length: count }, (_, index) => ({
    ...MILK,
    id: itemId(index + 1),
  }));
  db.transaction(() => {
    items.forEach((item, index) => {
      repo.upsertItem(item, index + 1);
    });
  })();
  return items;
}

/** Stores staples 1 to `count` through the repo, staple n at version n. */
function storeStaples(db: Database.Database, count: number): void {
  const repo = createCatalogRepo(db);
  for (let n = 1; n <= count; n += 1) {
    repo.upsert(
      { ...MILK_STAPLE, id: testId(n), name: `Milk ${String(n)}` },
      n,
    );
  }
}

/** Stores stores 1 to `count` through the repo, store n at version n. */
function storeStores(db: Database.Database, count: number): void {
  const repo = createStoresRepo(db);
  for (let n = 1; n <= count; n += 1) {
    repo.upsert({ ...MARKET, id: storeId(n) }, n);
  }
}

/**
 * Makes SQLite refuse to record one mutation ID, as a full disk or a broken
 * CHECK would, with a temporary trigger that raises ABORT before that insert
 * into processed_mutations, so the real repo stays in the test (TEST-6). A
 * trigger takes no bound parameter, so the ID waits in a temporary table,
 * and the message is a constant in code (DATA-6).
 */
function refuseToRecord(db: Database.Database, refusedId: string): void {
  db.exec(`
    CREATE TEMP TABLE refused_mutations (
      mutation_id TEXT NOT NULL PRIMARY KEY
    ) STRICT;
    CREATE TEMP TRIGGER refuse_to_record
    BEFORE INSERT ON processed_mutations
    WHEN NEW.mutation_id IN (SELECT mutation_id FROM refused_mutations)
    BEGIN
      SELECT RAISE(ABORT, '${REFUSAL}');
    END;`);
  db.prepare('INSERT INTO refused_mutations (mutation_id) VALUES (?)').run(
    refusedId,
  );
}

describe('POST /api/grocery/sync/push', () => {
  // Compared raw, so that an extra field, such as the service's changes,
  // fails.
  it("answers 200 with exactly the push's version and a result for each mutation, in the batch's order", async () => {
    const app = await createTestApp();

    const response = await push(app, { mutations: BATCH_OF_EVERY_ANSWER });

    expect(await readAnswer(response)).toEqual({
      status: 200,
      body: {
        syncVersion: 1,
        results: [
          APPLIED,
          rejected('invalid-mutation'),
          rejected('item-not-found'),
          DUPLICATE,
        ],
      },
    });
  });

  it('stores what it applied, which a pull then brings', async () => {
    const app = await createTestApp();
    await push(app, { mutations: BATCH_OF_EVERY_ANSWER });

    const response = await pull(app, '?since=0');

    expect(await readAnswer(response)).toEqual({
      status: 200,
      body: { items: [MILK], cursor: 1, hasMore: false },
    });
  });

  // The short name is where config.ts's rule for it meets the item schema's:
  // a client would refuse an item whose addedBy that schema refuses.
  it("adds an item as the request's user, by a short name that the item schema takes, whatever the body says", async () => {
    const app = await createTestApp();
    const claim = { addedBy: SAM, actor: SAM };
    await push(
      app,
      { ...claim, mutations: [{ ...ADD_MILK, ...claim }] },
      ZOE_HEADERS,
    );

    const { items } = pulledItemsSchema.parse(
      await (await pull(app, '?since=0')).json(),
    );

    const zoesMilk = { ...MILK, addedBy: 'zoe' };
    expect({
      items,
      parsed: items.map((item) => groceryItemSchema.parse(item)),
    }).toEqual({ items: [zoesMilk], parsed: [zoesMilk] });
  });

  it('answers the same request again with duplicates, and leaves the list as it was', async () => {
    const app = await createTestApp();
    const batch = { mutations: [ADD_MILK, ADD_EGGS, SET_EGGS_QUANTITY] };
    await push(app, batch);
    const before = await readAnswer(await pull(app, '?since=0'));

    const replay = await readAnswer(await push(app, batch));

    expect({
      replay,
      after: await readAnswer(await pull(app, '?since=0')),
    }).toEqual({
      replay: {
        status: 200,
        body: { syncVersion: 2, results: [DUPLICATE, DUPLICATE, DUPLICATE] },
      },
      after: before,
    });
  });

  it("records a mutation at the instant the app's clock reads", async () => {
    const db = await openMigratedDatabase();
    const app = await createTestApp({ db });

    await push(app, { mutations: [ADD_MILK] });

    expect(
      db.prepare('SELECT processed_at FROM processed_mutations').pluck().all(),
    ).toEqual([TEST_INSTANT.epochMilliseconds]);
  });

  it('applies a full batch of the largest mutation, which fits under the body limit', async () => {
    const app = await createTestApp();
    const body = largestBatch(25);

    const answer = await readAnswer(await push(app, body));

    expect({
      fits: jsonBytes(body) <= API_BODY_LIMIT_BYTES,
      answer,
    }).toEqual({
      fits: true,
      answer: {
        status: 200,
        body: {
          syncVersion: 1,
          results: Array.from({ length: 25 }, () => APPLIED),
        },
      },
    });
  });

  // Only the body limit can answer this: 28 is also past the batch's cap,
  // which a route above the limit would answer with the 400.
  it('answers 28 of the largest mutation, past the body limit, with a 413 problem, and applies nothing', async () => {
    const app = await createTestApp();
    const body = largestBatch(28);

    const response = await push(app, body);
    const refused = await readRefusal(response);

    expect({
      fits: jsonBytes(body) <= API_BODY_LIMIT_BYTES,
      refused,
      next: await pushMilk(app),
    }).toEqual({
      fits: false,
      refused: refusal(response, 413, 'Payload Too Large'),
      next: { syncVersion: 1, results: [APPLIED] },
    });
  });

  // A request that changes state is never a GET (SEC-4).
  it('answers a GET on its path with a 404 problem', async () => {
    const app = await createTestApp();

    const response = await app.request(PUSH_PATH, { headers: ALEX_HEADERS });

    expect(await readRefusal(response)).toEqual(
      refusal(response, 404, 'Not Found'),
    );
  });
});

// A client's bug, which SYNC-9 never retries, so nothing of it may apply:
// the next push still takes version 1.
describe("POST /api/grocery/sync/push, given a body that isn't a batch", () => {
  it.each([
    { what: 'an empty object', body: {} },
    { what: 'an empty batch', body: { mutations: [] } },
    {
      what: 'a batch of 26 mutations',
      body: { mutations: Array.from({ length: 26 }, () => ADD_EGGS) },
    },
    { what: 'a bare array of mutations', body: [ADD_EGGS] },
    { what: 'one mutation outside a batch', body: ADD_EGGS },
    { what: 'null', body: null },
  ])(
    'answers $what with the 400 problem, and applies nothing',
    async ({ body }) => {
      const app = await createTestApp();

      const response = await push(app, body);
      const refused = await readRefusal(response);

      expect({ refused, next: await pushMilk(app) }).toEqual({
        refused: refusal(response, 400, 'Bad Request', NOT_A_BATCH),
        next: { syncVersion: 1, results: [APPLIED] },
      });
    },
  );

  it("answers a body that isn't JSON with a 400 problem", async () => {
    const app = await createTestApp();

    const response = await app.request(PUSH_PATH, {
      method: 'POST',
      body: '{"mutations":[',
      headers: { ...ALEX_HEADERS, 'Content-Type': 'application/json' },
    });

    expect(await readRefusal(response)).toEqual(
      refusal(response, 400, 'Bad Request'),
    );
  });

  // A page on another origin can send text/plain without a CORS preflight.
  // Marked same-origin, so that csrf passes it on to the route (SEC-4).
  it('answers a batch sent as text/plain with the 400 problem, and applies nothing', async () => {
    const app = await createTestApp();

    const response = await app.request(PUSH_PATH, {
      method: 'POST',
      body: JSON.stringify({ mutations: [ADD_EGGS] }),
      headers: {
        ...ALEX_HEADERS,
        'Content-Type': 'text/plain',
        'Sec-Fetch-Site': 'same-origin',
      },
    });
    const refused = await readRefusal(response);

    expect({ refused, next: await pushMilk(app) }).toEqual({
      refused: refusal(response, 400, 'Bad Request', NOT_A_BATCH),
      next: { syncVersion: 1, results: [APPLIED] },
    });
  });
});

describe('POST /api/grocery/sync/push, in the log', () => {
  it('puts the version and the counts on the request line: mutations, applied, duplicate, rejected and changes', async () => {
    const { log, lines } = captureLogs('debug');
    const app = await createTestApp({ log });
    const first = await push(app, { mutations: FIRST_BATCH });

    const response = await push(app, { mutations: MIXED_BATCH });

    expect(lines).toEqual([
      expect.objectContaining({ requestId: first.headers.get('X-Request-Id') }),
      {
        level: 'info',
        requestId: response.headers.get('X-Request-Id'),
        user: 'alex',
        syncVersion: 2,
        mutations: 10,
        applied: 4,
        duplicate: 1,
        rejected: 5,
        changes: 3,
        method: 'POST',
        path: PUSH_PATH,
        status: 200,
        durationMs: ANY_NUMBER,
        msg: 'request completed',
      },
    ]);
  });

  // A retry that changes nothing is most of what a trip logs, so its zeros
  // are counts too (OBS-7).
  it('puts the counts on the request line of a retry that changes nothing', async () => {
    const { log, lines } = captureLogs();
    const app = await createTestApp({ log });
    await push(app, { mutations: [ADD_MILK] });

    await push(app, { mutations: [ADD_MILK] });

    expect(lines[1]).toMatchObject({
      syncVersion: 2,
      mutations: 1,
      applied: 0,
      duplicate: 1,
      rejected: 0,
      changes: 0,
    });
  });

  // Names and notes are the family's own words, and the log keeps counts
  // only (SEC-7).
  it('logs nothing from a batch, for a push or a pull: no name, note, ID or device', async () => {
    const { log, lines } = captureLogs('debug');
    const app = await createTestApp({ log });
    await push(app, { mutations: FIRST_BATCH });
    await push(app, { mutations: MIXED_BATCH });
    await pull(app, '?since=0');
    await pull(app, '?since=0&catalogSince=0');

    const batchText = stringsIn([FIRST_BATCH, MIXED_BATCH]);
    expect({
      lines: lines.length,
      logged: lines.flatMap((line) =>
        batchText.filter((text) => JSON.stringify(line).includes(text)),
      ),
    }).toEqual({ lines: 4, logged: [] });
  });

  // A store's name says where we shop.
  it('logs nothing of a store, for a push or a pull: no name, aisle, ID or device', async () => {
    const { log, lines } = captureLogs('debug');
    const app = await createTestApp({ log });
    const batch = [ADD_MARKET, RENAME_MARKET, ADD_APPLES_AT_MARKET];
    await push(app, { mutations: batch });
    await push(app, { mutations: batch });
    await pull(app, '?since=0&catalogSince=0&storesSince=0');

    const batchText = stringsIn(batch);
    expect({
      lines: lines.length,
      logged: lines.flatMap((line) =>
        batchText.filter((text) => JSON.stringify(line).includes(text)),
      ),
    }).toEqual({ lines: 3, logged: [] });
  });
});

// The stream ends when the test closes the notifier, so its text is
// everything it was written, after its opening comment.
describe('POST /api/grocery/sync/push, with an event stream open', () => {
  it('tells the stream of each push that changed the list, once, at its version', async () => {
    const notifier = createChangeNotifier();
    const app = await createTestApp({ notifier });
    const stream = await app.request(EVENTS_PATH, { headers: ALEX_HEADERS });

    await push(app, { mutations: [MARK_UNKNOWN] });
    await push(app, { mutations: [ADD_MILK, ADD_EGGS, SET_EGGS_QUANTITY] });
    await push(app, { mutations: [MARK_MILK] });
    notifier.close();

    expect(await stream.text()).toBe(
      ': open\n\nevent: changed\ndata: 2\n\nevent: changed\ndata: 3\n\n',
    );
  });

  it('tells the stream nothing of a replay between two changes', async () => {
    const notifier = createChangeNotifier();
    const app = await createTestApp({ notifier });
    const stream = await app.request(EVENTS_PATH, { headers: ALEX_HEADERS });

    await push(app, { mutations: [ADD_MILK] });
    await push(app, { mutations: [ADD_MILK] });
    await push(app, { mutations: [MARK_MILK] });
    notifier.close();

    expect(await stream.text()).toBe(
      ': open\n\nevent: changed\ndata: 1\n\nevent: changed\ndata: 3\n\n',
    );
  });
});

// SQLite refuses to record the second mutation of three.
describe('POST /api/grocery/sync/push, when SQLite refuses a write part-way', () => {
  const batch = { mutations: [ADD_MILK, ADD_EGGS, ADD_BREAD] };

  async function createRefusingApp(): Promise<{
    readonly db: Database.Database;
    readonly app: AppType;
    readonly lines: readonly unknown[];
  }> {
    const db = await openMigratedDatabase();
    refuseToRecord(db, ADD_EGGS.mutationId);
    const { log, lines } = captureLogs();
    const app = await createTestApp({ db, log });
    return { db, app, lines };
  }

  // The push rolled back, so the client retries the batch (SYNC-9), and the
  // message could hold SQL (SRV-4).
  it('answers a 500 problem with no detail', async () => {
    const { app } = await createRefusingApp();

    const response = await push(app, batch);

    expect(await readRefusal(response)).toEqual(
      refusal(response, 500, 'Internal Server Error'),
    );
  });

  // The batch's size on both lines, so that a failed push still shows how
  // big it was (OBS-7).
  it("logs the failure once, with the error's message, and the batch's size on both lines", async () => {
    const { app, lines } = await createRefusingApp();

    const response = await push(app, batch);

    expect(lines).toHaveLength(2);
    expect(lines).toMatchObject([
      {
        level: 'error',
        msg: 'request failed',
        requestId: response.headers.get('X-Request-Id'),
        mutations: 3,
        err: { message: REFUSAL },
      },
      { msg: 'request completed', status: 500, mutations: 3 },
    ]);
  });

  it('keeps nothing: once SQLite takes it, the same push applies at version 1', async () => {
    const { db, app } = await createRefusingApp();
    await push(app, batch);
    db.exec('DROP TRIGGER refuse_to_record');

    const retry = await push(app, batch);

    expect(await readAnswer(retry)).toEqual({
      status: 200,
      body: { syncVersion: 1, results: [APPLIED, APPLIED, APPLIED] },
    });
  });
});

describe('GET /api/grocery/sync/pull', () => {
  it('answers an empty list with exactly no items, a cursor of 0 and no more', async () => {
    const app = await createTestApp();

    const response = await pull(app, '?since=0');

    expect(await readAnswer(response)).toEqual({
      status: 200,
      body: { items: [], cursor: 0, hasMore: false },
    });
  });

  // Alex adds milk at version 1, and Zoë deletes it at version 2.
  it.each([
    {
      since: '1',
      what: 'the tombstone, whole,',
      body: { items: [MILK_DELETED], cursor: 2, hasMore: false },
    },
    {
      since: '2',
      what: 'no items',
      body: { items: [], cursor: 2, hasMore: false },
    },
  ])(
    'answers since=$since after an add and a delete by two users with $what at cursor 2',
    async ({ since, body }) => {
      const app = await createTestApp();
      await push(app, { mutations: [ADD_MILK] });
      await push(app, { mutations: [DELETE_MILK] }, ZOE_HEADERS);

      const response = await pull(app, `?since=${since}`);

      expect(await readAnswer(response)).toEqual({ status: 200, body });
    },
  );

  it('pages 501 items as 500, with more waiting, and then the last one', async () => {
    const db = await openMigratedDatabase();
    const items = storeItems(db, 501);
    const app = await createTestApp({ db });

    const first = await readAnswer(await pull(app, '?since=0'));
    const second = await readAnswer(await pull(app, '?since=500'));

    expect({ first, second }).toEqual({
      first: {
        status: 200,
        body: { items: items.slice(0, 500), cursor: 500, hasMore: true },
      },
      second: {
        status: 200,
        body: { items: items.slice(500), cursor: 501, hasMore: false },
      },
    });
  });

  // After a rollback, an older image pulls the rows a newer one wrote, so
  // the answer is never parsed on its way out.
  it("answers an item that only a newer image's schema takes as it was stored", async () => {
    const db = await openMigratedDatabase();
    createGroceryRepo(db).upsertItem(FROM_A_NEWER_IMAGE, 1);
    const app = await createTestApp({ db });

    const response = await pull(app, '?since=0');

    expect(await readAnswer(response)).toEqual({
      status: 200,
      body: { items: [FROM_A_NEWER_IMAGE], cursor: 1, hasMore: false },
    });
  });

  // The milk is checked off at version 1 and deleted at version 2, which
  // changes no staple, so each cursor is its own kind's.
  it('answers the staples changed after catalogSince beside the items, with a cursor of their own', async () => {
    const app = await createTestApp();
    await push(app, { mutations: [ADD_MILK, MARK_MILK] });
    await push(app, { mutations: [DELETE_MILK] }, ZOE_HEADERS);

    const response = await pull(app, '?since=1&catalogSince=0');

    expect(await readAnswer(response)).toEqual({
      status: 200,
      body: {
        items: [
          {
            ...MILK_CHECKED_OFF,
            updatedAt: DELETE_MILK.occurredAt,
            isDeleted: true,
          },
        ],
        cursor: 2,
        hasMore: false,
        catalog: { staples: [MILK_STAPLE], cursor: 1 },
      },
    });
  });

  // The raw text, because an app from before the catalog reads this answer.
  it("answers a pull that doesn't ask for the staples as it did before there were any, to the byte", async () => {
    const app = await createTestApp();
    await push(app, { mutations: [ADD_MILK, MARK_MILK] });

    const response = await pull(app, '?since=0');

    expect(await response.text()).toBe(
      JSON.stringify({ items: [MILK_CHECKED_OFF], cursor: 1, hasMore: false }),
    );
  });

  // The milk is checked off at version 1, the store and the apples come at
  // version 2, and the milk is deleted at version 3, so each cursor is its own
  // kind's.
  it('answers the stores changed after storesSince beside the rest, with a cursor of their own', async () => {
    const app = await createTestApp();
    await push(app, { mutations: [ADD_MILK, MARK_MILK] });
    await push(app, { mutations: [ADD_MARKET, ADD_APPLES_AT_MARKET] });
    await push(app, { mutations: [DELETE_MILK] }, ZOE_HEADERS);

    const response = await pull(app, '?since=0&catalogSince=0&storesSince=0');

    expect(await readAnswer(response)).toEqual({
      status: 200,
      body: {
        items: [
          APPLES_AT_MARKET,
          {
            ...MILK_CHECKED_OFF,
            updatedAt: DELETE_MILK.occurredAt,
            isDeleted: true,
          },
        ],
        cursor: 3,
        hasMore: false,
        catalog: { staples: [MILK_STAPLE], cursor: 1 },
        stores: { stores: [MARKET], cursor: 2 },
      },
    });
  });

  // The raw text, because an app from before the stores reads this answer.
  it.each([
    { what: 'the items alone', query: '?since=0', rest: {} },
    {
      what: 'the items and the staples',
      query: '?since=0&catalogSince=0',
      rest: { catalog: { staples: [MILK_STAPLE], cursor: 1 } },
    },
  ])(
    'answers a pull of $what as it did before there were stores, to the byte',
    async ({ query, rest }) => {
      const app = await createTestApp();
      await push(app, { mutations: [ADD_MILK, MARK_MILK, ADD_MARKET] });

      const response = await pull(app, query);

      expect(await response.text()).toBe(
        JSON.stringify({
          items: [MILK_CHECKED_OFF],
          cursor: 1,
          hasMore: false,
          ...rest,
        }),
      );
    },
  );

  // A client's bug, which SYNC-9 never retries.
  it.each([
    { what: 'no since', query: '' },
    { what: 'an empty since', query: '?since=' },
    { what: 'a word', query: '?since=latest' },
    { what: 'a negative since', query: '?since=-1' },
    { what: 'a fraction', query: '?since=1.5' },
    { what: 'a leading zero', query: '?since=007' },
    { what: 'since given twice', query: '?since=1&since=2' },
    { what: 'an empty catalogSince', query: '?since=0&catalogSince=' },
    {
      what: 'catalogSince given twice',
      query: '?since=0&catalogSince=1&catalogSince=2',
    },
    { what: 'a catalogSince with no since', query: '?catalogSince=0' },
    { what: 'an empty storesSince', query: '?since=0&storesSince=' },
    { what: 'a negative storesSince', query: '?since=0&storesSince=-1' },
    {
      what: 'storesSince given twice',
      query: '?since=0&storesSince=1&storesSince=2',
    },
    { what: 'a storesSince with no since', query: '?storesSince=0' },
  ])('answers $what with the 400 problem', async ({ query }) => {
    const app = await createTestApp();

    const response = await pull(app, query);

    expect(await readRefusal(response)).toEqual(
      refusal(response, 400, 'Bad Request', NOT_A_VERSION),
    );
  });

  // A pull that brings nothing is most of what a trip logs (OBS-7).
  it('puts its values on the request line of a pull that brings nothing', async () => {
    const { log, lines } = captureLogs();
    const app = await createTestApp({ log });
    await push(app, { mutations: [ADD_MILK] });

    await pull(app, '?since=1');

    expect(lines[1]).toMatchObject({
      since: 1,
      items: 0,
      cursor: 1,
      hasMore: false,
    });
  });

  // 502 items at a version each, so that a pull from version 1 leaves one
  // waiting, and its four values all differ.
  it('puts since, the item count, the cursor and hasMore on the request line', async () => {
    const db = await openMigratedDatabase();
    storeItems(db, 502);
    const { log, lines } = captureLogs('debug');
    const app = await createTestApp({ db, log });

    const response = await pull(app, '?since=1');

    expect(lines).toEqual([
      {
        level: 'info',
        requestId: response.headers.get('X-Request-Id'),
        user: 'alex',
        since: 1,
        items: 500,
        cursor: 501,
        hasMore: true,
        method: 'GET',
        path: PULL_PATH,
        status: 200,
        durationMs: ANY_NUMBER,
        msg: 'request completed',
      },
    ]);
  });

  // Two of six items and all three staples, so that no two numbers are alike.
  it('puts the count of staples there too for a pull that asks for them', async () => {
    const db = await openMigratedDatabase();
    storeItems(db, 6);
    storeStaples(db, 3);
    const { log, lines } = captureLogs('debug');
    const app = await createTestApp({ db, log });

    const response = await pull(app, '?since=4&catalogSince=0');

    expect(lines).toEqual([
      {
        level: 'info',
        requestId: response.headers.get('X-Request-Id'),
        user: 'alex',
        since: 4,
        items: 2,
        staples: 3,
        cursor: 6,
        hasMore: false,
        method: 'GET',
        path: PULL_PATH,
        status: 200,
        durationMs: ANY_NUMBER,
        msg: 'request completed',
      },
    ]);
  });

  it('puts a count of 0 staples there for a pull that asks for them and gets none', async () => {
    const { log, lines } = captureLogs();
    const app = await createTestApp({ log });

    await pull(app, '?since=0&catalogSince=0');

    expect(lines[0]).toMatchObject({ staples: 0 });
  });

  // Four of seven items, two staples and one of five stores, so that no two
  // numbers are alike.
  it('puts the count of stores there too for a pull that asks for them', async () => {
    const db = await openMigratedDatabase();
    storeItems(db, 7);
    storeStaples(db, 2);
    storeStores(db, 5);
    const { log, lines } = captureLogs('debug');
    const app = await createTestApp({ db, log });

    const response = await pull(app, '?since=3&catalogSince=0&storesSince=4');

    expect(lines).toEqual([
      {
        level: 'info',
        requestId: response.headers.get('X-Request-Id'),
        user: 'alex',
        since: 3,
        items: 4,
        staples: 2,
        stores: 1,
        cursor: 7,
        hasMore: false,
        method: 'GET',
        path: PULL_PATH,
        status: 200,
        durationMs: ANY_NUMBER,
        msg: 'request completed',
      },
    ]);
  });

  it('puts a count of 0 stores there for a pull that asks for them and gets none', async () => {
    const { log, lines } = captureLogs();
    const app = await createTestApp({ log });

    await pull(app, '?since=0&catalogSince=0&storesSince=0');

    expect(lines[0]).toMatchObject({ stores: 0 });
  });
});
