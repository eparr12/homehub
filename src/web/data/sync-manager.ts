// How long after the first change that asks for a sync it starts, so a burst
// of taps goes out in one push.
const WRITE_SYNC_DELAY_MS = 250;
// How long after a sync that went through the next one starts, while the page
// is visible. It's also the longest wait after a retry, so a phone that walks
// out of a dead zone with the app open never waits longer for its changes to
// go out than it would with nothing wrong.
const HEARTBEAT_MS = 30_000;
// The wait after a first retry. Each retry in a row waits twice as long as the
// one before it, up to HEARTBEAT_MS.
const FIRST_RETRY_MS = 1000;
const RETRY_GROWTH = 2;

/** Why the sync has stopped: a 4xx, or an answer this version can't read. */
export type SyncStopReason =
  | {
      readonly kind: 'refused';
      readonly status: number;
      readonly requestId: string | undefined;
    }
  | { readonly kind: 'unreadable' };

/**
 * What one sync came to: it went through, it gets a retry after a wait (a 5xx
 * or no answer), or it stopped until tryAgain() (SYNC-9).
 */
export type SyncOutcome =
  | { readonly kind: 'synced' }
  | { readonly kind: 'retry' }
  | { readonly kind: 'stopped'; readonly why: SyncStopReason };

/** The parts of `window` the manager watches: the online event and the page's visibility. */
export interface SyncPage {
  addEventListener(type: 'online', listener: () => void): void;
  readonly document: {
    readonly visibilityState: DocumentVisibilityState;
    addEventListener(type: 'visibilitychange', listener: () => void): void;
  };
}

/** What the manager needs from main.tsx (TS-11). */
export interface SyncManagerDependencies {
  /** One sync. The cycle knows what a sync does, and the manager knows when. */
  readonly cycle: () => Promise<SyncOutcome>;
  readonly page: SyncPage;
  /** Where an error that a cycle throws is logged, once (OBS-3). */
  readonly logError: (error: unknown) => void;
}

/** When the sync runs: one at a time, only while the page is visible. */
export interface SyncManager {
  /** Listens to the page and syncs at once. */
  readonly start: () => void;
  /** Syncs 250 ms after the first call, for a change just queued. */
  readonly syncSoon: () => void;
  /** Clears a stop, starts the waits over and syncs at once. */
  readonly tryAgain: () => void;
  /** Why the sync has stopped, or undefined, as the same object until it changes. */
  readonly getStopped: () => SyncStopReason | undefined;
  /** Calls onChange when getStopped() changes, until the call it returns. */
  readonly subscribe: (onChange: () => void) => () => void;
}

type WaitKind = 'soon' | 'heartbeat' | 'retry';

const RETRY: SyncOutcome = { kind: 'retry' };

/**
 * Creates the manager, which runs the cycle it's given when a change is
 * queued, on a heartbeat, on the online event and when the page becomes
 * visible, and after a retry once a wait has passed. Nothing in it reads
 * navigator.onLine, which never holds a sync back.
 */
export function createSyncManager({
  cycle,
  page,
  logError,
}: SyncManagerDependencies): SyncManager {
  const listeners = new Set<() => void>();
  const backoff = createBackoff();
  const wait = createWait(() => {
    syncNow();
  });
  let stopped: SyncStopReason | undefined;
  let isRunning = false;
  let isAskedDuringSync = false;

  const notify = () => {
    for (const listener of listeners) listener();
  };

  // Every sync starts here, so a stop or a hidden page holds them all back.
  function syncNow(): void {
    if (stopped !== undefined) return;
    if (page.document.visibilityState !== 'visible') return;
    if (isRunning) {
      isAskedDuringSync = true;
      return;
    }
    wait.clear();
    // Voided because nothing awaits a sync: run() never rejects, since
    // runCycle() catches what a cycle throws.
    void run();
  }

  async function run(): Promise<void> {
    isRunning = true;
    const outcome = await runCycle(cycle, logError);
    isRunning = false;
    const isAsked = isAskedDuringSync;
    isAskedDuringSync = false;
    switch (outcome.kind) {
      case 'synced':
        backoff.reset();
        if (isAsked) syncNow();
        else wait.start('heartbeat', HEARTBEAT_MS);
        return;
      case 'retry':
        // Even when something asked meanwhile: a server that's down gets one
        // request for each wait, not one for each tap.
        wait.start('retry', backoff.next());
        return;
      case 'stopped':
        stopped = outcome.why;
        notify();
        return;
    }
  }

  // The network may be back, so the waits start over: Tailscale reconnects a
  // few seconds after the network does, and the try after a first failure
  // comes 1 s later, not 30.
  function startOver(): void {
    backoff.reset();
    syncNow();
  }

  return {
    start: () => {
      page.addEventListener('online', startOver);
      page.document.addEventListener('visibilitychange', () => {
        if (page.document.visibilityState === 'visible') startOver();
      });
      syncNow();
    },
    syncSoon: () => {
      if (isRunning) {
        isAskedDuringSync = true;
        return;
      }
      // A wait that has begun isn't restarted, and a retry's isn't jumped.
      const kind = wait.kind();
      if (kind === 'soon' || kind === 'retry') return;
      wait.start('soon', WRITE_SYNC_DELAY_MS);
    },
    tryAgain: () => {
      if (stopped !== undefined) {
        stopped = undefined;
        notify();
      }
      startOver();
    },
    getStopped: () => stopped,
    subscribe: (onChange) => {
      listeners.add(onChange);
      return () => {
        listeners.delete(onChange);
      };
    },
  };
}

/** Runs one sync, and counts a cycle that throws as a retry, logged here, once (OBS-3). */
async function runCycle(
  cycle: () => Promise<SyncOutcome>,
  logError: (error: unknown) => void,
): Promise<SyncOutcome> {
  try {
    return await cycle();
  } catch (error) {
    logError(error);
    return RETRY;
  }
}

/** The waits after retries in a row: FIRST_RETRY_MS, then doubling up to HEARTBEAT_MS. */
function createBackoff() {
  let nextWaitMs = FIRST_RETRY_MS;
  return {
    /** The wait after this retry; the next one waits longer. */
    next: (): number => {
      const waitMs = nextWaitMs;
      nextWaitMs = Math.min(nextWaitMs * RETRY_GROWTH, HEARTBEAT_MS);
      return waitMs;
    },
    reset: () => {
      nextWaitMs = FIRST_RETRY_MS;
    },
  };
}

/** The one timer for the next sync, and what it's for. */
function createWait(onEnd: () => void) {
  let current:
    | { readonly kind: WaitKind; readonly timer: ReturnType<typeof setTimeout> }
    | undefined;
  const clear = () => {
    clearTimeout(current?.timer);
    current = undefined;
  };
  return {
    kind: () => current?.kind,
    /** Ends any wait there is, and starts this one. */
    start: (kind: WaitKind, ms: number) => {
      clear();
      current = {
        kind,
        timer: setTimeout(() => {
          current = undefined;
          onEnd();
        }, ms),
      };
    },
    clear,
  };
}
