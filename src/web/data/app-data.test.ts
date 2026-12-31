import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { v7 } from 'uuid';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest';
import { idSchema } from '../../shared/grocery/fields.ts';
import type { GroceryIntent } from '../../shared/grocery/intents.ts';
import {
  type PushRequest,
  pushRequestSchema,
} from '../../shared/grocery/sync.ts';
import type { MeResponse } from '../../shared/me.ts';
import {
  endShoppingSchema,
  type StartShopping,
  startShoppingSchema,
} from '../../shared/shopping.ts';
import { createApiClient } from './api-client.ts';
import { type Log, startAppData } from './app-data.ts';
import { createConnectivity } from './connectivity.ts';
import type { NewItem } from './grocery-actions.ts';
import { type GroceryDb, readMeta } from './grocery-db.ts';
import type { SyncPage } from './sync-manager.ts';
import {
  createFakeEventStreams,
  createTestClock,
  createTestIds,
  type FakeEventStream,
  fakeTimersForDexie,
  TEST_DEVICE_NAME,
  TEST_SHORT_NAME,
  testId,
  testJpg,
} from './test-support.ts';
import type { LoadWallPhoto } from './wall-photo-loader.ts';

const TEST_ORIGIN = 'http://homehub.test';
// createTestClock's start, a whole second, at which an instant must keep its
// .000 (sync.md, One spelling).
const CLOCK_START = '2026-11-28T16:10:00.000Z';
// How far a test moves the clock between the first sync and a tap, so that a
// time read from anything but the clock the app was given shows.
const A_MINUTE_MS = 60_000;
const A_MINUTE_LATER = '2026-11-28T16:11:00.000Z';

// One millisecond short of the manager's waits and the requests' timeout, as
// literals (sync.md, A wait is measured on the fake clock against a literal):
// a change goes out 250 ms after its action, a sync that went through has
// another 30 s later, and a request has 15 s to answer.
const JUST_BEFORE_THE_PUSH_MS = 249;
const JUST_BEFORE_THE_HEARTBEAT_MS = 29_999;
const JUST_BEFORE_THE_TIMEOUT_MS = 14_999;
const THE_LAST_MS = 1;
const THE_HEARTBEAT_MS = 30_000;
// An event asks for a sync 250 ms ahead too, as a change does, and the first
// retry waits 1 s.
const JUST_BEFORE_THE_PULL_MS = 249;
const THE_SOON_SYNC_MS = 250;
const THE_FIRST_RETRY_MS = 1_000;
// The least time between two streams' openings.
const THE_STREAMS_WAIT_MS = 5_000;
const THE_WAIT_LATER = '2026-11-28T16:10:05.000Z';

// The logs' messages, as the app writes them.
const SYNC_FAILED = 'sync failed';
const PHOTO_NOT_KEPT = 'photo change not kept';
const KEEP_STORAGE_FAILED = 'persistent storage request failed';

const ME: MeResponse = { shortName: TEST_SHORT_NAME, displayName: 'Alex' };
const APPLIED = { status: 'applied' } as const;
const HTTP_UNAUTHORIZED = 401;
const HTTP_NOT_FOUND = 404;
const HTTP_SERVICE_UNAVAILABLE = 503;
// What a device's first sync asks: who its user is, then every row, every
// staple and every store from 0.
const PULL_FROM_0 =
  'GET /api/grocery/sync/pull?since=0&catalogSince=0&storesSince=0';
const FIRST_SYNC = ['GET /api/me', PULL_FROM_0];
const OK = { ok: true } as const;
// The two requests of a trip, and the store that it's to.
const START_SHOPPING = 'POST /api/shopping/start';
const END_SHOPPING = 'POST /api/shopping/end';
const STORE_ID = '01a21c03-6f1d-7e85-9b24-c0d7a3e5f816';
// A photo on the device, and the request for a change of it.
const PHOTO = { id: testId(1), isFavorite: false, orientation: 'portrait' };
const CHANGE_THE_PHOTO = `PATCH /api/photos/${PHOTO.id}`;
const UPLOAD_A_PHOTO = 'POST /api/photos/upload';
// The data layer hands it on, and never calls it.
const LOAD_WALL_PHOTO: LoadWallPhoto = () => Promise.resolve(true);

// No field at a value that a fixed one in the code would match by chance.
const BREAD: NewItem = {
  name: 'Bread',
  category: 'bakery',
  quantity: 3,
  notes: 'Sourdough',
};
// What addItem(BREAD) pushes as the device's first change, made a minute
// after its first sync: its item's ID is the first new ID, and its mutation's
// the second.
const ADD_BREAD = {
  intent: 'AddItem',
  mutationId: testId(2),
  itemId: testId(1),
  occurredAt: A_MINUTE_LATER,
  device: TEST_DEVICE_NAME,
  name: 'Bread',
  category: 'bakery',
  quantity: 3,
  notes: 'Sourdough',
} as const satisfies GroceryIntent;

// fake-indexeddb answers in setImmediate, which these tests leave real (see
// beforeEach), so Dexie and the fetch move on in real turns of the event loop
// while the fake clock stands still. vi.waitFor would move the fake clock at
// every check, so it couldn't hold a "not a moment before".
const MAX_TURNS = 1_000;
// Enough turns for a sync that a timer started to make its first request.
const QUIET_TURNS = 200;

/** A request as its method and its path, with the query string: GET /api/me. */
function describeRequest(request: Request): string {
  const { pathname, search } = new URL(request.url);
  return `${request.method} ${pathname}${search}`;
}

/**
 * A fetch that plays the server and keeps each request it's sent: it answers
 * /api/me, reads each push with the shared push schema and answers every
 * mutation applied, answers a pull with an empty page, keeps each start and
 * each end of shopping as the shared schemas read it, says of PHOTO that it's a
 * favorite, and takes every upload.
 */
function createTestServer() {
  const requests: string[] = [];
  const pushes: PushRequest['mutations'][] = [];
  const starts: StartShopping[] = [];
  const endedIds: string[] = [];
  let syncVersion = 0;

  async function answer(request: Request): Promise<Response> {
    const url = new URL(request.url);
    switch (`${request.method} ${url.pathname}`) {
      case 'GET /api/me':
        return Response.json(ME);
      case 'POST /api/grocery/sync/push': {
        const { mutations } = pushRequestSchema.parse(await request.json());
        pushes.push(mutations);
        syncVersion += 1;
        const results = mutations.map(() => APPLIED);
        return Response.json({ syncVersion, results });
      }
      case 'GET /api/grocery/sync/pull': {
        // An empty page's cursors are the versions it was asked from.
        const cursor = Number(url.searchParams.get('since'));
        const catalogCursor = Number(url.searchParams.get('catalogSince'));
        const storesCursor = Number(url.searchParams.get('storesSince'));
        return Response.json({
          items: [],
          cursor,
          hasMore: false,
          catalog: { staples: [], cursor: catalogCursor },
          stores: { stores: [], cursor: storesCursor },
        });
      }
      case START_SHOPPING: {
        const start = startShoppingSchema.parse(await request.json());
        starts.push(start);
        return Response.json({ id: start.id });
      }
      case END_SHOPPING: {
        const { id } = endShoppingSchema.parse(await request.json());
        endedIds.push(id);
        return Response.json({ id });
      }
      case CHANGE_THE_PHOTO:
        return Response.json({ isFavorite: true, isRemoved: false });
      case UPLOAD_A_PHOTO:
        return Response.json({ status: 'received' });
      default:
        return new Response(null, { status: HTTP_NOT_FOUND });
    }
  }

  const fetchImpl: typeof fetch = (input, init) => {
    const request = new Request(input, init);
    requests.push(describeRequest(request));
    return answer(request);
  };
  return { fetch: fetchImpl, requests, pushes, starts, endedIds };
}

/**
 * A fetch that never answers and, as a browser's does, rejects with its
 * signal's reason once the signal aborts. It keeps each request it's sent.
 */
function hangingFetch(requests: string[]): typeof fetch {
  return (input, init) => {
    requests.push(describeRequest(new Request(input, init)));
    return new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal;
      signal?.addEventListener('abort', () => {
        reject(signal.reason as Error);
      });
    });
  };
}

/** A fetch that answers every request with this status and no body, and keeps each request it's sent. */
function fetchAnswering(status: number, requests: string[]): typeof fetch {
  return (input, init) => {
    requests.push(describeRequest(new Request(input, init)));
    return Promise.resolve(new Response(null, { status }));
  };
}

/**
 * A stand-in for window, visible until its test hides it or ends, so that no
 * sync starts after it. It keeps its document's visibilitychange listeners,
 * which hiding it calls, as a browser's does.
 */
function createTestPage() {
  const documentEvents = new EventTarget();
  const document = {
    visibilityState: 'visible' as DocumentVisibilityState,
    addEventListener: (type: 'visibilitychange', listener: () => void) => {
      documentEvents.addEventListener(type, listener);
    },
  };
  const page: SyncPage = { document, addEventListener: () => undefined };
  return {
    page,
    hide: () => {
      document.visibilityState = 'hidden';
      documentEvents.dispatchEvent(new Event('visibilitychange'));
    },
  };
}

/** navigator.storage, with a persist() that answers what answer() returns. */
function storageAnswering(answer: () => Promise<boolean>) {
  return { persist: vi.fn(answer) };
}

interface TestAppOptions {
  /** What the API client sends its requests through: the test's server unless a test passes its own. */
  readonly fetch?: typeof fetch;
  /** navigator.storage: one that keeps the storage unless a test passes its own, or undefined. */
  readonly storage?: Pick<StorageManager, 'persist'> | undefined;
  readonly newId?: () => string;
  /** The database's IndexedDB: a new IDBFactory unless a test passes its own. */
  readonly indexedDB?: IDBFactory;
}

/**
 * Starts the data layer on a stand-in page, with the test's server, a
 * connectivity store whose browser is online, fake event streams, the test
 * clock and the counting IDs, each unless a test passes its own. The page
 * hides and the database closes when the test finishes.
 */
function startTestApp(options: TestAppOptions = {}) {
  const server = createTestServer();
  const connectivity = createConnectivity({
    navigator: { onLine: true },
    addEventListener: () => undefined,
  });
  const { page, hide } = createTestPage();
  const { openStream, streams } = createFakeEventStreams();
  const clock = createTestClock();
  const logError = vi.fn<Log>();
  const logWarning = vi.fn<Log>();
  // The requests that had gone out each time the photo list was asked for.
  const photosAsks: (readonly string[])[] = [];
  const storage =
    'storage' in options
      ? options.storage
      : storageAnswering(() => Promise.resolve(true));
  const appData = startAppData({
    page,
    storage,
    apiClient: createApiClient(
      TEST_ORIGIN,
      connectivity.trackFetch(options.fetch ?? server.fetch),
    ),
    openEventStream: openStream,
    now: clock.now,
    newId: options.newId ?? createTestIds(),
    logError,
    logWarning,
    loadWallPhoto: LOAD_WALL_PHOTO,
    onPhotosChanged: () => {
      photosAsks.push([...server.requests]);
    },
    dexieOptions: {
      indexedDB: options.indexedDB ?? new IDBFactory(),
      IDBKeyRange,
    },
  });
  onTestFinished(() => {
    hide();
    appData.db.close();
  });
  return {
    ...appData,
    server,
    connectivity,
    streams,
    hide,
    clock,
    logError,
    logWarning,
    photosAsks,
  };
}

type TestApp = ReturnType<typeof startTestApp>;

function nextTurn(): Promise<void> {
  return new Promise((resolve) => {
    setImmediate(resolve);
  });
}

/** Runs turns of the event loop until the condition holds, and fails after MAX_TURNS. */
async function until(
  condition: () => boolean | Promise<boolean>,
): Promise<void> {
  for (let turn = 0; turn < MAX_TURNS; turn += 1) {
    if (await condition()) return;
    await nextTurn();
  }
  throw new Error(`The condition didn't hold in ${String(MAX_TURNS)} turns`);
}

/** Moves the fake clock on, then runs enough turns for what that started to reach its requests. */
async function advance(ms: number): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
  for (let turn = 0; turn < QUIET_TURNS; turn += 1) await nextTurn();
}

/** Waits until a sync has gone through: lastSyncedAt is set. */
async function synced(db: GroceryDb): Promise<void> {
  await until(async () => (await readMeta(db, 'lastSyncedAt')) !== undefined);
}

/** Waits until lastSyncedAt is this instant, which a sync sets as it goes through. */
async function syncedAt(db: GroceryDb, instant: string): Promise<void> {
  await until(async () => (await readMeta(db, 'lastSyncedAt')) === instant);
}

/** Waits until a stream has opened, and returns the first. */
async function firstStream(app: TestApp): Promise<FakeEventStream> {
  await until(() => app.streams.length > 0);
  const [stream] = app.streams;
  if (stream === undefined) throw new Error('No stream has opened');
  return stream;
}

beforeEach(() => {
  fakeTimersForDexie();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('startAppData', () => {
  it('syncs at once, asking /api/me and then pulling from 0, once, and keeps lastSyncedAt at the clock it was given', async () => {
    const app = startTestApp();

    await until(() => app.server.requests.length === FIRST_SYNC.length);
    await advance(JUST_BEFORE_THE_HEARTBEAT_MS);

    expect({
      requests: app.server.requests,
      lastSyncedAt: await readMeta(app.db, 'lastSyncedAt'),
    }).toEqual({ requests: FIRST_SYNC, lastSyncedAt: CLOCK_START });
  });

  it('pushes a change 250 ms after its action and not at 249, with the IDs and the time it was given', async () => {
    const app = startTestApp();
    await synced(app.db);
    await app.actions.setDeviceName(TEST_DEVICE_NAME);
    app.clock.advance(A_MINUTE_MS);

    const added = await app.actions.addItem(BREAD);
    await advance(JUST_BEFORE_THE_PUSH_MS);
    const pushedBefore = app.server.pushes.length;
    await advance(THE_LAST_MS);

    expect({ added, pushedBefore, pushes: app.server.pushes }).toEqual({
      added: OK,
      pushedBefore: 0,
      pushes: [[ADD_BREAD]],
    });
  });

  it("makes an added item's two IDs, which the shared idSchema reads and which differ, with uuid's v7 as newId", async () => {
    const app = startTestApp({ newId: v7 });
    await synced(app.db);
    await app.actions.setDeviceName(TEST_DEVICE_NAME);

    const added = await app.actions.addItem(BREAD);

    const [entry] = await app.db.outbox.toArray();
    const itemId = entry?.intent.itemId;
    const mutationId = entry?.intent.mutationId;
    expect({
      added,
      isItemIdRead: idSchema.safeParse(itemId).success,
      isMutationIdRead: idSchema.safeParse(mutationId).success,
      differ: itemId !== mutationId,
    }).toEqual({
      added: OK,
      isItemIdRead: true,
      isMutationIdRead: true,
      differ: true,
    });
  });

  it('hands back the clock it was given, which the screens read through useNow', () => {
    const app = startTestApp();

    expect(app.now).toBe(app.clock.now);
  });

  it('hands back the photo loader it was given, which the wall loads its photos through', () => {
    const app = startTestApp();

    expect(app.loadWallPhoto).toBe(LOAD_WALL_PHOTO);
  });

  it('logs a database that cannot open as sync failed, once, and sends nothing', async () => {
    const indexedDB = new IDBFactory();
    const diskFull = new DOMException('The disk is full', 'QuotaExceededError');
    vi.spyOn(indexedDB, 'open').mockImplementation(() => {
      throw diskFull;
    });
    // Dexie wraps the open's error, and its message carries the open's. Typed
    // unknown because expect.stringContaining() returns `any`, which strict
    // linting refuses inside an object (TS-1).
    const sayingDiskFull: unknown = expect.stringContaining(diskFull.message);
    const app = startTestApp({ indexedDB });

    await until(() => app.logError.mock.calls.length > 0);

    expect({
      logged: app.logError.mock.calls,
      requests: app.server.requests,
    }).toEqual({
      logged: [
        [SYNC_FAILED, expect.objectContaining({ message: sayingDiskFull })],
      ],
      requests: [],
    });
  });
});

describe("startAppData and the device's storage", () => {
  it('asks the browser once to keep the storage, as it starts, and not at the next sync', async () => {
    const storage = storageAnswering(() => Promise.resolve(true));

    const app = startTestApp({ storage });
    const askedAtStart = storage.persist.mock.calls.length;
    await synced(app.db);
    await advance(THE_HEARTBEAT_MS);
    await until(() => app.server.requests.length === FIRST_SYNC.length + 1);

    expect({
      askedAtStart,
      asked: storage.persist.mock.calls.length,
      requests: app.server.requests,
    }).toEqual({
      askedAtStart: 1,
      asked: 1,
      requests: [...FIRST_SYNC, PULL_FROM_0],
    });
  });

  it('syncs as it does otherwise and logs nothing when the browser answers false', async () => {
    const app = startTestApp({
      storage: storageAnswering(() => Promise.resolve(false)),
    });

    await synced(app.db);

    expect({
      requests: app.server.requests,
      errors: app.logError.mock.calls,
      warnings: app.logWarning.mock.calls,
    }).toEqual({ requests: FIRST_SYNC, errors: [], warnings: [] });
  });

  it('logs a refusal to keep the storage as a warning, and syncs all the same', async () => {
    const refusal = new DOMException(
      'The operation is insecure.',
      'SecurityError',
    );
    const app = startTestApp({
      storage: storageAnswering(() => Promise.reject(refusal)),
    });

    await synced(app.db);

    expect({
      requests: app.server.requests,
      errors: app.logError.mock.calls,
      warnings: app.logWarning.mock.calls,
    }).toEqual({
      requests: FIRST_SYNC,
      errors: [],
      warnings: [[KEEP_STORAGE_FAILED, refusal]],
    });
  });

  it('syncs all the same on a page with no storage at all', async () => {
    const app = startTestApp({ storage: undefined });

    await synced(app.db);

    expect({
      requests: app.server.requests,
      errors: app.logError.mock.calls,
      warnings: app.logWarning.mock.calls,
    }).toEqual({ requests: FIRST_SYNC, errors: [], warnings: [] });
  });

  it("syncs without waiting for the browser's answer", async () => {
    const app = startTestApp({
      storage: storageAnswering(() => new Promise<boolean>(() => undefined)),
    });

    await synced(app.db);

    expect(app.server.requests).toEqual(FIRST_SYNC);
  });
});

describe('startAppData and the connectivity store', () => {
  it('reads offline once a request that never answers runs out of time, and not a millisecond before', async () => {
    const requests: string[] = [];
    const app = startTestApp({ fetch: hangingFetch(requests) });
    await until(() => requests.length > 0);

    await advance(JUST_BEFORE_THE_TIMEOUT_MS);
    const isOfflineBefore = app.connectivity.isOffline();
    await advance(THE_LAST_MS);

    expect({
      requests,
      isOfflineBefore,
      isOffline: app.connectivity.isOffline(),
    }).toEqual({
      requests: ['GET /api/me'],
      isOfflineBefore: false,
      isOffline: true,
    });
  });
});

describe('startAppData and the event stream', () => {
  it('opens the stream once the first sync has gone through, and not before', async () => {
    const app = startTestApp();
    const openedAtStart = app.streams.length;

    await synced(app.db);
    await firstStream(app);

    expect({
      openedAtStart,
      opened: app.streams.length,
      requests: app.server.requests,
    }).toEqual({ openedAtStart: 0, opened: 1, requests: FIRST_SYNC });
  });

  it('opens no stream once the sync has stopped, as for a login that is not allowed', async () => {
    const requests: string[] = [];
    const app = startTestApp({
      fetch: fetchAnswering(HTTP_UNAUTHORIZED, requests),
    });

    await until(() => app.sync.getStopped() !== undefined);

    expect({ requests, opened: app.streams.length }).toEqual({
      requests: ['GET /api/me'],
      opened: 0,
    });
  });

  it('opens no stream while every sync gets a 5xx, retry after retry', async () => {
    const requests: string[] = [];
    const app = startTestApp({
      fetch: fetchAnswering(HTTP_SERVICE_UNAVAILABLE, requests),
    });
    await until(() => requests.length === 1);
    // The first sync's outcome, a retry, lands with no time passing.
    await advance(0);

    await advance(THE_FIRST_RETRY_MS);

    expect({ requests, opened: app.streams.length }).toEqual({
      requests: ['GET /api/me', 'GET /api/me'],
      opened: 0,
    });
  });

  it("pulls 250 ms after a 'changed' event, and not at 249", async () => {
    const app = startTestApp();
    const stream = await firstStream(app);

    stream.emit('changed');
    await advance(JUST_BEFORE_THE_PULL_MS);
    const requestsBefore = [...app.server.requests];
    await advance(THE_LAST_MS);

    expect({ requestsBefore, requests: app.server.requests }).toEqual({
      requestsBefore: FIRST_SYNC,
      requests: [...FIRST_SYNC, PULL_FROM_0],
    });
  });

  it("asks for the photo list at once on a 'photos-changed' event, and for no sync", async () => {
    const app = startTestApp();
    const stream = await firstStream(app);

    stream.emit('photos-changed');
    const askedAtOnce = app.photosAsks.length;
    await advance(THE_SOON_SYNC_MS);

    expect({
      askedAtOnce,
      photosAsks: app.photosAsks.length,
      requests: app.server.requests,
    }).toEqual({ askedAtOnce: 1, photosAsks: 1, requests: FIRST_SYNC });
  });

  it("asks for no photo list on a 'changed' event, or when the stream opens or breaks", async () => {
    const app = startTestApp();
    const stream = await firstStream(app);

    for (const type of ['open', 'changed', 'error']) stream.emit(type);

    expect(app.photosAsks).toEqual([]);
  });

  it("pulls once more when the stream reports 'open', and keeps that stream", async () => {
    const app = startTestApp();
    const stream = await firstStream(app);
    // Past the wait between two openings, so that only a stream that's open
    // keeps another from opening.
    app.clock.advance(A_MINUTE_MS);

    stream.emit('open');
    await advance(THE_SOON_SYNC_MS);
    await syncedAt(app.db, A_MINUTE_LATER);

    expect({
      requests: app.server.requests,
      opened: app.streams.length,
      isClosed: stream.isClosed(),
    }).toEqual({
      requests: [...FIRST_SYNC, PULL_FROM_0],
      opened: 1,
      isClosed: false,
    });
  });

  it('closes a stream that broke after it opened, and the sync that the break asks for opens the next, 5 s after the first on the clock it was given', async () => {
    const app = startTestApp();
    const stream = await firstStream(app);
    app.clock.advance(THE_STREAMS_WAIT_MS);
    stream.emit('open');
    await advance(THE_SOON_SYNC_MS);
    await syncedAt(app.db, THE_WAIT_LATER);

    stream.emit('error');
    await advance(THE_SOON_SYNC_MS);
    await until(() => app.streams.length === 2);

    expect({
      isClosed: stream.isClosed(),
      isNextClosed: app.streams[1]?.isClosed(),
      requests: app.server.requests,
    }).toEqual({
      isClosed: true,
      isNextClosed: false,
      requests: [...FIRST_SYNC, PULL_FROM_0, PULL_FROM_0],
    });
  });

  it('closes the stream when the page becomes hidden', async () => {
    const app = startTestApp();
    const stream = await firstStream(app);

    app.hide();

    expect(stream.isClosed()).toBe(true);
  });
});

describe('startAppData and a shopping trip', () => {
  it('tells the server of a trip at once, by a request of its own through the client it was given, and asks for no sync', async () => {
    const app = startTestApp();
    await synced(app.db);
    await app.actions.setDeviceName(TEST_DEVICE_NAME);
    await app.actions.startTrip(STORE_ID);

    const told = await app.tellOfTrip();
    await advance(JUST_BEFORE_THE_PUSH_MS + THE_LAST_MS);

    expect({
      told,
      requests: app.server.requests,
      starts: app.server.starts,
    }).toEqual({
      told: OK,
      requests: [...FIRST_SYNC, START_SHOPPING],
      starts: [{ id: testId(1), storeId: STORE_ID, device: TEST_DEVICE_NAME }],
    });
  });

  it("sends the end of a trip's session 250 ms after Done shopping and not at 249, and then pulls", async () => {
    const app = startTestApp();
    await synced(app.db);
    await app.actions.startTrip(STORE_ID);

    await app.actions.endTrip();
    await advance(JUST_BEFORE_THE_PUSH_MS);
    const requestsBefore = [...app.server.requests];
    await advance(THE_LAST_MS);

    expect({
      requestsBefore,
      requests: app.server.requests,
      endedIds: app.server.endedIds,
    }).toEqual({
      requestsBefore: FIRST_SYNC,
      requests: [...FIRST_SYNC, END_SHOPPING, PULL_FROM_0],
      endedIds: [testId(1)],
    });
  });
});

describe("startAppData and the photos' actions", () => {
  it("sends a change through the client it was given, keeps it in the device's list, and then asks for the whole one", async () => {
    const app = startTestApp();
    await synced(app.db);
    await app.db.meta.put({ key: 'photos', value: [PHOTO] });

    const wentThrough = await app.photoActions.setFavorite(PHOTO.id, true);

    expect({
      wentThrough,
      kept: await readMeta(app.db, 'photos'),
      photosAsks: app.photosAsks,
    }).toEqual({
      wentThrough: true,
      kept: [{ ...PHOTO, isFavorite: true }],
      photosAsks: [[...FIRST_SYNC, CHANGE_THE_PHOTO]],
    });
  });

  it("logs a change that the device's database refuses as an error, once", async () => {
    const app = startTestApp();
    await synced(app.db);
    await app.db.meta.put({ key: 'photos', value: [PHOTO] });
    const diskFull = new Error('The disk is full');
    app.db.meta.hook('updating', () => {
      throw diskFull;
    });

    await app.photoActions.setFavorite(PHOTO.id, true);

    expect({
      errors: app.logError.mock.calls,
      warnings: app.logWarning.mock.calls,
    }).toEqual({ errors: [[PHOTO_NOT_KEPT, diskFull]], warnings: [] });
  });
});

describe("startAppData and the page's uploads", () => {
  // The photo is in the list only after the next scan, and then an event says
  // so.
  it('sends a photo through the client it was given, and asks for no photo list', async () => {
    const app = startTestApp();
    await synced(app.db);

    app.photoUploads.add([testJpg('a.jpg')]);
    await until(
      () => app.photoUploads.state().uploads[0]?.status === 'uploaded',
    );

    expect({
      requests: app.server.requests,
      photosAsks: app.photosAsks,
    }).toEqual({ requests: [...FIRST_SYNC, UPLOAD_A_PHOTO], photosAsks: [] });
  });
});
