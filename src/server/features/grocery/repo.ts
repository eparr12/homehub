import type Database from 'better-sqlite3';
import type { GroceryItem } from '../../../shared/grocery/item.ts';
import { toEpochMilliseconds, toInstant } from './instants.ts';

/** An item with the version of the push that last changed it (SYNC-5). */
export interface ChangedItem {
  readonly syncVersion: number;
  readonly item: GroceryItem;
}

/**
 * What the server did with a mutation, as processed_mutations keeps it.
 * Duplicate is the push's answer to a retry, never a stored result. The
 * reason is a string, not a RejectionReason, because after a rollback an
 * older image reads the reasons a newer one wrote.
 */
export type MutationResult =
  | { readonly status: 'applied' }
  | { readonly status: 'rejected'; readonly reason: string };

/** The grocery tables' reads and writes. */
export interface GroceryRepo {
  /** The item with this ID, deleted or not, or undefined when there's none. */
  readonly getItem: (id: string) => GroceryItem | undefined;
  /** Stores the item whole, new or over its ID's row, at `syncVersion`. */
  readonly upsertItem: (item: GroceryItem, syncVersion: number) => void;
  /**
   * The items changed after version `since`, with their versions, oldest
   * change first and then by ID, tombstones included (SYNC-6). A page holds
   * whole versions: at least pageSize items when that many are waiting, and
   * on to the end of the last one's version.
   */
  readonly listItemsChangedSince: (
    since: number,
    pageSize: number,
  ) => readonly ChangedItem[];
  /**
   * Whether any item, tombstones included, changed after version `since`:
   * whether a pull from `since` would bring anything.
   */
  readonly hasItemsChangedSince: (since: number) => boolean;
  /**
   * Adds 1 to sync_state's version and returns the new version, which a push
   * stamps on every row it changes (SYNC-5). Throws when sync_state has no
   * row.
   */
  readonly bumpSyncVersion: () => number;
  /**
   * sync_state's version as it stands, which is the last push's, or 0 before
   * the first. Throws when sync_state has no row.
   */
  readonly readSyncVersion: () => number;
  /** The result recorded for a mutation, or undefined when there's none. */
  readonly findMutation: (mutationId: string) => MutationResult | undefined;
  /** Records a mutation's result; a second record of its ID throws (SYNC-4). */
  readonly recordMutation: (
    mutationId: string,
    result: MutationResult,
    processedAt: Temporal.Instant,
  ) => void;
}

// A grocery_items row as the statements below write and read it: instants in
// epoch milliseconds (DATA-3), and is_deleted as 0 or 1, because
// better-sqlite3 binds no boolean. The repo checks no item against the shared
// schema, in or out: only it writes the table, and the table's CHECKs hold
// what these types promise (TS-5: inside the boundary, trust the types). A
// check would also break a rollback, in which an older image reads the rows a
// newer one wrote and stores one again when an intent changes it: its older
// schema would turn a category it doesn't know into a 500.
interface ItemRow {
  readonly id: string;
  readonly name: string;
  readonly category: GroceryItem['category'];
  readonly quantity: number;
  readonly notes: string;
  readonly status: GroceryItem['status'];
  readonly added_by: string;
  readonly device: string;
  readonly added_at: number;
  readonly updated_at: number;
  readonly purchased_at: number | null;
  readonly is_deleted: 0 | 1;
  readonly store_id: string | null;
}

// The row with the version of the push that last changed it (SYNC-5), as the
// upsert writes it and the pull reads it.
interface VersionedItemRow extends ItemRow {
  readonly sync_version: number;
}

interface PageParameters {
  readonly since: number;
  readonly pageSize: number;
}

interface FoundRow {
  readonly found: 1;
}

interface SyncStateRow {
  readonly version: number;
}

// reason_exactly_when_rejected gives a rejected row a reason and no other row
// one, so a row is one of these.
type MutationRow =
  | { readonly status: 'applied'; readonly reason: null }
  | { readonly status: 'rejected'; readonly reason: string };

interface ProcessedMutationRow {
  readonly mutation_id: string;
  readonly status: MutationResult['status'];
  readonly reason: string | null;
  readonly processed_at: number;
}

const SELECT_ITEM_SQL = `
  SELECT id, name, category, quantity, notes, status, added_by, device,
    added_at, updated_at, purchased_at, is_deleted, store_id
  FROM grocery_items
  WHERE id = ?`;

// Stamps the version it's given and compares nothing, neither versions nor
// times: which version a row gets is the service's rule, and changes apply in
// the order the server receives them. ON CONFLICT DO UPDATE changes the row in
// place, where INSERT OR REPLACE would delete it and insert another, under a
// new rowid, and with foreign keys on, that delete runs the ON DELETE action
// of any table that references grocery_items: in a trial, CASCADE removed the
// referencing rows. Nothing references grocery_items yet, so the rowid is what
// a test can see: under the upsert, a row stored again keeps it.
const UPSERT_ITEM_SQL = `
  INSERT INTO grocery_items (
    id, name, category, quantity, notes, status, added_by, device,
    added_at, updated_at, purchased_at, is_deleted, sync_version, store_id
  ) VALUES (
    :id, :name, :category, :quantity, :notes, :status, :added_by, :device,
    :added_at, :updated_at, :purchased_at, :is_deleted, :sync_version, :store_id
  )
  ON CONFLICT (id) DO UPDATE SET
    name = excluded.name,
    category = excluded.category,
    quantity = excluded.quantity,
    notes = excluded.notes,
    status = excluded.status,
    added_by = excluded.added_by,
    device = excluded.device,
    added_at = excluded.added_at,
    updated_at = excluded.updated_at,
    purchased_at = excluded.purchased_at,
    is_deleted = excluded.is_deleted,
    sync_version = excluded.sync_version,
    store_id = excluded.store_id`;

/**
 * The pull's query, exported so that a test can read its plan.
 *
 * The pull's cursor is a version, so a page that ended inside one would make
 * the next pull, which starts above the last version it saw, skip the rest of
 * it. So the first subquery finds the version of the row at pageSize, and the
 * page runs on to the end of that version; with less than a page waiting it
 * finds none, and max() takes everything. A page holds at least pageSize rows
 * when that many are waiting, and goes past it by fewer rows than its last
 * version holds.
 *
 * Each part searches grocery_items_by_sync_version, so nothing scans or sorts
 * (DATA-8). The index already gives the order that both ORDER BYs ask for, so
 * no test can see either go, but SQL promises no order without them.
 */
export const ITEMS_CHANGED_SINCE_SQL = `
  SELECT id, name, category, quantity, notes, status, added_by, device,
    added_at, updated_at, purchased_at, is_deleted, sync_version, store_id
  FROM grocery_items
  WHERE sync_version > :since
    AND sync_version <= coalesce(
      (SELECT sync_version FROM grocery_items
       WHERE sync_version > :since
       ORDER BY sync_version
       LIMIT 1 OFFSET :pageSize - 1),
      (SELECT max(sync_version) FROM grocery_items))
  ORDER BY sync_version, id`;

/**
 * hasItemsChangedSince's query, exported so that a test can read its plan.
 * It stops at the first row above `since` in grocery_items_by_sync_version,
 * one search of the index alone. Written as SELECT EXISTS (...), its plan
 * would start with SCAN CONSTANT ROW, which the plan test reads as a scan.
 */
export const ANY_ITEM_CHANGED_SINCE_SQL = `
  SELECT 1 AS found FROM grocery_items WHERE sync_version > ? LIMIT 1`;

// The overview's statement, under Versioning. It returns no row only when
// sync_state has none.
const BUMP_SYNC_VERSION_SQL = `
  UPDATE sync_state SET version = version + 1 WHERE id = 1 RETURNING version`;

const READ_SYNC_VERSION_SQL = 'SELECT version FROM sync_state WHERE id = 1';

const SELECT_MUTATION_SQL = `
  SELECT status, reason FROM processed_mutations WHERE mutation_id = ?`;

// A plain INSERT, never OR IGNORE, OR REPLACE or ON CONFLICT: a second record
// of one mutation ID throws on the primary key, and the first result stands.
// The push looks a mutation up before it applies it, and this is what fails if
// that ever slips (SYNC-4).
const INSERT_MUTATION_SQL = `
  INSERT INTO processed_mutations (mutation_id, status, reason, processed_at)
  VALUES (:mutation_id, :status, :reason, :processed_at)`;

/**
 * Creates the grocery repo: the SQL for grocery_items, processed_mutations
 * and sync_state, and no rules (ARCH-5). Its caller runs a push's reads and
 * writes, the version bump included, inside one db.transaction() of its own
 * (DATA-7), so the repo opens no transaction, reads no clock, bumps the
 * version only when asked, and trusts its arguments. It prepares each
 * statement once, here, and preparing one before its table exists throws, so
 * `db` must be one that migrate() has run on.
 */
export function createGroceryRepo(db: Database.Database): GroceryRepo {
  const selectItem = db.prepare<[string], ItemRow>(SELECT_ITEM_SQL);
  const upsertRow = db.prepare<VersionedItemRow>(UPSERT_ITEM_SQL);
  const selectChanges = db.prepare<PageParameters, VersionedItemRow>(
    ITEMS_CHANGED_SINCE_SQL,
  );
  const selectAnyChange = db.prepare<[number], FoundRow>(
    ANY_ITEM_CHANGED_SINCE_SQL,
  );
  const bumpVersion = db.prepare<[], SyncStateRow>(BUMP_SYNC_VERSION_SQL);
  const selectVersion = db.prepare<[], SyncStateRow>(READ_SYNC_VERSION_SQL);
  const selectMutation = db.prepare<[string], MutationRow>(SELECT_MUTATION_SQL);
  const insertMutation = db.prepare<ProcessedMutationRow>(INSERT_MUTATION_SQL);
  return {
    getItem: (id) => {
      const row = selectItem.get(id);
      return row === undefined ? undefined : toItem(row);
    },
    upsertItem: (item, syncVersion) => {
      upsertRow.run(toRow(item, syncVersion));
    },
    listItemsChangedSince: (since, pageSize) =>
      selectChanges
        .all({ since, pageSize })
        .map((row) => ({ syncVersion: row.sync_version, item: toItem(row) })),
    hasItemsChangedSince: (since) => selectAnyChange.get(since) !== undefined,
    bumpSyncVersion: () => {
      const row = bumpVersion.get();
      if (row === undefined) {
        // Nothing deletes the row, and a push must never go on with an
        // undefined version, so this is a bug, not an outcome (TS-7).
        throw new Error('sync_state has no row to bump');
      }
      return row.version;
    },
    readSyncVersion: () => {
      const row = selectVersion.get();
      // A bug, for the same reason (TS-7).
      if (row === undefined) throw new Error('sync_state has no row to read');
      return row.version;
    },
    findMutation: (mutationId) => {
      const row = selectMutation.get(mutationId);
      return row === undefined ? undefined : toResult(row);
    },
    recordMutation: (mutationId, result, processedAt) => {
      insertMutation.run({
        mutation_id: mutationId,
        status: result.status,
        reason: result.status === 'rejected' ? result.reason : null,
        processed_at: processedAt.epochMilliseconds,
      });
    },
  };
}

function toRow(item: GroceryItem, syncVersion: number): VersionedItemRow {
  return {
    id: item.id,
    name: item.name,
    category: item.category,
    quantity: item.quantity,
    notes: item.notes,
    status: item.status,
    added_by: item.addedBy,
    device: item.device,
    added_at: toEpochMilliseconds(item.addedAt),
    updated_at: toEpochMilliseconds(item.updatedAt),
    purchased_at:
      item.purchasedAt === null ? null : toEpochMilliseconds(item.purchasedAt),
    is_deleted: item.isDeleted ? 1 : 0,
    sync_version: syncVersion,
    store_id: item.storeId ?? null,
  };
}

function toItem(row: ItemRow): GroceryItem {
  return {
    id: row.id,
    name: row.name,
    category: row.category,
    quantity: row.quantity,
    notes: row.notes,
    status: row.status,
    addedBy: row.added_by,
    device: row.device,
    addedAt: toInstant(row.added_at),
    updatedAt: toInstant(row.updated_at),
    purchasedAt: row.purchased_at === null ? null : toInstant(row.purchased_at),
    isDeleted: row.is_deleted === 1,
    // Undefined and not null, so that JSON leaves it out of an item for any
    // store, as in an answer from before the stores.
    storeId: row.store_id ?? undefined,
  };
}

function toResult(row: MutationRow): MutationResult {
  return row.status === 'applied'
    ? { status: 'applied' }
    : { status: 'rejected', reason: row.reason };
}
