import type Database from 'better-sqlite3';
import type {
  ShoppingSession,
  StartShopping,
} from '../../../shared/shopping.ts';
import { toWireInstant } from '../../wire-instant.ts';
import type { OpenSession, ShoppingRepo } from './repo.ts';

/**
 * How long a session goes on after its start, and after each push of the phone
 * that started it. So one that nobody ends goes by itself, and a phone with no
 * signal has this long to find some.
 */
export const LEASE_HOURS = 2;

/** What the shopping service needs from its caller (TS-11). */
export interface ShoppingServiceDependencies {
  readonly db: Database.Database;
  readonly repo: ShoppingRepo;
  readonly clock: () => Temporal.Instant;
  /**
   * Told of each start and each end that changed something, once it has
   * committed, so that every device pulls (SYNC-7).
   */
  readonly onChanged: () => void;
}

/** A push, as far as a session's lease asks about it. */
export interface SessionPush {
  /** The short name of whoever pushed. */
  readonly actor: string;
  /** The devices that its changes were made on. */
  readonly devices: readonly string[];
  /** When the server processed it. */
  readonly at: Temporal.Instant;
}

/** Who's shopping: one session at a time, as a lease (ARCH-5, ADR-0017). */
export interface ShoppingService {
  /** The session that's on, for a pull, or undefined while there's none. */
  readonly current: () => ShoppingSession | undefined;
  /**
   * Starts a session in the place of the one that's open, whoever started
   * that. A start whose ID a session has already is a request that came twice,
   * and changes nothing.
   */
  readonly start: (start: StartShopping, startedBy: string) => void;
  /**
   * Ends the open session when it has this ID, and says whether it did. Any
   * other is over already or was never there, and that changes nothing.
   */
  readonly end: (id: string) => boolean;
  /**
   * Has the session that's on run out LEASE_HOURS after a push, when the push
   * came from the phone that started it. It opens no transaction, because it
   * runs inside the push's, and it tells nobody.
   */
  readonly renew: (push: SessionPush) => void;
}

/** Creates the shopping service: the sessions' rules, over the repo's SQL. */
export function createShoppingService({
  db,
  repo,
  clock,
  onChanged,
}: ShoppingServiceDependencies): ShoppingService {
  return {
    current: () => {
      const session = repo.findOpen();
      if (session === undefined || !isOnAt(session, clock())) return undefined;
      return {
        id: session.id,
        storeId: session.storeId,
        expiresAt: toWireInstant(session.expiresAt),
      };
    },
    start: (start, startedBy) => {
      const now = clock();
      // In one transaction, so that a start that fails part-way ends nothing
      // (DATA-7).
      const hasStarted = db.transaction((): boolean => {
        if (repo.has(start.id)) return false;
        const open = repo.findOpen();
        if (open !== undefined) repo.setEnded(open.id, endOf(open, now));
        repo.insert({
          ...start,
          startedBy,
          startedAt: now,
          expiresAt: leaseFrom(now),
        });
        return true;
      })();
      if (hasStarted) onChanged();
    },
    end: (id) => {
      const open = repo.findOpen();
      if (open?.id !== id) return false;
      repo.setEnded(id, endOf(open, clock()));
      onChanged();
      return true;
    },
    renew: ({ actor, devices, at }) => {
      const session = repo.findOpen();
      if (session === undefined || !isOnAt(session, at)) return;
      // By login and device together: the wall is signed in as one of us, and
      // what's added there says nothing of the phone in the store.
      if (session.startedBy !== actor) return;
      if (!devices.includes(session.device)) return;
      repo.setExpiry(session.id, leaseFrom(at));
    },
  };
}

function leaseFrom(instant: Temporal.Instant): Temporal.Instant {
  return instant.add({ hours: LEASE_HOURS });
}

/** Whether an open session hasn't run out yet. */
function isOnAt(session: OpenSession, instant: Temporal.Instant): boolean {
  return Temporal.Instant.compare(instant, session.expiresAt) < 0;
}

/**
 * When an open session is over, if it's ended now: now, or when it ran out if
 * it had. The rows say when we shopped, and a phone that was put away without
 * Done shopping is found out only by the next start, perhaps days later.
 */
function endOf(session: OpenSession, now: Temporal.Instant): Temporal.Instant {
  return isOnAt(session, now) ? now : session.expiresAt;
}
