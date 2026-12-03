-- The grocery list, and the record of every mutation the server has processed.
--
-- A CHECK holds only what can never be right, and has a name, which SQLite
-- puts in the error, so a log line says which rule a write broke (DATA-12).
-- A limit that may grow, such as a name's length, the largest quantity, the
-- categories, the short-name and device patterns, an ID's shape or the
-- reasons, lives in the shared schemas alone, because SQLite can't change a
-- CHECK without rebuilding the table. No column has a DEFAULT, so a write
-- that leaves a required column out fails.

-- groceryItemSchema's fields, with instants as epoch milliseconds (DATA-3).
-- A deleted item stays as a tombstone, so that a pull returns it (SYNC-6).
-- No CHECK compares the times: changes apply in the order the server
-- receives them, not by their clocks, so updated_at can be before added_at.
CREATE TABLE grocery_items (
  id TEXT NOT NULL PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  quantity INTEGER NOT NULL
    CONSTRAINT quantity_at_least_1 CHECK (quantity >= 1),
  notes TEXT NOT NULL,
  status TEXT NOT NULL
    CONSTRAINT status_needed_or_purchased
    CHECK (status IN ('needed', 'purchased')),
  added_by TEXT NOT NULL,
  device TEXT NOT NULL,
  added_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  purchased_at INTEGER,
  is_deleted INTEGER NOT NULL
    CONSTRAINT is_deleted_0_or_1 CHECK (is_deleted IN (0, 1)),
  -- The version of the push that last changed the row (SYNC-5). A new device
  -- pulls every row above 0, so a row at 0 would reach nobody.
  sync_version INTEGER NOT NULL
    CONSTRAINT sync_version_at_least_1 CHECK (sync_version >= 1),
  -- The reducer's rule, so that a write that breaks it fails here instead of
  -- reaching every device.
  CONSTRAINT purchased_at_exactly_when_purchased
    CHECK ((purchased_at IS NOT NULL) = (status = 'purchased'))
) STRICT;

-- For the pull: the rows above a version, by version and then ID. With the id
-- in the index, the plan is one search of it; without, SQLite sorts the IDs
-- in a temporary B-tree. Rebuilding the table drops the index, so a migration
-- that rebuilds it creates the index again.
CREATE INDEX grocery_items_by_sync_version
  ON grocery_items (sync_version, id);

-- Each mutation ID the server has processed, with its result, so that a retry
-- gets the recorded answer and no mutation applies twice (SYNC-4). Only
-- applied and rejected are stored: duplicate is the answer to a retry.
CREATE TABLE processed_mutations (
  mutation_id TEXT NOT NULL PRIMARY KEY,
  status TEXT NOT NULL
    CONSTRAINT status_applied_or_rejected
    CHECK (status IN ('applied', 'rejected')),
  reason TEXT,
  processed_at INTEGER NOT NULL,
  CONSTRAINT reason_exactly_when_rejected
    CHECK ((reason IS NOT NULL) = (status = 'rejected'))
) STRICT;
