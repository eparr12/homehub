import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Problem } from '../../shared/problem.ts';
import { createApiClient } from './api-client.ts';
import type { Log } from './app-data.ts';
import { readMeta } from './grocery-db.ts';
import type { SyncAnswer } from './sync-api.ts';
import type { SyncPage } from './sync-manager.ts';
import { createTestDb, fakeTimersForDexie } from './test-support.ts';
import type { ThemeAnswer } from './theme-answer.ts';
import {
  createThemeRefresher,
  createThemeRequest,
  THEME_REFRESH_MS,
  THEME_RETRY_MS,
} from './theme-refresh.ts';

const TEST_ORIGIN = 'http://homehub.test';
// What the device's clock reads as each test starts, and what Date reads: far
// apart, so that a wait reckoned from Date and not from the clock the
// refresher was given shows.
const CLOCK_START = Date.parse('2026-12-23T19:00:00.000Z');
const DATE_START = Date.parse('2001-01-01T00:00:00.000Z');

// Every wait is a literal, so that a slip in a constant fails a test (sync.md,
// A wait is measured on the fake clock against a literal).
const FOUR_SECONDS_MS = 4_000;
const TWENTY_MINUTES_MS = 1_200_000;
const AN_HOUR_MS = 3_600_000;
const THREE_HOURS_MS = 10_800_000;
const JUST_BEFORE_THE_TIMEOUT_MS = 14_999;
const THE_LAST_MS = 1;

// The log's message, as the refresher writes it.
const REFRESH_FAILED = 'theme refresh failed';
// What Hono's requestId middleware makes: a UUIDv4.
const REQUEST_ID = '8c1d5e2f-6a7b-4c3d-9e0f-1a2b3c4d5e6f';

/** An answer whose theme changes at that instant. */
function answerUntil(nextChangeAt: string, key = 'christmas'): ThemeAnswer {
  return { theme: { key }, upcoming: [], nextChangeAt };
}

// Ten hours after CLOCK_START, at the home's midnight.
const CHRISTMAS = answerUntil('2026-12-24T05:00:00.000Z');
const CHRISTMAS_FOR_10_MINUTES = answerUntil('2026-12-23T19:10:00.000Z');
const CHRISTMAS_FOR_30_SECONDS = answerUntil('2026-12-23T19:00:30.000Z');
const CHANGED_5_MINUTES_AGO = answerUntil('2026-12-23T18:55:00.000Z');
const NEW_YEAR = answerUntil('2026-12-24T05:00:00.000Z', 'newyear');
// A newer server's: a field that this version has never heard of at each level.
const FROM_A_NEWER_SERVER = {
  theme: {
    key: 'pi-day',
    artwork: { type: 'image', path: '/media/art/pie.webp' },
  },
  upcoming: [{ key: 'pi-day', date: '2027-03-14', isObserved: true }],
  nextChangeAt: '2026-12-24T05:00:00.000Z',
  calendar: { source: 'rules' },
};

const FAILED = { kind: 'failed' } as const;
const NO_ANSWER = { kind: 'no-answer' } as const;
const UNREADABLE = { kind: 'unreadable' } as const;
const REFUSED = {
  kind: 'refused',
  status: 401,
  requestId: REQUEST_ID,
} as const;
const NOT_ALLOWED: Problem = {
  type: 'about:blank',
  title: 'Unauthorized',
  status: 401,
  requestId: REQUEST_ID,
};

/** What a request comes to: an answer, now or once the test gives it, or an error it throws. */
type Reply = SyncAnswer<ThemeAnswer> | Promise<SyncAnswer<ThemeAnswer>> | Error;

function ok(body: ThemeAnswer): SyncAnswer<ThemeAnswer> {
  return { kind: 'ok', body };
}

// fake-indexeddb answers in setImmediate, which these tests leave real (see
// beforeEach), so Dexie moves on in real turns of the event loop while the
// fake clock stands still. A database's first write takes more of them than a
// later one, so a test waits for a condition, never for a number of turns.
const MAX_TURNS = 1_000;

/** Runs the timers that are due and a real turn until the condition holds, and fails after MAX_TURNS. */
async function until(
  condition: () => boolean | Promise<boolean>,
): Promise<void> {
  for (let turn = 0; turn < MAX_TURNS; turn += 1) {
    await vi.advanceTimersByTimeAsync(0);
    if (await condition()) return;
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
  }
  throw new Error(`The condition didn't hold in ${String(MAX_TURNS)} turns`);
}

/**
 * Waits until the refresher waits for its next request. Dexie's own timers are
 * due at once, so the one timer left after those is the wait.
 */
async function untilWaiting(): Promise<void> {
  await until(() => vi.getTimerCount() === 1);
}

/** A stand-in for window: the document's visibility, which the test changes, and its event. */
function createTestPage(visibility: DocumentVisibilityState) {
  const documentEvents = new EventTarget();
  const document = {
    visibilityState: visibility,
    addEventListener: (type: 'visibilitychange', listener: () => void) => {
      documentEvents.addEventListener(type, listener);
    },
  };
  const page: Pick<SyncPage, 'document'> = { document };
  const setVisibility = (state: DocumentVisibilityState) => {
    document.visibilityState = state;
    documentEvents.dispatchEvent(new Event('visibilitychange'));
  };
  return {
    page,
    show: () => {
      setVisibility('visible');
    },
    hide: () => {
      setVisibility('hidden');
    },
  };
}

/** How far the fake clock has moved since the test started. */
function elapsedMs(): number {
  return Date.now() - DATE_START;
}

/** The device's clock, which runs on with the fake timers from CLOCK_START. */
function deviceNow(): number {
  return CLOCK_START + elapsedMs();
}

/**
 * A refresher that hasn't started, on a stand-in page and a database of its
 * own. Each request gets the next reply, and the last one over and over, and
 * asked keeps when each went out, in milliseconds since the test started.
 */
function createTestRefresher(
  replies: readonly Reply[],
  visibility: DocumentVisibilityState = 'visible',
) {
  const db = createTestDb();
  const { page, show, hide } = createTestPage(visibility);
  const logError = vi.fn<Log>();
  const asked: number[] = [];
  const refresher = createThemeRefresher({
    request: () => {
      const reply = replies[asked.length] ?? replies.at(-1);
      asked.push(elapsedMs());
      if (reply === undefined) throw new Error('The test gave no reply');
      return reply instanceof Error
        ? Promise.reject(reply)
        : Promise.resolve(reply);
    },
    db,
    page,
    now: deviceNow,
    logError,
  });
  return {
    refresher,
    db,
    show,
    hide,
    asked,
    /** What was logged, one entry for each time. */
    logged: logError.mock.calls,
    /** The answer the device keeps, or undefined before the first. */
    kept: () => readMeta(db, 'themeAnswer'),
    /** Runs the clock on to the next request, then until the refresher waits again. */
    toNextRequest: async () => {
      const askedBefore = asked.length;
      while (asked.length === askedBefore) {
        if (vi.getTimerCount() === 0) throw new Error('Nothing asks again');
        await vi.advanceTimersToNextTimerAsync();
      }
      await untilWaiting();
    },
  };
}

/** A refresher that has started, whose first request is done. */
async function startTestRefresher(replies: readonly Reply[]) {
  const test = createTestRefresher(replies);
  test.refresher.start();
  await untilWaiting();
  return test;
}

beforeEach(() => {
  fakeTimersForDexie();
  vi.setSystemTime(DATE_START);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('createThemeRefresher, when it asks', () => {
  it('asks as it starts, and keeps the answer', async () => {
    const test = createTestRefresher([ok(CHRISTMAS)]);

    test.refresher.start();
    await untilWaiting();

    expect({ asked: test.asked, kept: await test.kept() }).toEqual({
      asked: [0],
      kept: CHRISTMAS,
    });
  });

  it('asks nothing before start(), even as the page becomes visible', async () => {
    const test = createTestRefresher([ok(CHRISTMAS)]);

    test.hide();
    test.show();
    await vi.advanceTimersByTimeAsync(AN_HOUR_MS);

    expect(test.asked).toEqual([]);
  });

  it('asks an hour later while the next change is further off, not a millisecond before, and an hour after that', async () => {
    const test = await startTestRefresher([ok(CHRISTMAS)]);

    await test.toNextRequest();
    await test.toNextRequest();

    expect(test.asked).toEqual([0, 3_600_000, 7_200_000]);
  });

  it('asks at the next change when it comes within the hour, and keeps the new answer in place of the old', async () => {
    const test = await startTestRefresher([
      ok(CHRISTMAS_FOR_10_MINUTES),
      ok(NEW_YEAR),
    ]);

    await test.toNextRequest();

    expect({ asked: test.asked, kept: await test.kept() }).toEqual({
      asked: [0, 600_000],
      kept: NEW_YEAR,
    });
  });

  it('counts the wait to the next change from when the answer came, not from when it asked', async () => {
    const slow = Promise.withResolvers<SyncAnswer<ThemeAnswer>>();
    const test = createTestRefresher([slow.promise, ok(NEW_YEAR)]);
    test.refresher.start();
    await vi.advanceTimersByTimeAsync(FOUR_SECONDS_MS);
    slow.resolve(ok(CHRISTMAS_FOR_10_MINUTES));
    await untilWaiting();

    await test.toNextRequest();

    expect(test.asked).toEqual([0, 600_000]);
  });

  it('waits a minute when the next change is nearer than that', async () => {
    const test = await startTestRefresher([ok(CHRISTMAS_FOR_30_SECONDS)]);

    await test.toNextRequest();

    expect(test.asked).toEqual([0, 60_000]);
  });

  // The server's clock is behind the device's, so it still gives the old
  // theme, whose change is already past on the device.
  it('asks every minute, and never in a loop, while the next change has already passed by its clock', async () => {
    const test = await startTestRefresher([ok(CHANGED_5_MINUTES_AGO)]);

    await test.toNextRequest();
    await test.toNextRequest();

    expect(test.asked).toEqual([0, 60_000, 120_000]);
  });

  it('holds its two waits at an hour and a minute', () => {
    expect([THEME_REFRESH_MS, THEME_RETRY_MS]).toEqual([3_600_000, 60_000]);
  });
});

describe('createThemeRefresher, without an answer it can keep', () => {
  it.each([FAILED, NO_ANSWER])(
    'keeps its copy when the request comes to $kind, and asks again every minute',
    async (reply) => {
      const test = await startTestRefresher([
        ok(CHRISTMAS_FOR_10_MINUTES),
        reply,
      ]);

      await test.toNextRequest();
      await test.toNextRequest();
      await test.toNextRequest();

      expect({ asked: test.asked, kept: await test.kept() }).toEqual({
        asked: [0, 600_000, 660_000, 720_000],
        kept: CHRISTMAS_FOR_10_MINUTES,
      });
    },
  );

  it.each([REFUSED, UNREADABLE])(
    'keeps its copy when the request comes to $kind, and asks again an hour later',
    async (reply) => {
      const test = await startTestRefresher([
        ok(CHRISTMAS_FOR_10_MINUTES),
        reply,
      ]);

      await test.toNextRequest();
      await test.toNextRequest();

      expect({ asked: test.asked, kept: await test.kept() }).toEqual({
        asked: [0, 600_000, 4_200_000],
        kept: CHRISTMAS_FOR_10_MINUTES,
      });
    },
  );

  it('keeps nothing when its first request gets no answer, and asks again in a minute', async () => {
    const test = await startTestRefresher([NO_ANSWER]);

    await test.toNextRequest();

    expect({ asked: test.asked, kept: await test.kept() }).toEqual({
      asked: [0, 60_000],
      kept: undefined,
    });
  });

  it('logs a request that throws, once, and asks again in a minute', async () => {
    const error = new TypeError('The client is broken');
    const test = await startTestRefresher([error, ok(CHRISTMAS)]);

    await test.toNextRequest();

    expect({
      logged: test.logged,
      asked: test.asked,
      kept: await test.kept(),
    }).toEqual({
      logged: [[REFRESH_FAILED, error]],
      asked: [0, 60_000],
      kept: CHRISTMAS,
    });
  });

  it('logs an answer that the database refuses, once, keeps its copy and asks again in a minute', async () => {
    const test = await startTestRefresher([
      ok(CHRISTMAS_FOR_10_MINUTES),
      ok(NEW_YEAR),
      NO_ANSWER,
    ]);
    const diskFull = new Error('The disk is full');
    test.db.meta.hook('updating', () => {
      throw diskFull;
    });

    await test.toNextRequest();
    await test.toNextRequest();

    expect({
      logged: test.logged,
      asked: test.asked,
      kept: await test.kept(),
    }).toEqual({
      logged: [[REFRESH_FAILED, diskFull]],
      asked: [0, 600_000, 660_000],
      kept: CHRISTMAS_FOR_10_MINUTES,
    });
  });
});

describe('createThemeRefresher, as the page hides and shows', () => {
  it('asks at once as the page becomes visible, and starts the wait over', async () => {
    const test = await startTestRefresher([ok(CHRISTMAS)]);
    await vi.advanceTimersByTimeAsync(TWENTY_MINUTES_MS);

    test.hide();
    test.show();
    await untilWaiting();
    await test.toNextRequest();

    expect(test.asked).toEqual([0, 1_200_000, 4_800_000]);
  });

  it('asks nothing while the page is hidden, through three hours, and once as it shows again', async () => {
    const test = await startTestRefresher([ok(CHRISTMAS)]);

    test.hide();
    await vi.advanceTimersByTimeAsync(THREE_HOURS_MS);
    const askedWhileHidden = [...test.asked];
    test.show();
    await untilWaiting();

    expect({ askedWhileHidden, asked: test.asked }).toEqual({
      askedWhileHidden: [0],
      asked: [0, 10_800_000],
    });
  });

  it('waits for a page that is hidden as it starts', async () => {
    const test = createTestRefresher([ok(CHRISTMAS)], 'hidden');

    test.refresher.start();
    await vi.advanceTimersByTimeAsync(AN_HOUR_MS);
    const askedWhileHidden = [...test.asked];
    test.show();
    await untilWaiting();

    expect({ askedWhileHidden, asked: test.asked }).toEqual({
      askedWhileHidden: [],
      asked: [3_600_000],
    });
  });

  it('sends nothing more while a request is out, however often the page shows, and then waits as after any other', async () => {
    const slow = Promise.withResolvers<SyncAnswer<ThemeAnswer>>();
    const test = createTestRefresher([slow.promise, ok(CHRISTMAS)]);
    test.refresher.start();

    test.hide();
    test.show();
    test.hide();
    test.show();
    const askedWhileOut = [...test.asked];
    slow.resolve(ok(CHRISTMAS));
    await untilWaiting();
    await test.toNextRequest();

    expect({ askedWhileOut, asked: test.asked }).toEqual({
      askedWhileOut: [0],
      asked: [0, 3_600_000],
    });
  });

  it('keeps an answer that comes once the page has hidden, and asks nothing more until it shows', async () => {
    const slow = Promise.withResolvers<SyncAnswer<ThemeAnswer>>();
    const test = createTestRefresher([slow.promise]);
    test.refresher.start();

    test.hide();
    slow.resolve(ok(CHRISTMAS));
    await until(async () => (await test.kept()) !== undefined);
    await vi.advanceTimersByTimeAsync(THREE_HOURS_MS);

    expect({ asked: test.asked, kept: await test.kept() }).toEqual({
      asked: [0],
      kept: CHRISTMAS,
    });
  });
});

describe('createThemeRequest', () => {
  it('makes one GET, to /api/themes/current, and hands back the answer it reads', async () => {
    const requests: string[] = [];
    const client = createApiClient(TEST_ORIGIN, (input, init) => {
      const { method, url } = new Request(input, init);
      requests.push(`${method} ${url}`);
      return Promise.resolve(Response.json(CHRISTMAS));
    });

    const answer = await createThemeRequest(client)();

    expect({ requests, answer }).toEqual({
      requests: [`GET ${TEST_ORIGIN}/api/themes/current`],
      answer: { kind: 'ok', body: CHRISTMAS },
    });
  });

  it.each([
    {
      case: 'a 401 with its request ID',
      respond: () => Response.json(NOT_ALLOWED, { status: 401 }),
      answer: REFUSED,
    },
    {
      case: 'a 503',
      respond: () => new Response(null, { status: 503 }),
      answer: FAILED,
    },
    {
      case: "a 200 this version can't read",
      respond: () => Response.json({ ...CHRISTMAS, theme: 'christmas' }),
      answer: UNREADABLE,
    },
  ])('tells $case apart, as the sync does', async ({ respond, answer }) => {
    const client = createApiClient(TEST_ORIGIN, () =>
      Promise.resolve(respond()),
    );

    expect(await createThemeRequest(client)()).toEqual(answer);
  });

  it('gives up on a server that never answers after 15 s, and not a millisecond before', async () => {
    const client = createApiClient(
      TEST_ORIGIN,
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new Error('The request was aborted'));
          });
        }),
    );
    const answers: SyncAnswer<ThemeAnswer>[] = [];
    void createThemeRequest(client)().then((answer) => answers.push(answer));

    await vi.advanceTimersByTimeAsync(JUST_BEFORE_THE_TIMEOUT_MS);
    const answersBefore = [...answers];
    await vi.advanceTimersByTimeAsync(THE_LAST_MS);

    expect({ answersBefore, answers }).toEqual({
      answersBefore: [],
      answers: [NO_ANSWER],
    });
  });

  it('brings every field of a newer server through the refresher to the database, at each level', async () => {
    const client = createApiClient(TEST_ORIGIN, () =>
      Promise.resolve(Response.json(FROM_A_NEWER_SERVER)),
    );
    const db = createTestDb();
    const refresher = createThemeRefresher({
      request: createThemeRequest(client),
      db,
      page: createTestPage('visible').page,
      now: deviceNow,
      logError: vi.fn<Log>(),
    });

    refresher.start();
    // Not untilWaiting(): the request's own timeout is a timer too.
    await until(async () => (await readMeta(db, 'themeAnswer')) !== undefined);

    expect(await readMeta(db, 'themeAnswer')).toEqual(FROM_A_NEWER_SERVER);
  });
});
