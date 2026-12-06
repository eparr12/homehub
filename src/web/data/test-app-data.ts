import { act, waitFor } from '@testing-library/react';
import { expect, onTestFinished } from 'vitest';
import type { AppData } from './app-data.ts';
import { createFakeServer, type FakeServer } from './fake-server.ts';
import { createGroceryActions } from './grocery-actions.ts';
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
  type TestClock,
} from './test-support.ts';

/** The data layer as startAppData puts it together, with what a test needs to drive it. */
export interface TestAppData extends AppData {
  readonly server: FakeServer;
  /** The clock that now reads, which only the test moves on. */
  readonly clock: TestClock;
  /**
   * Runs one sync, as Try again does, and waits until the manager has its
   * outcome. It waits with Testing Library's waitFor, which hangs under
   * Vitest's fake timers (CLAUDE.md).
   */
  readonly syncOnce: () => Promise<void>;
}

/**
 * The data layer over a test's own database and the stand-in server, for the
 * tests of data/'s hooks and of the screens. Its now is the test clock's, and
 * its manager syncs only when the test asks: nothing starts it, and the
 * actions ask for no sync. Its page is visible until the test finishes, so a
 * heartbeat after that does nothing, and a sync that throws fails the test.
 * Call it inside a test.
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
    await waitFor(() => {
      expect(outcomes).toHaveLength(syncs);
    });
  };
  return { db, actions, sync, now: clock.now, server, clock, syncOnce };
}
