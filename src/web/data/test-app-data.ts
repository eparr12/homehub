import { act } from '@testing-library/react';
import { expect, onTestFinished } from 'vitest';
import type { AppData } from './app-data.ts';
import { createFakeServer, type FakeServer } from './fake-server.ts';
import { createGroceryActions } from './grocery-actions.ts';
import { createPhotoUploads } from './photo-uploads.ts';
import { createTellOfTrip } from './shopping-session.ts';
import { runSyncCycle } from './sync-cycle.ts';
import {
  createSyncManager,
  type SyncOutcome,
  type SyncPage,
} from './sync-manager.ts';
import {
  createTestClock,
  createTestDb,
  createTestIds,
  PHOTO_RECEIVED,
  type TestClock,
} from './test-support.ts';

/** The data layer as startAppData puts it together, with what a test needs to drive it. */
export interface TestAppData extends AppData {
  readonly server: FakeServer;
  /** The clock that now reads, which only the test moves on. */
  readonly clock: TestClock;
  /**
   * Runs one sync, as Try again does, and waits until the manager has its
   * outcome. It waits in real turns of the event loop, so it works under fake
   * timers that leave setImmediate real.
   */
  readonly syncOnce: () => Promise<void>;
}

// The most real turns of the event loop that syncOnce waits for its sync, which
// moves on in such turns because fake-indexeddb answers in setImmediate.
const MAX_TURNS = 1_000;

/**
 * The data layer over a test's own database and the stand-in server, for the
 * tests of data/'s hooks and of the screens. Its now is the test clock's, and
 * its manager syncs only when the test asks: nothing starts it, and the
 * actions ask for no sync. Its page is visible until the test finishes, so a
 * heartbeat after that does nothing, and a sync that throws fails the test.
 * Every photo loads at once, every change to one goes through and changes
 * nothing, and so does every upload. Call it inside a test.
 */
export function createTestAppData(): TestAppData {
  const db = createTestDb();
  const server = createFakeServer();
  const clock = createTestClock();
  const document = {
    visibilityState: 'visible' as DocumentVisibilityState,
    addEventListener: () => undefined,
  };
  const page: SyncPage = { document, addEventListener: () => undefined };
  const outcomes: SyncOutcome[] = [];
  const errors: unknown[] = [];
  const sync = createSyncManager({
    cycle: async () => {
      const outcome = await runSyncCycle({
        db,
        api: server.api,
        now: clock.now,
      });
      outcomes.push(outcome);
      return outcome;
    },
    page,
    logError: (error) => {
      errors.push(error);
    },
  });
  const actions = createGroceryActions({
    db,
    now: clock.now,
    newId: createTestIds(),
    onQueued: () => undefined,
  });
  onTestFinished(() => {
    document.visibilityState = 'hidden';
    expect(errors).toEqual([]);
  });
  const syncOnce = async () => {
    const syncs = outcomes.length + 1;
    act(() => {
      sync.tryAgain();
    });
    await untilOutcomes(outcomes, syncs);
  };
  return {
    db,
    actions,
    tellOfTrip: createTellOfTrip({ db, api: server.api }),
    photoActions: {
      setFavorite: () => Promise.resolve(true),
      remove: () => Promise.resolve(true),
      putBack: () => Promise.resolve(true),
    },
    photoUploads: createPhotoUploads(() => Promise.resolve(PHOTO_RECEIVED)),
    sync,
    now: clock.now,
    loadWallPhoto: () => Promise.resolve(true),
    server,
    clock,
    syncOnce,
  };
}

/**
 * Runs real turns of the event loop, each inside act(), until outcomes has
 * count entries, and fails after MAX_TURNS. Testing Library's waitFor waits on
 * a setTimeout, which hangs under Vitest's fake timers (CLAUDE.md); this works
 * under fake timers too, as long as they leave setImmediate real.
 */
async function untilOutcomes(
  outcomes: readonly SyncOutcome[],
  count: number,
): Promise<void> {
  for (let turn = 0; turn < MAX_TURNS; turn += 1) {
    if (outcomes.length >= count) return;
    await act(async () => {
      await new Promise<void>((resolve) => {
        setImmediate(resolve);
      });
    });
  }
  throw new Error(`The sync didn't finish in ${String(MAX_TURNS)} turns`);
}
