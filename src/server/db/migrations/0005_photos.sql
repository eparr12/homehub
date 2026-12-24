-- The photos, a row for each one whose files the server has made, the removed
-- ones included. A file that can't be used gets no row.
--
-- As in 0002, a CHECK holds only what can never be right and has a name
-- (DATA-12), and no column has a DEFAULT. The rest is for the code that writes
-- a row to check, such as the shape of an ID, a hash, a date or a shutter
-- speed, a text's length and the most keywords.
CREATE TABLE photos (
  id TEXT NOT NULL PRIMARY KEY,
  -- The original file's, in lowercase hex. One file is one photo, however
  -- often it comes.
  sha256 TEXT NOT NULL UNIQUE,
  -- The name that the file had in the inbox.
  file_name TEXT NOT NULL,
  -- The date and time by the camera's own clock, such as 2026-11-22T16:17:14.
  -- With no offset from UTC it's no instant, so it isn't in an _at column
  -- (DATA-3), and the day that the camera wrote is what gives a photo its
  -- season. NULL when the file has no date.
  taken_local TEXT,
  -- The photo's size as it's seen, upright. It tells a portrait from a
  -- landscape, so no column says which it is.
  width INTEGER NOT NULL CONSTRAINT width_at_least_1 CHECK (width >= 1),
  height INTEGER NOT NULL CONSTRAINT height_at_least_1 CHECK (height >= 1),
  -- From the camera to the ISO, what the file says of the shot, each NULL when
  -- it's missing. A 0 counts as missing, such as the aperture of a lens with
  -- no electronics. The table refuses one in the three numbers, and the code
  -- that writes a row keeps one out of the shutter, which is text.
  camera TEXT,
  lens TEXT,
  -- In millimeters.
  focal_length REAL
    CONSTRAINT focal_length_above_0 CHECK (focal_length > 0),
  -- The f-number.
  aperture REAL CONSTRAINT aperture_above_0 CHECK (aperture > 0),
  -- In seconds, as a photographer writes it, such as 1/250 or 0.5.
  shutter TEXT,
  iso INTEGER CONSTRAINT iso_at_least_1 CHECK (iso >= 1),
  -- A JSON list, empty when the file has none.
  keywords TEXT NOT NULL
    CONSTRAINT keywords_is_json CHECK (json_valid(keywords)),
  is_favorite INTEGER NOT NULL
    CONSTRAINT is_favorite_0_or_1 CHECK (is_favorite IN (0, 1)),
  -- Out of the rotation, because one of us removed it or a newer save took its
  -- place. The row and its files stay.
  is_removed INTEGER NOT NULL
    CONSTRAINT is_removed_0_or_1 CHECK (is_removed IN (0, 1)),
  created_at INTEGER NOT NULL
) STRICT;

-- For finding an older save: two files with one taken_local and one file_name
-- are one photo, saved again after another edit.
CREATE INDEX photos_by_taken_local ON photos (taken_local);
