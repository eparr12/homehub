-- The staples catalog: a row for each name that we've bought, with how often
-- and when last, which is what the devices rank the staples by.
--
-- As in 0002, a CHECK holds only what can never be right and has a name
-- (DATA-12), and no column has a DEFAULT.
CREATE TABLE catalog_items (
  id TEXT NOT NULL PRIMARY KEY,
  -- As it was last bought. NOCASE makes milk and Milk one staple, for UNIQUE
  -- and for every comparison with the column. It folds the letters A to Z
  -- alone, so names that differ in an accented letter's case are two staples.
  name TEXT NOT NULL COLLATE NOCASE UNIQUE,
  category TEXT NOT NULL,
  purchase_count INTEGER NOT NULL
    CONSTRAINT purchase_count_at_least_0 CHECK (purchase_count >= 0),
  last_purchased_at INTEGER,
  -- ranked by its purchases, pinned ahead of every ranked one, or hidden.
  placement TEXT NOT NULL
    CONSTRAINT placement_ranked_pinned_or_hidden
    CHECK (placement IN ('ranked', 'pinned', 'hidden')),
  -- The version of the push that last changed the row (SYNC-5), as in
  -- grocery_items.
  sync_version INTEGER NOT NULL
    CONSTRAINT sync_version_at_least_1 CHECK (sync_version >= 1),
  -- A count falls back to 0 when a bought item is renamed and its purchase
  -- goes to the new name.
  CONSTRAINT last_purchased_at_exactly_when_purchased
    CHECK ((last_purchased_at IS NOT NULL) = (purchase_count > 0))
) STRICT;

-- For the pull, as grocery_items_by_sync_version is.
CREATE INDEX catalog_items_by_sync_version
  ON catalog_items (sync_version, id);

-- What we've bought so far, the removed items too, counted as catalog.ts
-- counts from here on: a purchase for each checked-off item, under its name,
-- but not one that comes less than 12 hours (43,200,000 ms) after the one
-- before it, which is the same trip's. With max() as the only min() or max(),
-- SQLite takes the plain columns from the row that holds it, so each staple
-- has the ID, the category and the version of the item that was bought last.
-- An item's ID, because SQLite makes no UUIDv7: one ID can name an item and a
-- staple, so nothing may look for both in one place. The versions can be old
-- ones, because every device asks for the staples from 0 at first.
INSERT INTO catalog_items (
  id, name, category, purchase_count, last_purchased_at, placement,
  sync_version
)
SELECT id, name, category, count(*) FILTER (WHERE is_new_trip),
  max(purchased_at), 'ranked', sync_version
FROM (
  SELECT id, name, category, purchased_at, sync_version,
    coalesce(purchased_at - lag(purchased_at) OVER by_name >= 43200000, 1)
      AS is_new_trip
  FROM grocery_items
  WHERE status = 'purchased'
  WINDOW by_name AS (PARTITION BY name COLLATE NOCASE ORDER BY purchased_at)
)
GROUP BY name COLLATE NOCASE;
