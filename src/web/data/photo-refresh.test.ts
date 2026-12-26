import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PhotoFlags } from '../../shared/photos.ts';
import { createApiClient } from './api-client.ts';
import type { Log } from './app-data.ts';
import { type GroceryDb, readMeta } from './grocery-db.ts';
import { createPhotoActions } from './photo-actions.ts';
import type { KeptPhoto, PhotoPage } from './photo-list.ts';
import { createPhotoRefresher, createPhotosRequest } from './photo-refresh.ts';
import type { SyncAnswer } from './sync-api.ts';
import type { SyncPage } from './sync-manager.ts';
import { createTestDb, fakeTimersForDexie, testId } from './test-support.ts';

const TEST_ORIGIN = 'http://homehub.test';

// Every wait is a literal, so that a slip in a constant fails a test (sync.md,
// A wait is measured on the fake clock against a literal).
const AN_HOUR_MS = 3_600_000;
const JUST_BEFORE_THE_TIMEOUT_MS = 14_999;
const THE_LAST_MS = 1;

// The log's message, as the refresher writes it.
const REFRESH_FAILED = 'photo refresh failed';

const FAILED = { kind: 'failed' } as const;
const NO_ANSWER = { kind: 'no-answer' } as const;
const UNREADABLE = { kind: 'unreadable' } as const;
const REFUSED = {
  kind: 'refused',
  status: 401,
  // What Hono's requestId middleware makes: a UUIDv4.
  requestId: '2d7f4b1a-9c3e-4a58-b6d0-7e8f1a2b3c4d',
} as const;

/** The nth photo as a newer server lists it, with a field that this version has never heard of. */
function photo(n: number, isFavorite = false): KeptPhoto {
  return {
    id: testId(n),
    orientation: 'portrait',
    isFavorite,
    themes: ['winter'],
    caption: { text: `Number ${String(n)}` },
  };
}

/** A page of the list with these photos, the last page unless there's a next. */
function page(
  photos: KeptPhoto[],
  next: string | null = null,
): SyncAnswer<PhotoPage> {
  return { kind: 'ok', body: { photos, next } };
}

/** What a request comes to: an answer, one that the test holds back, or an error it throws. */
type Reply = SyncAnswer<PhotoPage> | Promise<SyncAnswer<PhotoPage>> | Error;

// fake-indexeddb answers in setImmediate, which these tests leave real (see
// beforeEach), so Dexie moves on in real turns of the event loop while the
// fake clock stands still. A test waits for a condition, never for a number of
// turns.
const MAX_TURNS = 1_000;

/**
 * Waits until the condition holds, running the timers that are due and a real
 * turn at a time, and fails after MAX_TURNS.
 */
async function until(condition: () => boolean): Promise<void> {
  for (let turn = 0; turn < MAX_TURNS; turn += 1) {
    await vi.advanceTimersByTimeAsync(0);
    if (condition()) return;
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
  }
  throw new Error(`It didn't happen in ${String(MAX_TURNS)} turns`);
}

/**
 * Waits until the refresher waits for its next request. Dexie's own timers are
 * due at once, so the one timer left after those is the wait.
 */
async function untilWaiting(): Promise<void> {
  await until(() => vi.getTimerCount() === 1);
}

// More than the refresher takes from an answer to its transaction.
const MANY_MICROTASKS = 100;

/**
 * Runs whatever waits for no turn of the event loop, such as what follows an
 * answer up to its first read, and leaves the read itself waiting.
 */
async function runMicrotasks(): Promise<void> {
  for (let run = 0; run < MANY_MICROTASKS; run += 1) await Promise.resolve();
}

/** Counts each write of a list from now on. */
function countWrites(db: GroceryDb): () => number {
  let writes = 0;
  const count = () => {
    writes += 1;
  };
  db.meta.hook('creating', count);
  db.meta.hook('updating', count);
  return () => writes;
}

/** A stand-in for window: the document's visibility, and show(), as the browser shows the page. */
function createTestPage(visibility: DocumentVisibilityState) {
  const documentEvents = new EventTarget();
  const document = {
    visibilityState: visibility,
    addEventListener: (type: 'visibilitychange', listener: () => void) => {
      documentEvents.addEventListener(type, listener);
    },
  };
  const testPage: Pick<SyncPage, 'document'> = { document };
  return {
    page: testPage,
    show: () => {
      document.visibilityState = 'visible';
      documentEvents.dispatchEvent(new Event('visibilitychange'));
    },
  };
}

interface TestRefresherOptions {
  /** What each look at the thumbnails comes to: that they're all there, unless a test says otherwise. */
  readonly looks?: readonly (boolean | Promise<boolean> | Error)[];
  readonly visibility?: DocumentVisibilityState;
}

/**
 * A refresher that hasn't started, on a stand-in page, a database of its own
 * and stand-in thumbnails. Each request gets the next reply and each look at
 * the thumbnails the next of its own, and the last one over and over.
 */
function createTestRefresher(
  replies: readonly Reply[],
  { looks = [true], visibility = 'visible' }: TestRefresherOptions = {},
) {
  const db = createTestDb();
  const { page: testPage, show } = createTestPage(visibility);
  const logError = vi.fn<Log>();
  const startedAt = Date.now();
  const askedAt: number[] = [];
  const askedAfter: (string | undefined)[] = [];
  const looked: { ids: readonly string[]; keptIds: string[] | undefined }[] =
    [];
  let lookHears: () => boolean = () => false;
  const kept = () => readMeta(db, 'photos');
  const refresher = createPhotoRefresher({
    request: (after) => {
      const reply = replies[askedAt.length] ?? replies.at(-1);
      askedAt.push(Date.now() - startedAt);
      askedAfter.push(after);
      if (reply === undefined) throw new Error('The test gave no reply');
      return reply instanceof Error
        ? Promise.reject(reply)
        : Promise.resolve(reply);
    },
    db,
    thumbnails: {
      keepReady: async (ids, isAskedAgain) => {
        const look = looks[looked.length] ?? looks.at(-1) ?? true;
        lookHears = isAskedAgain;
        looked.push({ ids, keptIds: (await kept())?.map(({ id }) => id) });
        const outcome = await look;
        // Not instanceof Error, because jsdom's DOMException is none of Node's.
        if (typeof outcome !== 'boolean') throw outcome;
        return outcome;
      },
    },
    page: testPage,
    logError,
  });
  return {
    refresher,
    db,
    show,
    /** When each request went out, in milliseconds since the test started. */
    askedAt,
    /** The ID that each request asked for the photos after. */
    askedAfter,
    /** The IDs that each look at the thumbnails was given, and those of the list that the device had by then. */
    looked,
    /** What the newest look at the thumbnails hears now: whether the refresher was asked again since. */
    isLookAskedAgain: () => lookHears(),
    /** What was logged, one entry for each time. */
    logged: logError.mock.calls,
    /** The list the device keeps, or undefined before the first. */
    kept,
    /** Runs the clock on to the next request, then until the refresher waits again. */
    toNextRefresh: async () => {
      const askedBefore = askedAt.length;
      while (askedAt.length === askedBefore) {
        if (vi.getTimerCount() === 0) throw new Error('Nothing asks again');
        await vi.advanceTimersToNextTimerAsync();
      }
      await untilWaiting();
    },
  };
}

/** A refresher that has started, whose first refresh is done. */
async function startTestRefresher(
  replies: readonly Reply[],
  options?: TestRefresherOptions,
) {
  const test = createTestRefresher(replies, options);
  test.refresher.start();
  await untilWaiting();
  return test;
}

beforeEach(() => {
  fakeTimersForDexie();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('createPhotoRefresher, when it asks', () => {
  it('asks as it starts, and every 5 minutes after a whole list', async () => {
    const test = await startTestRefresher([page([photo(1)])]);

    await test.toNextRefresh();
    await test.toNextRefresh();

    expect(test.askedAt).toEqual([0, 300_000, 600_000]);
  });

  it.each([FAILED, NO_ANSWER])(
    'asks again every minute while the answer comes to $kind',
    async (answer) => {
      const test = await startTestRefresher([answer]);

      await test.toNextRefresh();
      await test.toNextRefresh();

      expect(test.askedAt).toEqual([0, 60_000, 120_000]);
    },
  );

  it.each([REFUSED, UNREADABLE])(
    'asks again every 5 minutes while the answer comes to $kind',
    async (answer) => {
      const test = await startTestRefresher([answer]);

      await test.toNextRefresh();
      await test.toNextRefresh();

      expect(test.askedAt).toEqual([0, 300_000, 600_000]);
    },
  );

  it('asks again a minute after a thumbnail that is missing, and 5 minutes after they are all there', async () => {
    const test = await startTestRefresher([page([photo(1)])], {
      looks: [false, true],
    });

    await test.toNextRefresh();
    await test.toNextRefresh();

    expect({ askedAt: test.askedAt, logged: test.logged }).toEqual({
      askedAt: [0, 60_000, 360_000],
      logged: [],
    });
  });

  it('asks nothing while the page is hidden, and at once as it shows', async () => {
    const test = createTestRefresher([page([photo(1)])], {
      visibility: 'hidden',
    });

    test.refresher.start();
    await vi.advanceTimersByTimeAsync(AN_HOUR_MS);
    const askedWhileHidden = [...test.askedAt];
    test.show();
    await untilWaiting();

    expect({ askedWhileHidden, askedAt: test.askedAt }).toEqual({
      askedWhileHidden: [],
      askedAt: [3_600_000],
    });
  });
});

describe('createPhotoRefresher, the list it keeps', () => {
  it('makes one list of three pages, each photo whole, and asks for each page after the last photo of the one before', async () => {
    const test = await startTestRefresher([
      page([photo(1), photo(2)], testId(2)),
      page([photo(3), photo(4)], testId(4)),
      page([photo(5)]),
    ]);

    expect({ askedAfter: test.askedAfter, kept: await test.kept() }).toEqual({
      askedAfter: [undefined, testId(2), testId(4)],
      kept: [photo(1), photo(2), photo(3), photo(4), photo(5)],
    });
  });

  it("asks for the page that the one before says is next, also when that isn't after its last photo", async () => {
    const test = await startTestRefresher([
      page([photo(1), photo(2)], testId(9)),
      page([photo(3)]),
    ]);

    expect(test.askedAfter).toEqual([undefined, testId(9)]);
  });

  it("keeps an empty list, which isn't the same as none", async () => {
    const test = createTestRefresher([page([])]);
    const keptBefore = await test.kept();

    test.refresher.start();
    await untilWaiting();

    expect({ keptBefore, kept: await test.kept() }).toEqual({
      keptBefore: undefined,
      kept: [],
    });
  });

  it.each([
    { case: 'without a photo that was removed', photos: [photo(2)] },
    {
      case: 'with the same photos, one of them a favorite now',
      photos: [photo(1, true), photo(2)],
    },
  ])("puts a list $case in the old one's place", async ({ photos }) => {
    const test = await startTestRefresher([
      page([photo(1), photo(2)]),
      page(photos),
    ]);

    await test.toNextRefresh();

    expect(await test.kept()).toEqual(photos);
  });

  it.each([FAILED, NO_ANSWER, REFUSED, UNREADABLE])(
    'leaves the old list whole and the thumbnails alone when a later page comes to $kind',
    async (answer) => {
      const test = await startTestRefresher([
        page([photo(1), photo(2)]),
        page([photo(1), photo(3)], testId(3)),
        answer,
      ]);

      await test.toNextRefresh();

      expect({
        askedAfter: test.askedAfter,
        kept: await test.kept(),
        looks: test.looked.length,
      }).toEqual({
        askedAfter: [undefined, undefined, testId(3)],
        kept: [photo(1), photo(2)],
        looks: 1,
      });
    },
  );

  // A write of the list has every live query that reads it run again, and the
  // screens draw it again, also when it says the same.
  it('writes a list that says the same as the one it has only once', async () => {
    const test = createTestRefresher([page([photo(1), photo(2)])]);
    const writes = countWrites(test.db);

    test.refresher.start();
    await untilWaiting();
    await test.toNextRefresh();

    expect({ requests: test.askedAt.length, writes: writes() }).toEqual({
      requests: 2,
      writes: 1,
    });
  });
});

// A list that was on its way when something changed can be from before that.
describe('createPhotoRefresher, asked again while a refresh is out', () => {
  it('leaves out the list that was on its way, with its thumbnails, and keeps the next one, which it asks for at once', async () => {
    const older = Promise.withResolvers<SyncAnswer<PhotoPage>>();
    const test = createTestRefresher([older.promise, page([photo(2)])]);
    const writes = countWrites(test.db);
    test.refresher.start();

    test.refresher.askNow();
    older.resolve(page([photo(1), photo(2)]));
    await untilWaiting();

    expect({
      askedAt: test.askedAt,
      writes: writes(),
      kept: await test.kept(),
      looked: test.looked.map(({ ids }) => ids),
    }).toEqual({
      askedAt: [0, 0],
      writes: 1,
      kept: [photo(2)],
      looked: [[testId(2)]],
    });
  });

  it('lets a look at the thumbnails that is out hear it, and asks for the next list as soon as that look ends', async () => {
    const look = Promise.withResolvers<boolean>();
    const test = createTestRefresher(
      [page([photo(1)]), page([photo(1), photo(2)])],
      { looks: [look.promise, true] },
    );
    test.refresher.start();
    await until(() => test.looked.length === 1);
    const before = test.isLookAskedAgain();

    test.refresher.askNow();
    const after = test.isLookAskedAgain();
    look.resolve(false);
    await untilWaiting();

    expect({
      before,
      after,
      askedAt: test.askedAt,
      looked: test.looked.map(({ ids }) => ids),
    }).toEqual({
      before: false,
      after: true,
      askedAt: [0, 0],
      looked: [[testId(1)], [testId(1), testId(2)]],
    });
  });

  /**
   * A device whose list is photo(1) alone, with two requests out: the
   * refresher's, whose list has photo(2) too and no heart yet, and the one that
   * gives photo(1) its heart. The test answers each.
   */
  async function startBesideAHeart() {
    const older = Promise.withResolvers<SyncAnswer<PhotoPage>>();
    const newer = Promise.withResolvers<SyncAnswer<PhotoPage>>();
    const heart = Promise.withResolvers<SyncAnswer<PhotoFlags>>();
    const test = await startTestRefresher([
      page([photo(1)]),
      older.promise,
      newer.promise,
    ]);
    const actions = createPhotoActions({
      request: () => heart.promise,
      db: test.db,
      onChanged: test.refresher.askNow,
      logError: (message, error) => {
        throw new Error(message, { cause: error });
      },
    });
    await vi.advanceTimersToNextTimerAsync();
    // Voided because the test reads what comes of it from the list.
    void actions.setFavorite(testId(1), true);
    return {
      db: test.db,
      answerList: () => {
        older.resolve(page([photo(1), photo(2)]));
      },
      answerHeart: () => {
        heart.resolve({
          kind: 'ok',
          body: { isFavorite: true, isRemoved: false },
        });
      },
      /** The device's list while the next one is out, which is what a screen shows. */
      keptMeanwhile: async () => {
        await until(() => test.askedAt.length === 3);
        return test.kept();
      },
    };
  }

  // The action's askNow() comes only once its write is done.
  it('leaves out a list that comes in while this device is writing a heart', async () => {
    const test = await startBesideAHeart();
    test.db.meta.hook('updating', test.answerList);

    test.answerHeart();

    expect(await test.keptMeanwhile()).toEqual([photo(1, true)]);
  });

  it('keeps a heart whose writing begins while the older list is being kept', async () => {
    const test = await startBesideAHeart();

    test.answerList();
    await runMicrotasks();
    test.answerHeart();

    expect(await test.keptMeanwhile()).toEqual([photo(1, true), photo(2)]);
  });
});

describe('createPhotoRefresher, the thumbnails', () => {
  it("has them looked at with the list's IDs in its order, once the list is kept, and after every refresh, also of a list that hasn't changed", async () => {
    // Not in the IDs' own order, so that a list sorted by them shows.
    const test = await startTestRefresher([
      page([photo(2), photo(1)]),
      page([photo(2), photo(1)]),
      page([photo(3), photo(2)]),
    ]);

    await test.toNextRefresh();
    await test.toNextRefresh();

    expect(test.looked).toEqual(
      [
        [testId(2), testId(1)],
        [testId(2), testId(1)],
        [testId(3), testId(2)],
      ].map((ids) => ({ ids, keptIds: ids })),
    );
  });
});

describe('createPhotoRefresher, when something throws', () => {
  it('logs a request that throws, once, and asks again in a minute', async () => {
    const error = new TypeError('The client is broken');
    const test = await startTestRefresher([error, page([photo(1)])]);

    await test.toNextRefresh();

    expect({
      logged: test.logged,
      askedAt: test.askedAt,
      kept: await test.kept(),
    }).toEqual({
      logged: [[REFRESH_FAILED, error]],
      askedAt: [0, 60_000],
      kept: [photo(1)],
    });
  });

  // The thumbnails' look would delete the images of a photo that the old list
  // still has.
  it('logs a list that the database refuses, once, leaves the old one and the thumbnails alone, and asks again in a minute', async () => {
    const test = await startTestRefresher([
      page([photo(1)]),
      page([photo(2)]),
      NO_ANSWER,
    ]);
    const diskFull = new Error('The disk is full');
    test.db.meta.hook('updating', () => {
      throw diskFull;
    });

    await test.toNextRefresh();
    await test.toNextRefresh();

    expect({
      logged: test.logged,
      askedAt: test.askedAt,
      kept: await test.kept(),
      looks: test.looked.length,
    }).toEqual({
      logged: [[REFRESH_FAILED, diskFull]],
      askedAt: [0, 300_000, 360_000],
      kept: [photo(1)],
      looks: 1,
    });
  });

  it('logs a cache that fails, once, keeps the list all the same, and asks again in a minute', async () => {
    const diskFull = new DOMException('The disk is full', 'QuotaExceededError');
    const test = await startTestRefresher([page([photo(1)])], {
      looks: [diskFull, true],
    });
    const keptAfterTheFailure = await test.kept();

    await test.toNextRefresh();

    expect({
      keptAfterTheFailure,
      logged: test.logged,
      askedAt: test.askedAt,
    }).toEqual({
      keptAfterTheFailure: [photo(1)],
      logged: [[REFRESH_FAILED, diskFull]],
      askedAt: [0, 60_000],
    });
  });
});

describe('createPhotosRequest', () => {
  it("makes one GET, to /api/photos, or to /api/photos?after=<id> for the page after a photo, and hands back all of the page, also what this version doesn't know", async () => {
    const first = {
      photos: [photo(1), photo(2)],
      next: testId(2),
      albums: { count: 3 },
    };
    // The last page, and the only one of a server with no photos.
    const last = { photos: [], next: null };
    const requests: string[] = [];
    const request = createPhotosRequest(
      createApiClient(TEST_ORIGIN, (input, init) => {
        const { method, url } = new Request(input, init);
        requests.push(`${method} ${url}`);
        return Promise.resolve(
          Response.json(url.includes('after') ? last : first),
        );
      }),
    );

    const answers = [await request(), await request(testId(2))];

    expect({ requests, answers }).toEqual({
      requests: [
        `GET ${TEST_ORIGIN}/api/photos`,
        `GET ${TEST_ORIGIN}/api/photos?after=${testId(2)}`,
      ],
      answers: [
        { kind: 'ok', body: first },
        { kind: 'ok', body: last },
      ],
    });
  });

  it.each([
    { case: 'no list', body: { next: null } },
    { case: 'no next', body: { photos: [photo(1)] } },
    {
      case: 'a number for its next',
      body: { photos: [photo(1)], next: 1 },
    },
    {
      case: 'a photo that has no ID',
      body: { photos: [photo(1), { isFavorite: true }], next: null },
    },
    {
      case: 'a photo whose ID is empty',
      body: { photos: [{ ...photo(1), id: '' }], next: null },
    },
  ])("can't read a 200 with $case", async ({ body }) => {
    const request = createPhotosRequest(
      createApiClient(TEST_ORIGIN, () => Promise.resolve(Response.json(body))),
    );

    expect(await request()).toEqual(UNREADABLE);
  });

  it('gives up on a server that never answers after 15 s, and not a millisecond before', async () => {
    const request = createPhotosRequest(
      createApiClient(
        TEST_ORIGIN,
        (_input, init) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              reject(new Error('The request was aborted'));
            });
          }),
      ),
    );
    const answers: SyncAnswer<PhotoPage>[] = [];
    void request().then((answer) => answers.push(answer));

    await vi.advanceTimersByTimeAsync(JUST_BEFORE_THE_TIMEOUT_MS);
    const answersBefore = [...answers];
    await vi.advanceTimersByTimeAsync(THE_LAST_MS);

    expect({ answersBefore, answers }).toEqual({
      answersBefore: [],
      answers: [NO_ANSWER],
    });
  });
});
