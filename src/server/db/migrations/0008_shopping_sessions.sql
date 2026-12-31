-- Each time that one of us started shopping while the server could be reached:
-- a lease, which the wall shows a banner for until someone ends it or it runs
-- out. It isn't tied to the phone's connection, which drops in the store.
--
-- As in 0002, a CHECK would hold only what can never be right (DATA-12), and
-- none compares the times, because the server's clock can be set back. No
-- column has a DEFAULT. The rows aren't synced: a pull brings the one session
-- that's on, so they have no sync_version and no tombstones.
CREATE TABLE shopping_sessions (
  -- Made by the phone, so that it can end a session whose start it never got
  -- an answer to.
  id TEXT NOT NULL PRIMARY KEY,
  -- No foreign key: a phone can start at a store that it hasn't sent yet, or
  -- at one that the server refused.
  store_id TEXT NOT NULL,
  -- Whose phone it is. A push from it renews the lease, and one from another
  -- device of the same login doesn't: the wall has one of our two logins.
  started_by TEXT NOT NULL,
  device TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  -- NULL until it's ended, also once it has run out: then the next start ends
  -- it, or an end that comes late.
  ended_at INTEGER
) STRICT;

-- One session at a time, whoever started it. It holds a row for the session
-- that nobody has ended and for no other, so it finds that one too.
CREATE UNIQUE INDEX shopping_sessions_one_open
  ON shopping_sessions ((ended_at IS NULL))
  WHERE ended_at IS NULL;
