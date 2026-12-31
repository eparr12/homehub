import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest';
import type { GroceryIntent } from '../../shared/grocery/intents.ts';
import { type AppData, AppDataContext } from './app-data.ts';
import type { NewItem } from './grocery-actions.ts';
import { type RejectedChange, readMeta } from './grocery-db.ts';
import type { LocalItem } from './local-item.ts';
import type { LocalSession } from './local-session.ts';
import type { LocalStaple } from './local-staple.ts';
import type { LocalStore } from './local-store.ts';
import type { KeptPhoto } from './photo-list.ts';
import { createTestAppData } from './test-app-data.ts';
import {
  createRunningClock,
  fakeTimersForDexie,
  setUpDevice,
  TEST_DEVICE_NAME,
  TEST_SHORT_NAME,
  testId,
  testJpg,
} from './test-support.ts';
import type { ThemeAnswer } from './theme-answer.ts';
import { useClockStep } from './use-clock-step.ts';
import { useDevice } from './use-device.ts';
import { useGroceryActions } from './use-grocery-actions.ts';
import { useGroceryItems } from './use-grocery-items.ts';
import { useItemName } from './use-item-name.ts';
import { useNow } from './use-now.ts';
import { usePhotoActions } from './use-photo-actions.ts';
import { usePhotoUploads } from './use-photo-uploads.ts';
import { usePhotos } from './use-photos.ts';
import { useRejectedChanges } from './use-rejected-changes.ts';
import { useShoppingSession } from './use-shopping-session.ts';
import { useStaples } from './use-staples.ts';
import { useStores } from './use-stores.ts';
import { useSyncStatus } from './use-sync-status.ts';
import { useTellOfTrip } from './use-tell-of-trip.ts';
import { useThemeAnswer } from './use-theme-answer.ts';
import { useThemeKey } from './use-theme-key.ts';
import { useTrip } from './use-trip.ts';
import { useTryAgain } from './use-try-again.ts';
import { useWallPhotoLoader } from './use-wall-photo-loader.ts';
import { useWeatherAnswer } from './use-weather-answer.ts';
import type { WeatherAnswer } from './weather-answer.ts';

// createTestClock's start, a whole second, at which an instant must keep its
// .000 (sync.md, One spelling).
const CLOCK_START = '2026-11-28T16:10:00.000Z';
const A_SECOND_MS = 1000;
const A_MINUTE_MS = 60_000;
const A_MINUTE_LATER = '2026-11-28T16:11:00.000Z';
const TWO_MINUTES_LATER = '2026-11-28T16:12:00.000Z';

// A refresh that no screen's would match by chance, and the times around it,
// as literals (sync.md, A wait is measured on the fake clock against a
// literal).
const REFRESH_MS = 20_000;
const JUST_BEFORE_THE_REFRESH_MS = 19_999;
const THE_LAST_MS = 1;

// useClockStep's, on a device whose clock starts 7 s into a step, so that a
// step counted from the mount shows. CLOCK_START begins one.
const STEP_MS = 20_000;
const SEVEN_SECONDS_IN = '2026-11-28T16:10:07.000Z';
const JUST_BEFORE_THE_NEXT_STEP_MS = 12_999;
const JUST_BEFORE_A_WHOLE_STEP_MS = 19_999;

// fake-indexeddb answers in setImmediate, which fakeTimersForDexie() leaves
// real, so Dexie moves on in real turns of the event loop while no timer can
// fire.
const MAX_TURNS = 1_000;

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
  fromNewerServer: true,
};
const DELETE_EGGS_ON_THE_WALL = {
  intent: 'DeleteItem',
  mutationId: '01a222a4-5a1b-7c2d-8e3f-4a5b6c7d8e04',
  itemId: EGGS.id,
  occurredAt: '2026-11-28T15:20:41.877Z',
  device: WALL,
} as const satisfies GroceryIntent;

// The server's staples: a ranked one, a hidden one, and one from a newer
// server, with a placement off this version's list and a field it has never
// heard of.
const EGGS_STAPLE: LocalStaple = {
  id: '01a1c09e-2b7d-7f16-8a35-c4e90d1b7f62',
  name: 'Eggs',
  category: 'dairy',
  purchaseCount: 12,
  lastPurchasedAt: '2026-11-21T11:20:05.120Z',
  placement: 'ranked',
};
const HIDDEN_MILK_STAPLE: LocalStaple = {
  ...EGGS_STAPLE,
  id: '01a1c09e-4c8a-7d21-9b60-7e5f3a2c1d84',
  name: 'Milk',
  purchaseCount: 31,
  placement: 'hidden',
};
const WIPES_STAPLE_FROM_A_NEWER_SERVER: LocalStaple = {
  ...EGGS_STAPLE,
  id: '01a1c09e-6e3f-7a58-8c12-d90b4f7e2a35',
  name: 'Wipes',
  category: 'baby',
  placement: 'seasonal',
  everyDays: 9,
};

// The server's stores. By name they're Bakery, Corner, Épicerie, Farm: neither
// the order of their IDs, which is the order here, nor that of the letters'
// codes, which puts the lowercase one after Farm Stand and the accented one
// last.
const FARM_STAND: LocalStore = {
  id: '01a21c02-1d5a-7c40-9e83-5b7f2a0c6d19',
  name: 'Farm Stand',
  aisleOrder: ['produce', 'dairy'],
  isDeleted: false,
};
const CORNER_MARKET: LocalStore = {
  ...FARM_STAND,
  id: '01a21c03-6f1d-7e85-9b24-c0d7a3e5f816',
  name: 'Corner Market',
};
const EPICERIE: LocalStore = {
  ...FARM_STAND,
  id: '01a21c05-3c7e-7f21-8a4d-9d0b6e1f5c38',
  name: 'Épicerie Verte',
};
const BAKERY_OUTLET: LocalStore = {
  ...FARM_STAND,
  id: '01a21c06-8b2f-7d93-b5c1-2e4a7f9d0b56',
  name: 'bakery outlet',
};
const OLD_MARKET_REMOVED: LocalStore = {
  ...FARM_STAND,
  id: '01a21c07-5e9d-7a68-8f3b-4c1d8e6a2f74',
  name: 'Old Market',
  isDeleted: true,
};

// Shopping sessions that other phones started, one after the other.
const AT_OLD_MARKET: LocalSession = {
  id: '01a222e8-4b1c-7d3a-9e52-7c0f6a8b1d24',
  storeId: OLD_MARKET_REMOVED.id,
  expiresAt: '2026-11-28T18:06:19.204Z',
};
const AT_FARM_STAND: LocalSession = {
  id: '01a222ea-07d5-7b96-8c1f-2e5d9a4f3b70',
  storeId: FARM_STAND.id,
  expiresAt: '2026-11-28T18:08:13.077Z',
};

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

// The server's answers about the theme, as the refresher keeps them. Each
// names another holiday before its theme, so that a hook which reads the
// wrong key shows.
const CHRISTMAS_ANSWER: ThemeAnswer = {
  upcoming: [{ key: 'july4' }],
  theme: { key: 'christmas' },
  nextChangeAt: '2026-12-24T05:00:00.000Z',
};
const NEW_YEAR_ANSWER: ThemeAnswer = {
  upcoming: [{ key: 'july4' }],
  theme: { key: 'newyear' },
  nextChangeAt: '2026-12-27T05:00:00.000Z',
};
const NO_THEME_ANSWER: ThemeAnswer = { ...CHRISTMAS_ANSWER, theme: null };

// The server's answers about the weather, as useWeatherRefresh keeps them.
const NO_LOCATION_ANSWER: WeatherAnswer = {
  isSetUp: false,
  forecast: null,
  warnings: null,
  radar: null,
  sun: [],
};
const QUIET_ANSWER: WeatherAnswer = {
  ...NO_LOCATION_ANSWER,
  isSetUp: true,
  warnings: { checkedAt: CLOCK_START, active: [] },
};

// A photo as the photo refresher keeps it, from a newer server: without most
// of its fields, and with one that this version has never heard of. So a hook
// that hands back what's kept, and not what readPhotos reads of it, shows.
const KEPT_PHOTO: KeptPhoto = {
  id: testId(1),
  orientation: 'landscape',
  themes: ['winter'],
  stars: 5,
};
const READ_PHOTO = {
  id: testId(1),
  orientation: 'landscape',
  isFavorite: false,
  themes: ['winter'],
  camera: null,
  focalLength: null,
  aperture: null,
  shutter: null,
  iso: null,
  keywords: [],
};

/**
 * Renders the hook with the test's data layer in AppDataContext, with the
 * props a test passes, which rerender() changes.
 */
function renderWithData<Result, Props>(
  app: AppData,
  hook: (props: Props) => Result,
  initialProps?: Props,
) {
  return renderHook(hook, {
    initialProps,
    wrapper: ({ children }: { readonly children: ReactNode }) => (
      <AppDataContext value={app}>{children}</AppDataContext>
    ),
  });
}

/** Runs real turns of the event loop until the condition holds, and fails after MAX_TURNS. */
async function until(
  condition: () => boolean | Promise<boolean>,
): Promise<void> {
  for (let turn = 0; turn < MAX_TURNS; turn += 1) {
    if (await condition()) return;
    await new Promise((resolve) => {
      setImmediate(resolve);
    });
  }
  throw new Error(`The condition didn't hold in ${String(MAX_TURNS)} turns`);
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

describe('useItemName', () => {
  it.each([
    { item: 'an item the server has not sent yet', itemId: EGGS.id },
    { item: "an unsent item of the device's own", itemId: ADD_BREAD.itemId },
  ])('is undefined for $item', async ({ itemId }) => {
    const app = createTestAppData();
    await setUpDevice(app.db);
    app.server.putRow(MILK);
    await app.syncOnce();
    app.server.putRow(EGGS);
    await app.actions.addItem(BREAD);
    const { result, rerender } = renderWithData(
      app,
      (id: string) => useItemName(id),
      MILK.id,
    );
    await waitFor(() => {
      expect(result.current).toBe('Milk');
    });

    rerender(itemId);

    // From Milk's name to none: the hook has read the other item's row.
    await waitFor(() => {
      expect(result.current).toBeUndefined();
    });
  });

  it('names an item once a pull brings it', async () => {
    const app = createTestAppData();
    app.server.putRow(MILK);
    const { result } = renderWithData(app, () => useItemName(MILK.id));
    const first = result.current;

    await app.syncOnce();

    await waitFor(() => {
      expect(result.current).toBe('Milk');
    });
    expect(first).toBeUndefined();
  });

  it('names an item that was deleted before a pull brought it, which the screens never show', async () => {
    const app = createTestAppData();
    app.server.putRow(EGGS);
    app.server.pushAs(SAM, [DELETE_EGGS_ON_THE_WALL]);
    const { result } = renderWithData(app, () => useItemName(EGGS.id));

    await app.syncOnce();

    await waitFor(() => {
      expect(result.current).toBe('Eggs');
    });
  });

  it('follows a new itemId', async () => {
    const app = createTestAppData();
    app.server.putRow(MILK);
    app.server.putRow(WIPES_FROM_A_NEWER_SERVER);
    await app.syncOnce();
    const { result, rerender } = renderWithData(
      app,
      (id: string) => useItemName(id),
      MILK.id,
    );
    await waitFor(() => {
      expect(result.current).toBe('Milk');
    });

    rerender(WIPES_FROM_A_NEWER_SERVER.id);

    await waitFor(() => {
      expect(result.current).toBe('Wipes');
    });
  });
});

describe('useStaples', () => {
  it("is undefined until its first read, then empty, and then every staple that a sync brings, a hidden one and a newer server's too", async () => {
    const app = createTestAppData();
    const { result } = renderWithData(app, useStaples);
    const first = result.current;
    await waitFor(() => {
      expect(result.current).toBeDefined();
    });
    const beforeTheSync = result.current;
    app.server.putStaple(EGGS_STAPLE);
    app.server.putStaple(HIDDEN_MILK_STAPLE);
    app.server.putStaple(WIPES_STAPLE_FROM_A_NEWER_SERVER);

    await app.syncOnce();

    await waitFor(() => {
      expect(result.current).toEqual([
        EGGS_STAPLE,
        HIDDEN_MILK_STAPLE,
        WIPES_STAPLE_FROM_A_NEWER_SERVER,
      ]);
    });
    expect({ first, beforeTheSync }).toEqual({
      first: undefined,
      beforeTheSync: [],
    });
  });

  it('shows a pin as soon as an action has queued it, before any sync', async () => {
    const app = createTestAppData();
    app.server.putStaple(EGGS_STAPLE);
    await app.syncOnce();
    await setUpDevice(app.db);
    const { result } = renderWithData(app, useStaples);
    await waitFor(() => {
      expect(result.current).toEqual([EGGS_STAPLE]);
    });

    await app.actions.pinStaple(EGGS_STAPLE.id);

    await waitFor(() => {
      expect(result.current).toEqual([{ ...EGGS_STAPLE, placement: 'pinned' }]);
    });
  });
});

describe('useStores', () => {
  it('is undefined until its first read, then empty, and then every store that a sync brings but the removed one, by name as we read it', async () => {
    const app = createTestAppData();
    const { result } = renderWithData(app, useStores);
    const first = result.current;
    await waitFor(() => {
      expect(result.current).toBeDefined();
    });
    const beforeTheSync = result.current;
    app.server.putStore(FARM_STAND);
    app.server.putStore(CORNER_MARKET);
    app.server.putStore(EPICERIE);
    app.server.putStore(BAKERY_OUTLET);
    app.server.putStore(OLD_MARKET_REMOVED);

    await app.syncOnce();

    await waitFor(() => {
      expect(result.current).toEqual([
        BAKERY_OUTLET,
        CORNER_MARKET,
        EPICERIE,
        FARM_STAND,
      ]);
    });
    expect({ first, beforeTheSync }).toEqual({
      first: undefined,
      beforeTheSync: [],
    });
  });

  it('shows a new store in its place, and leaves out a removed one, as soon as an action has queued it, before any sync', async () => {
    const app = createTestAppData();
    app.server.putStore(FARM_STAND);
    app.server.putStore(OLD_MARKET_REMOVED);
    await app.syncOnce();
    await setUpDevice(app.db);
    const { result } = renderWithData(app, useStores);
    await waitFor(() => {
      expect(result.current).toEqual([FARM_STAND]);
    });

    await app.actions.addStore({
      name: 'Corner Market',
      aisleOrder: ['bakery'],
    });
    const added: LocalStore = {
      id: testId(1),
      name: 'Corner Market',
      aisleOrder: ['bakery'],
      isDeleted: false,
    };
    await waitFor(() => {
      expect(result.current).toEqual([added, FARM_STAND]);
    });
    await app.actions.deleteStore(FARM_STAND.id);

    await waitFor(() => {
      expect(result.current).toEqual([added]);
    });
  });
});

describe('useTrip', () => {
  it('is undefined until its first read, null with no trip on, then the trip once one starts, and null again once it ends', async () => {
    const app = createTestAppData();
    const { result } = renderWithData(app, useTrip);
    const first = result.current;
    await waitFor(() => {
      expect(result.current).toBeNull();
    });

    await app.actions.startTrip(CORNER_MARKET.id);
    await waitFor(() => {
      expect(result.current).toEqual({
        storeId: CORNER_MARKET.id,
        startedAt: CLOCK_START,
        sessionId: testId(1),
      });
    });
    await app.actions.endTrip();

    await waitFor(() => {
      expect(result.current).toBeNull();
    });
    expect(first).toBeUndefined();
  });
});

describe('useShoppingSession', () => {
  // Whoever is out is still at that store.
  it("is undefined until a sync brings a session, and then its ID and its store's name, a removed store's too", async () => {
    const app = createTestAppData();
    app.server.putStore(FARM_STAND);
    app.server.putStore(OLD_MARKET_REMOVED);
    app.server.putSession(AT_OLD_MARKET);
    const { result } = renderWithData(app, useShoppingSession);
    const first = result.current;

    await app.syncOnce();

    await waitFor(() => {
      expect(result.current).toEqual({
        id: AT_OLD_MARKET.id,
        storeName: 'Old Market',
      });
    });
    expect(first).toBeUndefined();
  });

  it('has no name for a store that this device has never heard of, until a sync brings it', async () => {
    const app = createTestAppData();
    app.server.putStore(CORNER_MARKET);
    app.server.putSession(AT_FARM_STAND);
    await app.syncOnce();
    const { result } = renderWithData(app, useShoppingSession);
    await waitFor(() => {
      expect(result.current).toBeDefined();
    });
    const atFirst = result.current;
    app.server.putStore(FARM_STAND);

    await app.syncOnce();

    await waitFor(() => {
      expect(result.current).toEqual({
        id: AT_FARM_STAND.id,
        storeName: 'Farm Stand',
      });
    });
    expect(atFirst).toEqual({ id: AT_FARM_STAND.id, storeName: undefined });
  });

  // The next session shows that the hook has read what the sync before it
  // left.
  it('is undefined from the moment that this device ends the session, through the sync that sends the end, until the next session', async () => {
    const app = createTestAppData();
    app.server.putStore(FARM_STAND);
    app.server.putSession(AT_OLD_MARKET);
    await app.syncOnce();
    const seen: ReturnType<typeof useShoppingSession>[] = [];
    const { result } = renderWithData(app, () => {
      const session = useShoppingSession();
      seen.push(session);
      return session;
    });
    await waitFor(() => {
      expect(result.current?.id).toBe(AT_OLD_MARKET.id);
    });

    await app.actions.endSession(AT_OLD_MARKET.id);
    await waitFor(() => {
      expect(result.current).toBeUndefined();
    });
    const endedAt = seen.length;
    await app.syncOnce();
    app.server.putSession(AT_FARM_STAND);
    await app.syncOnce();

    await waitFor(() => {
      expect(result.current?.id).toBe(AT_FARM_STAND.id);
    });
    expect(
      seen.slice(endedAt).some((session) => session?.id === AT_OLD_MARKET.id),
    ).toBe(false);
  });
});

describe('useThemeKey', () => {
  it('is undefined until its first read, and then null while no answer is kept', async () => {
    const app = createTestAppData();

    const { result } = renderWithData(app, useThemeKey);
    const first = result.current;
    await waitFor(() => {
      expect(result.current).toBeDefined();
    });

    expect({ first, then: result.current }).toEqual({
      first: undefined,
      then: null,
    });
  });

  it("is the kept answer's key, and the next answer's once that one is kept", async () => {
    const app = createTestAppData();
    await app.db.meta.put({ key: 'themeAnswer', value: CHRISTMAS_ANSWER });
    const { result } = renderWithData(app, useThemeKey);
    await waitFor(() => {
      expect(result.current).toBe('christmas');
    });

    await app.db.meta.put({ key: 'themeAnswer', value: NEW_YEAR_ANSWER });

    await waitFor(() => {
      expect(result.current).toBe('newyear');
    });
  });

  it('is null once an answer with no theme is kept', async () => {
    const app = createTestAppData();
    await app.db.meta.put({ key: 'themeAnswer', value: CHRISTMAS_ANSWER });
    const { result } = renderWithData(app, useThemeKey);
    await waitFor(() => {
      expect(result.current).toBe('christmas');
    });

    await app.db.meta.put({ key: 'themeAnswer', value: NO_THEME_ANSWER });

    await waitFor(() => {
      expect(result.current).toBeNull();
    });
  });

  it('stays undefined when the database refuses the read, which it logs once, and reads again once an answer is kept', async () => {
    const logError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    onTestFinished(() => {
      logError.mockRestore();
    });
    const app = createTestAppData();
    // Dexie runs every live query again as it makes a new database, so this
    // one is made first: then only the kept answer runs this query again.
    await app.db.open();
    const unreadable = new Error('Internal error');
    const refuse = () => {
      throw unreadable;
    };
    app.db.meta.hook('reading', refuse);
    const { result } = renderWithData(app, useThemeKey);
    await waitFor(() => {
      expect(logError).toHaveBeenCalled();
    });
    const whileRefused = result.current;
    app.db.meta.hook('reading').unsubscribe(refuse);

    await app.db.meta.put({ key: 'themeAnswer', value: CHRISTMAS_ANSWER });

    await waitFor(() => {
      expect(result.current).toBe('christmas');
    });
    expect({ whileRefused, logged: logError.mock.calls }).toEqual({
      whileRefused: undefined,
      logged: [['theme read failed', unreadable]],
    });
  });
});

describe('useThemeAnswer', () => {
  it('is undefined until its first read, null while no answer is kept, and then each whole answer as it is kept', async () => {
    const app = createTestAppData();
    const { result } = renderWithData(app, useThemeAnswer);
    const first = result.current;
    await waitFor(() => {
      expect(result.current).toBeNull();
    });

    await app.db.meta.put({ key: 'themeAnswer', value: CHRISTMAS_ANSWER });
    await waitFor(() => {
      expect(result.current).toEqual(CHRISTMAS_ANSWER);
    });
    await app.db.meta.put({ key: 'themeAnswer', value: NO_THEME_ANSWER });

    await waitFor(() => {
      expect(result.current).toEqual(NO_THEME_ANSWER);
    });
    expect(first).toBeUndefined();
  });
});

describe('useWeatherAnswer', () => {
  it('is undefined until its first read, null while no answer is kept, and then each whole answer as it is kept', async () => {
    const app = createTestAppData();
    const { result } = renderWithData(app, useWeatherAnswer);
    const first = result.current;
    await waitFor(() => {
      expect(result.current).toBeNull();
    });

    await app.db.meta.put({ key: 'weatherAnswer', value: QUIET_ANSWER });
    await waitFor(() => {
      expect(result.current).toEqual(QUIET_ANSWER);
    });
    await app.db.meta.put({ key: 'weatherAnswer', value: NO_LOCATION_ANSWER });

    await waitFor(() => {
      expect(result.current).toEqual(NO_LOCATION_ANSWER);
    });
    expect(first).toBeUndefined();
  });
});

describe('usePhotos', () => {
  it('is undefined until its first read, null while the device has never had a list, and then what the screens show of each list as it is kept, an empty one too', async () => {
    const app = createTestAppData();
    const { result } = renderWithData(app, usePhotos);
    const first = result.current;
    await waitFor(() => {
      expect(result.current).toBeNull();
    });

    await app.db.meta.put({ key: 'photos', value: [KEPT_PHOTO] });
    await waitFor(() => {
      expect(result.current).toEqual([READ_PHOTO]);
    });
    await app.db.meta.put({ key: 'photos', value: [] });

    await waitFor(() => {
      expect(result.current).toEqual([]);
    });
    expect(first).toBeUndefined();
  });
});

describe('useGroceryActions', () => {
  it("hands back the data layer's own actions", () => {
    const app = createTestAppData();

    const { result } = renderWithData(app, useGroceryActions);

    expect(result.current).toBe(app.actions);
  });
});

describe('useTellOfTrip', () => {
  it("hands back the data layer's own tellOfTrip", () => {
    const app = createTestAppData();

    const { result } = renderWithData(app, useTellOfTrip);

    expect(result.current).toBe(app.tellOfTrip);
  });
});

describe('usePhotoActions', () => {
  it("hands back the data layer's own photo actions", () => {
    const app = createTestAppData();

    const { result } = renderWithData(app, usePhotoActions);

    expect(result.current).toBe(app.photoActions);
  });
});

describe('usePhotoUploads', () => {
  it("hands back how the page's own queue stands, each time that it changes, with the queue's own functions", async () => {
    const app = createTestAppData();
    const { add, tryAgain, forgetEnded } = app.photoUploads;
    const { result } = renderWithData(app, usePhotoUploads);
    const atFirst = result.current;

    act(() => {
      add([testJpg('a.jpg')]);
    });
    const added = result.current;
    await waitFor(() => {
      expect(result.current.uploads[0]?.status).toBe('uploaded');
    });

    const functions = { add, tryAgain, forgetEnded };
    const upload = { number: 1, name: 'a.jpg' };
    expect({ atFirst, added, then: result.current }).toEqual({
      atFirst: { uploads: [], hasStopped: false, ...functions },
      added: {
        uploads: [{ ...upload, status: 'waiting' }],
        hasStopped: false,
        ...functions,
      },
      then: {
        uploads: [{ ...upload, status: 'uploaded' }],
        hasStopped: false,
        ...functions,
      },
    });
  });
});

describe('useWallPhotoLoader', () => {
  it("hands back the data layer's own loader", () => {
    const app = createTestAppData();

    const { result } = renderWithData(app, useWallPhotoLoader);

    expect(result.current).toBe(app.loadWallPhoto);
  });
});

describe('useTryAgain', () => {
  beforeEach(() => {
    fakeTimersForDexie();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('clears the stop and syncs at once, with no timer to wait for', async () => {
    const app = createTestAppData();
    app.server.answerNext('me', NOT_ALLOWED);
    await app.syncOnce();
    const stoppedBefore = app.sync.getStopped();
    const { result } = renderWithData(app, useTryAgain);

    act(() => {
      result.current();
    });
    const stopped = app.sync.getStopped();
    // No fake timer runs, so only a sync that started at once gets here.
    await until(
      async () => (await readMeta(app.db, 'lastSyncedAt')) !== undefined,
    );

    expect({ stoppedBefore, stopped, requests: app.server.requests }).toEqual({
      stoppedBefore: NOT_ALLOWED,
      stopped: undefined,
      requests: [
        { kind: 'me' },
        { kind: 'me' },
        { kind: 'pull', since: 0, catalogSince: 0, storesSince: 0 },
      ],
    });
  });
});

describe('useNow', () => {
  beforeEach(() => {
    fakeTimersForDexie();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("reads the data layer's clock as it mounts", () => {
    const app = createTestAppData();
    app.clock.advance(A_MINUTE_MS);

    const { result } = renderWithData(app, () => useNow(REFRESH_MS));

    expect(result.current).toBe(Date.parse(A_MINUTE_LATER));
  });

  it('reads the clock again once refreshMs has passed, and not a millisecond before', () => {
    const app = createTestAppData();
    const { result } = renderWithData(app, () => useNow(REFRESH_MS));
    app.clock.advance(A_MINUTE_MS);

    act(() => {
      vi.advanceTimersByTime(JUST_BEFORE_THE_REFRESH_MS);
    });
    const before = result.current;
    act(() => {
      vi.advanceTimersByTime(THE_LAST_MS);
    });

    expect({ before, after: result.current }).toEqual({
      before: Date.parse(CLOCK_START),
      after: Date.parse(A_MINUTE_LATER),
    });
  });

  it('reads the clock every refreshMs, not just once', () => {
    const app = createTestAppData();
    const { result } = renderWithData(app, () => useNow(REFRESH_MS));
    app.clock.advance(A_MINUTE_MS);
    act(() => {
      vi.advanceTimersByTime(REFRESH_MS);
    });
    app.clock.advance(A_MINUTE_MS);

    act(() => {
      vi.advanceTimersByTime(REFRESH_MS);
    });

    expect(result.current).toBe(Date.parse(TWO_MINUTES_LATER));
  });

  it('leaves no timer once it unmounts', () => {
    const app = createTestAppData();
    const { unmount } = renderWithData(app, () => useNow(REFRESH_MS));
    const whileMounted = vi.getTimerCount();

    unmount();

    expect({ whileMounted, afterUnmount: vi.getTimerCount() }).toEqual({
      whileMounted: 1,
      afterUnmount: 0,
    });
  });
});

describe('useClockStep', () => {
  beforeEach(() => {
    fakeTimersForDexie();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  /** Renders the hook on a device whose clock is 7 s into a step and runs on with the timers. */
  function renderClockStep() {
    const clock = createRunningClock(Date.parse(SEVEN_SECONDS_IN));
    const app = { ...createTestAppData(), now: clock.now };
    const view = renderWithData(app, () => useClockStep(STEP_MS));
    /** Runs the timers through these waits, one after another, and reads the step after each. */
    const readAfter = (waits: readonly number[]) =>
      waits.map((ms) => {
        act(() => {
          vi.advanceTimersByTime(ms);
        });
        return new Date(view.result.current).toISOString();
      });
    return { ...view, clock, readAfter };
  }

  it("starts at the start of the step that the data layer's clock is in", () => {
    const { result } = renderClockStep();

    expect(result.current).toBe(Date.parse(CLOCK_START));
  });

  it('moves on as each new step begins, and not a millisecond before, three steps in a row', () => {
    const { readAfter } = renderClockStep();

    const steps = readAfter([
      JUST_BEFORE_THE_NEXT_STEP_MS,
      THE_LAST_MS,
      JUST_BEFORE_A_WHOLE_STEP_MS,
      THE_LAST_MS,
      JUST_BEFORE_A_WHOLE_STEP_MS,
      THE_LAST_MS,
    ]);

    expect(steps).toEqual([
      CLOCK_START,
      '2026-11-28T16:10:20.000Z',
      '2026-11-28T16:10:20.000Z',
      '2026-11-28T16:10:40.000Z',
      '2026-11-28T16:10:40.000Z',
      '2026-11-28T16:11:00.000Z',
    ]);
  });

  // 50 s, because after a whole number of steps a wait of one more would end
  // on time by chance.
  it('is back in step at the next one after its page was frozen for 50 s', () => {
    const { clock, readAfter } = renderClockStep();

    clock.advance(50_000);

    // The wait from before goes on for its 13 s, to 16:11:10, and the one
    // after it ends as the next step begins.
    expect(readAfter([13_000, 9_999, THE_LAST_MS])).toEqual([
      '2026-11-28T16:11:00.000Z',
      '2026-11-28T16:11:00.000Z',
      '2026-11-28T16:11:20.000Z',
    ]);
  });

  it('leaves no timer once it unmounts', () => {
    const { unmount } = renderClockStep();
    const whileMounted = vi.getTimerCount();

    unmount();

    expect({ whileMounted, afterUnmount: vi.getTimerCount() }).toEqual({
      whileMounted: 1,
      afterUnmount: 0,
    });
  });
});

describe('a data hook outside an AppDataContext', () => {
  it.each<{ readonly name: string; readonly useHook: () => unknown }>([
    { name: 'useGroceryItems', useHook: useGroceryItems },
    { name: 'useRejectedChanges', useHook: useRejectedChanges },
    { name: 'useSyncStatus', useHook: useSyncStatus },
    { name: 'useDevice', useHook: useDevice },
    { name: 'useGroceryActions', useHook: useGroceryActions },
    { name: 'useTryAgain', useHook: useTryAgain },
    { name: 'useItemName', useHook: () => useItemName(MILK.id) },
    { name: 'useStaples', useHook: useStaples },
    { name: 'useStores', useHook: useStores },
    { name: 'useTrip', useHook: useTrip },
    { name: 'useShoppingSession', useHook: useShoppingSession },
    { name: 'useTellOfTrip', useHook: useTellOfTrip },
    { name: 'useThemeKey', useHook: useThemeKey },
    { name: 'useThemeAnswer', useHook: useThemeAnswer },
    { name: 'usePhotos', useHook: usePhotos },
    { name: 'usePhotoActions', useHook: usePhotoActions },
    { name: 'usePhotoUploads', useHook: usePhotoUploads },
    { name: 'useWallPhotoLoader', useHook: useWallPhotoLoader },
    { name: 'useNow', useHook: () => useNow(REFRESH_MS) },
    { name: 'useClockStep', useHook: () => useClockStep(STEP_MS) },
    { name: 'useWeatherAnswer', useHook: useWeatherAnswer },
  ])('$name throws an error that names the context', ({ useHook }) => {
    expect(() => renderHook(useHook)).toThrow(
      'useAppData needs an AppDataContext above it',
    );
  });
});
