import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, onTestFinished } from 'vitest';
import type { GroceryIntent } from '../../shared/grocery/intents.ts';
import { type AppData, AppDataContext } from './app-data.ts';
import { createFakeServer, type FakeServer } from './fake-server.ts';
import { createGroceryActions, type NewItem } from './grocery-actions.ts';
import type { RejectedChange } from './grocery-db.ts';
import type { LocalItem } from './local-item.ts';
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
  setUpDevice,
  TEST_DEVICE_NAME,
  TEST_SHORT_NAME,
  type TestClock,
  testId,
} from './test-support.ts';
import { useDevice } from './use-device.ts';
import { useGroceryItems } from './use-grocery-items.ts';
import { useRejectedChanges } from './use-rejected-changes.ts';
import { useSyncStatus } from './use-sync-status.ts';

// createTestClock's start, a whole second, at which an instant must keep its
// .000 (sync.md, One spelling).
const CLOCK_START = '2026-11-28T16:10:00.000Z';
const A_SECOND_MS = 1000;
const A_MINUTE_MS = 60_000;
const A_MINUTE_LATER = '2026-11-28T16:11:00.000Z';

// What Hono's requestId middleware makes: a UUIDv4.
const REQUEST_ID = '5e8a1c3b-2f4d-4b6a-9c8e-1d3f5a7b9c0e';
const NOT_ALLOWED = {
  kind: 'refused',
  status: 401,
  requestId: REQUEST_ID,
} as const;

const SAM = 'sam';
const WALL = 'wall';

// The server's rows, made on the wall. Their IDs sort Milk, Wipes, Eggs, which
// is neither the order the server stores them in, Eggs first, nor by name.
const EGGS: LocalItem = {
  id: '01a222a6-1d7e-7b40-8e95-3f6a0c2d9b14',
  name: 'Eggs',
  category: 'dairy',
  quantity: 2,
  notes: 'Brown, a dozen',
  status: 'needed',
  addedBy: SAM,
  device: WALL,
  addedAt: '2026-11-27T21:30:12.045Z',
  updatedAt: '2026-11-27T21:30:12.045Z',
  purchasedAt: null,
  isDeleted: false,
};
const MILK: LocalItem = {
  ...EGGS,
  id: '01a222a4-4f0c-7e2a-9c41-b8f05d3e7a26',
  name: 'Milk',
  quantity: 1,
  notes: 'The big jug',
  addedAt: '2026-11-27T21:31:40.311Z',
  updatedAt: '2026-11-27T21:31:40.311Z',
};
// A newer server's row: a category off this version's list, and a field this
// version has never heard of.
const WIPES_FROM_A_NEWER_SERVER: LocalItem = {
  ...EGGS,
  id: '01a222a5-8c3e-7f19-a2d4-6e0b9c1f5a37',
  name: 'Wipes',
  category: 'baby',
  quantity: 3,
  notes: 'Unscented',
  addedAt: '2026-11-28T08:02:55.630Z',
  updatedAt: '2026-11-28T08:02:55.630Z',
  storeId: '01a1f3c8-0b5e-7d93-a4f1-6b2c8e7d05f9',
};
const DELETE_EGGS_ON_THE_WALL = {
  intent: 'DeleteItem',
  mutationId: '01a222a4-5a1b-7c2d-8e3f-4a5b6c7d8e04',
  itemId: EGGS.id,
  occurredAt: '2026-11-28T15:20:41.877Z',
  device: WALL,
} as const satisfies GroceryIntent;

// No field at a value that a fixed one in the code would match by chance.
const BREAD: NewItem = {
  name: 'Bread',
  category: 'bakery',
  quantity: 3,
  notes: 'Sourdough',
};
const APPLES: NewItem = {
  name: 'Apples',
  category: 'produce',
  quantity: 6,
  notes: 'Honeycrisp',
};
// What addItem(BREAD) and then addItem(APPLES) queue as the device's first
// two changes: each item's ID comes before its mutation's.
const ADD_BREAD = {
  intent: 'AddItem',
  mutationId: testId(2),
  itemId: testId(1),
  occurredAt: CLOCK_START,
  device: TEST_DEVICE_NAME,
  name: 'Bread',
  category: 'bakery',
  quantity: 3,
  notes: 'Sourdough',
} as const satisfies GroceryIntent;
const ADD_APPLES = {
  intent: 'AddItem',
  mutationId: testId(4),
  itemId: testId(3),
  occurredAt: CLOCK_START,
  device: TEST_DEVICE_NAME,
  name: 'Apples',
  category: 'produce',
  quantity: 6,
  notes: 'Honeycrisp',
} as const satisfies GroceryIntent;
// What the screens' table holds once addItem(BREAD) has written it.
const BREAD_ON_THE_DEVICE: LocalItem = {
  id: testId(1),
  name: 'Bread',
  category: 'bakery',
  quantity: 3,
  notes: 'Sourdough',
  status: 'needed',
  addedBy: TEST_SHORT_NAME,
  device: TEST_DEVICE_NAME,
  addedAt: CLOCK_START,
  updatedAt: CLOCK_START,
  purchasedAt: null,
  isDeleted: false,
};
// The first change made gets the reason that sorts last, so that neither a
// sort by reason nor the reverse order passes for the order they were made.
const BREAD_REFUSED: RejectedChange = {
  seq: 1,
  intent: ADD_BREAD,
  reason: 'item-on-hold',
  rejectedAt: A_MINUTE_LATER,
};
const APPLES_REFUSED: RejectedChange = {
  seq: 2,
  intent: ADD_APPLES,
  reason: 'item-exists',
  rejectedAt: A_MINUTE_LATER,
};

/** The data layer as startAppData puts it together, with what a test needs to drive it. */
interface TestAppData extends AppData {
  readonly server: FakeServer;
  readonly clock: TestClock;
  /** Runs one sync, as Try again does, and waits until the manager has its outcome. */
  readonly syncOnce: () => Promise<void>;
}

/**
 * The data layer over a test's own database and the stand-in server, with a
 * manager that syncs only when the test asks: nothing starts it, and the
 * actions ask for no sync. Its page is visible until the test finishes, so a
 * heartbeat after that does nothing, and a sync that throws fails the test.
 */
function createTestAppData(): TestAppData {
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
  return { db, actions, sync, server, clock, syncOnce };
}

/** Renders the hook with the test's data layer in AppDataContext. */
function renderWithData<Result>(app: AppData, hook: () => Result) {
  return renderHook(hook, {
    wrapper: ({ children }: { readonly children: ReactNode }) => (
      <AppDataContext value={app}>{children}</AppDataContext>
    ),
  });
}

describe('useGroceryItems', () => {
  it('is undefined until its first read, and then an empty list', async () => {
    const app = createTestAppData();

    const { result } = renderWithData(app, useGroceryItems);
    const first = result.current;
    await waitFor(() => {
      expect(result.current).toBeDefined();
    });

    expect({ first, then: result.current }).toEqual({
      first: undefined,
      then: [],
    });
  });

  it('shows an item as soon as an action has written it, before any sync', async () => {
    const app = createTestAppData();
    await setUpDevice(app.db);
    const { result } = renderWithData(app, useGroceryItems);
    await waitFor(() => {
      expect(result.current).toEqual([]);
    });

    await app.actions.addItem(BREAD);

    await waitFor(() => {
      expect(result.current).toEqual([BREAD_ON_THE_DEVICE]);
    });
  });

  it("shows what a sync brings in ID order, a newer server's category too, and drops an item deleted on the server", async () => {
    const app = createTestAppData();
    app.server.putRow(EGGS);
    app.server.putRow(MILK);
    app.server.putRow(WIPES_FROM_A_NEWER_SERVER);
    const { result } = renderWithData(app, useGroceryItems);
    await app.syncOnce();
    await waitFor(() => {
      expect(result.current).toEqual([MILK, WIPES_FROM_A_NEWER_SERVER, EGGS]);
    });

    app.server.pushAs(SAM, [DELETE_EGGS_ON_THE_WALL]);
    await app.syncOnce();

    await waitFor(() => {
      expect(result.current).toEqual([MILK, WIPES_FROM_A_NEWER_SERVER]);
    });
  });
});

describe('useRejectedChanges', () => {
  it('shows the changes the server refused in the order they were made, and one fewer once one is dismissed', async () => {
    const app = createTestAppData();
    await setUpDevice(app.db);
    await app.actions.addItem(BREAD);
    await app.actions.addItem(APPLES);
    app.server.refuse(ADD_BREAD.mutationId, BREAD_REFUSED.reason);
    app.server.refuse(ADD_APPLES.mutationId, APPLES_REFUSED.reason);
    app.clock.advance(A_MINUTE_MS);
    const { result } = renderWithData(app, useRejectedChanges);
    const first = result.current;
    await app.syncOnce();
    await waitFor(() => {
      expect(result.current).toEqual([BREAD_REFUSED, APPLES_REFUSED]);
    });

    await app.actions.dismissRejected(BREAD_REFUSED.seq);

    await waitFor(() => {
      expect(result.current).toEqual([APPLES_REFUSED]);
    });
    expect(first).toBeUndefined();
  });
});

describe('useSyncStatus', () => {
  it('is undefined until its first read, and then says nothing waits and no sync has gone through', async () => {
    const app = createTestAppData();

    const { result } = renderWithData(app, useSyncStatus);
    const first = result.current;
    await waitFor(() => {
      expect(result.current).toBeDefined();
    });

    expect({ first, then: result.current }).toEqual({
      first: undefined,
      then: {
        waiting: 0,
        waitingSince: undefined,
        lastSyncedAt: undefined,
        stopped: undefined,
      },
    });
  });

  it('counts the changes that wait, since the older of two made a second apart', async () => {
    const app = createTestAppData();
    await setUpDevice(app.db);
    await app.actions.addItem(BREAD);
    app.clock.advance(A_SECOND_MS);
    await app.actions.markPurchased(ADD_BREAD.itemId);

    const { result } = renderWithData(app, useSyncStatus);

    await waitFor(() => {
      expect(result.current).toEqual({
        waiting: 2,
        waitingSince: CLOCK_START,
        lastSyncedAt: undefined,
        stopped: undefined,
      });
    });
  });

  it('says when the sync went through, with nothing left waiting', async () => {
    const app = createTestAppData();
    await setUpDevice(app.db);
    await app.actions.addItem(BREAD);
    app.clock.advance(A_MINUTE_MS);
    const { result } = renderWithData(app, useSyncStatus);
    await waitFor(() => {
      expect(result.current).toEqual({
        waiting: 1,
        waitingSince: CLOCK_START,
        lastSyncedAt: undefined,
        stopped: undefined,
      });
    });

    await app.syncOnce();

    await waitFor(() => {
      expect(result.current).toEqual({
        waiting: 0,
        waitingSince: undefined,
        lastSyncedAt: A_MINUTE_LATER,
        stopped: undefined,
      });
    });
  });

  it('says why the sync stopped, until tryAgain()', async () => {
    const app = createTestAppData();
    app.server.answerNext('me', NOT_ALLOWED);
    const { result } = renderWithData(app, useSyncStatus);
    await app.syncOnce();
    await waitFor(() => {
      expect(result.current?.stopped).toEqual(NOT_ALLOWED);
    });

    act(() => {
      app.sync.tryAgain();
    });
    const afterTryAgain = result.current?.stopped;
    // The sync that tryAgain() started goes through before the test ends.
    await waitFor(() => {
      expect(result.current?.lastSyncedAt).toBe(CLOCK_START);
    });

    expect(afterTryAgain).toBeUndefined();
  });
});

describe('useDevice', () => {
  it('knows neither name at first, then the short name once a sync has learned it, then the device name once its user gives one', async () => {
    const app = createTestAppData();
    const { result } = renderWithData(app, useDevice);
    const first = result.current;
    await waitFor(() => {
      expect(result.current).toEqual({
        shortName: undefined,
        deviceName: undefined,
      });
    });
    await app.syncOnce();
    await waitFor(() => {
      expect(result.current).toEqual({
        shortName: TEST_SHORT_NAME,
        deviceName: undefined,
      });
    });

    await app.actions.setDeviceName(TEST_DEVICE_NAME);

    await waitFor(() => {
      expect(result.current).toEqual({
        shortName: TEST_SHORT_NAME,
        deviceName: TEST_DEVICE_NAME,
      });
    });
    expect(first).toBeUndefined();
  });

  it('knows the device name that its user gives before the first sync, while the short name is still unknown', async () => {
    const app = createTestAppData();
    const { result } = renderWithData(app, useDevice);
    await waitFor(() => {
      expect(result.current).toBeDefined();
    });

    await app.actions.setDeviceName(TEST_DEVICE_NAME);

    await waitFor(() => {
      expect(result.current).toEqual({
        shortName: undefined,
        deviceName: TEST_DEVICE_NAME,
      });
    });
  });
});

describe('a data hook outside an AppDataContext', () => {
  it.each<{ readonly name: string; readonly hook: () => unknown }>([
    { name: 'useGroceryItems', hook: useGroceryItems },
    { name: 'useRejectedChanges', hook: useRejectedChanges },
    { name: 'useSyncStatus', hook: useSyncStatus },
    { name: 'useDevice', hook: useDevice },
  ])('$name throws an error that names the context', ({ hook }) => {
    expect(() => renderHook(hook)).toThrow(
      'useAppData needs an AppDataContext above it',
    );
  });
});
