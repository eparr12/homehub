import type Database from 'better-sqlite3';
import type {
  Staple,
  StaplePlacement,
} from '../../../shared/grocery/staples.ts';
import { toEpochMilliseconds, toInstant } from './instants.ts';

/** A staple with the version of the push that last changed it (SYNC-5). */
export interface ChangedStaple {
  readonly syncVersion: number;
  readonly staple: Staple;
}

/** The staples catalog's reads and writes. */
export interface CatalogRepo {
  /** The staple with this ID, or undefined when there's none. */
  readonly get: (id: string) => Staple | undefined;
  /**
   * The staple under this name, in any letter case, or undefined when there's
   * none. Only the letters A to Z have another case here.
   */
  readonly findByName: (name: string) => Staple | undefined;
  /**
   * Stores the staple whole, new or over its ID's row, at `syncVersion`. A
   * name that another staple has throws.
   */
  readonly upsert: (staple: Staple, syncVersion: number) => void;
  /**
   * The staples changed after version `since`, with their versions, oldest
   * change first and then by ID, in pages of whole versions, as repo.ts's
   * listItemsChangedSince makes them.
   */
  readonly listChangedSince: (
    since: number,
    pageSize: number,
  ) => readonly ChangedStaple[];
  /** Whether any staple changed after version `since`. */
  readonly hasChangedSince: (since: number) => boolean;
}

// A catalog_items row as the statements below write and read it, unchecked in
// or out, for repo.ts's reasons: after a rollback, an older image reads the
// rows that a newer one wrote.
interface StapleRow {
  readonly id: string;
  readonly name: string;
  readonly category: Staple['category'];
  readonly purchase_count: number;
  readonly last_purchased_at: number | null;
  readonly placement: StaplePlacement;
}

interface VersionedStapleRow extends StapleRow {
  readonly sync_version: number;
}

interface PageParameters {
  readonly since: number;
  readonly pageSize: number;
}

interface FoundRow {
  readonly found: 1;
}

const SELECT_STAPLE_SQL = `
  SELECT id, name, category, purchase_count, last_purchased_at, placement
  FROM catalog_items
  WHERE id = ?`;

/**
 * findByName's query, exported so that a test can read its plan. The column's
 * own NOCASE compares the names, and its UNIQUE is the index that finds them
 * (DATA-8), so this finds a staple exactly when a second one under the name
 * would be refused.
 */
export const STAPLE_BY_NAME_SQL = `
  SELECT id, name, category, purchase_count, last_purchased_at, placement
  FROM catalog_items
  WHERE name = ?`;

// ON CONFLICT names the ID alone, and INSERT OR REPLACE won't do: for a name
// that's taken, it would delete the staple that has it, with its count.
const UPSERT_STAPLE_SQL = `
  INSERT INTO catalog_items (
    id, name, category, purchase_count, last_purchased_at, placement,
    sync_version
  ) VALUES (
    :id, :name, :category, :purchase_count, :last_purchased_at, :placement,
    :sync_version
  )
  ON CONFLICT (id) DO UPDATE SET
    name = excluded.name,
    category = excluded.category,
    purchase_count = excluded.purchase_count,
    last_purchased_at = excluded.last_purchased_at,
    placement = excluded.placement,
    sync_version = excluded.sync_version`;

/**
 * The pull's query for the staples, exported so that a test can read its plan.
 * repo.ts's ITEMS_CHANGED_SINCE_SQL is the same over grocery_items, and says
 * why a page runs on to the end of its last version.
 */
export const STAPLES_CHANGED_SINCE_SQL = `
  SELECT id, name, category, purchase_count, last_purchased_at, placement,
    sync_version
  FROM catalog_items
  WHERE sync_version > :since
    AND sync_version <= coalesce(
      (SELECT sync_version FROM catalog_items
       WHERE sync_version > :since
       ORDER BY sync_version
       LIMIT 1 OFFSET :pageSize - 1),
      (SELECT max(sync_version) FROM catalog_items))
  ORDER BY sync_version, id`;

/** hasChangedSince's query, exported so that a test can read its plan. */
export const ANY_STAPLE_CHANGED_SINCE_SQL = `
  SELECT 1 AS found FROM catalog_items WHERE sync_version > ? LIMIT 1`;

/**
 * Creates the catalog's repo: the SQL for catalog_items, and no rules
 * (ARCH-5). Like the grocery repo, it opens no transaction, and prepares its
 * statements once, here, so `db` must be one that migrate() has run on.
 */
export function createCatalogRepo(db: Database.Database): CatalogRepo {
  const selectStaple = db.prepare<[string], StapleRow>(SELECT_STAPLE_SQL);
  const selectByName = db.prepare<[string], StapleRow>(STAPLE_BY_NAME_SQL);
  const upsertRow = db.prepare<VersionedStapleRow>(UPSERT_STAPLE_SQL);
  const selectChanges = db.prepare<PageParameters, VersionedStapleRow>(
    STAPLES_CHANGED_SINCE_SQL,
  );
  const selectAnyChange = db.prepare<[number], FoundRow>(
    ANY_STAPLE_CHANGED_SINCE_SQL,
  );
  return {
    get: (id) => {
      const row = selectStaple.get(id);
      return row === undefined ? undefined : toStaple(row);
    },
    findByName: (name) => {
      const row = selectByName.get(name);
      return row === undefined ? undefined : toStaple(row);
    },
    upsert: (staple, syncVersion) => {
      upsertRow.run(toRow(staple, syncVersion));
    },
    listChangedSince: (since, pageSize) =>
      selectChanges.all({ since, pageSize }).map((row) => ({
        syncVersion: row.sync_version,
        staple: toStaple(row),
      })),
    hasChangedSince: (since) => selectAnyChange.get(since) !== undefined,
  };
}

function toRow(staple: Staple, syncVersion: number): VersionedStapleRow {
  return {
    id: staple.id,
    name: staple.name,
    category: staple.category,
    purchase_count: staple.purchaseCount,
    last_purchased_at:
      staple.lastPurchasedAt === null
        ? null
        : toEpochMilliseconds(staple.lastPurchasedAt),
    placement: staple.placement,
    sync_version: syncVersion,
  };
}

function toStaple(row: StapleRow): Staple {
  return {
    id: row.id,
    name: row.name,
    category: row.category,
    purchaseCount: row.purchase_count,
    lastPurchasedAt:
      row.last_purchased_at === null ? null : toInstant(row.last_purchased_at),
    placement: row.placement,
  };
}
