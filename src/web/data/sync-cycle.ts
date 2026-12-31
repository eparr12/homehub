import { MAX_PUSH_MUTATIONS } from '../../shared/grocery/sync.ts';
import {
  type GroceryDb,
  type KeptCatalog,
  type KeptStores,
  type OutboxEntry,
  readMeta,
} from './grocery-db.ts';
import type { Now } from './now.ts';
import { refreshItems } from './replay.ts';
import { keepSession, sendEnds } from './shopping-session.ts';
import type {
  PullAnswer,
  PushAnswer,
  SyncAnswer,
  SyncApi,
} from './sync-api.ts';
import type { SyncOutcome } from './sync-manager.ts';

/** What one sync needs from main.tsx (TS-11). */
export interface SyncCycleDependencies {
  readonly db: GroceryDb;
  readonly api: SyncApi;
  readonly now: Now;
}

// A request's answer that isn't ok: what ends a sync early.
type SyncProblem = Exclude<SyncAnswer<unknown>, { readonly kind: 'ok' }>;
type PushResult = PushAnswer['results'][number];

/** An entry the push sent, with the server's answer to it. */
interface AnsweredEntry {
  readonly entry: OutboxEntry;
  readonly result: PushResult;
}

/** What the push came to: the entries it got answers for, and the problem that ended it, if one did. */
interface PushReport {
  readonly answered: readonly AnsweredEntry[];
  readonly problem: SyncProblem | undefined;
}

/** What settling needs, with the pull's last page. */
interface Settlement {
  readonly answered: readonly AnsweredEntry[];
  /** Whether the push and the ends of shopping went through, which lastSyncedAt says. */
  readonly isSent: boolean;
  readonly now: Now;
}

/** What the device has of the server's, which says where its next pull starts. */
interface Pulled {
  /**
   * The items' cursor. The staples have one of their own (ADR-0013), and so do
   * the stores (ADR-0016).
   */
  readonly cursor: number;
  readonly catalog: KeptCatalog;
  readonly stores: KeptStores;
}

// A device with no cursor has no server row yet, and pulls them all.
const FIRST_CURSOR = 0;
// The same for the staples, which an app from before them never pulled.
const NO_CATALOG: KeptCatalog = { cursor: FIRST_CURSOR, staples: [] };
// And for the stores.
const NO_STORES: KeptStores = { cursor: FIRST_CURSOR, stores: [] };
// Below every seq: the outbox numbers its entries from 1.
const BEFORE_FIRST_SEQ = 0;
const SYNCED: SyncOutcome = { kind: 'synced' };
const RETRY: SyncOutcome = { kind: 'retry' };
const UNREADABLE = { kind: 'unreadable' } as const;

/**
 * One sync, the cycle that sync-manager.ts runs: it learns the short name on
 * a device's first sync, pushes the outbox, sends the ends of shopping that
 * wait, pulls every page and settles the push's answers with the last page. It
 * never makes a request inside a Dexie transaction (SYNC-1), answers what the
 * requests came to (TS-7), and throws only when the database fails, which the
 * manager logs once and retries (OBS-3).
 */
export async function runSyncCycle({
  db,
  api,
  now,
}: SyncCycleDependencies): Promise<SyncOutcome> {
  const meProblem = await learnShortName(db, api);
  if (meProblem !== undefined) return outcomeOf(meProblem);
  const push = await pushOutbox(db, api);
  // A batch the server can't take waits with every later change behind it,
  // so a 5xx still pulls, or the list would go stale too, with nothing on the
  // screen to say so. With no answer, the server isn't there to ask.
  if (push.problem !== undefined && push.problem.kind !== 'failed') {
    return outcomeOf(push.problem);
  }
  // Before the pull, whose session is then never one that this device has
  // ended. An end waits for no change to the list, so a push that got a 5xx
  // doesn't hold it back, and a 5xx to an end still pulls, as one to the push.
  const endProblem = await sendEnds(db, api);
  if (endProblem?.kind === 'no-answer') return outcomeOf(endProblem);
  const isSent = push.problem === undefined && endProblem === undefined;
  const pullProblem = await pullAndSettle(db, api, {
    answered: push.answered,
    isSent,
    now,
  });
  // A stopped pull wins over a push or an end that only got a 5xx.
  if (pullProblem !== undefined) return outcomeOf(pullProblem);
  return isSent ? SYNCED : RETRY;
}

/**
 * Asks the server who the user is when meta has no short name yet, and keeps
 * it, so a 401 says the login isn't allowed before anything else is sent.
 * Answers the problem that ends the sync, if there is one.
 */
async function learnShortName(
  db: GroceryDb,
  api: SyncApi,
): Promise<SyncProblem | undefined> {
  if ((await readMeta(db, 'shortName')) !== undefined) return undefined;
  const answer = await api.me();
  if (answer.kind !== 'ok') return answer;
  await db.meta.put({ key: 'shortName', value: answer.body.shortName });
  return undefined;
}

/**
 * Sends the outbox oldest first, MAX_PUSH_MUTATIONS entries at a time, each
 * batch above the last entry sent, until no entry is left or a problem ends
 * the push. Settles nothing: each entry stays in the outbox, and the screens
 * keep showing it, until the pull's last page holds the server's rows.
 */
async function pushOutbox(db: GroceryDb, api: SyncApi): Promise<PushReport> {
  const answered: AnsweredEntry[] = [];
  let lastSeq = BEFORE_FIRST_SEQ;
  for (;;) {
    const batch = await db.outbox
      .where('seq')
      .above(lastSeq)
      .limit(MAX_PUSH_MUTATIONS)
      .toArray();
    const last = batch.at(-1);
    if (last === undefined) return { answered, problem: undefined };
    const answer = await api.push(batch.map(({ intent }) => intent));
    if (answer.kind !== 'ok') return { answered, problem: answer };
    const pairs = pairResults(batch, answer.body.results);
    if (pairs === undefined) return { answered, problem: UNREADABLE };
    answered.push(...pairs);
    lastSeq = last.seq;
  }
}

/**
 * Each entry with its result, in the batch's order, or undefined unless
 * there's exactly one result for each entry: one too many is as unreadable
 * as one too few.
 */
function pairResults(
  batch: readonly OutboxEntry[],
  results: readonly PushResult[],
): AnsweredEntry[] | undefined {
  if (results.length > batch.length) return undefined;
  const pairs: AnsweredEntry[] = [];
  for (const [index, entry] of batch.entries()) {
    const result = results[index];
    if (result === undefined) return undefined;
    pairs.push({ entry, result });
  }
  return pairs;
}

/**
 * Pulls from the stored cursors until a page that says no more are waiting
 * has been stored, and settles with it. Answers the problem that ends the
 * pull, if there is one; the pages stored before it stay.
 */
async function pullAndSettle(
  db: GroceryDb,
  api: SyncApi,
  settlement: Settlement,
): Promise<SyncProblem | undefined> {
  for (;;) {
    const from = await readPulled(db);
    const answer = await api.pull(
      from.cursor,
      from.catalog.cursor,
      from.stores.cursor,
    );
    if (answer.kind !== 'ok') return answer;
    if (await storePage(db, from, answer.body, settlement)) return undefined;
  }
}

async function readPulled(db: GroceryDb): Promise<Pulled> {
  const cursor = (await readMeta(db, 'cursor')) ?? FIRST_CURSOR;
  const catalog = (await readMeta(db, 'catalog')) ?? NO_CATALOG;
  const stores = (await readMeta(db, 'stores')) ?? NO_STORES;
  return { cursor, catalog, stores };
}

function isAtSameCursors(a: Pulled, b: Pulled): boolean {
  return (
    a.cursor === b.cursor &&
    a.catalog.cursor === b.catalog.cursor &&
    a.stores.cursor === b.stores.cursor
  );
}

/**
 * Stores the page in one transaction: its rows as they came, its cursor and
 * the screens' rows for its items, rebuilt with the unsent changes on top
 * (SYNC-8), its staples, its stores, the shopping session that's on, and with
 * the last page, the push's answers. A page is dropped once any of the three
 * cursors that it was asked from has moved: another tab of the app shares the
 * database, and a slower tab's older page would put its rows over newer ones
 * and move the cursor back. Answers whether the pull is done.
 */
function storePage(
  db: GroceryDb,
  from: Pulled,
  page: PullAnswer,
  settlement: Settlement,
): Promise<boolean> {
  return db.transaction(
    'rw',
    [db.meta, db.serverItems, db.outbox, db.rejected, db.items],
    async () => {
      const kept = await readPulled(db);
      if (!isAtSameCursors(kept, from)) return false;
      await db.serverItems.bulkPut(page.items);
      await db.meta.put({ key: 'cursor', value: page.cursor });
      await storeStaples(db, kept.catalog, page.catalog);
      await storeStores(db, kept.stores, page.stores);
      await keepSession(db, page.shoppingSession);
      await refreshItems(
        db,
        page.items.map(({ id }) => id),
      );
      if (page.hasMore) return false;
      await settle(db, settlement);
      return true;
    },
  );
}

/**
 * Inside the page's transaction: joins its staples to the kept ones by ID,
 * each in its earlier one's place, with their cursor. A page with no staple
 * leaves the row unwritten, because a live query runs again for every write
 * to the row it reads, and so does an answer with no catalog, from a server
 * from before the staples.
 */
async function storeStaples(
  db: GroceryDb,
  kept: KeptCatalog,
  page: PullAnswer['catalog'],
): Promise<void> {
  if (page === undefined || page.staples.length === 0) return;
  const staples = new Map(
    [...kept.staples, ...page.staples].map((staple) => [staple.id, staple]),
  );
  await db.meta.put({
    key: 'catalog',
    value: { cursor: page.cursor, staples: [...staples.values()] },
  });
}

/**
 * Inside the page's transaction: joins its stores to the kept ones, as
 * storeStaples does the staples, and leaves the row unwritten for a page with
 * none and for an answer from a server from before the stores.
 */
async function storeStores(
  db: GroceryDb,
  kept: KeptStores,
  page: PullAnswer['stores'],
): Promise<void> {
  if (page === undefined || page.stores.length === 0) return;
  const stores = new Map(
    [...kept.stores, ...page.stores].map((store) => [store.id, store]),
  );
  await db.meta.put({
    key: 'stores',
    value: { cursor: page.cursor, stores: [...stores.values()] },
  });
}

/**
 * Inside the last page's transaction: takes every answered entry that's still
 * in the outbox out of it, keeps each rejected one to show (SYNC-9), and
 * rebuilds the screens' rows for their items, which the server's rows now
 * hold. Only now, so that a change never leaves the screens before the pull
 * brings its row. One reading of the clock dates each rejection and, when all
 * that the device had to send went through, lastSyncedAt.
 */
async function settle(
  db: GroceryDb,
  { answered, isSent, now }: Settlement,
): Promise<void> {
  // As Date#toISOString writes it, with three fraction digits (sync.md, One
  // spelling).
  const settledAt = new Date(now()).toISOString();
  const unsettled = await stillInOutbox(db, answered);
  await db.outbox.bulkDelete(unsettled.map(({ entry }) => entry.seq));
  await db.rejected.bulkPut(
    unsettled.flatMap(({ entry, result }) =>
      result.status === 'rejected'
        ? [
            {
              seq: entry.seq,
              intent: entry.intent,
              reason: result.reason,
              rejectedAt: settledAt,
            },
          ]
        : [],
    ),
  );
  await refreshItems(db, [
    ...new Set(unsettled.map(({ entry }) => entry.intent.itemId)),
  ]);
  if (isSent) await db.meta.put({ key: 'lastSyncedAt', value: settledAt });
}

/**
 * The answered entries that the outbox still holds. Two tabs push the same
 * entries and the server answers both alike (SYNC-4), so one that has left
 * was settled by the other tab, which kept what it had to show, and that may
 * have been dismissed since.
 */
async function stillInOutbox(
  db: GroceryDb,
  answered: readonly AnsweredEntry[],
): Promise<AnsweredEntry[]> {
  const entries = await db.outbox.bulkGet(
    answered.map(({ entry }) => entry.seq),
  );
  return answered.filter((_, index) => entries[index] !== undefined);
}

/** What a request's problem means for the sync (SYNC-9). */
function outcomeOf(problem: SyncProblem): SyncOutcome {
  switch (problem.kind) {
    // A 4xx, or an answer only a newer server sends: nothing syncs until a
    // restart or Try again, and the answer says why.
    case 'refused':
    case 'unreadable':
      return { kind: 'stopped', why: problem };
    case 'failed':
    case 'no-answer':
      return RETRY;
  }
}
