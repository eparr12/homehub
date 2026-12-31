import { describe, expect, it, vi } from 'vitest';
import {
  type Answers,
  createFakeServer,
  type FakeServer,
} from './fake-server.ts';
import {
  type GroceryDb,
  type MetaKey,
  type MetaRow,
  readMeta,
  type Trip,
} from './grocery-db.ts';
import type { LocalSession } from './local-session.ts';
import {
  createTellOfTrip,
  keepSession,
  queueEnd,
  readSession,
  sendEnds,
} from './shopping-session.ts';
import type { SyncApi } from './sync-api.ts';
import { createTestDb, TEST_DEVICE_NAME } from './test-support.ts';

const CORNER_MARKET_ID = '01a21c03-6f1d-7e85-9b24-c0d7a3e5f816';
const FARM_STAND_ID = '01a21c05-2a9e-7b43-8f60-d5e1c7b2a948';

// Three sessions as the tests end them, which isn't the order of their IDs, so
// that ends sent in that order show.
const FIRST_ID = '01a222ea-07d5-7b96-8c1f-2e5d9a4f3b70';
const SECOND_ID = '01a222e8-4b1c-7d3a-9e52-7c0f6a8b1d24';
const THIRD_ID = '01a222e9-3f60-7a48-b7d1-90c2e4f5a836';

const AT_CORNER_MARKET: LocalSession = {
  id: FIRST_ID,
  storeId: CORNER_MARKET_ID,
  expiresAt: '2026-11-28T18:06:19.204Z',
};
const RENEWED: LocalSession = {
  ...AT_CORNER_MARKET,
  expiresAt: '2026-11-28T18:09:52.660Z',
};
const AT_FARM_STAND: LocalSession = {
  id: SECOND_ID,
  storeId: FARM_STAND_ID,
  expiresAt: '2026-11-28T18:06:19.204Z',
};

const TRIP: Trip = {
  storeId: CORNER_MARKET_ID,
  startedAt: '2026-11-28T16:06:19.204Z',
  sessionId: FIRST_ID,
};
const TRIP_WITH_NO_SESSION: Trip = {
  storeId: CORNER_MARKET_ID,
  startedAt: '2026-11-28T16:06:19.204Z',
};
const DEVICE_NAME: MetaRow = { key: 'deviceName', value: TEST_DEVICE_NAME };

// What a request can come to besides ok, as sync-api.ts answers. The 404 is
// what a server from before the sessions gives, which a rollback brings back.
const NOT_FOUND = {
  kind: 'refused',
  status: 404,
  requestId: '3f2b8c1e-5d4a-4e6f-9b7c-0a1d2e3f4a5b',
} as const;
const FAILED = { kind: 'failed' } as const;
const NO_ANSWER = { kind: 'no-answer' } as const;
const UNREADABLE = { kind: 'unreadable' } as const;

/** A device that knows this much about itself. */
async function createDevice(...known: readonly MetaRow[]): Promise<GroceryDb> {
  const db = createTestDb();
  await db.meta.bulkPut(known);
  return db;
}

/** Keeps what a pull says of who's shopping, in a transaction as a page's is. */
async function keep(
  db: GroceryDb,
  session: LocalSession | undefined,
): Promise<void> {
  await db.transaction('rw', db.meta, async () => {
    await keepSession(db, session);
  });
}

/** Ends the sessions on this device, one after another. */
async function endHere(
  db: GroceryDb,
  ...ids: readonly string[]
): Promise<void> {
  for (const id of ids) {
    await db.transaction('rw', db.meta, async () => {
      await queueEnd(db, id);
    });
  }
}

/** A device that a pull told of the session, and that has ended these since. */
async function createDeviceWithEnds(
  session: LocalSession,
  ...ids: readonly string[]
): Promise<GroceryDb> {
  const db = createTestDb();
  await keep(db, session);
  await endHere(db, ...ids);
  return db;
}

/** What the device has of the sessions: the kept one, and the ends that wait. */
async function readKept(db: GroceryDb) {
  return {
    session: await readMeta(db, 'shoppingSession'),
    ended: await readMeta(db, 'endedSessions'),
  };
}

/** The end of the session with that ID, as the server gets it. */
function endOf(id: string) {
  return { kind: 'endShopping', id } as const;
}

/** The server's api, with one session's end answered by the test. */
function answeringEndOf(
  server: FakeServer,
  sessionId: string,
  answer: Answers['endShopping'],
): SyncApi {
  return {
    ...server.api,
    endShopping: (id) => {
      if (id === sessionId) server.answerNext('endShopping', answer);
      return server.api.endShopping(id);
    },
  };
}

/** Keeps the key of each write to meta from now on, a deletion's too. */
function watchMeta(db: GroceryDb): readonly MetaKey[] {
  const written: MetaKey[] = [];
  db.meta.hook('creating', (key) => {
    written.push(key);
  });
  db.meta.hook('updating', (_changes, key: MetaKey) => {
    written.push(key);
  });
  db.meta.hook('deleting', (key) => {
    written.push(key);
  });
  return written;
}

/**
 * Leaves meta as it is once the server has heard of the one end that waited, by
 * a plain IndexedDB write, which starts only once the transaction that's open
 * now has ended.
 */
function settleTheEndWithoutWaiting(db: GroceryDb): void {
  const meta = db
    .backendDB()
    .transaction(['meta'], 'readwrite')
    .objectStore('meta');
  meta.put({ key: 'endedSessions', value: [] });
  meta.delete('shoppingSession');
}

describe('createTellOfTrip', () => {
  it("starts the trip's session on the server, by its ID, its store and the device's name, and leaves what the device knows as it was", async () => {
    const server = createFakeServer();
    const db = await createDevice(DEVICE_NAME, { key: 'trip', value: TRIP });
    const before = await db.meta.toArray();
    const tellOfTrip = createTellOfTrip({ db, api: server.api });

    const result = await tellOfTrip();

    expect(result).toEqual({ ok: true });
    expect(server.requests).toEqual([
      {
        kind: 'startShopping',
        id: FIRST_ID,
        storeId: CORNER_MARKET_ID,
        device: TEST_DEVICE_NAME,
      },
    ]);
    expect(await db.meta.toArray()).toEqual(before);
  });

  // A start that went out late would put up a banner for a trip that's over.
  it.each([
    { case: 'a 4xx', answer: NOT_FOUND },
    { case: 'a 5xx', answer: FAILED },
    { case: 'no answer', answer: NO_ANSWER },
    { case: "a 200 it can't read", answer: UNREADABLE },
  ])(
    'answers wall-not-told after $case, having asked once, and keeps nothing to send later',
    async ({ answer }) => {
      const server = createFakeServer();
      const db = await createDevice(DEVICE_NAME, { key: 'trip', value: TRIP });
      const before = await db.meta.toArray();
      const tellOfTrip = createTellOfTrip({ db, api: server.api });
      server.answerNext('startShopping', answer);

      const result = await tellOfTrip();

      expect(result).toEqual({ ok: false, reason: 'wall-not-told' });
      expect(server.requests).toHaveLength(1);
      expect(await db.meta.toArray()).toEqual(before);
    },
  );

  // A start can take 15 s to fail. The second trip is at the same store, so that
  // only its session tells the two apart.
  it.each<{ readonly case: string; readonly since: readonly MetaRow[] }>([
    { case: 'is over', since: [] },
    {
      case: 'has given way to another',
      since: [{ key: 'trip', value: { ...TRIP, sessionId: SECOND_ID } }],
    },
  ])('is ok when a start fails once its trip $case', async ({ since }) => {
    const { api } = createFakeServer();
    const db = await createDevice(DEVICE_NAME, { key: 'trip', value: TRIP });
    const tellOfTrip = createTellOfTrip({
      db,
      api: {
        ...api,
        startShopping: async () => {
          await db.meta.delete('trip');
          await db.meta.bulkPut(since);
          return NO_ANSWER;
        },
      },
    });

    const result = await tellOfTrip();

    expect(result).toEqual({ ok: true });
  });

  it.each<{ readonly case: string; readonly known: readonly MetaRow[] }>([
    { case: 'no trip on', known: [DEVICE_NAME] },
    {
      case: 'a trip that has no session',
      known: [DEVICE_NAME, { key: 'trip', value: TRIP_WITH_NO_SESSION }],
    },
    { case: 'no device name', known: [{ key: 'trip', value: TRIP }] },
  ])('asks the server nothing with $case, and is ok', async ({ known }) => {
    const server = createFakeServer();
    const db = await createDevice(...known);
    const tellOfTrip = createTellOfTrip({ db, api: server.api });

    const result = await tellOfTrip();

    expect(result).toEqual({ ok: true });
    expect(server.requests).toEqual([]);
  });
});

describe('readSession', () => {
  it('is none until a pull brings one, then that one, through the end of another, until this device ends it', async () => {
    const db = createTestDb();
    const atFirst = await readSession(db);
    await keep(db, AT_CORNER_MARKET);
    const once = await readSession(db);
    await endHere(db, SECOND_ID);
    const throughAnothersEnd = await readSession(db);

    await endHere(db, FIRST_ID);

    expect({
      atFirst,
      once,
      throughAnothersEnd,
      onceEnded: await readSession(db),
    }).toEqual({
      atFirst: undefined,
      once: AT_CORNER_MARKET,
      throughAnothersEnd: AT_CORNER_MARKET,
      onceEnded: undefined,
    });
  });

  it('reads the session and the ends at one moment, so that an end that goes out between the two reads never brings the session back', async () => {
    const db = await createDeviceWithEnds(AT_CORNER_MARKET, FIRST_ID);
    const readRow = db.meta.get.bind(db.meta);
    vi.spyOn(db.meta, 'get').mockImplementationOnce(
      // get has overloads, and a mock's function is typed by the last, which
      // takes no plain key, so this one is cast.
      ((key: MetaKey) =>
        readRow(key).then((row) => {
          settleTheEndWithoutWaiting(db);
          return row;
        })) as typeof db.meta.get,
    );

    expect(await readSession(db)).toBeUndefined();
  });
});

describe('queueEnd', () => {
  it('puts a session behind the ones that wait, once', async () => {
    const db = createTestDb();

    await endHere(db, FIRST_ID, SECOND_ID, FIRST_ID);

    expect(await readMeta(db, 'endedSessions')).toEqual([FIRST_ID, SECOND_ID]);
  });
});

describe('keepSession', () => {
  it.each([
    { case: 'a first one', kept: undefined, pulled: AT_CORNER_MARKET },
    { case: 'the same one, renewed', kept: AT_CORNER_MARKET, pulled: RENEWED },
    {
      case: 'another one that runs out at the same time',
      kept: AT_CORNER_MARKET,
      pulled: AT_FARM_STAND,
    },
    { case: 'none', kept: AT_CORNER_MARKET, pulled: undefined },
  ])('keeps $case in place of what it had', async ({ kept, pulled }) => {
    const db = createTestDb();
    await keep(db, kept);

    await keep(db, pulled);

    expect(await readMeta(db, 'shoppingSession')).toEqual(pulled);
  });

  // Every pull brings the session again, and a live query runs again for every
  // write to a row it reads.
  it.each([
    { case: 'the session that it has', session: AT_CORNER_MARKET },
    { case: 'none while it has none', session: undefined },
  ])('writes nothing for $case', async ({ session }) => {
    const db = createTestDb();
    await keep(db, session);
    const written = watchMeta(db);

    await keep(db, session);

    expect(written).toEqual([]);
  });
});

describe('sendEnds', () => {
  it('asks the server nothing while no end waits', async () => {
    const server = createFakeServer();
    const db = await createDeviceWithEnds(AT_CORNER_MARKET);

    const problem = await sendEnds(db, server.api);

    expect(problem).toBeUndefined();
    expect(server.requests).toEqual([]);
    expect(await readKept(db)).toEqual({
      session: AT_CORNER_MARKET,
      ended: undefined,
    });
  });

  it('ends each session on the server, the oldest first, and lets go of the kept one with its own end', async () => {
    const server = createFakeServer();
    server.putSession(AT_FARM_STAND);
    const db = await createDeviceWithEnds(
      AT_FARM_STAND,
      FIRST_ID,
      SECOND_ID,
      THIRD_ID,
    );

    const problem = await sendEnds(db, server.api);

    expect(problem).toBeUndefined();
    expect(server.requests).toEqual([
      endOf(FIRST_ID),
      endOf(SECOND_ID),
      endOf(THIRD_ID),
    ]);
    expect(await readKept(db)).toEqual({ session: undefined, ended: [] });
  });

  it("keeps the session that's on through the end of another", async () => {
    const server = createFakeServer();
    const db = await createDeviceWithEnds(AT_CORNER_MARKET, SECOND_ID);

    await sendEnds(db, server.api);

    expect(await readKept(db)).toEqual({
      session: AT_CORNER_MARKET,
      ended: [],
    });
  });

  it.each([
    { case: 'a 5xx', answer: FAILED },
    { case: 'no answer', answer: NO_ANSWER },
  ])(
    'stops at $case, which it answers, and keeps every end that waits and the session with them',
    async ({ answer }) => {
      const server = createFakeServer();
      const db = await createDeviceWithEnds(
        AT_CORNER_MARKET,
        FIRST_ID,
        SECOND_ID,
      );
      server.answerNext('endShopping', answer);

      const problem = await sendEnds(db, server.api);

      expect(problem).toEqual(answer);
      expect(server.requests).toEqual([endOf(FIRST_ID)]);
      expect(await readKept(db)).toEqual({
        session: AT_CORNER_MARKET,
        ended: [FIRST_ID, SECOND_ID],
      });
    },
  );

  it('keeps the ends from the first that gets no answer on, and is done with the ones before it', async () => {
    const server = createFakeServer();
    const db = await createDeviceWithEnds(
      AT_CORNER_MARKET,
      FIRST_ID,
      SECOND_ID,
      THIRD_ID,
    );

    const problem = await sendEnds(
      db,
      answeringEndOf(server, SECOND_ID, NO_ANSWER),
    );

    expect(problem).toEqual(NO_ANSWER);
    expect(server.requests).toEqual([endOf(FIRST_ID), endOf(SECOND_ID)]);
    expect(await readKept(db)).toEqual({
      session: undefined,
      ended: [SECOND_ID, THIRD_ID],
    });
  });

  // Sent again, it would get the same answer for good (SYNC-9).
  it.each([
    { case: 'a 4xx', answer: NOT_FOUND },
    { case: "a 200 it can't read", answer: UNREADABLE },
  ])(
    'is done with an end that gets $case, the session with it, and goes on to the next',
    async ({ answer }) => {
      const server = createFakeServer();
      const db = await createDeviceWithEnds(
        AT_CORNER_MARKET,
        FIRST_ID,
        SECOND_ID,
      );
      server.answerNext('endShopping', answer);

      const problem = await sendEnds(db, server.api);

      expect(problem).toBeUndefined();
      expect(server.requests).toEqual([endOf(FIRST_ID), endOf(SECOND_ID)]);
      expect(await readKept(db)).toEqual({ session: undefined, ended: [] });
    },
  );

  it("sends an end that's queued while another is on its way", async () => {
    const server = createFakeServer();
    const db = await createDeviceWithEnds(AT_CORNER_MARKET, FIRST_ID);
    const api: SyncApi = {
      ...server.api,
      endShopping: async (id) => {
        const answer = await server.api.endShopping(id);
        if (id === FIRST_ID) await endHere(db, SECOND_ID);
        return answer;
      },
    };

    await sendEnds(db, api);

    expect(server.requests).toEqual([endOf(FIRST_ID), endOf(SECOND_ID)]);
    expect(await readKept(db)).toEqual({ session: undefined, ended: [] });
  });

  // One without the other would bring the banner back for a moment, or keep a
  // session that's over until the next pull.
  it.each([
    {
      what: 'the end',
      refuse: (db: GroceryDb) => {
        db.meta.hook('updating', (_changes, key: MetaKey) => {
          if (key === 'endedSessions') throw new Error('The disk is full');
        });
      },
    },
    {
      what: 'the session',
      refuse: (db: GroceryDb) => {
        db.meta.hook('deleting', (key) => {
          if (key === 'shoppingSession') throw new Error('The disk is full');
        });
      },
    },
  ])(
    "lets go of neither the end nor the session when $what can't be",
    async ({ refuse }) => {
      const server = createFakeServer();
      const db = await createDeviceWithEnds(AT_CORNER_MARKET, FIRST_ID);
      refuse(db);

      const sent = sendEnds(db, server.api);

      await expect(sent).rejects.toThrow('The disk is full');
      expect(await readKept(db)).toEqual({
        session: AT_CORNER_MARKET,
        ended: [FIRST_ID],
      });
    },
  );
});
