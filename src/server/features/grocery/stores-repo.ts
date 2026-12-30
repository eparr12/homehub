import type Database from 'better-sqlite3';
import { z } from 'zod';
import type { Store } from '../../../shared/grocery/stores.ts';

/** A store with the version of the push that last changed it (SYNC-5). */
export interface ChangedStore {
  readonly syncVersion: number;
  readonly store: Store;
}

/** The stores' reads and writes. */
export interface StoresRepo {
  /** The store with this ID, removed or not, or undefined when there's none. */
  readonly get: (id: string) => Store | undefined;
  /** Stores the store whole, new or over its ID's row, at `syncVersion`. */
  readonly upsert: (store: Store, syncVersion: number) => void;
  /**
   * The stores changed after version `since`, with their versions, oldest
   * change first and then by ID, tombstones included (SYNC-6).
   */
  readonly listChangedSince: (since: number) => readonly ChangedStore[];
}

// A stores row as the statements below write and read it, unchecked in or out
// but for its JSON, for repo.ts's reasons: after a rollback, an older image
// reads the rows that a newer one wrote.
interface StoreRow {
  readonly id: string;
  readonly name: string;
  readonly aisle_order: string;
  readonly is_deleted: 0 | 1;
}

interface VersionedStoreRow extends StoreRow {
  readonly sync_version: number;
}

// The aisle_order column's JSON (TS-5): any texts, and not this image's
// categories, so that an aisle that a newer image wrote is kept.
const aisleOrderColumnSchema = z.array(z.string());

const SELECT_STORE_SQL = `
  SELECT id, name, aisle_order, is_deleted
  FROM stores
  WHERE id = ?`;

// ON CONFLICT DO UPDATE, for UPSERT_ITEM_SQL's reason in repo.ts.
const UPSERT_STORE_SQL = `
  INSERT INTO stores (id, name, aisle_order, is_deleted, sync_version)
  VALUES (:id, :name, :aisle_order, :is_deleted, :sync_version)
  ON CONFLICT (id) DO UPDATE SET
    name = excluded.name,
    aisle_order = excluded.aisle_order,
    is_deleted = excluded.is_deleted,
    sync_version = excluded.sync_version`;

/**
 * The pull's query for the stores, exported so that a test can read its plan.
 * It has no pages, and so no LIMIT, because we shop at a handful of stores, a
 * removed one included, and a pull that brings all of them brings little.
 */
export const STORES_CHANGED_SINCE_SQL = `
  SELECT id, name, aisle_order, is_deleted, sync_version
  FROM stores
  WHERE sync_version > ?
  ORDER BY sync_version, id`;

/**
 * Creates the stores' repo: the SQL for the stores table, and no rules
 * (ARCH-5). Like the grocery repo, it opens no transaction, and prepares its
 * statements once, here, so `db` must be one that migrate() has run on.
 */
export function createStoresRepo(db: Database.Database): StoresRepo {
  const selectStore = db.prepare<[string], StoreRow>(SELECT_STORE_SQL);
  const upsertRow = db.prepare<VersionedStoreRow>(UPSERT_STORE_SQL);
  const selectChanges = db.prepare<[number], VersionedStoreRow>(
    STORES_CHANGED_SINCE_SQL,
  );
  return {
    get: (id) => {
      const row = selectStore.get(id);
      return row === undefined ? undefined : toStore(row);
    },
    upsert: (store, syncVersion) => {
      upsertRow.run(toRow(store, syncVersion));
    },
    listChangedSince: (since) =>
      selectChanges
        .all(since)
        .map((row) => ({ syncVersion: row.sync_version, store: toStore(row) })),
  };
}

function toRow(store: Store, syncVersion: number): VersionedStoreRow {
  return {
    id: store.id,
    name: store.name,
    aisle_order: JSON.stringify(store.aisleOrder),
    is_deleted: store.isDeleted ? 1 : 0,
    sync_version: syncVersion,
  };
}

function toStore(row: StoreRow): Store {
  return {
    id: row.id,
    name: row.name,
    aisleOrder: aisleOrderColumnSchema.parse(JSON.parse(row.aisle_order)),
    isDeleted: row.is_deleted === 1,
  };
}
