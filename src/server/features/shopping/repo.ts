import type Database from 'better-sqlite3';
import type { StartShopping } from '../../../shared/shopping.ts';

/** A session that nobody has ended, whether it has run out or not. */
export interface OpenSession extends StartShopping {
  /** The short name of whoever started it. */
  readonly startedBy: string;
  readonly startedAt: Temporal.Instant;
  readonly expiresAt: Temporal.Instant;
}

/** The shopping_sessions table's reads and writes. */
export interface ShoppingRepo {
  /** Whether any session has this ID, one that's over included. */
  readonly has: (id: string) => boolean;
  /** The session that nobody has ended, run out or not, or undefined. */
  readonly findOpen: () => OpenSession | undefined;
  /**
   * Adds a session that nobody has ended. It throws while another one is open,
   * and for an ID that a session has.
   */
  readonly insert: (session: OpenSession) => void;
  /** Sets when a session runs out. */
  readonly setExpiry: (id: string, expiresAt: Temporal.Instant) => void;
  /** Sets when a session was ended. */
  readonly setEnded: (id: string, endedAt: Temporal.Instant) => void;
}

// A shopping_sessions row as the statements below write and read it, with
// instants in epoch milliseconds (DATA-3). ended_at isn't here: they write and
// read a session that's open.
interface OpenSessionRow {
  readonly id: string;
  readonly store_id: string;
  readonly started_by: string;
  readonly device: string;
  readonly started_at: number;
  readonly expires_at: number;
}

interface FoundRow {
  readonly found: 1;
}

const HAS_SESSION_SQL = `
  SELECT 1 AS found FROM shopping_sessions WHERE id = ?`;

/**
 * findOpen's query, exported so that a test can read its plan. The index
 * shopping_sessions_one_open has the open session's row alone, so this reads
 * one row at the most, however many sessions are over (DATA-8).
 */
export const OPEN_SESSION_SQL = `
  SELECT id, store_id, started_by, device, started_at, expires_at
  FROM shopping_sessions
  WHERE ended_at IS NULL`;

// A plain INSERT, never OR IGNORE or OR REPLACE, so that a second open session
// throws.
const INSERT_SESSION_SQL = `
  INSERT INTO shopping_sessions (
    id, store_id, started_by, device, started_at, expires_at, ended_at
  ) VALUES (
    :id, :store_id, :started_by, :device, :started_at, :expires_at, NULL
  )`;

const SET_EXPIRY_SQL =
  'UPDATE shopping_sessions SET expires_at = ? WHERE id = ?';

const SET_ENDED_SQL = 'UPDATE shopping_sessions SET ended_at = ? WHERE id = ?';

/**
 * Creates the shopping repo: the SQL for shopping_sessions, and no rules
 * (ARCH-5). Like the grocery repo, it opens no transaction, and prepares its
 * statements once, here, so `db` must be one that migrate() has run on.
 */
export function createShoppingRepo(db: Database.Database): ShoppingRepo {
  const selectAny = db.prepare<[string], FoundRow>(HAS_SESSION_SQL);
  const selectOpen = db.prepare<[], OpenSessionRow>(OPEN_SESSION_SQL);
  const insertRow = db.prepare<OpenSessionRow>(INSERT_SESSION_SQL);
  const updateExpiry = db.prepare<[number, string]>(SET_EXPIRY_SQL);
  const updateEnded = db.prepare<[number, string]>(SET_ENDED_SQL);
  return {
    has: (id) => selectAny.get(id) !== undefined,
    findOpen: () => {
      const row = selectOpen.get();
      return row && toSession(row);
    },
    insert: (session) => {
      insertRow.run(toRow(session));
    },
    setExpiry: (id, expiresAt) => {
      updateExpiry.run(expiresAt.epochMilliseconds, id);
    },
    setEnded: (id, endedAt) => {
      updateEnded.run(endedAt.epochMilliseconds, id);
    },
  };
}

function toRow(session: OpenSession): OpenSessionRow {
  return {
    id: session.id,
    store_id: session.storeId,
    started_by: session.startedBy,
    device: session.device,
    started_at: session.startedAt.epochMilliseconds,
    expires_at: session.expiresAt.epochMilliseconds,
  };
}

function toSession(row: OpenSessionRow): OpenSession {
  return {
    id: row.id,
    storeId: row.store_id,
    startedBy: row.started_by,
    device: row.device,
    startedAt: Temporal.Instant.fromEpochMilliseconds(row.started_at),
    expiresAt: Temporal.Instant.fromEpochMilliseconds(row.expires_at),
  };
}
