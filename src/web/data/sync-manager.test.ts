import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createSyncManager,
  type SyncOutcome,
  type SyncPage,
  type SyncStopReason,
} from './sync-manager.ts';

const SYNCED: SyncOutcome = { kind: 'synced' };
const RETRY: SyncOutcome = { kind: 'retry' };
const REFUSED: SyncStopReason = {
  kind: 'refused',
  status: 400,
  requestId: '3f2b8c1e-5d4a-4e6f-9b7c-0a1d2e3f4a5b',
};
const UNREADABLE: SyncStopReason = { kind: 'unreadable' };
// Longer than any wait, so whatever a timer would start has started by then.
const A_MINUTE_MS = 60_000;

/** A stand-in for window: the online event, and the document's visibility and its event. */
function createTestPage(visibility: DocumentVisibilityState) {
  const windowEvents = new EventTarget();
  const documentEvents = new EventTarget();
  const document = {
    visibilityState: visibility,
    addEventListener: (type: 'visibilitychange', listener: () => void) => {
      documentEvents.addEventListener(type, listener);
    },
  };
  const page: SyncPage = {
    document,
    addEventListener: (type, listener) => {
      windowEvents.addEventListener(type, listener);
    },
  };
  const setVisibility = (state: DocumentVisibilityState) => {
    document.visibilityState = state;
    documentEvents.dispatchEvent(new Event('visibilitychange'));
  };
  return {
    page,
    goOnline: () => {
      windowEvents.dispatchEvent(new Event('online'));
    },
    show: () => {
      setVisibility('visible');
    },
    hide: () => {
      setVisibility('hidden');
    },
  };
}

interface Run {
  readonly resolve: (outcome: SyncOutcome) => void;
  readonly reject: (error: Error) => void;
}

/** Lets the manager act on what just happened, with no time passing. */
async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
}

/**
 * A manager on a stand-in page, with a cycle whose every run the test ends
 * by hand, with the outcome it chooses.
 */
function createTestManager(visibility: DocumentVisibilityState = 'visible') {
  const { page, ...pageEvents } = createTestPage(visibility);
  const logError = vi.fn<(error: unknown) => void>();
  let started = 0;
  let running: Run | undefined;
  const manager = createSyncManager({
    cycle: () =>
      new Promise<SyncOutcome>((resolve, reject) => {
        started += 1;
        running = { resolve, reject };
      }),
    page,
    logError,
  });

  function takeRunning(): Run {
    if (running === undefined) throw new Error('No sync is running');
    const run = running;
    running = undefined;
    return run;
  }

  return {
    manager,
    ...pageEvents,
    logError,
    /** How many syncs have started. */
    started: () => started,
    /** Ends the sync that runs with this outcome. */
    end: async (outcome: SyncOutcome) => {
      takeRunning().resolve(outcome);
      await settle();
    },
    /** Ends the sync that runs by throwing this error. */
    fail: async (error: Error) => {
      takeRunning().reject(error);
      await settle();
    },
    /**
     * Runs the timers until a sync starts, and says how long that took on the
     * fake clock: Infinity when no timer is left that could start one.
     */
    msUntilNextSync: async () => {
      const startedBefore = started;
      const from = Date.now();
      while (started === startedBefore) {
        if (vi.getTimerCount() === 0) return Number.POSITIVE_INFINITY;
        await vi.advanceTimersToNextTimerAsync();
      }
      return Date.now() - from;
    },
  };
}

type TestManager = ReturnType<typeof createTestManager>;

/** A started manager whose first sync went through. */
async function createIdleManager(): Promise<TestManager> {
  const test = createTestManager();
  test.manager.start();
  await test.end(SYNCED);
  return test;
}

/** A started manager whose first sync stopped for REFUSED. */
async function createStoppedManager(): Promise<TestManager> {
  const test = createTestManager();
  test.manager.start();
  await test.end({ kind: 'stopped', why: REFUSED });
  return test;
}

const SYNC_SOON = {
  name: 'syncSoon()',
  ask: (test: TestManager) => {
    test.manager.syncSoon();
  },
};
const ONLINE = {
  name: 'the online event',
  ask: (test: TestManager) => {
    test.goOnline();
  },
};
const BECOMING_VISIBLE = {
  name: 'the page becoming visible',
  ask: (test: TestManager) => {
    test.hide();
    test.show();
  },
};
// What can ask for a sync while one runs.
const ASKERS = [SYNC_SOON, ONLINE, BECOMING_VISIBLE];
// What syncs at once and starts the waits over.
const EVENTS = [ONLINE, BECOMING_VISIBLE];

/** Everything that can ask for a sync, then a minute of the timers. */
async function askEverything(test: TestManager): Promise<void> {
  for (const { ask } of ASKERS) ask(test);
  test.manager.tryAgain();
  await vi.advanceTimersByTimeAsync(A_MINUTE_MS);
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('createSyncManager, when a sync starts', () => {
  it('syncs at once on start', () => {
    const { manager, started } = createTestManager();

    manager.start();

    expect(started()).toBe(1);
  });

  it('starts the next sync 30 s after one that went through', async () => {
    const { msUntilNextSync } = await createIdleManager();

    expect(await msUntilNextSync()).toBe(30_000);
  });

  it('syncs 250 ms after syncSoon()', async () => {
    const { manager, msUntilNextSync } = await createIdleManager();

    manager.syncSoon();

    expect(await msUntilNextSync()).toBe(250);
  });

  it('syncs once for a burst of syncSoon() calls', async () => {
    const { manager, end, msUntilNextSync } = await createIdleManager();

    manager.syncSoon();
    manager.syncSoon();
    manager.syncSoon();
    const untilBurst = await msUntilNextSync();
    await end(SYNCED);

    expect([untilBurst, await msUntilNextSync()]).toEqual([250, 30_000]);
  });

  it("doesn't restart syncSoon()'s wait on a later call", async () => {
    const { manager, msUntilNextSync } = await createIdleManager();

    manager.syncSoon();
    await vi.advanceTimersByTimeAsync(200);
    manager.syncSoon();

    expect(await msUntilNextSync()).toBe(50);
  });

  it.each(EVENTS)('syncs at once on $name', async ({ ask }) => {
    const test = await createIdleManager();

    ask(test);
    await settle();

    expect(test.started()).toBe(2);
  });

  it('syncs at once on tryAgain() with no stop to clear', async () => {
    const { manager, started } = await createIdleManager();

    manager.tryAgain();
    await settle();

    expect(started()).toBe(2);
  });

  it('starts no sync when the page becomes hidden', async () => {
    const { hide, started } = await createIdleManager();

    hide();
    await settle();

    expect(started()).toBe(1);
  });
});

describe('createSyncManager, when no sync starts', () => {
  it('starts no sync on start while the page is hidden', () => {
    const { manager, started } = createTestManager('hidden');

    manager.start();

    expect(started()).toBe(0);
  });

  it('hears no event before start()', async () => {
    const test = createTestManager();

    test.goOnline();
    test.hide();
    test.show();
    await vi.advanceTimersByTimeAsync(A_MINUTE_MS);

    expect(test.started()).toBe(0);
  });

  it.each([
    { wait: 'the heartbeat', outcome: SYNCED },
    { wait: "a retry's wait", outcome: RETRY },
  ])(
    'starts none while the page is hidden, whatever asks, $wait included',
    async ({ outcome }) => {
      const test = createTestManager();
      test.manager.start();
      await test.end(outcome);
      test.hide();

      test.manager.syncSoon();
      test.goOnline();
      test.manager.tryAgain();
      await vi.advanceTimersByTimeAsync(A_MINUTE_MS);

      expect(test.started()).toBe(1);
    },
  );
});

describe('createSyncManager, one sync at a time', () => {
  it('starts no second sync while one runs, whatever asks', async () => {
    const test = createTestManager();
    test.manager.start();

    await askEverything(test);

    expect(test.started()).toBe(1);
  });

  it.each(ASKERS)(
    'starts one more at once after a sync that went through, when $name asked during it',
    async ({ ask }) => {
      const test = createTestManager();
      test.manager.start();
      ask(test);

      await test.end(SYNCED);

      expect(test.started()).toBe(2);
    },
  );

  it('starts only one more, however many asked', async () => {
    const test = createTestManager();
    test.manager.start();
    for (const { ask } of [...ASKERS, ...ASKERS]) ask(test);
    await test.end(SYNCED);

    await test.end(SYNCED);

    expect([test.started(), await test.msUntilNextSync()]).toEqual([2, 30_000]);
  });

  it("ends syncSoon()'s wait when a sync starts at once, so the wait's end asks for nothing", async () => {
    const test = await createIdleManager();
    test.manager.syncSoon();
    test.goOnline();
    await vi.advanceTimersByTimeAsync(A_MINUTE_MS);

    await test.end(SYNCED);

    expect([test.started(), await test.msUntilNextSync()]).toEqual([2, 30_000]);
  });
});

describe('createSyncManager, the waits after a retry', () => {
  it('waits 1, 2, 4, 8, 16, 30 and 30 s after retries in a row', async () => {
    const expected = [1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000];
    const { manager, end, msUntilNextSync } = createTestManager();
    manager.start();

    const waits: number[] = [];
    while (waits.length < expected.length) {
      await end(RETRY);
      waits.push(await msUntilNextSync());
    }

    expect(waits).toEqual(expected);
  });

  it('starts the waits from 1 s again after a sync that went through', async () => {
    const { manager, end, msUntilNextSync } = createTestManager();
    manager.start();
    await end(RETRY);
    await msUntilNextSync();
    await end(RETRY);
    await msUntilNextSync();
    await end(SYNCED);
    await msUntilNextSync();

    await end(RETRY);

    expect(await msUntilNextSync()).toBe(1_000);
  });

  it.each(ASKERS)(
    'still waits 1 s after a retry when $name asked during the sync',
    async ({ ask }) => {
      const test = createTestManager();
      test.manager.start();
      ask(test);

      await test.end(RETRY);

      expect([test.started(), await test.msUntilNextSync()]).toEqual([
        1, 1_000,
      ]);
    },
  );

  it("doesn't jump a retry's wait for syncSoon()", async () => {
    const { manager, end, msUntilNextSync } = createTestManager();
    manager.start();
    await end(RETRY);
    await vi.advanceTimersByTimeAsync(500);

    manager.syncSoon();

    expect(await msUntilNextSync()).toBe(500);
  });

  it.each(EVENTS)(
    "syncs at once on $name during a retry's wait",
    async ({ ask }) => {
      const test = createTestManager();
      test.manager.start();
      await test.end(RETRY);

      ask(test);
      await settle();

      expect(test.started()).toBe(2);
    },
  );

  it.each(EVENTS)(
    'starts the waits from 1 s again on $name',
    async ({ ask }) => {
      const test = createTestManager();
      test.manager.start();
      await test.end(RETRY);
      await test.msUntilNextSync();
      await test.end(RETRY);
      await test.msUntilNextSync();
      await test.end(RETRY);
      ask(test);
      await settle();

      await test.end(RETRY);

      expect(await test.msUntilNextSync()).toBe(1_000);
    },
  );

  it('logs a cycle that throws, once', async () => {
    const { manager, fail, logError } = createTestManager();
    const error = new Error('The outbox could not be read');
    manager.start();

    await fail(error);

    expect(logError.mock.calls).toEqual([[error]]);
  });

  it('retries a cycle that throws after 1 s', async () => {
    const { manager, fail, msUntilNextSync } = createTestManager();
    manager.start();

    await fail(new Error('The outbox could not be read'));

    expect(await msUntilNextSync()).toBe(1_000);
  });
});

describe('createSyncManager, a stop', () => {
  it('has no stop before a sync stops', () => {
    const { manager } = createTestManager();

    manager.start();

    expect(manager.getStopped()).toBeUndefined();
  });

  it.each([REFUSED, UNREADABLE])(
    'says why it stopped, $kind, with the very object the outcome gave',
    async (why) => {
      const { manager, end } = createTestManager();
      manager.start();

      await end({ kind: 'stopped', why });

      expect(manager.getStopped()).toBe(why);
    },
  );

  it('tells each subscriber once when it stops', async () => {
    const { manager, end } = createTestManager();
    const first = vi.fn<() => void>();
    const second = vi.fn<() => void>();
    manager.subscribe(first);
    manager.subscribe(second);
    manager.start();

    await end({ kind: 'stopped', why: REFUSED });

    expect([first.mock.calls.length, second.mock.calls.length]).toEqual([1, 1]);
  });

  it('starts no sync once stopped, whatever asks but tryAgain()', async () => {
    const test = await createStoppedManager();

    for (const { ask } of ASKERS) ask(test);
    await vi.advanceTimersByTimeAsync(A_MINUTE_MS);

    expect(test.started()).toBe(1);
  });

  it('clears the stop on tryAgain()', async () => {
    const { manager } = await createStoppedManager();

    manager.tryAgain();

    expect(manager.getStopped()).toBeUndefined();
  });

  it('tells subscribers when tryAgain() clears the stop', async () => {
    const { manager } = await createStoppedManager();
    const listener = vi.fn<() => void>();
    manager.subscribe(listener);

    manager.tryAgain();

    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('syncs at once on tryAgain()', async () => {
    const { manager, started } = await createStoppedManager();

    manager.tryAgain();

    expect(started()).toBe(2);
  });

  it('starts the waits from 1 s again on tryAgain()', async () => {
    const { manager, end, msUntilNextSync } = createTestManager();
    manager.start();
    await end(RETRY);
    await msUntilNextSync();
    await end(RETRY);
    await msUntilNextSync();
    await end({ kind: 'stopped', why: REFUSED });
    manager.tryAgain();

    await end(RETRY);

    expect(await msUntilNextSync()).toBe(1_000);
  });

  it('tells an unsubscribed listener nothing', async () => {
    const { manager, end } = createTestManager();
    const listener = vi.fn<() => void>();
    const unsubscribe = manager.subscribe(listener);
    manager.start();
    unsubscribe();

    await end({ kind: 'stopped', why: REFUSED });
    manager.tryAgain();

    expect(listener).not.toHaveBeenCalled();
  });

  it("doesn't run a sync asked for before the stop after tryAgain()'s own", async () => {
    const { manager, end, started, msUntilNextSync } = createTestManager();
    manager.start();
    manager.syncSoon();
    await end({ kind: 'stopped', why: REFUSED });
    manager.tryAgain();

    await end(SYNCED);

    expect([started(), await msUntilNextSync()]).toEqual([2, 30_000]);
  });
});
