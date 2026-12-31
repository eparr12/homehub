import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import {
  type GroceryIntent,
  groceryIntentSchema,
} from '../../shared/grocery/intents.ts';
import { createFakeServer, type FakeServer } from './fake-server.ts';
import {
  createGroceryActions,
  type GroceryActions,
  type NewItem,
} from './grocery-actions.ts';
import {
  type GroceryDb,
  type MetaKey,
  type MetaRow,
  readMeta,
} from './grocery-db.ts';
import type { LocalItem } from './local-item.ts';
import type { LocalSession } from './local-session.ts';
import type { LocalStaple } from './local-staple.ts';
import type { LocalStore } from './local-store.ts';
import type { Now } from './now.ts';
import { refreshItems } from './replay.ts';
import type { SyncApi } from './sync-api.ts';
import { runSyncCycle } from './sync-cycle.ts';
import type { SyncOutcome } from './sync-manager.ts';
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

// createTestClock's start, a whole second, at which an instant must keep its
// .000 (sync.md, One spelling).
const CLOCK_START = '2026-11-28T16:10:00.000Z';
// How far a test moves the clock between a tap and the sync that sends it,
// so that a time taken from the tap shows.
const A_MINUTE_MS = 60_000;
const A_MINUTE_LATER = '2026-11-28T16:11:00.000Z';
// How far a test moves the clock while a pull runs, off the whole second.
const PAST_THE_SECOND_MS = 537;
const CLOCK_PAST_THE_SECOND = '2026-11-28T16:10:00.537Z';

// What Hono's requestId middleware makes: a UUIDv4.
const REQUEST_ID = '3f2b8c1e-5d4a-4e6f-9b7c-0a1d2e3f4a5b';

const SYNCED: SyncOutcome = { kind: 'synced' };
const RETRY: SyncOutcome = { kind: 'retry' };
const STOPPED_AS_BAD_REQUEST: SyncOutcome = {
  kind: 'stopped',
  why: { kind: 'refused', status: 400, requestId: REQUEST_ID },
};
const STOPPED_AS_NOT_ALLOWED: SyncOutcome = {
  kind: 'stopped',
  why: { kind: 'refused', status: 401, requestId: REQUEST_ID },
};
const STOPPED_AS_UNREADABLE: SyncOutcome = {
  kind: 'stopped',
  why: { kind: 'unreadable' },
};

// What a request can come to besides ok, as sync-api.ts answers.
const NO_ANSWER = { kind: 'no-answer' } as const;
const FAILED = { kind: 'failed' } as const;
const UNREADABLE = { kind: 'unreadable' } as const;
const BAD_REQUEST = {
  kind: 'refused',
  status: 400,
  requestId: REQUEST_ID,
} as const;
const NOT_ALLOWED = {
  kind: 'refused',
  status: 401,
  requestId: REQUEST_ID,
} as const;

const SAM = 'sam';
const WALL = 'wall';
// Made on other devices, so never one that a device's IDs count up to. They
// sort before every testId, Eggs first and Milk after Sam's other items.
const EGGS_ID = '01a222a4-4f0c-7e2a-9c41-b8f05d3e7a26';
const MILK_ID = '01a222a6-1d7e-7b40-8e95-3f6a0c2d9b14';
const SAMS_FIRST_ADDITION = Date.parse('2026-11-27T21:00:00.000Z');
const SECOND_MS = 1000;
const HEX = 16;
const ID_COUNT_DIGITS = 12;

// Sam's changes on the wall, which the server holds before or during a sync.
const ADD_EGGS = {
  intent: 'AddItem',
  mutationId: '01a222a4-5a1b-7c2d-8e3f-4a5b6c7d8e01',
  itemId: EGGS_ID,
  occurredAt: '2026-11-27T21:30:12.045Z',
  device: WALL,
  name: 'Eggs',
  category: 'dairy',
  quantity: 2,
  notes: 'Brown, a dozen',
} as const satisfies GroceryIntent;
const ADD_MILK = {
  intent: 'AddItem',
  mutationId: '01a222a4-5a1b-7c2d-8e3f-4a5b6c7d8e02',
  itemId: MILK_ID,
  occurredAt: '2026-11-27T21:31:40.311Z',
  device: WALL,
  name: 'Milk',
  category: 'dairy',
  quantity: 1,
  notes: 'The big jug',
} as const satisfies GroceryIntent;
const CHECK_OFF_EGGS_ON_THE_WALL = {
  intent: 'MarkPurchased',
  mutationId: '01a222a4-5a1b-7c2d-8e3f-4a5b6c7d8e03',
  itemId: EGGS_ID,
  occurredAt: '2026-11-28T15:58:07.112Z',
  device: WALL,
} as const satisfies GroceryIntent;
const DELETE_EGGS_ON_THE_WALL = {
  intent: 'DeleteItem',
  mutationId: '01a222a4-5a1b-7c2d-8e3f-4a5b6c7d8e04',
  itemId: EGGS_ID,
  occurredAt: '2026-11-28T15:20:41.877Z',
  device: WALL,
} as const satisfies GroceryIntent;
const EDIT_EGGS_NOTES_ON_THE_WALL = {
  intent: 'EditNotes',
  mutationId: '01a222a4-5a1b-7c2d-8e3f-4a5b6c7d8e05',
  itemId: EGGS_ID,
  occurredAt: '2026-11-28T16:14:27.318Z',
  device: WALL,
  notes: 'Any size will do',
} as const satisfies GroceryIntent;
const SET_EGGS_QUANTITY_ON_THE_WALL = {
  intent: 'SetQuantity',
  mutationId: '01a222a4-5a1b-7c2d-8e3f-4a5b6c7d8e06',
  itemId: EGGS_ID,
  occurredAt: '2026-11-28T16:15:02.640Z',
  device: WALL,
  quantity: 6,
} as const satisfies GroceryIntent;

/** Sam's nth addition on the wall, with an item ID and a mutation ID of its own. */
function addedBySam(n: number) {
  const count = n.toString(HEX).padStart(ID_COUNT_DIGITS, '0');
  return {
    intent: 'AddItem',
    mutationId: `01a222a5-2000-7000-8000-${count}`,
    itemId: `01a222a5-1000-7000-8000-${count}`,
    occurredAt: new Date(SAMS_FIRST_ADDITION + n * SECOND_MS).toISOString(),
    device: WALL,
    name: `Apples ${String(n)}`,
    category: 'produce',
    quantity: n,
    notes: '',
  } as const satisfies GroceryIntent;
}

/** The server's row for addedBySam(n). */
function samsRow(n: number): LocalItem {
  const { itemId, name, category, quantity, notes, occurredAt } = addedBySam(n);
  return {
    id: itemId,
    name,
    category,
    quantity,
    notes,
    status: 'needed',
    addedBy: SAM,
    device: WALL,
    addedAt: occurredAt,
    updatedAt: occurredAt,
    purchasedAt: null,
    isDeleted: false,
  };
}

// The server's rows after Sam's changes.
const EGGS: LocalItem = {
  id: EGGS_ID,
  name: 'Eggs',
  category: 'dairy',
  quantity: 2,
  notes: 'Brown, a dozen',
  status: 'needed',
  addedBy: SAM,
  device: WALL,
  addedAt: ADD_EGGS.occurredAt,
  updatedAt: ADD_EGGS.occurredAt,
  purchasedAt: null,
  isDeleted: false,
};
const MILK: LocalItem = {
  ...EGGS,
  id: MILK_ID,
  name: 'Milk',
  quantity: 1,
  notes: 'The big jug',
  addedAt: ADD_MILK.occurredAt,
  updatedAt: ADD_MILK.occurredAt,
};
const EGGS_CHECKED_OFF: LocalItem = {
  ...EGGS,
  status: 'purchased',
  purchasedAt: CHECK_OFF_EGGS_ON_THE_WALL.occurredAt,
  updatedAt: CHECK_OFF_EGGS_ON_THE_WALL.occurredAt,
};
const EGGS_DELETED: LocalItem = {
  ...EGGS,
  isDeleted: true,
  updatedAt: DELETE_EGGS_ON_THE_WALL.occurredAt,
};
const EGGS_WITH_NEW_NOTES: LocalItem = {
  ...EGGS,
  notes: 'Any size will do',
  updatedAt: EDIT_EGGS_NOTES_ON_THE_WALL.occurredAt,
};
const EGGS_SET_TO_6: LocalItem = {
  ...EGGS,
  quantity: 6,
  updatedAt: SET_EGGS_QUANTITY_ON_THE_WALL.occurredAt,
};
// A newer server's row: a category off this version's list and a field it
// has never heard of.
const MILK_FROM_A_NEWER_SERVER: LocalItem = {
  ...MILK,
  category: 'baby',
  fromNewerServer: true,
};

// The server's staples.
const EGGS_STAPLE: LocalStaple = {
  id: '01a1c09e-2b7d-7f16-8a35-c4e90d1b7f62',
  name: 'Eggs',
  category: 'dairy',
  purchaseCount: 12,
  lastPurchasedAt: '2026-11-21T11:20:05.120Z',
  placement: 'ranked',
};
const EGGS_STAPLE_BOUGHT_AGAIN: LocalStaple = {
  ...EGGS_STAPLE,
  purchaseCount: 13,
  lastPurchasedAt: CHECK_OFF_EGGS_ON_THE_WALL.occurredAt,
};
const MILK_STAPLE: LocalStaple = {
  ...EGGS_STAPLE,
  id: '01a1c09e-4c8a-7d21-9b60-7e5f3a2c1d84',
  name: 'Milk',
  purchaseCount: 31,
  placement: 'hidden',
};
// A newer server's staple with no purchase: a placement off this version's
// list and a field it has never heard of.
const WIPES_STAPLE_FROM_A_NEWER_SERVER: LocalStaple = {
  ...EGGS_STAPLE,
  id: '01a1c09e-6e3f-7a58-8c12-d90b4f7e2a35',
  name: 'Wipes',
  category: 'baby',
  purchaseCount: 0,
  lastPurchasedAt: null,
  placement: 'seasonal',
  everyDays: 9,
};

// The server's stores.
const CORNER_MARKET: LocalStore = {
  id: '01a21c03-6f1d-7e85-9b24-c0d7a3e5f816',
  name: 'Corner Market',
  aisleOrder: ['produce', 'bakery', 'frozen'],
  isDeleted: false,
};
const CORNER_MARKET_RENAMED: LocalStore = {
  ...CORNER_MARKET,
  name: 'Corner Shop',
};
const CORNER_MARKET_REMOVED: LocalStore = {
  ...CORNER_MARKET,
  isDeleted: true,
};
const OLD_MARKET_REMOVED: LocalStore = {
  id: '01a21c04-13f7-7a62-b8c5-9e2d4f6071a3',
  name: 'Old Market',
  aisleOrder: [],
  isDeleted: true,
};
// A newer server's store: an aisle off this version's list and a field it has
// never heard of.
const FARM_STAND_FROM_A_NEWER_SERVER: LocalStore = {
  id: '01a21c05-2a9e-7b43-8f60-d5e1c7b2a948',
  name: 'Farm Stand',
  aisleOrder: ['garden', 'produce'],
  isDeleted: false,
  opensAt: '07:00',
};

// Shopping sessions that other phones started, one after the other.
const AT_CORNER_MARKET: LocalSession = {
  id: '01a222e8-4b1c-7d3a-9e52-7c0f6a8b1d24',
  storeId: CORNER_MARKET.id,
  expiresAt: '2026-11-28T18:06:19.204Z',
};
const AT_FARM_STAND: LocalSession = {
  id: '01a222ea-07d5-7b96-8c1f-2e5d9a4f3b70',
  storeId: FARM_STAND_FROM_A_NEWER_SERVER.id,
  expiresAt: '2026-11-28T18:08:13.077Z',
};
const END_AT_CORNER_MARKET = {
  kind: 'endShopping',
  id: AT_CORNER_MARKET.id,
} as const;
const FIRST_PULL = {
  kind: 'pull',
  since: 0,
  catalogSince: 0,
  storesSince: 0,
} as const;

const BREAD: NewItem = {
  name: 'Bread',
  category: 'bakery',
  quantity: 3,
  notes: 'Sourdough',
};
// What addItem(BREAD) queues as a device's first change, at the clock's
// start: its item's ID is the first new ID, and its mutation's the second.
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
// What the screens show for it, and the server holds once it's applied.
const BREAD_ADDED: LocalItem = {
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
// addItem({ ...BREAD, name: 'Rolls' }) as the device's second addition.
const ROLLS_ADDED: LocalItem = { ...BREAD_ADDED, id: testId(3), name: 'Rolls' };

/** A staple of its own for each n. */
function stapleNumbered(n: number): LocalStaple {
  const count = n.toString(HEX).padStart(ID_COUNT_DIGITS, '0');
  return {
    ...EGGS_STAPLE,
    id: `01a1c09f-1000-7000-8000-${count}`,
    name: `Staple ${String(n)}`,
    purchaseCount: n,
  };
}

// A store that this device adds, and an item to buy there, as addStore and
// addItem queue them. The tests put them in the outbox as they are.
const NEW_STORE_ID = '01a222eb-9f38-7c14-a6d0-3b5e8f7c2091';
const ADD_CORNER_MARKET = {
  intent: 'AddStore',
  mutationId: '01a222eb-a001-7e4b-8d2c-6f9a0b1c3d57',
  itemId: NEW_STORE_ID,
  occurredAt: CLOCK_START,
  device: TEST_DEVICE_NAME,
  name: 'Corner Market',
  aisleOrder: ['produce', 'bakery', 'frozen'],
} as const satisfies GroceryIntent;
const ADD_BREAD_FOR_CORNER_MARKET = {
  ...ADD_BREAD,
  storeId: NEW_STORE_ID,
} as const satisfies GroceryIntent;
// A change to the server's store.
const RENAME_CORNER_MARKET = {
  intent: 'RenameStore',
  mutationId: '01a222eb-a002-7b96-9c3f-1d8e5a4b7f60',
  itemId: CORNER_MARKET.id,
  occurredAt: CLOCK_START,
  device: TEST_DEVICE_NAME,
  name: 'Corner Shop',
} as const satisfies GroceryIntent;

/** What a device's change to the eggs carries as its nth new ID, at the clock's start. */
function changeToEggs(n: number) {
  return {
    mutationId: testId(n),
    itemId: EGGS_ID,
    occurredAt: CLOCK_START,
    device: TEST_DEVICE_NAME,
  };
}

const EMPTY_DEVICE = {
  serverItems: [],
  items: [],
  outbox: [],
  rejected: [],
  meta: [],
};

/** A device's database, its clock, its actions and its sync. */
interface TestDevice {
  readonly db: GroceryDb;
  readonly clock: TestClock;
  readonly actions: GroceryActions;
  readonly sync: () => Promise<SyncOutcome>;
}

interface DeviceOptions {
  /** Its database, for a test that opens two tabs on one IndexedDB. */
  readonly db?: GroceryDb;
  /** What its syncs send their requests through, in place of the server's api. */
  readonly api?: SyncApi;
}

/** A device with its short name and device name that has never synced. */
async function createDevice(
  server: FakeServer,
  { db = createTestDb(), api = server.api }: DeviceOptions = {},
): Promise<TestDevice> {
  await setUpDevice(db);
  const clock = createTestClock();
  const actions = createGroceryActions({
    db,
    now: clock.now,
    newId: createTestIds(),
    onQueued: () => undefined,
  });
  return {
    db,
    clock,
    actions,
    sync: () => runSyncCycle({ db, api, now: clock.now }),
  };
}

/** A device whose first sync went through, at the clock's start. */
async function createSyncedDevice(server: FakeServer): Promise<TestDevice> {
  const device = await createDevice(server);
  expect(await device.sync()).toEqual(SYNCED);
  return device;
}

/**
 * A device that has never synced, but for the session that a pull of its once
 * brought, and that its user has ended with We're home since.
 */
async function createDeviceWithAnEnd(server: FakeServer): Promise<TestDevice> {
  server.putSession(AT_CORNER_MARKET);
  const device = await createDevice(server);
  await device.db.meta.put({ key: 'shoppingSession', value: AT_CORNER_MARKET });
  await device.actions.endSession(AT_CORNER_MARKET.id);
  return device;
}

/** What the device has of the shopping sessions. */
async function readSessions(db: GroceryDb) {
  return {
    session: await readMeta(db, 'shoppingSession'),
    ended: await readMeta(db, 'endedSessions'),
  };
}

/** Every table's rows, so a test can compare a device's whole state. */
async function readDevice(db: GroceryDb) {
  return {
    serverItems: await db.serverItems.toArray(),
    items: await db.items.toArray(),
    outbox: await db.outbox.toArray(),
    rejected: await db.rejected.toArray(),
    meta: await db.meta.toArray(),
  };
}

/** Keeps the key of each meta row that's written from now on, however it's written. */
function watchMetaWrites(db: GroceryDb): readonly MetaKey[] {
  const written: MetaKey[] = [];
  db.meta.hook('creating', (key) => {
    written.push(key);
  });
  db.meta.hook('updating', (_changes, key: MetaKey) => {
    written.push(key);
  });
  return written;
}

/** The server's api, with its second push answered as a 5xx. */
function failingSecondPush(server: FakeServer): SyncApi {
  let pushes = 0;
  return {
    ...server.api,
    push: (mutations) => {
      pushes += 1;
      if (pushes === 2) server.answerNext('push', FAILED);
      return server.api.push(mutations);
    },
  };
}

/**
 * Writes the row in plain IndexedDB, as another tab's pull would, without
 * waiting. IndexedDB starts transactions that share a table in the order they
 * were made, so this write waits for one that's open now and goes ahead of any
 * made after it.
 */
function storeMetaWithoutWaiting(db: GroceryDb, row: MetaRow): void {
  db.backendDB()
    .transaction(['meta'], 'readwrite')
    .objectStore('meta')
    .put(row);
}

// The server skips a mutation it can't read with no more than a rejection,
// so a slip in one of these, such as a mutation ID one character too long,
// would fail the tests below for the wrong reason (sync.md, A skipped entry
// is silent). This comes first.
describe('the intents these tests push as other users, or put in the outbox', () => {
  it.each(
    Object.entries({
      ADD_EGGS,
      ADD_MILK,
      CHECK_OFF_EGGS_ON_THE_WALL,
      DELETE_EGGS_ON_THE_WALL,
      EDIT_EGGS_NOTES_ON_THE_WALL,
      SET_EGGS_QUANTITY_ON_THE_WALL,
      ADD_CORNER_MARKET,
      ADD_BREAD_FOR_CORNER_MARKET,
      RENAME_CORNER_MARKET,
      ...Object.fromEntries(
        [1, 2, 3, 4, 5].map((n) => [`addedBySam(${String(n)})`, addedBySam(n)]),
      ),
    }),
  )('include %s, which groceryIntentSchema reads as it is', (_, intent) => {
    expect(groceryIntentSchema.parse(intent)).toEqual(intent);
  });
});

describe('runSyncCycle, a first sync', () => {
  it("learns the short name, pulls from 0, 0 and 0, and keeps cursor 0, the short name and lastSyncedAt at the test clock's time", async () => {
    const server = createFakeServer();
    const db = createTestDb();

    const outcome = await runSyncCycle({
      db,
      api: server.api,
      now: createTestClock().now,
    });

    expect(outcome).toEqual(SYNCED);
    expect(server.requests).toEqual([
      { kind: 'me' },
      { kind: 'pull', since: 0, catalogSince: 0, storesSince: 0 },
    ]);
    expect(await db.meta.toArray()).toEqual([
      { key: 'cursor', value: 0 },
      { key: 'lastSyncedAt', value: CLOCK_START },
      { key: 'shortName', value: TEST_SHORT_NAME },
    ]);
  });

  it('asks who the user is only until it knows', async () => {
    const server = createFakeServer();
    const db = createTestDb();
    const { now } = createTestClock();

    await runSyncCycle({ db, api: server.api, now });
    await runSyncCycle({ db, api: server.api, now });

    expect(server.requests).toEqual([
      { kind: 'me' },
      { kind: 'pull', since: 0, catalogSince: 0, storesSince: 0 },
      { kind: 'pull', since: 0, catalogSince: 0, storesSince: 0 },
    ]);
  });

  it.each([
    { case: 'a 401', problem: NOT_ALLOWED, outcome: STOPPED_AS_NOT_ALLOWED },
    {
      case: 'an unreadable answer',
      problem: UNREADABLE,
      outcome: STOPPED_AS_UNREADABLE,
    },
    { case: 'no answer', problem: NO_ANSWER, outcome: RETRY },
    { case: 'a 5xx', problem: FAILED, outcome: RETRY },
  ])(
    'ends at $case to me with what it means, before anything else is sent, and keeps nothing',
    async ({ problem, outcome }) => {
      const server = createFakeServer();
      server.pushAs(SAM, [ADD_EGGS]);
      server.answerNext('me', problem);
      const db = createTestDb();

      const result = await runSyncCycle({
        db,
        api: server.api,
        now: createTestClock().now,
      });

      expect(result).toEqual(outcome);
      expect(server.requests).toEqual([{ kind: 'me' }]);
      expect(await readDevice(db)).toEqual(EMPTY_DEVICE);
    },
  );
});

describe('runSyncCycle, the push', () => {
  it("sends an added item, and leaves the outbox empty, the server's own row in serverItems and items, and the cursor at the push's version", async () => {
    const server = createFakeServer();
    const device = await createSyncedDevice(server);
    await device.actions.addItem(BREAD);

    const outcome = await device.sync();

    expect(outcome).toEqual(SYNCED);
    expect(server.rows()).toEqual([{ item: BREAD_ADDED, syncVersion: 1 }]);
    expect(await readDevice(device.db)).toEqual({
      serverItems: [BREAD_ADDED],
      items: [BREAD_ADDED],
      outbox: [],
      rejected: [],
      meta: [
        { key: 'cursor', value: 1 },
        { key: 'deviceName', value: TEST_DEVICE_NAME },
        { key: 'lastSyncedAt', value: CLOCK_START },
        { key: 'shortName', value: TEST_SHORT_NAME },
      ],
    });
  });

  it('sends 61 entries as 25, 25 and 11, oldest first, then pulls once', async () => {
    const server = createFakeServer();
    const device = await createDevice(server);
    for (let n = 1; n <= 61; n += 1) {
      await device.actions.addItem({ ...BREAD, name: `Bread ${String(n)}` });
    }
    const sent = (await device.db.outbox.toArray()).map(({ intent }) => intent);

    const outcome = await device.sync();

    expect(outcome).toEqual(SYNCED);
    expect(server.requests).toEqual([
      { kind: 'push', mutations: sent.slice(0, 25) },
      { kind: 'push', mutations: sent.slice(25, 50) },
      { kind: 'push', mutations: sent.slice(50) },
      { kind: 'pull', since: 0, catalogSince: 0, storesSince: 0 },
    ]);
    expect(await device.db.outbox.count()).toBe(0);
  });

  it('keeps every entry in the outbox and the screens as they were while the pull runs', async () => {
    const server = createFakeServer();
    server.pushAs(SAM, [ADD_EGGS]);
    const device = await createSyncedDevice(server);
    await device.actions.markPurchased(EGGS_ID);
    await device.actions.addItem(BREAD);
    const before = {
      outbox: await device.db.outbox.toArray(),
      items: await device.db.items.toArray(),
    };
    let duringPull: unknown;
    server.onNextPullStart(async () => {
      duringPull = {
        outbox: await device.db.outbox.toArray(),
        items: await device.db.items.toArray(),
      };
    });

    await device.sync();

    expect(before.outbox).toHaveLength(2);
    expect(duringPull).toEqual(before);
  });

  it("retries a lost answer with every entry kept, then sends them again, which leaves the change applied once, nothing in rejected and the cursor at the first push's version", async () => {
    const server = createFakeServer();
    const device = await createSyncedDevice(server);
    await device.actions.addItem(BREAD);
    server.loseNextPushAnswer();
    const before = await readDevice(device.db);
    const requestsBefore = server.requests.length;

    const first = await device.sync();
    const afterFirst = await readDevice(device.db);
    const second = await device.sync();

    expect([first, second]).toEqual([RETRY, SYNCED]);
    expect(afterFirst).toEqual(before);
    expect(server.requests.slice(requestsBefore)).toEqual([
      { kind: 'push', mutations: [ADD_BREAD] },
      { kind: 'push', mutations: [ADD_BREAD] },
      { kind: 'pull', since: 0, catalogSince: 0, storesSince: 0 },
    ]);
    expect(server.rows()).toEqual([{ item: BREAD_ADDED, syncVersion: 1 }]);
    expect(await readDevice(device.db)).toEqual({
      serverItems: [BREAD_ADDED],
      items: [BREAD_ADDED],
      outbox: [],
      rejected: [],
      meta: [
        { key: 'cursor', value: 1 },
        { key: 'deviceName', value: TEST_DEVICE_NAME },
        { key: 'lastSyncedAt', value: CLOCK_START },
        { key: 'shortName', value: TEST_SHORT_NAME },
      ],
    });
  });

  it.each([
    { case: 'no answer', problem: NO_ANSWER, outcome: RETRY },
    { case: 'a 400', problem: BAD_REQUEST, outcome: STOPPED_AS_BAD_REQUEST },
    {
      case: 'an unreadable answer',
      problem: UNREADABLE,
      outcome: STOPPED_AS_UNREADABLE,
    },
  ])(
    'ends at $case to the push with what it means, and keeps the outbox, pulls nothing and leaves lastSyncedAt unset',
    async ({ problem, outcome }) => {
      const server = createFakeServer();
      server.pushAs(SAM, [ADD_EGGS]);
      const device = await createDevice(server);
      await device.actions.addItem(BREAD);
      server.answerNext('push', problem);
      const before = await readDevice(device.db);

      const result = await device.sync();

      expect(result).toEqual(outcome);
      expect(server.requests).toEqual([
        { kind: 'push', mutations: [ADD_BREAD] },
      ]);
      expect(await readDevice(device.db)).toEqual(before);
    },
  );

  it("still pulls after a 5xx to the push: another user's item arrives, the entry stays, it's a retry and lastSyncedAt stays unset", async () => {
    const server = createFakeServer();
    server.pushAs(SAM, [ADD_EGGS]);
    const device = await createDevice(server);
    await device.actions.addItem(BREAD);
    server.answerNext('push', FAILED);

    const outcome = await device.sync();

    expect(outcome).toEqual(RETRY);
    expect(server.requests).toEqual([
      { kind: 'push', mutations: [ADD_BREAD] },
      { kind: 'pull', since: 0, catalogSince: 0, storesSince: 0 },
    ]);
    expect(await readDevice(device.db)).toEqual({
      serverItems: [EGGS],
      items: [EGGS, BREAD_ADDED],
      outbox: [{ seq: 1, intent: ADD_BREAD }],
      rejected: [],
      meta: [
        { key: 'cursor', value: 1 },
        { key: 'deviceName', value: TEST_DEVICE_NAME },
        { key: 'shortName', value: TEST_SHORT_NAME },
      ],
    });
  });

  it('settles the first 25 of 30 entries after a 5xx to the second batch, and still shows the other 5 on top', async () => {
    const server = createFakeServer();
    const device = await createDevice(server, {
      api: failingSecondPush(server),
    });
    for (let n = 1; n <= 25; n += 1) {
      await device.actions.addItem({ ...BREAD, name: `Bread ${String(n)}` });
    }
    const added = await device.db.items.toArray();
    for (const { id } of added.slice(0, 5)) {
      await device.actions.setQuantity(id, 7);
    }
    const unsent = (await device.db.outbox.toArray()).slice(25);

    const outcome = await device.sync();

    expect(outcome).toEqual(RETRY);
    expect(unsent).toHaveLength(5);
    expect(await device.db.outbox.toArray()).toEqual(unsent);
    expect(await device.db.serverItems.toArray()).toEqual(added);
    expect(await device.db.items.toArray()).toEqual([
      ...added.slice(0, 5).map((item) => ({ ...item, quantity: 7 })),
      ...added.slice(5),
    ]);
    expect(await readMeta(device.db, 'lastSyncedAt')).toBeUndefined();
  });

  it.each([
    { case: 'fewer results than entries', count: 1 },
    { case: 'more results than entries', count: 3 },
  ])(
    'stops as unreadable with $case, with no pull and the outbox whole',
    async ({ count }) => {
      const server = createFakeServer();
      const device = await createDevice(server);
      await device.actions.addItem(BREAD);
      await device.actions.addItem({ ...BREAD, name: 'Rolls' });
      server.answerNext('push', {
        kind: 'ok',
        body: {
          results: Array.from({ length: count }, () => ({
            status: 'applied' as const,
          })),
        },
      });
      const before = await readDevice(device.db);

      const outcome = await device.sync();

      expect(outcome).toEqual(STOPPED_AS_UNREADABLE);
      expect(server.requests.map(({ kind }) => kind)).toEqual(['push']);
      expect(await readDevice(device.db)).toEqual(before);
    },
  );
});

describe('runSyncCycle, a rejected change', () => {
  // A change settled first, so that the refused entry's seq is neither 1 nor
  // its place in the batch.
  it("moves a refused check-off from the outbox to rejected with its own seq and the sync's time, not the tap's, and its guess leaves the screens", async () => {
    const server = createFakeServer();
    server.pushAs(SAM, [ADD_EGGS]);
    const device = await createSyncedDevice(server);
    await device.actions.addItem(BREAD);
    await device.sync();
    await device.actions.setQuantity(testId(1), 4);
    await device.actions.markPurchased(EGGS_ID);
    server.pushAs(SAM, [DELETE_EGGS_ON_THE_WALL]);
    device.clock.advance(A_MINUTE_MS);

    const outcome = await device.sync();

    expect(outcome).toEqual(SYNCED);
    expect(await device.db.outbox.toArray()).toEqual([]);
    expect(await device.db.rejected.toArray()).toEqual([
      {
        seq: 3,
        intent: { intent: 'MarkPurchased', ...changeToEggs(4) },
        reason: 'item-deleted',
        rejectedAt: A_MINUTE_LATER,
      },
    ]);
    expect(await device.db.items.toArray()).toEqual([
      { ...BREAD_ADDED, quantity: 4 },
    ]);
  });

  it("takes a refused AddItem's row off the screens, beside one that was applied", async () => {
    const server = createFakeServer();
    const device = await createSyncedDevice(server);
    await device.actions.addItem(BREAD);
    await device.actions.addItem({ ...BREAD, name: 'Rolls' });
    server.refuse(ADD_BREAD.mutationId, 'item-exists');

    const outcome = await device.sync();

    expect(outcome).toEqual(SYNCED);
    expect(await readDevice(device.db)).toEqual({
      serverItems: [ROLLS_ADDED],
      items: [ROLLS_ADDED],
      outbox: [],
      rejected: [
        {
          seq: 1,
          intent: ADD_BREAD,
          reason: 'item-exists',
          rejectedAt: CLOCK_START,
        },
      ],
      meta: [
        { key: 'cursor', value: 1 },
        { key: 'deviceName', value: TEST_DEVICE_NAME },
        { key: 'lastSyncedAt', value: CLOCK_START },
        { key: 'shortName', value: TEST_SHORT_NAME },
      ],
    });
  });

  it("keeps a reason this version doesn't know as text", async () => {
    const server = createFakeServer();
    const device = await createSyncedDevice(server);
    await device.actions.addItem(BREAD);
    server.refuse(ADD_BREAD.mutationId, 'item-on-hold');

    await device.sync();

    expect(await device.db.rejected.toArray()).toEqual([
      {
        seq: 1,
        intent: ADD_BREAD,
        reason: 'item-on-hold',
        rejectedAt: CLOCK_START,
      },
    ]);
  });

  it('keeps a rejection whose first answer was lost in rejected once', async () => {
    const server = createFakeServer();
    server.pushAs(SAM, [ADD_EGGS]);
    const device = await createSyncedDevice(server);
    await device.actions.markPurchased(EGGS_ID);
    server.pushAs(SAM, [DELETE_EGGS_ON_THE_WALL]);
    server.loseNextPushAnswer();
    await device.sync();
    device.clock.advance(A_MINUTE_MS);

    const outcome = await device.sync();

    expect(outcome).toEqual(SYNCED);
    expect(await device.db.outbox.toArray()).toEqual([]);
    expect(await device.db.rejected.toArray()).toEqual([
      {
        seq: 1,
        intent: { intent: 'MarkPurchased', ...changeToEggs(1) },
        reason: 'item-deleted',
        rejectedAt: A_MINUTE_LATER,
      },
    ]);
  });

  // Both tabs push the check-off, and the server refuses it to both
  // (SYNC-4). The other tab syncs as this tab's pull starts and settles the
  // entry, and its rejection is dismissed before this tab settles.
  it('settles only the entries still in the outbox, so a rejection that another tab settled and that was dismissed stays dismissed', async () => {
    const server = createFakeServer();
    server.pushAs(SAM, [ADD_EGGS]);
    const factory = new IDBFactory();
    const device = await createDevice(server, { db: createTestDb(factory) });
    const otherTab = await createDevice(server, {
      db: createTestDb(factory),
    });
    await device.sync();
    await device.actions.markPurchased(EGGS_ID);
    server.pushAs(SAM, [DELETE_EGGS_ON_THE_WALL]);
    server.onNextPullStart(async () => {
      await otherTab.sync();
      await otherTab.actions.dismissRejected(1);
    });

    const outcome = await device.sync();

    expect(outcome).toEqual(SYNCED);
    expect(await device.db.rejected.toArray()).toEqual([]);
    expect(await device.db.outbox.toArray()).toEqual([]);
  });

  // A clock that moves on at each reading shows a second one, and the time
  // it moves during the pull shows a reading taken before it.
  it('gives each rejection and lastSyncedAt one reading of the clock, taken as it settles', async () => {
    const server = createFakeServer();
    const device = await createSyncedDevice(server);
    await device.actions.addItem(BREAD);
    await device.actions.addItem({ ...BREAD, name: 'Rolls' });
    server.refuse(ADD_BREAD.mutationId, 'item-exists');
    server.refuse(testId(4), 'item-exists');
    const syncClock = createTestClock();
    const readings: number[] = [];
    const now: Now = () => {
      const time = syncClock.now();
      readings.push(time);
      syncClock.advance(1);
      return time;
    };
    server.onNextPullStart(() => {
      syncClock.advance(PAST_THE_SECOND_MS);
    });

    await runSyncCycle({ db: device.db, api: server.api, now });

    expect(readings).toHaveLength(1);
    expect(
      (await device.db.rejected.toArray()).map(({ rejectedAt }) => rejectedAt),
    ).toEqual([CLOCK_PAST_THE_SECOND, CLOCK_PAST_THE_SECOND]);
    expect(await readMeta(device.db, 'lastSyncedAt')).toBe(
      CLOCK_PAST_THE_SECOND,
    );
  });
});

describe('runSyncCycle, the pull', () => {
  it('replays unsent changes on top of the rows it brings', async () => {
    const server = createFakeServer();
    server.pushAs(SAM, [ADD_EGGS]);
    const device = await createSyncedDevice(server);
    await device.actions.setQuantity(EGGS_ID, 5);
    server.pushAs(SAM, [EDIT_EGGS_NOTES_ON_THE_WALL]);
    server.answerNext('push', FAILED);

    await device.sync();

    expect(await device.db.serverItems.toArray()).toEqual([
      EGGS_WITH_NEW_NOTES,
    ]);
    expect(await device.db.items.toArray()).toEqual([
      { ...EGGS_WITH_NEW_NOTES, quantity: 5, updatedAt: CLOCK_START },
    ]);
    expect(await device.db.outbox.toArray()).toEqual([
      {
        seq: 1,
        intent: { intent: 'SetQuantity', ...changeToEggs(1), quantity: 5 },
      },
    ]);
  });

  // The prototype's first case: the server applied the quantity while its
  // answer was lost, then someone else changed it.
  it("shows the server's row in place of the replayed guess once a duplicate leaves the outbox", async () => {
    const server = createFakeServer();
    server.pushAs(SAM, [ADD_EGGS]);
    const device = await createSyncedDevice(server);
    await device.actions.setQuantity(EGGS_ID, 4);
    server.loseNextPushAnswer();
    await device.sync();
    server.pushAs(SAM, [SET_EGGS_QUANTITY_ON_THE_WALL]);

    const outcome = await device.sync();

    expect(outcome).toEqual(SYNCED);
    expect(await device.db.outbox.toArray()).toEqual([]);
    expect(await device.db.serverItems.toArray()).toEqual([EGGS_SET_TO_6]);
    expect(await device.db.items.toArray()).toEqual([EGGS_SET_TO_6]);
  });

  // Its twin, answered applied: someone else changes the quantity once the
  // push has gone through and before the pull.
  it("shows the server's row in place of the replayed guess once an applied entry leaves the outbox", async () => {
    const server = createFakeServer();
    server.pushAs(SAM, [ADD_EGGS]);
    const device = await createSyncedDevice(server);
    await device.actions.setQuantity(EGGS_ID, 4);
    server.onNextPullStart(() => {
      server.pushAs(SAM, [SET_EGGS_QUANTITY_ON_THE_WALL]);
    });

    const outcome = await device.sync();

    expect(outcome).toEqual(SYNCED);
    expect(await device.db.outbox.toArray()).toEqual([]);
    expect(await device.db.serverItems.toArray()).toEqual([EGGS_SET_TO_6]);
    expect(await device.db.items.toArray()).toEqual([EGGS_SET_TO_6]);
  });

  it('keeps a deleted row as a tombstone, off the screens', async () => {
    const server = createFakeServer();
    server.pushAs(SAM, [ADD_EGGS, ADD_MILK]);
    const device = await createSyncedDevice(server);
    server.pushAs(SAM, [DELETE_EGGS_ON_THE_WALL]);

    await device.sync();

    expect(await device.db.serverItems.toArray()).toEqual([EGGS_DELETED, MILK]);
    expect(await device.db.items.toArray()).toEqual([MILK]);
  });

  it("stores a newer server's row whole", async () => {
    const server = createFakeServer();
    server.putRow(MILK_FROM_A_NEWER_SERVER);
    const device = await createDevice(server);

    await device.sync();

    expect(await device.db.serverItems.toArray()).toEqual([
      MILK_FROM_A_NEWER_SERVER,
    ]);
    expect(await device.db.items.toArray()).toEqual([MILK_FROM_A_NEWER_SERVER]);
  });

  it('pulls five rows at a page size of 2 in three pulls, each asked from the stored cursor, which holds exactly the rows before it', async () => {
    const server = createFakeServer({ pageSize: 2 });
    for (const n of [1, 2, 3, 4, 5]) server.pushAs(SAM, [addedBySam(n)]);
    const device = await createDevice(server);
    const atEachPull: { cursor: number | undefined; ids: string[] }[] = [];
    const watchNextPull = () => {
      server.onNextPullStart(async () => {
        const rows = await device.db.serverItems.toArray();
        atEachPull.push({
          cursor: await readMeta(device.db, 'cursor'),
          ids: rows.map(({ id }) => id),
        });
        watchNextPull();
      });
    };
    watchNextPull();
    const ids = [1, 2, 3, 4, 5].map((n) => samsRow(n).id);

    const outcome = await device.sync();

    expect(outcome).toEqual(SYNCED);
    expect(server.requests).toEqual([
      { kind: 'pull', since: 0, catalogSince: 0, storesSince: 0 },
      { kind: 'pull', since: 2, catalogSince: 0, storesSince: 0 },
      { kind: 'pull', since: 4, catalogSince: 0, storesSince: 0 },
    ]);
    expect(atEachPull).toEqual([
      { cursor: undefined, ids: [] },
      { cursor: 2, ids: ids.slice(0, 2) },
      { cursor: 4, ids: ids.slice(0, 4) },
    ]);
    expect(await device.db.serverItems.toArray()).toEqual(
      [1, 2, 3, 4, 5].map((n) => samsRow(n)),
    );
    expect(await readMeta(device.db, 'cursor')).toBe(5);
  });

  // Settled with every page instead of the last, the pushed entry would
  // leave the outbox here, before the pull that holds its row.
  it.each([
    { case: 'no answer', problem: NO_ANSWER, outcome: RETRY },
    { case: 'a 5xx', problem: FAILED, outcome: RETRY },
    { case: 'a 400', problem: BAD_REQUEST, outcome: STOPPED_AS_BAD_REQUEST },
    {
      case: 'an unreadable answer',
      problem: UNREADABLE,
      outcome: STOPPED_AS_UNREADABLE,
    },
  ])(
    'keeps the first page with its cursor and every pushed entry after $case to a second page, and the next sync finishes',
    async ({ problem, outcome }) => {
      const server = createFakeServer({ pageSize: 2 });
      for (const n of [1, 2, 3]) server.pushAs(SAM, [addedBySam(n)]);
      const device = await createDevice(server);
      await device.actions.addItem(BREAD);
      server.onNextPageRead(() => {
        server.answerNext('pull', problem);
      });

      const first = await device.sync();
      const afterFirst = await readDevice(device.db);
      const second = await device.sync();

      expect([first, second]).toEqual([outcome, SYNCED]);
      expect(afterFirst).toEqual({
        serverItems: [samsRow(1), samsRow(2)],
        items: [samsRow(1), samsRow(2), BREAD_ADDED],
        outbox: [{ seq: 1, intent: ADD_BREAD }],
        rejected: [],
        meta: [
          { key: 'cursor', value: 2 },
          { key: 'deviceName', value: TEST_DEVICE_NAME },
          { key: 'shortName', value: TEST_SHORT_NAME },
        ],
      });
      const allRows = [samsRow(1), samsRow(2), samsRow(3), BREAD_ADDED];
      expect(await readDevice(device.db)).toEqual({
        serverItems: allRows,
        items: allRows,
        outbox: [],
        rejected: [],
        meta: [
          { key: 'cursor', value: 4 },
          { key: 'deviceName', value: TEST_DEVICE_NAME },
          { key: 'lastSyncedAt', value: CLOCK_START },
          { key: 'shortName', value: TEST_SHORT_NAME },
        ],
      });
    },
  );

  it('stops at a 400 to the pull even when the push before it only got a 5xx', async () => {
    const server = createFakeServer();
    const device = await createDevice(server);
    await device.actions.addItem(BREAD);
    server.answerNext('push', FAILED);
    server.answerNext('pull', BAD_REQUEST);

    const outcome = await device.sync();

    expect(outcome).toEqual(STOPPED_AS_BAD_REQUEST);
  });

  it("stops at a row this version can't use, and stores nothing of its page", async () => {
    const server = createFakeServer();
    server.pushAs(SAM, [ADD_EGGS]);
    // A third status, which no version of the app reads: the cast stands in
    // for a newer server's row.
    server.putRow({ ...MILK, status: 'bought' } as unknown as LocalItem);
    const device = await createDevice(server);
    const before = await readDevice(device.db);

    const outcome = await device.sync();

    expect(outcome).toEqual(STOPPED_AS_UNREADABLE);
    expect(await readDevice(device.db)).toEqual(before);
  });

  // A hook that refuses a server row would fail its whole bulkPut before any
  // row is written, so it couldn't show the transaction: the screens' rows
  // are written after the page's rows and its cursor.
  it("stores nothing of a page whose rows can't all be written, its cursor included", async () => {
    const server = createFakeServer();
    server.pushAs(SAM, [ADD_EGGS, ADD_MILK]);
    const device = await createDevice(server);
    const before = await readDevice(device.db);
    device.db.items.hook('creating', (id) => {
      if (id === MILK_ID) throw new Error('The disk is full');
    });

    const synced = device.sync();

    await expect(synced).rejects.toThrow('The disk is full');
    expect(await readDevice(device.db)).toEqual(before);
  });

  // The other tab syncs once the server has read this tab's page and before
  // this tab stores it, as a slower tab's page would travel.
  it('drops a page when another tab has stored a newer one meanwhile, and goes on from the cursor that tab stored', async () => {
    const server = createFakeServer();
    server.pushAs(SAM, [ADD_EGGS]);
    server.pushAs(SAM, [ADD_MILK]);
    const factory = new IDBFactory();
    const device = await createDevice(server, { db: createTestDb(factory) });
    const otherTab = await createDevice(server, {
      db: createTestDb(factory),
    });
    server.onNextPageRead(async () => {
      server.pushAs(SAM, [CHECK_OFF_EGGS_ON_THE_WALL]);
      await otherTab.sync();
    });

    const outcome = await device.sync();

    expect(outcome).toEqual(SYNCED);
    expect(server.requests).toEqual([
      { kind: 'pull', since: 0, catalogSince: 0, storesSince: 0 },
      { kind: 'pull', since: 0, catalogSince: 0, storesSince: 0 },
      { kind: 'pull', since: 3, catalogSince: 0, storesSince: 0 },
    ]);
    expect(await device.db.serverItems.toArray()).toEqual([
      EGGS_CHECKED_OFF,
      MILK,
    ]);
    expect(await device.db.items.toArray()).toEqual([EGGS_CHECKED_OFF, MILK]);
    expect(await readMeta(device.db, 'cursor')).toBe(3);
  });

  // Another tab's cursor, written once this tab has read its own for the
  // check: made inside the page's transaction, that read holds the write back
  // until the page is stored, and made before it, the read lets the write go
  // first, under the page (sync.md, A transaction shows only when a write
  // fails or lands between two reads).
  it.each<{ whose: string; stored: MetaRow }>([
    { whose: "the items'", stored: { key: 'cursor', value: 7 } },
    {
      whose: "the staples'",
      stored: {
        key: 'catalog',
        value: { cursor: 7, staples: [MILK_STAPLE] },
      },
    },
    {
      whose: "the stores'",
      stored: {
        key: 'stores',
        value: { cursor: 7, stores: [OLD_MARKET_REMOVED] },
      },
    },
  ])(
    "checks $whose cursor in the page's own transaction, so another tab's write after the check lands after the page",
    async ({ stored }) => {
      const server = createFakeServer();
      server.putStaple(EGGS_STAPLE);
      server.putStore(CORNER_MARKET);
      server.pushAs(SAM, [ADD_EGGS]);
      const device = await createDevice(server);
      const readRow = device.db.meta.get.bind(device.db.meta);
      let reads = 0;
      vi.spyOn(device.db.meta, 'get').mockImplementation(
        // get has overloads, and a mock's function is typed by the last, which
        // takes no plain key, so this one is cast.
        ((key: MetaKey) =>
          readRow(key).then((row) => {
            if (key === stored.key) reads += 1;
            // The first read is where the pull starts, and the second the
            // page's check.
            if (key === stored.key && reads === 2) {
              storeMetaWithoutWaiting(device.db, stored);
            }
            return row;
          })) as typeof device.db.meta.get,
      );

      const outcome = await device.sync();

      expect(outcome).toEqual(SYNCED);
      expect(await device.db.serverItems.toArray()).toEqual([EGGS]);
      expect(await readMeta(device.db, stored.key)).toEqual(stored.value);
    },
  );

  it('keeps a change made during the pull in the outbox, on top of the rows it brings', async () => {
    const server = createFakeServer();
    server.pushAs(SAM, [ADD_EGGS]);
    const device = await createSyncedDevice(server);
    server.pushAs(SAM, [EDIT_EGGS_NOTES_ON_THE_WALL]);
    server.onNextPullStart(async () => {
      await device.actions.setQuantity(EGGS_ID, 5);
    });

    const outcome = await device.sync();

    expect(outcome).toEqual(SYNCED);
    expect(await device.db.outbox.toArray()).toEqual([
      {
        seq: 1,
        intent: { intent: 'SetQuantity', ...changeToEggs(1), quantity: 5 },
      },
    ]);
    expect(await device.db.serverItems.toArray()).toEqual([
      EGGS_WITH_NEW_NOTES,
    ]);
    expect(await device.db.items.toArray()).toEqual([
      { ...EGGS_WITH_NEW_NOTES, quantity: 5, updatedAt: CLOCK_START },
    ]);
  });
});

describe('runSyncCycle, the staples', () => {
  it("keeps a first sync's staples whole, a newer server's too, at a cursor of their own", async () => {
    const server = createFakeServer();
    server.putStaple(EGGS_STAPLE);
    server.putStaple(WIPES_STAPLE_FROM_A_NEWER_SERVER);
    server.pushAs(SAM, [ADD_EGGS]);
    const device = await createDevice(server);

    const outcome = await device.sync();

    expect(outcome).toEqual(SYNCED);
    expect(await readDevice(device.db)).toEqual({
      serverItems: [EGGS],
      items: [EGGS],
      outbox: [],
      rejected: [],
      meta: [
        {
          key: 'catalog',
          value: {
            cursor: 2,
            staples: [EGGS_STAPLE, WIPES_STAPLE_FROM_A_NEWER_SERVER],
          },
        },
        { key: 'cursor', value: 3 },
        { key: 'deviceName', value: TEST_DEVICE_NAME },
        { key: 'lastSyncedAt', value: CLOCK_START },
        { key: 'shortName', value: TEST_SHORT_NAME },
      ],
    });
  });

  // The staples, then the stores and then the session are written after the
  // page's rows and before the screens', so a refusal of their own shows any
  // written later on its own, and one of the screens' rows shows them written
  // sooner.
  it.each([
    {
      what: 'its staples',
      refuse: (db: GroceryDb) => {
        db.meta.hook('creating', (key) => {
          if (key === 'catalog') throw new Error('The disk is full');
        });
      },
    },
    {
      what: 'its stores',
      refuse: (db: GroceryDb) => {
        db.meta.hook('creating', (key) => {
          if (key === 'stores') throw new Error('The disk is full');
        });
      },
    },
    {
      what: 'its session',
      refuse: (db: GroceryDb) => {
        db.meta.hook('creating', (key) => {
          if (key === 'shoppingSession') throw new Error('The disk is full');
        });
      },
    },
    {
      what: "the screens' rows",
      refuse: (db: GroceryDb) => {
        db.items.hook('creating', () => {
          throw new Error('The disk is full');
        });
      },
    },
  ])(
    "stores nothing of a page, its rows, its staples, its stores and its session alike, when $what can't be written",
    async ({ refuse }) => {
      const server = createFakeServer();
      server.putStaple(EGGS_STAPLE);
      server.putStore(CORNER_MARKET);
      server.putSession(AT_CORNER_MARKET);
      server.pushAs(SAM, [ADD_EGGS]);
      const device = await createDevice(server);
      const before = await readDevice(device.db);
      refuse(device.db);

      const synced = device.sync();

      await expect(synced).rejects.toThrow('The disk is full');
      expect(await readDevice(device.db)).toEqual(before);
    },
  );

  it("puts a later staple in its earlier one's place, and keeps the others", async () => {
    const server = createFakeServer();
    server.putStaple(EGGS_STAPLE);
    server.putStaple(MILK_STAPLE);
    const device = await createSyncedDevice(server);
    server.putStaple(EGGS_STAPLE_BOUGHT_AGAIN);

    await device.sync();

    expect(await readMeta(device.db, 'catalog')).toEqual({
      cursor: 3,
      staples: [EGGS_STAPLE_BOUGHT_AGAIN, MILK_STAPLE],
    });
  });

  // The items are through after the second page, so the third brings none,
  // and more staples are still waiting after it.
  it('pulls pages until the items and the staples are both through, each from its own cursor', async () => {
    const server = createFakeServer({ pageSize: 2 });
    for (const n of [1, 2, 3]) server.pushAs(SAM, [addedBySam(n)]);
    const staples = [1, 2, 3, 4, 5, 6, 7].map((n) => stapleNumbered(n));
    for (const staple of staples) server.putStaple(staple);
    const device = await createDevice(server);

    const outcome = await device.sync();

    expect(outcome).toEqual(SYNCED);
    expect(server.requests).toEqual([
      { kind: 'pull', since: 0, catalogSince: 0, storesSince: 0 },
      { kind: 'pull', since: 2, catalogSince: 5, storesSince: 0 },
      { kind: 'pull', since: 3, catalogSince: 7, storesSince: 0 },
      { kind: 'pull', since: 3, catalogSince: 9, storesSince: 0 },
    ]);
    expect(await device.db.serverItems.count()).toBe(3);
    expect(await readMeta(device.db, 'catalog')).toEqual({
      cursor: 10,
      staples,
    });
  });

  // A live query runs again for every write to the row it reads, and this row
  // is the whole catalog.
  it("doesn't write the catalog for a pull that brings no staple", async () => {
    const server = createFakeServer();
    server.putStaple(EGGS_STAPLE);
    const device = await createSyncedDevice(server);
    server.pushAs(SAM, [ADD_EGGS]);
    device.clock.advance(A_MINUTE_MS);
    const written = watchMetaWrites(device.db);

    await device.sync();

    expect(written).toEqual(['cursor', 'lastSyncedAt']);
  });

  // As a server from before the staples answers, which a rollback brings
  // back. The items' cursor goes on past the staple's change.
  it('keeps its staples and their cursor through an answer with no catalog, so that the next one brings what changed meanwhile', async () => {
    const server = createFakeServer();
    server.putStaple(EGGS_STAPLE);
    const device = await createSyncedDevice(server);
    server.putStaple(EGGS_STAPLE_BOUGHT_AGAIN);
    server.pushAs(SAM, [ADD_MILK]);
    server.answerNext('pull', {
      kind: 'ok',
      body: { items: [MILK], cursor: 3, hasMore: false },
    });
    await device.sync();
    const meanwhile = await readMeta(device.db, 'catalog');

    await device.sync();

    expect({
      meanwhile,
      asked: server.requests.at(-1),
      then: await readMeta(device.db, 'catalog'),
    }).toEqual({
      meanwhile: { cursor: 1, staples: [EGGS_STAPLE] },
      asked: { kind: 'pull', since: 3, catalogSince: 1, storesSince: 0 },
      then: { cursor: 2, staples: [EGGS_STAPLE_BOUGHT_AGAIN] },
    });
  });

  // As the items' test of another tab, with no item to move the items' cursor.
  it("drops a page when another tab has moved the staples' cursor alone meanwhile", async () => {
    const server = createFakeServer();
    server.putStaple(EGGS_STAPLE);
    const factory = new IDBFactory();
    const device = await createDevice(server, { db: createTestDb(factory) });
    const otherTab = await createDevice(server, {
      db: createTestDb(factory),
    });
    server.onNextPageRead(async () => {
      server.putStaple(EGGS_STAPLE_BOUGHT_AGAIN);
      await otherTab.sync();
    });

    const outcome = await device.sync();

    expect(outcome).toEqual(SYNCED);
    expect(server.requests).toEqual([
      { kind: 'pull', since: 0, catalogSince: 0, storesSince: 0 },
      { kind: 'pull', since: 0, catalogSince: 0, storesSince: 0 },
      { kind: 'pull', since: 0, catalogSince: 2, storesSince: 0 },
    ]);
    expect(await readMeta(device.db, 'catalog')).toEqual({
      cursor: 2,
      staples: [EGGS_STAPLE_BOUGHT_AGAIN],
    });
  });

  it('sends a pin, whose staple comes back pinned as the pin leaves the outbox', async () => {
    const server = createFakeServer();
    server.putStaple(EGGS_STAPLE);
    const device = await createSyncedDevice(server);
    await device.actions.pinStaple(EGGS_STAPLE.id);

    const outcome = await device.sync();

    expect(outcome).toEqual(SYNCED);
    expect(server.requests.slice(-2)).toEqual([
      {
        kind: 'push',
        mutations: [
          {
            intent: 'PinStaple',
            mutationId: testId(1),
            itemId: EGGS_STAPLE.id,
            occurredAt: CLOCK_START,
            device: TEST_DEVICE_NAME,
          },
        ],
      },
      { kind: 'pull', since: 0, catalogSince: 1, storesSince: 0 },
    ]);
    expect(await readDevice(device.db)).toEqual({
      ...EMPTY_DEVICE,
      meta: [
        {
          key: 'catalog',
          value: {
            cursor: 2,
            staples: [{ ...EGGS_STAPLE, placement: 'pinned' }],
          },
        },
        { key: 'cursor', value: 0 },
        { key: 'deviceName', value: TEST_DEVICE_NAME },
        { key: 'lastSyncedAt', value: CLOCK_START },
        { key: 'shortName', value: TEST_SHORT_NAME },
      ],
    });
  });

  // As only a newer server would refuse a pin whose staple it has. The page
  // that brings the staple comes while the pin is still in the outbox.
  it("keeps the server's own staple once a pin is refused, never the pin's guess, and the pin among the rejected changes", async () => {
    const server = createFakeServer();
    server.putStaple(EGGS_STAPLE);
    const device = await createSyncedDevice(server);
    await device.actions.pinStaple(EGGS_STAPLE.id);
    server.refuse(testId(1), 'staple-locked');
    server.putStaple(EGGS_STAPLE_BOUGHT_AGAIN);

    const outcome = await device.sync();

    expect(outcome).toEqual(SYNCED);
    expect({
      catalog: await readMeta(device.db, 'catalog'),
      outbox: await device.db.outbox.toArray(),
      rejected: await device.db.rejected.toArray(),
    }).toEqual({
      catalog: { cursor: 2, staples: [EGGS_STAPLE_BOUGHT_AGAIN] },
      outbox: [],
      rejected: [
        {
          seq: 1,
          intent: {
            intent: 'PinStaple',
            mutationId: testId(1),
            itemId: EGGS_STAPLE.id,
            occurredAt: CLOCK_START,
            device: TEST_DEVICE_NAME,
          },
          reason: 'staple-locked',
          rejectedAt: CLOCK_START,
        },
      ],
    });
  });
});

describe('runSyncCycle, the stores', () => {
  it("keeps a first sync's stores whole, a removed one and a newer server's too, at a cursor of their own", async () => {
    const server = createFakeServer();
    server.putStore(CORNER_MARKET);
    server.putStore(OLD_MARKET_REMOVED);
    server.putStore(FARM_STAND_FROM_A_NEWER_SERVER);
    server.pushAs(SAM, [ADD_EGGS]);
    const device = await createDevice(server);

    const outcome = await device.sync();

    expect(outcome).toEqual(SYNCED);
    expect(await readDevice(device.db)).toEqual({
      serverItems: [EGGS],
      items: [EGGS],
      outbox: [],
      rejected: [],
      meta: [
        { key: 'cursor', value: 4 },
        { key: 'deviceName', value: TEST_DEVICE_NAME },
        { key: 'lastSyncedAt', value: CLOCK_START },
        { key: 'shortName', value: TEST_SHORT_NAME },
        {
          key: 'stores',
          value: {
            cursor: 3,
            stores: [
              CORNER_MARKET,
              OLD_MARKET_REMOVED,
              FARM_STAND_FROM_A_NEWER_SERVER,
            ],
          },
        },
      ],
    });
  });

  it("puts a later store in its earlier one's place, asked for from the stores' own cursor, and keeps the others", async () => {
    const server = createFakeServer();
    server.putStore(CORNER_MARKET);
    server.putStore(FARM_STAND_FROM_A_NEWER_SERVER);
    server.pushAs(SAM, [ADD_EGGS]);
    const device = await createSyncedDevice(server);
    server.putStore(CORNER_MARKET_RENAMED);

    await device.sync();

    expect({
      asked: server.requests.at(-1),
      stores: await readMeta(device.db, 'stores'),
    }).toEqual({
      asked: { kind: 'pull', since: 3, catalogSince: 0, storesSince: 2 },
      stores: {
        cursor: 4,
        stores: [CORNER_MARKET_RENAMED, FARM_STAND_FROM_A_NEWER_SERVER],
      },
    });
  });

  // They all come with the first page. A device that kept only the last page's
  // would be sent them again with each page, and have none after a pull that
  // failed part-way.
  it('keeps the stores that come with the first page of two, and asks for the second from their cursor', async () => {
    const server = createFakeServer({ pageSize: 1 });
    server.putStore(CORNER_MARKET);
    server.pushAs(SAM, [ADD_EGGS]);
    server.pushAs(SAM, [ADD_MILK]);
    const device = await createDevice(server);

    await device.sync();

    expect({
      asked: server.requests,
      stores: await readMeta(device.db, 'stores'),
    }).toEqual({
      asked: [
        { kind: 'pull', since: 0, catalogSince: 0, storesSince: 0 },
        { kind: 'pull', since: 2, catalogSince: 0, storesSince: 1 },
      ],
      stores: { cursor: 1, stores: [CORNER_MARKET] },
    });
  });

  // For the catalog's reason: a live query runs again for every write to the
  // row it reads.
  it("doesn't write the stores for a pull that brings none", async () => {
    const server = createFakeServer();
    server.putStore(CORNER_MARKET);
    const device = await createSyncedDevice(server);
    server.pushAs(SAM, [ADD_EGGS]);
    device.clock.advance(A_MINUTE_MS);
    const written = watchMetaWrites(device.db);

    await device.sync();

    expect(written).toEqual(['cursor', 'lastSyncedAt']);
  });

  // As a server from before the stores answers, which a rollback brings back.
  // The items' cursor goes on past the store's change.
  it('keeps its stores and their cursor through an answer with none, so that the next one brings what changed meanwhile', async () => {
    const server = createFakeServer();
    server.putStore(CORNER_MARKET);
    const device = await createSyncedDevice(server);
    server.putStore(CORNER_MARKET_RENAMED);
    server.pushAs(SAM, [ADD_MILK]);
    server.answerNext('pull', {
      kind: 'ok',
      body: {
        items: [MILK],
        cursor: 3,
        hasMore: false,
        catalog: { staples: [], cursor: 0 },
      },
    });
    await device.sync();
    const meanwhile = await readMeta(device.db, 'stores');

    await device.sync();

    expect({
      meanwhile,
      asked: server.requests.at(-1),
      then: await readMeta(device.db, 'stores'),
    }).toEqual({
      meanwhile: { cursor: 1, stores: [CORNER_MARKET] },
      asked: { kind: 'pull', since: 3, catalogSince: 0, storesSince: 1 },
      then: { cursor: 2, stores: [CORNER_MARKET_RENAMED] },
    });
  });

  // As the staples' test of another tab.
  it("drops a page when another tab has moved the stores' cursor alone meanwhile", async () => {
    const server = createFakeServer();
    server.putStore(CORNER_MARKET);
    const factory = new IDBFactory();
    const device = await createDevice(server, { db: createTestDb(factory) });
    const otherTab = await createDevice(server, {
      db: createTestDb(factory),
    });
    server.onNextPageRead(async () => {
      server.putStore(CORNER_MARKET_RENAMED);
      await otherTab.sync();
    });

    const outcome = await device.sync();

    expect(outcome).toEqual(SYNCED);
    expect(server.requests).toEqual([
      { kind: 'pull', since: 0, catalogSince: 0, storesSince: 0 },
      { kind: 'pull', since: 0, catalogSince: 0, storesSince: 0 },
      { kind: 'pull', since: 0, catalogSince: 0, storesSince: 2 },
    ]);
    expect(await readMeta(device.db, 'stores')).toEqual({
      cursor: 2,
      stores: [CORNER_MARKET_RENAMED],
    });
  });

  it('sends a new store and an item to buy there, and both come back as they leave the outbox', async () => {
    const server = createFakeServer();
    const device = await createSyncedDevice(server);
    await device.db.outbox.bulkAdd([
      { intent: ADD_CORNER_MARKET },
      { intent: ADD_BREAD_FOR_CORNER_MARKET },
    ]);
    await refreshItems(device.db, [ADD_BREAD.itemId]);

    const outcome = await device.sync();

    expect(outcome).toEqual(SYNCED);
    expect(server.requests.slice(-2)).toEqual([
      {
        kind: 'push',
        mutations: [ADD_CORNER_MARKET, ADD_BREAD_FOR_CORNER_MARKET],
      },
      { kind: 'pull', since: 0, catalogSince: 0, storesSince: 0 },
    ]);
    const breadForTheStore = { ...BREAD_ADDED, storeId: NEW_STORE_ID };
    expect(await readDevice(device.db)).toEqual({
      serverItems: [breadForTheStore],
      items: [breadForTheStore],
      outbox: [],
      rejected: [],
      meta: [
        { key: 'cursor', value: 1 },
        { key: 'deviceName', value: TEST_DEVICE_NAME },
        { key: 'lastSyncedAt', value: CLOCK_START },
        { key: 'shortName', value: TEST_SHORT_NAME },
        {
          key: 'stores',
          value: {
            cursor: 1,
            stores: [{ ...CORNER_MARKET, id: NEW_STORE_ID }],
          },
        },
      ],
    });
  });

  // As for a pin. Someone else removed the store before this device's new name
  // for it went out.
  it("keeps the server's own store once a change is refused, never the change's guess, and the change among the rejected ones", async () => {
    const server = createFakeServer();
    server.putStore(CORNER_MARKET);
    const device = await createSyncedDevice(server);
    await device.db.outbox.add({ intent: RENAME_CORNER_MARKET });
    server.putStore(CORNER_MARKET_REMOVED);

    const outcome = await device.sync();

    expect(outcome).toEqual(SYNCED);
    expect({
      stores: await readMeta(device.db, 'stores'),
      outbox: await device.db.outbox.toArray(),
      rejected: await device.db.rejected.toArray(),
    }).toEqual({
      stores: { cursor: 2, stores: [CORNER_MARKET_REMOVED] },
      outbox: [],
      rejected: [
        {
          seq: 1,
          intent: RENAME_CORNER_MARKET,
          reason: 'store-deleted',
          rejectedAt: CLOCK_START,
        },
      ],
    });
  });
});

describe("runSyncCycle, who's shopping", () => {
  it('keeps the session that a pull brings, the next one in its place, and none once nobody is shopping', async () => {
    const server = createFakeServer();
    server.putSession(AT_CORNER_MARKET);
    const device = await createSyncedDevice(server);
    const first = await readMeta(device.db, 'shoppingSession');
    server.putSession(AT_FARM_STAND);
    await device.sync();
    const second = await readMeta(device.db, 'shoppingSession');
    server.putSession(undefined);

    await device.sync();

    expect({
      first,
      second,
      third: await readMeta(device.db, 'shoppingSession'),
    }).toEqual({
      first: AT_CORNER_MARKET,
      second: AT_FARM_STAND,
      third: undefined,
    });
  });

  it('keeps the session that comes with a page, though the next page never comes', async () => {
    const server = createFakeServer({ pageSize: 2 });
    for (const n of [1, 2, 3]) server.pushAs(SAM, [addedBySam(n)]);
    server.putSession(AT_CORNER_MARKET);
    const device = await createDevice(server);
    server.onNextPageRead(() => {
      server.answerNext('pull', NO_ANSWER);
    });

    const outcome = await device.sync();

    expect(outcome).toEqual(RETRY);
    expect(await readMeta(device.db, 'shoppingSession')).toEqual(
      AT_CORNER_MARKET,
    );
  });

  it('sends an end after the push and before the pull, and is done with it', async () => {
    const server = createFakeServer();
    const device = await createDeviceWithAnEnd(server);
    await device.actions.addItem(BREAD);

    const outcome = await device.sync();

    expect(outcome).toEqual(SYNCED);
    expect(server.requests).toEqual([
      { kind: 'push', mutations: [ADD_BREAD] },
      END_AT_CORNER_MARKET,
      FIRST_PULL,
    ]);
    expect(await readSessions(device.db)).toEqual({
      session: undefined,
      ended: [],
    });
  });

  it("still pulls after a 5xx to an end: another user's item arrives, the end stays, it's a retry and lastSyncedAt stays unset", async () => {
    const server = createFakeServer();
    server.pushAs(SAM, [ADD_EGGS]);
    const device = await createDeviceWithAnEnd(server);
    server.answerNext('endShopping', FAILED);

    const outcome = await device.sync();

    expect(outcome).toEqual(RETRY);
    expect(server.requests).toEqual([END_AT_CORNER_MARKET, FIRST_PULL]);
    expect(await readDevice(device.db)).toEqual({
      serverItems: [EGGS],
      items: [EGGS],
      outbox: [],
      rejected: [],
      meta: [
        { key: 'cursor', value: 1 },
        { key: 'deviceName', value: TEST_DEVICE_NAME },
        { key: 'endedSessions', value: [AT_CORNER_MARKET.id] },
        { key: 'shoppingSession', value: AT_CORNER_MARKET },
        { key: 'shortName', value: TEST_SHORT_NAME },
      ],
    });
  });

  it('retries with no pull after an end that gets no answer, which it sends again at the next sync', async () => {
    const server = createFakeServer();
    const device = await createDeviceWithAnEnd(server);
    const before = await readDevice(device.db);
    server.answerNext('endShopping', NO_ANSWER);

    const first = await device.sync();
    const afterFirst = await readDevice(device.db);
    const second = await device.sync();

    expect([first, second]).toEqual([RETRY, SYNCED]);
    expect(afterFirst).toEqual(before);
    expect(server.requests).toEqual([
      END_AT_CORNER_MARKET,
      END_AT_CORNER_MARKET,
      FIRST_PULL,
    ]);
    expect(await readSessions(device.db)).toEqual({
      session: undefined,
      ended: [],
    });
  });

  // As a server from before the sessions refuses one, which a rollback brings
  // back.
  it('goes through all the same after an end that the server refuses', async () => {
    const server = createFakeServer();
    const device = await createDeviceWithAnEnd(server);
    server.putSession(undefined);
    server.answerNext('endShopping', { ...BAD_REQUEST, status: 404 });

    const outcome = await device.sync();

    expect(outcome).toEqual(SYNCED);
    expect(server.requests).toEqual([END_AT_CORNER_MARKET, FIRST_PULL]);
    expect(await readSessions(device.db)).toEqual({
      session: undefined,
      ended: [],
    });
  });

  it("doesn't hold an end back for a push that got a 5xx", async () => {
    const server = createFakeServer();
    const device = await createDeviceWithAnEnd(server);
    await device.actions.addItem(BREAD);
    server.answerNext('push', FAILED);

    const outcome = await device.sync();

    expect(outcome).toEqual(RETRY);
    expect(server.requests).toEqual([
      { kind: 'push', mutations: [ADD_BREAD] },
      END_AT_CORNER_MARKET,
      FIRST_PULL,
    ]);
    expect(await readSessions(device.db)).toEqual({
      session: undefined,
      ended: [],
    });
  });

  it.each([
    { case: 'no answer', problem: NO_ANSWER, outcome: RETRY },
    { case: 'a 400', problem: BAD_REQUEST, outcome: STOPPED_AS_BAD_REQUEST },
  ])(
    'sends no end after a push that got $case, and keeps it',
    async ({ problem, outcome }) => {
      const server = createFakeServer();
      const device = await createDeviceWithAnEnd(server);
      await device.actions.addItem(BREAD);
      const before = await readDevice(device.db);
      server.answerNext('push', problem);

      const result = await device.sync();

      expect(result).toEqual(outcome);
      expect(server.requests).toEqual([
        { kind: 'push', mutations: [ADD_BREAD] },
      ]);
      expect(await readDevice(device.db)).toEqual(before);
    },
  );

  it('stops at a 400 to the pull even when the end before it only got a 5xx', async () => {
    const server = createFakeServer();
    const device = await createDeviceWithAnEnd(server);
    server.answerNext('endShopping', FAILED);
    server.answerNext('pull', BAD_REQUEST);

    const outcome = await device.sync();

    expect(outcome).toEqual(STOPPED_AS_BAD_REQUEST);
  });
});

// Each test catches the guard's throw itself, as part 5's manager catches
// what a cycle throws, so only the check after the test, on the problems the
// stand-in records, can fail it. Each is expected to fail, and a guard that
// stopped guarding, or a record that stopped being kept or checked, would
// pass it.
describe("the stand-in server's guards", () => {
  it.fails(
    'fail a test that makes a request inside a Dexie transaction',
    async () => {
      const server = createFakeServer();
      const db = createTestDb();

      await db.transaction('r', db.meta, async () => {
        await db.meta.get('cursor');
        await server.api.me().catch(() => undefined);
      });
    },
  );

  it.fails('fail a test whose sync makes a 201st request', async () => {
    const server = createFakeServer();

    for (let n = 1; n <= 201; n += 1) {
      await server.api.pull(0, 0, 0).catch(() => undefined);
    }
  });
});

// The hooks' and the screens' tests lean on this one: a session that was started
// or ended here has to reach them by the next pull, and no other way.
describe("the stand-in server's sessions", () => {
  /** The session that the server's next pull brings. */
  async function pullSession(
    server: FakeServer,
  ): Promise<LocalSession | undefined> {
    const answer = await server.api.pull(0, 0, 0);
    if (answer.kind !== 'ok') throw new Error("The pull didn't go through");
    return answer.body.shoppingSession;
  }

  it('puts a started session in the place of the one that is on, and ends it by its own ID alone', async () => {
    const server = createFakeServer();
    server.putSession(AT_CORNER_MARKET);
    const { id, storeId } = AT_FARM_STAND;

    const answers = [
      await server.api.startShopping({ id, storeId, device: WALL }),
      await server.api.endShopping(AT_CORNER_MARKET.id),
    ];
    const started = await pullSession(server);
    await server.api.endShopping(id);

    expect(answers).toEqual([
      { kind: 'ok', body: { id } },
      { kind: 'ok', body: { id: AT_CORNER_MARKET.id } },
    ]);
    // Two hours after the test clock's start.
    expect(started).toEqual({
      id,
      storeId,
      expiresAt: '2026-11-28T18:10:00.000Z',
    });
    expect(await pullSession(server)).toBeUndefined();
  });

  it("refuses a start and an end that the server's schemas can't read, and changes nothing", async () => {
    const server = createFakeServer();
    server.putSession(AT_CORNER_MARKET);

    const answers = [
      await server.api.startShopping({
        id: testId(1),
        storeId: CORNER_MARKET.id,
        device: 'Alex phone',
      }),
      await server.api.endShopping(AT_CORNER_MARKET.id.toUpperCase()),
    ];

    expect(answers.map(({ kind }) => kind)).toEqual(['refused', 'refused']);
    expect(await pullSession(server)).toEqual(AT_CORNER_MARKET);
  });
});

describe("the stand-in server's pages", () => {
  // The other-tab test leans on this: the page has to be read before the
  // other tab writes.
  it("answers a pull with its page as it was read, without a row pushed in onNextPageRead's callback", async () => {
    const server = createFakeServer();
    server.pushAs(SAM, [ADD_EGGS]);
    server.onNextPageRead(() => {
      server.pushAs(SAM, [ADD_MILK]);
    });

    const answer = await server.api.pull(0, 0, 0);

    expect(answer).toEqual({
      kind: 'ok',
      body: {
        items: [EGGS],
        cursor: 1,
        hasMore: false,
        catalog: { staples: [], cursor: 0 },
        stores: { stores: [], cursor: 0 },
      },
    });
  });

  it('answers with every changed store at once, past the size of its pages, and says that none is waiting', async () => {
    const server = createFakeServer({ pageSize: 2 });
    const stores = [
      CORNER_MARKET,
      OLD_MARKET_REMOVED,
      FARM_STAND_FROM_A_NEWER_SERVER,
    ];
    for (const store of stores) server.putStore(store);

    const answer = await server.api.pull(0, 0, 0);

    expect(answer).toEqual({
      kind: 'ok',
      body: {
        items: [],
        cursor: 0,
        hasMore: false,
        catalog: { staples: [], cursor: 0 },
        stores: { stores, cursor: 3 },
      },
    });
  });

  it('sends no store again for an intent that changed nothing', async () => {
    const server = createFakeServer();
    server.putStore(CORNER_MARKET);
    server.pushAs(SAM, [{ ...RENAME_CORNER_MARKET, name: CORNER_MARKET.name }]);

    const answer = await server.api.pull(0, 0, 1);

    expect(answer).toEqual({
      kind: 'ok',
      body: {
        items: [],
        cursor: 0,
        hasMore: false,
        catalog: { staples: [], cursor: 0 },
        stores: { stores: [], cursor: 1 },
      },
    });
  });

  // Every other test has one row to a version, where a page cut at its size
  // would look the same (sync.md, A page ends where a version ends).
  it('runs a page past its size to the end of its last version, and says a later version is waiting', async () => {
    const server = createFakeServer({ pageSize: 2 });
    server.pushAs(SAM, [addedBySam(1), addedBySam(2), addedBySam(3)]);
    server.pushAs(SAM, [addedBySam(4)]);

    const answer = await server.api.pull(0, 0, 0);

    expect(answer).toEqual({
      kind: 'ok',
      body: {
        items: [samsRow(1), samsRow(2), samsRow(3)],
        cursor: 1,
        hasMore: true,
        catalog: { staples: [], cursor: 0 },
        stores: { stores: [], cursor: 0 },
      },
    });
  });
});
