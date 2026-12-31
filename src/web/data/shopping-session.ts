import type { GroceryActionResult } from './grocery-actions.ts';
import { type GroceryDb, readMeta } from './grocery-db.ts';
import type { LocalSession } from './local-session.ts';
import type { SyncAnswer, SyncApi } from './sync-api.ts';

/**
 * Tells the server of the trip that this device is on, so that the wall says
 * so. It asks at once and once, and keeps nothing to send later: a start that
 * went out late would put up a banner for a trip that's over.
 */
export type TellOfTrip = () => Promise<GroceryActionResult<'wall-not-told'>>;

/** What telling of a trip needs from its caller (TS-11). */
export interface TellOfTripDependencies {
  readonly db: GroceryDb;
  readonly api: SyncApi;
}

/** What keeps an end for the next sync: the server failed, or never answered. */
type EndProblem = Extract<
  SyncAnswer<unknown>,
  { readonly kind: 'failed' | 'no-answer' }
>;

const OK = { ok: true } as const;
const WALL_NOT_TOLD = { ok: false, reason: 'wall-not-told' } as const;

/** Creates tellOfTrip over the device's database and the sync's requests. */
export function createTellOfTrip({
  db,
  api,
}: TellOfTripDependencies): TellOfTrip {
  return async () => {
    const trip = await readMeta(db, 'trip');
    const device = await readMeta(db, 'deviceName');
    if (trip?.sessionId === undefined || device === undefined) return OK;
    const answer = await api.startShopping({
      id: trip.sessionId,
      storeId: trip.storeId,
      device,
    });
    if (answer.kind === 'ok') return OK;
    // It can take 15 s to fail. By then its trip can be over, or another can be
    // on in its place, and for neither would it be true.
    const current = await readMeta(db, 'trip');
    return current?.sessionId === trip.sessionId ? WALL_NOT_TOLD : OK;
  };
}

/**
 * Inside a transaction on meta: puts the session behind the ones that this
 * device has ended and the server hasn't heard of, once.
 */
export async function queueEnd(db: GroceryDb, id: string): Promise<void> {
  const ended = await readEnded(db);
  if (ended.includes(id)) return;
  await db.meta.put({ key: 'endedSessions', value: [...ended, id] });
}

/**
 * The shopping session that's on, as this device has it: the one that the last
 * pull left, unless this device has ended it since. Whether it has run out is
 * for the caller's clock to say.
 */
export function readSession(db: GroceryDb): Promise<LocalSession | undefined> {
  // One transaction, so both reads see the same moment: between them, a sync
  // can take the end off its list and the session with it.
  return db.transaction('r', db.meta, async () => {
    const session = await readMeta(db, 'shoppingSession');
    const ended = await readEnded(db);
    if (session === undefined || ended.includes(session.id)) return undefined;
    return session;
  });
}

/**
 * Inside a page's transaction: keeps the pull's session in place of the one
 * that's kept, or none. Every pull brings the session that's on again, and a
 * live query runs again for every write to a row it reads, so this writes only
 * once the ID or the expiry is another.
 */
export async function keepSession(
  db: GroceryDb,
  session: LocalSession | undefined,
): Promise<void> {
  const kept = await readMeta(db, 'shoppingSession');
  if (kept?.id === session?.id && kept?.expiresAt === session?.expiresAt) {
    return;
  }
  if (session === undefined) {
    await db.meta.delete('shoppingSession');
    return;
  }
  await db.meta.put({ key: 'shoppingSession', value: session });
}

/**
 * Ends each session that this device has ended on the server too, the oldest
 * first. At a 5xx or no answer it stops and answers which of the two it was,
 * and what's left waits for the next sync. Any other answer is the server's
 * last word on that end: sent again, a refused one would be refused for good
 * (SYNC-9).
 */
export async function sendEnds(
  db: GroceryDb,
  api: SyncApi,
): Promise<EndProblem | undefined> {
  for (;;) {
    const [oldest] = await readEnded(db);
    if (oldest === undefined) return undefined;
    const answer = await api.endShopping(oldest);
    if (answer.kind === 'failed' || answer.kind === 'no-answer') return answer;
    await settleEnd(db, oldest);
  }
}

/**
 * Takes the ended session off the list, and the kept one with it when it's that
 * one, in one transaction, or the session would be back on the screens between
 * the two. The list is read again there, because another end can have been
 * queued while this one was on its way.
 */
async function settleEnd(db: GroceryDb, id: string): Promise<void> {
  await db.transaction('rw', db.meta, async () => {
    const ended = await readEnded(db);
    await db.meta.put({
      key: 'endedSessions',
      value: ended.filter((waiting) => waiting !== id),
    });
    const kept = await readMeta(db, 'shoppingSession');
    if (kept?.id === id) await db.meta.delete('shoppingSession');
  });
}

/** The sessions that this device has ended and the server hasn't heard of, the oldest first. */
async function readEnded(db: GroceryDb): Promise<readonly string[]> {
  return (await readMeta(db, 'endedSessions')) ?? [];
}
