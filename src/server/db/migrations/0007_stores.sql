-- The stores that we shop at, each with the order of its aisles, and the store
-- that an item is for.
--
-- As in 0002, a CHECK holds only what can never be right and has a name
-- (DATA-12), and no column has a DEFAULT.
CREATE TABLE stores (
  id TEXT NOT NULL PRIMARY KEY,
  name TEXT NOT NULL,
  -- The keys of the categories in the order in which we pass them there, as a
  -- JSON array. One column and not a table of aisles, because an order is only
  -- ever read and replaced whole. What's in it is for the shared schemas.
  aisle_order TEXT NOT NULL
    CONSTRAINT aisle_order_is_json CHECK (json_valid(aisle_order)),
  -- A removed store stays as a tombstone, so that a pull returns it (SYNC-6).
  is_deleted INTEGER NOT NULL
    CONSTRAINT is_deleted_0_or_1 CHECK (is_deleted IN (0, 1)),
  -- The version of the push that last changed the row (SYNC-5), as in
  -- grocery_items.
  sync_version INTEGER NOT NULL
    CONSTRAINT sync_version_at_least_1 CHECK (sync_version >= 1)
) STRICT;

-- For the pull, as grocery_items_by_sync_version is.
CREATE INDEX stores_by_sync_version
  ON stores (sync_version, id);

-- NULL for any store, which every item so far is for. It can be NULL because an
-- older image, after a rollback, adds items without it. No foreign key: an item
-- can name a store whose own AddStore was refused, and a push that broke a key
-- would fail as a whole, and so would each retry, with all of that device's
-- later changes stuck behind it. The screens read a store they don't know as
-- any store.
ALTER TABLE grocery_items ADD COLUMN store_id TEXT;
