import type Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { openMigratedDatabase, testId } from '../../test-support.ts';
import {
  createShoppingRepo,
  OPEN_SESSION_SQL,
  type OpenSession,
  type ShoppingRepo,
} from './repo.ts';

// No two fields are alike, so one that's read from another column, or written
// to it, shows.
const ALEX_SHOPS: OpenSession = {
  id: testId(1),
  storeId: testId(2),
  startedBy: 'alex',
  device: 'alex-phone',
  startedAt: Temporal.Instant.from('2026-11-28T16:10:02.537Z'),
  expiresAt: Temporal.Instant.from('2026-11-28T18:10:02.537Z'),
};
const SAM_SHOPS: OpenSession = {
  id: testId(3),
  storeId: testId(4),
  startedBy: 'sam',
  device: 'sam-phone',
  startedAt: Temporal.Instant.from('2026-11-28T17:30:00.000Z'),
  expiresAt: Temporal.Instant.from('2026-11-28T19:30:00.000Z'),
};

// The sessions' rows as SQLite holds them (DATA-3).
const ALEXS_ROW = {
  id: testId(1),
  store_id: testId(2),
  started_by: 'alex',
  device: 'alex-phone',
  // 2026-11-28T16:10:02.537Z
  started_at: 1795882202537,
  // 2026-11-28T18:10:02.537Z
  expires_at: 1795889402537,
  ended_at: null,
};

const SAMS_ROW = {
  id: testId(3),
  store_id: testId(4),
  started_by: 'sam',
  device: 'sam-phone',
  // 2026-11-28T17:30:00.000Z
  started_at: 1795887000000,
  // 2026-11-28T19:30:00.000Z
  expires_at: 1795894200000,
  ended_at: null,
};

const ENDED_AT = Temporal.Instant.from('2026-11-28T16:55:41.062Z');
const ENDED_AT_MS = 1795884941062;

// As in the grocery repo's tests: SQLite's docs say the plan's wording can
// change, so the plan test reads only what matters, the index's name.
const OPEN_INDEX = 'shopping_sessions_one_open';

interface PlanLine {
  readonly detail: string;
}

async function openRepo(): Promise<{
  readonly db: Database.Database;
  readonly repo: ShoppingRepo;
}> {
  const db = await openMigratedDatabase();
  return { db, repo: createShoppingRepo(db) };
}

function sessionRows(db: Database.Database): unknown[] {
  return db.prepare('SELECT * FROM shopping_sessions ORDER BY id').all();
}

/** Adds sessions 10 to `count` + 9, each ended before the next one starts. */
function addOver(
  db: Database.Database,
  repo: ShoppingRepo,
  count: number,
): void {
  db.transaction(() => {
    for (let n = 10; n < count + 10; n += 1) {
      repo.insert({ ...ALEX_SHOPS, id: testId(n) });
      repo.setEnded(testId(n), ENDED_AT);
    }
  })();
}

describe('insert', () => {
  it('writes a session whole, with its instants in epoch milliseconds, as one that nobody has ended', async () => {
    const { db, repo } = await openRepo();

    repo.insert(ALEX_SHOPS);

    expect(sessionRows(db)).toEqual([ALEXS_ROW]);
  });

  // INSERT OR REPLACE would delete the open one, and the wall would name the
  // later store with no word of the earlier session's end.
  it('throws for a second session while one is open, which stays', async () => {
    const { db, repo } = await openRepo();
    repo.insert(ALEX_SHOPS);

    expect(() => {
      repo.insert(SAM_SHOPS);
    }).toThrow('UNIQUE constraint failed');
    expect(sessionRows(db)).toEqual([ALEXS_ROW]);
  });
});

describe('findOpen', () => {
  it('finds nothing in an empty table', async () => {
    const { repo } = await openRepo();

    expect(repo.findOpen()).toBeUndefined();
  });

  it('finds the session that nobody has ended, whole, past one that was', async () => {
    const { repo } = await openRepo();
    repo.insert(ALEX_SHOPS);
    repo.setEnded(ALEX_SHOPS.id, ENDED_AT);
    repo.insert(SAM_SHOPS);

    expect(repo.findOpen()).toEqual(SAM_SHOPS);
  });

  it('finds nothing once the only session was ended', async () => {
    const { repo } = await openRepo();
    repo.insert(ALEX_SHOPS);
    repo.setEnded(ALEX_SHOPS.id, ENDED_AT);

    expect(repo.findOpen()).toBeUndefined();
  });
});

describe("findOpen's query", () => {
  // The index has the open session's row alone, so a scan of it reads one row
  // at the most, and only a scan of the table would read them all.
  it.each([
    { table: 'an empty table', sessions: 0 },
    { table: '5,000 sessions that are over', sessions: 5_000 },
  ])(
    'reads shopping_sessions_one_open, on $table after ANALYZE',
    async ({ sessions }) => {
      const { db, repo } = await openRepo();
      addOver(db, repo, sessions);
      db.exec('ANALYZE');

      const plan = db
        .prepare<[], PlanLine>(`EXPLAIN QUERY PLAN ${OPEN_SESSION_SQL}`)
        .all()
        .map(({ detail }) => detail);

      expect(plan).toEqual([expect.stringContaining(OPEN_INDEX)]);
    },
  );
});

describe('has', () => {
  it.each([
    { what: 'an open session', isOver: false },
    { what: 'a session that was ended', isOver: true },
  ])('knows the ID of $what', async ({ isOver }) => {
    const { repo } = await openRepo();
    repo.insert(ALEX_SHOPS);
    if (isOver) repo.setEnded(ALEX_SHOPS.id, ENDED_AT);

    expect(repo.has(ALEX_SHOPS.id)).toBe(true);
  });

  it('knows no ID that no session has', async () => {
    const { repo } = await openRepo();
    repo.insert(ALEX_SHOPS);

    expect(repo.has(SAM_SHOPS.id)).toBe(false);
  });
});

// Beside a session that's over, whose row stays as it is.
describe('setExpiry and setEnded', () => {
  const LATER = Temporal.Instant.from('2026-11-28T20:15:30.250Z');
  const LATER_MS = 1795896930250;

  it.each<{
    method: 'setExpiry' | 'setEnded';
    what: string;
    changed: Readonly<Record<string, number>>;
  }>([
    {
      method: 'setExpiry',
      what: 'when a session runs out',
      changed: { expires_at: LATER_MS },
    },
    {
      method: 'setEnded',
      what: 'when a session was ended',
      changed: { ended_at: LATER_MS },
    },
  ])(
    '$method sets $what, and nothing else of it or of another',
    async ({ method, changed }) => {
      const { db, repo } = await openRepo();
      repo.insert(ALEX_SHOPS);
      repo.setEnded(ALEX_SHOPS.id, ENDED_AT);
      repo.insert(SAM_SHOPS);

      repo[method](SAM_SHOPS.id, LATER);

      expect(sessionRows(db)).toEqual([
        { ...ALEXS_ROW, ended_at: ENDED_AT_MS },
        { ...SAMS_ROW, ...changed },
      ]);
    },
  );
});
