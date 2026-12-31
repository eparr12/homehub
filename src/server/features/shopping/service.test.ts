import type Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { openMigratedDatabase, testId } from '../../test-support.ts';
import { toWireInstant } from '../../wire-instant.ts';
import { createShoppingRepo, type ShoppingRepo } from './repo.ts';
import {
  createShoppingService,
  LEASE_HOURS,
  type ShoppingService,
} from './service.ts';

// What the server's clock reads as each trip goes on.
const STARTED_AT = '2026-11-28T16:10:02.537Z';
const HALF_AN_HOUR_IN = '2026-11-28T16:40:00.000Z';
const LAST_MILLISECOND = '2026-11-28T18:10:02.536Z';
const TWO_HOURS_IN = '2026-11-28T18:10:02.537Z';
const NEXT_DAY = '2026-11-29T15:00:00.000Z';

const ALEX = 'alex';
const SAM = 'sam';
const ALEXS_START = {
  id: testId(1),
  storeId: testId(11),
  device: 'alex-phone',
};
const SAMS_START = { id: testId(2), storeId: testId(12), device: 'sam-phone' };
const ALEXS_NEXT_START = { ...ALEXS_START, id: testId(3), storeId: testId(13) };

const REFUSAL = 'refused by the test';

interface SessionTimes {
  readonly id: string;
  readonly expires_at: number;
  readonly ended_at: number | null;
}

/**
 * The service on an empty table, with a clock that reads STARTED_AT until the
 * test sets it. `notices` has a transaction's state at each call of onChanged:
 * whether one was open.
 */
async function openService(): Promise<{
  readonly db: Database.Database;
  readonly repo: ShoppingRepo;
  readonly service: ShoppingService;
  readonly setClock: (time: string) => void;
  readonly notices: readonly boolean[];
}> {
  const db = await openMigratedDatabase();
  const repo = createShoppingRepo(db);
  const notices: boolean[] = [];
  let now = Temporal.Instant.from(STARTED_AT);
  const service = createShoppingService({
    db,
    repo,
    clock: () => now,
    onChanged: () => {
      notices.push(db.inTransaction);
    },
  });
  const setClock = (time: string): void => {
    now = Temporal.Instant.from(time);
  };
  return { db, repo, service, setClock, notices };
}

function toTime(epochMilliseconds: number): string {
  return toWireInstant(
    Temporal.Instant.fromEpochMilliseconds(epochMilliseconds),
  );
}

/** Every session, in the order they were added, with when it runs out and when it was ended. */
function sessions(db: Database.Database): unknown[] {
  return db
    .prepare<[], SessionTimes>('SELECT * FROM shopping_sessions ORDER BY rowid')
    .all()
    .map((row) => ({
      id: row.id,
      expiresAt: toTime(row.expires_at),
      endedAt: row.ended_at === null ? null : toTime(row.ended_at),
    }));
}

/** Makes SQLite refuse every new session, as a full disk would. */
function refuseToInsert(db: Database.Database): void {
  db.exec(`
    CREATE TEMP TRIGGER refuse_to_insert BEFORE INSERT ON shopping_sessions
    BEGIN
      SELECT RAISE(ABORT, '${REFUSAL}');
    END;`);
}

describe('LEASE_HOURS', () => {
  it('is 2', () => {
    expect(LEASE_HOURS).toBe(2);
  });
});

describe('current', () => {
  it('is nothing while nobody has started', async () => {
    const { service } = await openService();

    expect(service.current()).toBeUndefined();
  });

  // Strictly, so that who started it, or on which phone, fails.
  it("is a started session's ID, its store and when it runs out, two hours from its start, and nothing more", async () => {
    const { service } = await openService();
    service.start(ALEXS_START, ALEX);

    expect(service.current()).toStrictEqual({
      id: ALEXS_START.id,
      storeId: ALEXS_START.storeId,
      expiresAt: TWO_HOURS_IN,
    });
  });

  it.each([
    {
      what: 'on in the last millisecond of its two hours',
      time: LAST_MILLISECOND,
      id: ALEXS_START.id,
    },
    {
      what: 'over at the end of its two hours',
      time: TWO_HOURS_IN,
      id: undefined,
    },
    { what: 'over the day after', time: NEXT_DAY, id: undefined },
  ])('is $what', async ({ time, id }) => {
    const { service, setClock } = await openService();
    service.start(ALEXS_START, ALEX);

    setClock(time);

    expect(service.current()?.id).toBe(id);
  });

  // One instant in ten ends in a zero, which Temporal's toString() leaves out
  // and the app's schema for an instant then refuses (SRV-5).
  it('writes when it runs out with three fraction digits, for a whole second too', async () => {
    const { service, setClock } = await openService();
    setClock(HALF_AN_HOUR_IN);
    service.start(ALEXS_START, ALEX);

    expect(service.current()?.expiresAt).toBe('2026-11-28T18:40:00.000Z');
  });

  // A pull is a GET, which may change nothing (SEC-4). So only a push renews a
  // session, and one that has run out stays open until a start or an end.
  it.each([
    { what: 'is on', time: HALF_AN_HOUR_IN },
    { what: 'has run out', time: NEXT_DAY },
  ])('changes nothing of a session that $what', async ({ time }) => {
    const { db, service, setClock } = await openService();
    service.start(ALEXS_START, ALEX);
    setClock(time);

    service.current();

    expect(sessions(db)).toEqual([
      { id: ALEXS_START.id, expiresAt: TWO_HOURS_IN, endedAt: null },
    ]);
  });
});

describe('start', () => {
  it('adds a session with who started it and on which phone, and tells onChanged once, after its transaction', async () => {
    const { repo, service, notices } = await openService();

    service.start(ALEXS_START, ALEX);

    expect({ open: repo.findOpen(), notices }).toEqual({
      open: {
        ...ALEXS_START,
        startedBy: ALEX,
        startedAt: Temporal.Instant.from(STARTED_AT),
        expiresAt: Temporal.Instant.from(TWO_HOURS_IN),
      },
      notices: [false],
    });
  });

  it.each([
    {
      what: "another one's session that's on, which ends now",
      next: SAMS_START,
      nextBy: SAM,
      time: HALF_AN_HOUR_IN,
      endedAt: HALF_AN_HOUR_IN,
      expiresAt: '2026-11-28T18:40:00.000Z',
    },
    {
      what: "one's own at the store before, which ends now",
      next: ALEXS_NEXT_START,
      nextBy: ALEX,
      time: HALF_AN_HOUR_IN,
      endedAt: HALF_AN_HOUR_IN,
      expiresAt: '2026-11-28T18:40:00.000Z',
    },
    {
      what: 'one that had run out, which ends when it did',
      next: SAMS_START,
      nextBy: SAM,
      time: NEXT_DAY,
      endedAt: TWO_HOURS_IN,
      expiresAt: '2026-11-29T17:00:00.000Z',
    },
  ])(
    'takes the place of $what',
    async ({ next, nextBy, time, endedAt, expiresAt }) => {
      const { db, service, setClock, notices } = await openService();
      service.start(ALEXS_START, ALEX);
      setClock(time);

      service.start(next, nextBy);

      expect({
        sessions: sessions(db),
        current: service.current()?.id,
        notices,
      }).toEqual({
        sessions: [
          { id: ALEXS_START.id, expiresAt: TWO_HOURS_IN, endedAt },
          { id: next.id, expiresAt, endedAt: null },
        ],
        current: next.id,
        notices: [false, false],
      });
    },
  );

  // A phone that got no answer sends its start again, and by then the session
  // may be over.
  it.each<{ what: string; goOn: (service: ShoppingService) => void }>([
    { what: 'on', goOn: () => undefined },
    {
      what: 'ended',
      goOn: (service) => {
        service.end(ALEXS_START.id);
      },
    },
    {
      what: "over since another's start",
      goOn: (service) => {
        service.start(SAMS_START, SAM);
      },
    },
  ])(
    'changes nothing, and tells nobody, when it comes again while its session is $what',
    async ({ goOn }) => {
      const { db, service, setClock, notices } = await openService();
      service.start(ALEXS_START, ALEX);
      goOn(service);
      const before = { sessions: sessions(db), notices: [...notices] };
      setClock(HALF_AN_HOUR_IN);

      service.start(ALEXS_START, ALEX);

      expect({ sessions: sessions(db), notices }).toEqual(before);
    },
  );

  it("leaves the session that's on as it is, and tells nobody, when SQLite refuses the new one", async () => {
    const { db, service, notices } = await openService();
    service.start(ALEXS_START, ALEX);
    const before = { sessions: sessions(db), notices: [...notices] };
    refuseToInsert(db);

    expect(() => {
      service.start(SAMS_START, SAM);
    }).toThrow(REFUSAL);
    expect({ sessions: sessions(db), notices }).toEqual(before);
  });
});

describe('end', () => {
  it.each([
    {
      what: "a session that's on, now",
      time: HALF_AN_HOUR_IN,
      endedAt: HALF_AN_HOUR_IN,
    },
    {
      what: 'one that had run out, at its expiry',
      time: NEXT_DAY,
      endedAt: TWO_HOURS_IN,
    },
  ])(
    'ends $what, says so, and tells onChanged once, with no transaction open',
    async ({ time, endedAt }) => {
      const { db, service, setClock, notices } = await openService();
      service.start(ALEXS_START, ALEX);
      setClock(time);

      const hasEnded = service.end(ALEXS_START.id);

      expect({
        hasEnded,
        sessions: sessions(db),
        current: service.current(),
        notices,
      }).toEqual({
        hasEnded: true,
        sessions: [{ id: ALEXS_START.id, expiresAt: TWO_HOURS_IN, endedAt }],
        current: undefined,
        notices: [false, false],
      });
    },
  );

  // An end can wait on the phone for hours, so it can come once the other of
  // us has started.
  it('says no to the ID of an earlier session, and leaves the later one on', async () => {
    const { db, service, notices } = await openService();
    service.start(ALEXS_START, ALEX);
    service.start(SAMS_START, SAM);
    const before = { sessions: sessions(db), notices: [...notices] };

    const hasEnded = service.end(ALEXS_START.id);

    expect({ hasEnded, sessions: sessions(db), notices }).toEqual({
      hasEnded: false,
      ...before,
    });
  });

  it.each([
    { what: 'an ID that nobody has', id: testId(9), isOn: true },
    { what: 'a session that it ended before', id: ALEXS_START.id, isOn: false },
  ])('says no to $what, and changes nothing', async ({ id, isOn }) => {
    const { db, service, setClock, notices } = await openService();
    service.start(ALEXS_START, ALEX);
    if (!isOn) service.end(ALEXS_START.id);
    const before = { sessions: sessions(db), notices: [...notices] };
    setClock(HALF_AN_HOUR_IN);

    const hasEnded = service.end(id);

    expect({ hasEnded, sessions: sessions(db), notices }).toEqual({
      hasEnded: false,
      ...before,
    });
  });
});

// The clock stands at the start in these tests, so what's renewed goes by the
// push's own instant.
describe('renew', () => {
  it.each([
    { at: HALF_AN_HOUR_IN, expiresAt: '2026-11-28T18:40:00.000Z' },
    { at: LAST_MILLISECOND, expiresAt: '2026-11-28T20:10:02.536Z' },
  ])(
    'has the session run out two hours from a push at $at of the phone that started it, and tells nobody',
    async ({ at, expiresAt }) => {
      const { db, service, notices } = await openService();
      service.start(ALEXS_START, ALEX);

      service.renew({
        actor: ALEX,
        // The phone's entries can name it by an earlier name too.
        devices: ['alex-old-phone', 'alex-phone'],
        at: Temporal.Instant.from(at),
      });

      expect({ sessions: sessions(db), notices }).toEqual({
        sessions: [{ id: ALEXS_START.id, expiresAt, endedAt: null }],
        notices: [false],
      });
    },
  );

  it.each([
    { what: 'of the wall with the same login', actor: ALEX, devices: ['wall'] },
    {
      what: 'of a phone of that name with another login',
      actor: SAM,
      devices: ['alex-phone'],
    },
    { what: 'that names no device', actor: ALEX, devices: [] },
  ])(
    'leaves the session as it is for a push $what',
    async ({ actor, devices }) => {
      const { db, service } = await openService();
      service.start(ALEXS_START, ALEX);
      const before = sessions(db);

      service.renew({
        actor,
        devices,
        at: Temporal.Instant.from(HALF_AN_HOUR_IN),
      });

      expect(sessions(db)).toEqual(before);
    },
  );

  it.each([
    { what: 'has run out', at: TWO_HOURS_IN, isEnded: false },
    { what: 'was ended', at: HALF_AN_HOUR_IN, isEnded: true },
  ])('never brings back a session that $what', async ({ at, isEnded }) => {
    const { db, service } = await openService();
    service.start(ALEXS_START, ALEX);
    if (isEnded) service.end(ALEXS_START.id);
    const before = sessions(db);

    service.renew({
      actor: ALEX,
      devices: ['alex-phone'],
      at: Temporal.Instant.from(at),
    });

    expect(sessions(db)).toEqual(before);
  });

  it('does nothing for a push while nobody is shopping', async () => {
    const { db, service, notices } = await openService();

    service.renew({
      actor: ALEX,
      devices: ['alex-phone'],
      at: Temporal.Instant.from(STARTED_AT),
    });

    expect({ sessions: sessions(db), notices }).toEqual({
      sessions: [],
      notices: [],
    });
  });
});
