import { Dexie, type Transaction } from 'dexie';
import { expect, onTestFinished } from 'vitest';
import type { z } from 'zod';
import type {
  GroceryIntent,
  ItemIntent,
  StapleIntent,
  StoreIntent,
} from '../../shared/grocery/intents.ts';
import {
  applyStapleIntent,
  isStapleIntent,
} from '../../shared/grocery/staples.ts';
import {
  applyStoreIntent,
  isStoreIntent,
} from '../../shared/grocery/stores.ts';
import {
  INVALID_MUTATION_REASON,
  pullQuerySchema,
  pushRequestSchema,
} from '../../shared/grocery/sync.ts';
import { type MeResponse, meResponseSchema } from '../../shared/me.ts';
import {
  endShoppingSchema,
  type StartShopping,
  startShoppingSchema,
} from '../../shared/shopping.ts';
import type { LocalItem } from './local-item.ts';
import type { LocalSession } from './local-session.ts';
import type { LocalStaple } from './local-staple.ts';
import type { LocalStore } from './local-store.ts';
import { applyToLocalItem } from './replay.ts';
import {
  type PullAnswer,
  pullAnswerSchema,
  type PushAnswer,
  pushAnswerSchema,
  type ShoppingAnswer,
  shoppingAnswerSchema,
  type SyncAnswer,
  type SyncApi,
} from './sync-api.ts';
import { TEST_SHORT_NAME } from './test-support.ts';

// The server's PULL_PAGE_SIZE too, but nothing depends on its matching the
// server's: the client never reads a page's size, and a test that needs pages
// names its own.
const DEFAULT_PAGE_SIZE = 500;
// Far more than any test's sync makes, so that a sync that never ends fails
// its test instead of hanging the run.
const MAX_REQUESTS = 200;
// Not the short name, so that a sync that kept the display name shows.
const DISPLAY_NAME = 'Alex';
// What Hono's requestId middleware makes: a UUIDv4.
const REQUEST_ID = '9d4c2b1a-7e6f-4a5b-8c3d-2e1f0a9b8c7d';
const HTTP_BAD_REQUEST = 400;
// When a session that's started here runs out, two hours after
// createTestClock's start, because the stand-in has no clock.
const LEASE_ENDS_AT = '2026-11-28T18:10:00.000Z';

/** A request the stand-in got, as a test reads it back. */
export type SentRequest =
  | { readonly kind: 'me' }
  | { readonly kind: 'push'; readonly mutations: readonly GroceryIntent[] }
  | {
      readonly kind: 'pull';
      readonly since: number;
      readonly catalogSince: number;
      readonly storesSince: number;
    }
  | ({ readonly kind: 'startShopping' } & StartShopping)
  | { readonly kind: 'endShopping'; readonly id: string };

/** A row as the stand-in keeps it, with the version of the push that last changed it (SYNC-5). */
export interface ServerRow {
  readonly item: LocalItem;
  readonly syncVersion: number;
}

// A staple as the stand-in keeps it, as ServerRow is an item.
interface ServerStaple {
  readonly staple: LocalStaple;
  readonly syncVersion: number;
}

// A store as the stand-in keeps it.
interface ServerStore {
  readonly store: LocalStore;
  readonly syncVersion: number;
}

/** What each request answers. */
export interface Answers {
  readonly me: SyncAnswer<MeResponse>;
  readonly push: SyncAnswer<PushAnswer>;
  readonly pull: SyncAnswer<PullAnswer>;
  readonly startShopping: SyncAnswer<ShoppingAnswer>;
  readonly endShopping: SyncAnswer<ShoppingAnswer>;
}

export type RequestKind = keyof Answers;

/**
 * The server's sync as the client sees it, in memory, for the data layer's
 * tests: the push and the pull as docs/project-overview.md describes them
 * (Server), on the shared reducers, with ways for a test to make them go
 * wrong. It's the client's stand-in, so a change to the server's sync is
 * made here too. Only the counting isn't: a check-off here counts no purchase,
 * because a device never counts, and only reads what the server has counted.
 * A test brings a count with putStaple. And a shopping session's lease isn't:
 * one that's started here runs out at LEASE_ENDS_AT, by the devices' clocks
 * alone, and no push renews it. A test brings another time with putSession.
 */
export interface FakeServer {
  /** The sync's requests, which this server answers: the SyncApi a sync takes. */
  readonly api: SyncApi;
  /** Every request the api has been sent, in order, the ones a test answered included. */
  readonly requests: readonly SentRequest[];
  /** The server's rows, oldest change first and then by ID, tombstones included. */
  readonly rows: () => readonly ServerRow[];
  /** Applies the mutations as a push from another user's device would, at a version of its own. */
  readonly pushAs: (
    shortName: string,
    mutations: readonly GroceryIntent[],
  ) => void;
  /** Stores the row whole, at a version of its own, as only a newer server would write it. */
  readonly putRow: (row: LocalItem) => void;
  /** Stores the staple whole, at a version of its own, as a push that counted a purchase would, or a newer server. */
  readonly putStaple: (staple: LocalStaple) => void;
  /** Stores the store whole, at a version of its own, as another device's push would leave it, or a newer server. */
  readonly putStore: (store: LocalStore) => void;
  /** Puts the shopping session on that another phone's start would, or a renewal, or none for undefined. */
  readonly putSession: (session: LocalSession | undefined) => void;
  /** Answers the next request of this kind with answer, a problem or a body of the test's own, and changes nothing. */
  readonly answerNext: <K extends RequestKind>(
    kind: K,
    answer: Answers[K],
  ) => void;
  /** Applies the next push, then loses its answer, which the client gets as no-answer. */
  readonly loseNextPushAnswer: () => void;
  /** Rejects the mutation with this ID, with this reason, whatever it would change. */
  readonly refuse: (mutationId: string, reason: string) => void;
  /** Runs the callback as the next pull starts, before anything answers it, and awaits it. */
  readonly onNextPullStart: (callback: () => unknown) => void;
  /** Runs the callback once the next pull's page is read, before the page is answered, and awaits it. */
  readonly onNextPageRead: (callback: () => unknown) => void;
}

/** How the stand-in pages a pull. */
export interface FakeServerOptions {
  /** How many rows a pull asks for, and how many staples; a page runs on to the end of its last version. */
  readonly pageSize?: number;
}

// What the server records for a mutation: duplicate is only an answer.
type RecordedResult =
  | { readonly status: 'applied' }
  | { readonly status: 'rejected'; readonly reason: string };
type PushResult = PushAnswer['results'][number];

const APPLIED = { status: 'applied' } as const;
const DUPLICATE = { status: 'duplicate' } as const;
const NO_ANSWER = { kind: 'no-answer' } as const;
const UNREADABLE = { kind: 'unreadable' } as const;
const BAD_REQUEST = {
  kind: 'refused',
  status: HTTP_BAD_REQUEST,
  requestId: REQUEST_ID,
} as const;

/**
 * Creates a stand-in server with no rows, at version 0, whose user is
 * TEST_SHORT_NAME. Call it inside a test: when the test finishes, it fails
 * the test for any request made inside a Dexie transaction (SYNC-1) and for a
 * request past the 200th, each of which also throws as it's made.
 */
export function createFakeServer({
  pageSize = DEFAULT_PAGE_SIZE,
}: FakeServerOptions = {}): FakeServer {
  const rows = new Map<string, ServerRow>();
  const staples = new Map<string, ServerStaple>();
  const stores = new Map<string, ServerStore>();
  const recordedResults = new Map<string, RecordedResult>();
  const refusals = new Map<string, string>();
  const requests: SentRequest[] = [];
  const problems: string[] = [];
  const nextAnswers: { [K in RequestKind]?: Answers[K] } = {};
  let shoppingSession: LocalSession | undefined;
  let version = 0;
  let isNextPushAnswerLost = false;
  let pullStartCallback: (() => unknown) | undefined;
  let pageReadCallback: (() => unknown) | undefined;

  onTestFinished(() => {
    expect(problems).toEqual([]);
  });

  function receive(request: SentRequest): void {
    if (openTransaction() !== null) {
      fail(`A ${request.kind} request was made inside a Dexie transaction.`);
    }
    if (requests.length >= MAX_REQUESTS) {
      fail(`A sync made more than ${String(MAX_REQUESTS)} requests.`);
    }
    requests.push(request);
  }

  function fail(problem: string): never {
    problems.push(problem);
    throw new Error(problem);
  }

  function takeAnswer<K extends RequestKind>(kind: K): Answers[K] | undefined {
    const answer = nextAnswers[kind];
    nextAnswers[kind] = undefined;
    return answer;
  }

  function sortedRows(): ServerRow[] {
    return [...rows.values()].toSorted(
      (a, b) =>
        a.syncVersion - b.syncVersion || a.item.id.localeCompare(b.item.id),
    );
  }

  function sortedStaples(): ServerStaple[] {
    return [...staples.values()].toSorted(
      (a, b) =>
        a.syncVersion - b.syncVersion || a.staple.id.localeCompare(b.staple.id),
    );
  }

  function sortedStores(): ServerStore[] {
    return [...stores.values()].toSorted(
      (a, b) =>
        a.syncVersion - b.syncVersion || a.store.id.localeCompare(b.store.id),
    );
  }

  // As the service's push: one version for the batch, and each mutation in
  // order, applied once by its ID (SYNC-4, SYNC-5).
  function applyPush(
    mutations: readonly (GroceryIntent | null)[],
    actor: string,
  ): PushResult[] {
    version += 1;
    const syncVersion = version;
    return mutations.map((mutation) =>
      processMutation(mutation, actor, syncVersion),
    );
  }

  function processMutation(
    mutation: GroceryIntent | null,
    actor: string,
    syncVersion: number,
  ): PushResult {
    if (mutation === null) {
      return { status: 'rejected', reason: INVALID_MUTATION_REASON };
    }
    const recorded = recordedResults.get(mutation.mutationId);
    if (recorded !== undefined) {
      return recorded.status === 'applied' ? DUPLICATE : recorded;
    }
    const result = applyMutation(mutation, actor, syncVersion);
    recordedResults.set(mutation.mutationId, result);
    return result;
  }

  function applyMutation(
    mutation: GroceryIntent,
    actor: string,
    syncVersion: number,
  ): RecordedResult {
    const reason = refusals.get(mutation.mutationId);
    if (reason !== undefined) return { status: 'rejected', reason };
    if (isStapleIntent(mutation)) return placeStaple(mutation, syncVersion);
    if (isStoreIntent(mutation)) return changeStore(mutation, syncVersion);
    return changeItem(mutation, actor, syncVersion);
  }

  function changeItem(
    intent: ItemIntent,
    actor: string,
    syncVersion: number,
  ): RecordedResult {
    const item = rows.get(intent.itemId)?.item;
    const outcome = applyToLocalItem(item, intent, actor);
    if (!outcome.ok) return { status: 'rejected', reason: outcome.reason };
    // The very item back is no change, and the row keeps its version.
    if (outcome.item !== item) {
      rows.set(intent.itemId, { item: outcome.item, syncVersion });
    }
    return APPLIED;
  }

  function placeStaple(
    intent: StapleIntent,
    syncVersion: number,
  ): RecordedResult {
    const staple = staples.get(intent.itemId)?.staple;
    const outcome = applyStapleIntent(staple, intent);
    if (!outcome.ok) return { status: 'rejected', reason: outcome.reason };
    if (outcome.staple !== staple) {
      staples.set(intent.itemId, { staple: outcome.staple, syncVersion });
    }
    return APPLIED;
  }

  function changeStore(
    intent: StoreIntent,
    syncVersion: number,
  ): RecordedResult {
    const store = stores.get(intent.itemId)?.store;
    const outcome = applyStoreIntent(store, intent);
    if (!outcome.ok) return { status: 'rejected', reason: outcome.reason };
    if (outcome.store !== store) {
      stores.set(intent.itemId, { store: outcome.store, syncVersion });
    }
    return APPLIED;
  }

  // As the service's pull: a page of the items and one of the staples, each
  // from its own version, and one hasMore for the two. The stores have no
  // pages: every one that changed after its own version comes at once.
  function readPage(since: number, catalogSince: number, storesSince: number) {
    const items = pageOf(sortedRows(), since);
    const catalog = pageOf(sortedStaples(), catalogSince);
    const changedStores = sortedStores().filter(
      ({ syncVersion }) => syncVersion > storesSince,
    );
    return {
      items: items.page.map(({ item }) => item),
      cursor: items.cursor,
      hasMore: items.hasMore || catalog.hasMore,
      catalog: {
        staples: catalog.page.map(({ staple }) => staple),
        cursor: catalog.cursor,
      },
      stores: {
        stores: changedStores.map(({ store }) => store),
        cursor: changedStores.at(-1)?.syncVersion ?? storesSince,
      },
      // In every pull, whatever versions it sends, and left out of its JSON
      // while there's none.
      shoppingSession,
    };
  }

  // As the repos' pages: at least pageSize rows when that many are waiting,
  // and on to the end of the last one's version (sync.md, A page ends where a
  // version ends).
  function pageOf<Row extends { readonly syncVersion: number }>(
    sorted: readonly Row[],
    since: number,
  ) {
    const changed = sorted.filter((row) => row.syncVersion > since);
    const lastVersion =
      changed[pageSize - 1]?.syncVersion ?? Number.POSITIVE_INFINITY;
    const page = changed.filter((row) => row.syncVersion <= lastVersion);
    const cursor = page.at(-1)?.syncVersion ?? since;
    const hasMore = changed.some((row) => row.syncVersion > cursor);
    return { page, cursor, hasMore };
  }

  function answerPush(mutations: readonly GroceryIntent[]): Answers['push'] {
    const request = pushRequestSchema.safeParse(throughJson({ mutations }));
    if (!request.success) return BAD_REQUEST;
    const syncVersion = version + 1;
    const results = applyPush(request.data.mutations, TEST_SHORT_NAME);
    if (isNextPushAnswerLost) {
      isNextPushAnswerLost = false;
      return NO_ANSWER;
    }
    return read(pushAnswerSchema, throughJson({ syncVersion, results }));
  }

  async function answerPull(
    since: number,
    catalogSince: number,
    storesSince: number,
  ): Promise<Answers['pull']> {
    const atStart = pullStartCallback;
    pullStartCallback = undefined;
    await atStart?.();
    const answer = takeAnswer('pull');
    if (answer !== undefined) return answer;
    const query = pullQuerySchema.safeParse({
      since: String(since),
      catalogSince: String(catalogSince),
      storesSince: String(storesSince),
    });
    if (!query.success) return BAD_REQUEST;
    // As JSON at once, so that what the callback changes isn't in the page.
    const page = throughJson(readPage(since, catalogSince, storesSince));
    const atPageRead = pageReadCallback;
    pageReadCallback = undefined;
    await atPageRead?.();
    return read(pullAnswerSchema, page);
  }

  // As the shopping service's start: in the place of the one that's on.
  function answerStart(start: StartShopping): Answers['startShopping'] {
    const request = startShoppingSchema.safeParse(throughJson(start));
    if (!request.success) return BAD_REQUEST;
    const { id, storeId } = request.data;
    shoppingSession = { id, storeId, expiresAt: LEASE_ENDS_AT };
    return read(shoppingAnswerSchema, throughJson({ id }));
  }

  // As the shopping service's end: only for the one that's on, and answered
  // alike for any other.
  function answerEnd(sessionId: string): Answers['endShopping'] {
    const request = endShoppingSchema.safeParse(throughJson({ id: sessionId }));
    if (!request.success) return BAD_REQUEST;
    const { id } = request.data;
    if (shoppingSession?.id === id) shoppingSession = undefined;
    return read(shoppingAnswerSchema, throughJson({ id }));
  }

  /** Keeps the request, after its guards, and answers it. */
  async function handle<Answer>(
    request: SentRequest,
    answer: () => Answer | Promise<Answer>,
  ): Promise<Answer> {
    receive(request);
    return await answer();
  }

  const api: SyncApi = {
    me: () =>
      handle(
        { kind: 'me' },
        () =>
          takeAnswer('me') ??
          read(
            meResponseSchema,
            throughJson({
              shortName: TEST_SHORT_NAME,
              displayName: DISPLAY_NAME,
            }),
          ),
      ),
    push: (mutations) =>
      handle(
        { kind: 'push', mutations: [...mutations] },
        () => takeAnswer('push') ?? answerPush(mutations),
      ),
    pull: (since, catalogSince, storesSince) =>
      handle({ kind: 'pull', since, catalogSince, storesSince }, () =>
        answerPull(since, catalogSince, storesSince),
      ),
    startShopping: (session) =>
      handle(
        { kind: 'startShopping', ...session },
        () => takeAnswer('startShopping') ?? answerStart(session),
      ),
    endShopping: (id) =>
      handle(
        { kind: 'endShopping', id },
        () => takeAnswer('endShopping') ?? answerEnd(id),
      ),
  };

  return {
    api,
    requests,
    rows: sortedRows,
    pushAs: (shortName, mutations) => {
      applyPush(pushRequestSchema.parse({ mutations }).mutations, shortName);
    },
    putRow: (row) => {
      version += 1;
      rows.set(row.id, { item: row, syncVersion: version });
    },
    putStaple: (staple) => {
      version += 1;
      staples.set(staple.id, { staple, syncVersion: version });
    },
    putStore: (store) => {
      version += 1;
      stores.set(store.id, { store, syncVersion: version });
    },
    putSession: (session) => {
      shoppingSession = session;
    },
    answerNext: (kind, answer) => {
      nextAnswers[kind] = answer;
    },
    loseNextPushAnswer: () => {
      isNextPushAnswerLost = true;
    },
    refuse: (mutationId, reason) => {
      refusals.set(mutationId, reason);
    },
    onNextPullStart: (callback) => {
      pullStartCallback = callback;
    },
    onNextPageRead: (callback) => {
      pageReadCallback = callback;
    },
  };
}

// Dexie types currentTransaction as never null, and it is null outside one.
function openTransaction(): Transaction | null {
  return Dexie.currentTransaction;
}

/** The value as it would arrive over the network. */
function throughJson(value: unknown): unknown {
  const sent: unknown = JSON.parse(JSON.stringify(value));
  return sent;
}

/** A 200's body as sync-api.ts reads it: ok, or unreadable when the schema refuses it. */
function read<Body>(schema: z.ZodType<Body>, body: unknown): SyncAnswer<Body> {
  const parsed = schema.safeParse(body);
  return parsed.success ? { kind: 'ok', body: parsed.data } : UNREADABLE;
}
