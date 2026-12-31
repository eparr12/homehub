import { copyFileSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  captureLogs,
  makeTempDir,
  openMigratedDatabase,
  openTestDatabase,
} from '../test-support.ts';
import { MIGRATIONS_DIR, migrate } from './migrator.ts';

interface TableInfo {
  readonly name: string;
  readonly strict: number;
}

interface ColumnInfo {
  readonly name: string;
  readonly type: string;
  readonly notnull: number;
  readonly defaultValue: string | null;
  readonly pk: number;
}

interface IndexInfo {
  readonly name: string;
  readonly unique: number;
  readonly partial: number;
}

// A row as the table holds it, with instants as epoch milliseconds (DATA-3).
// STRICT converts a value of the wrong type, or refuses it, before any CHECK
// runs, so a row meant to break one rule keeps every value's type right.
// Without store_id, as an image from before the stores writes a row.
interface ItemRow {
  readonly id: string;
  readonly name: string;
  readonly category: string;
  readonly quantity: number;
  readonly notes: string;
  readonly status: string;
  readonly added_by: string;
  readonly device: string;
  readonly added_at: number;
  readonly updated_at: number;
  readonly purchased_at: number | null;
  readonly is_deleted: number;
  readonly sync_version: number;
}

interface MutationRow {
  readonly mutation_id: string;
  readonly status: string;
  readonly reason: string | null;
  readonly processed_at: number;
}

// A rule as the table holds it, with each JSON column as its text (DATA-3).
interface ThemeRuleRow {
  readonly key: string;
  readonly name: string;
  readonly kind: string;
  readonly yearly_date: string;
  readonly lead_days: number | null;
  readonly trail_days: number | null;
  readonly priority: number;
  readonly enabled: number;
  readonly artwork: string;
  readonly quotes: string;
}

// A photo as the table holds it, with its keywords as their JSON text
// (DATA-3) and NULL for whatever its file doesn't have.
interface PhotoRow {
  readonly id: string;
  readonly sha256: string;
  readonly file_name: string;
  readonly taken_local: string | null;
  readonly width: number;
  readonly height: number;
  readonly camera: string | null;
  readonly lens: string | null;
  readonly focal_length: number | null;
  readonly aperture: number | null;
  readonly shutter: string | null;
  readonly iso: number | null;
  readonly keywords: string;
  readonly is_favorite: number;
  readonly is_removed: number;
  readonly created_at: number;
}

// A staple as the table holds it, with its last purchase in epoch
// milliseconds (DATA-3).
interface StapleRow {
  readonly id: string;
  readonly name: string;
  readonly category: string;
  readonly purchase_count: number;
  readonly last_purchased_at: number | null;
  readonly placement: string;
  readonly sync_version: number;
}

// A store as the table holds it, with the order of its aisles as its JSON
// text (DATA-3).
interface StoreRow {
  readonly id: string;
  readonly name: string;
  readonly aisle_order: string;
  readonly is_deleted: number;
  readonly sync_version: number;
}

// A shopping session as the table holds it, with its instants in epoch
// milliseconds (DATA-3), and NULL until it's ended.
interface SessionRow {
  readonly id: string;
  readonly store_id: string;
  readonly started_by: string;
  readonly device: string;
  readonly started_at: number;
  readonly expires_at: number;
  readonly ended_at: number | null;
}

// GLOB, not LIKE: in LIKE, the underscore in sqlite_ is a wildcard.
const USER_TABLES_SQL = `
  SELECT name, strict FROM pragma_table_list
  WHERE schema = 'main' AND type = 'table' AND name NOT GLOB 'sqlite_*'
  ORDER BY name`;
// table_xinfo, not table_info, which leaves out generated columns. "notnull"
// and "unique" need quotes: they're keywords.
const COLUMNS_SQL = `
  SELECT name, type, "notnull", dflt_value AS defaultValue, pk
  FROM pragma_table_xinfo(?)`;
// The primary key's own index is the columns test's to check. By name, because
// SQLite promises no order.
const INDEXES_SQL = `
  SELECT name, "unique", partial FROM pragma_index_list(?)
  WHERE origin <> 'pk' ORDER BY name`;
const INDEX_COLUMNS_SQL =
  'SELECT name FROM pragma_index_info(?) ORDER BY seqno';
const INDEX_ORIGINS_SQL = 'SELECT origin FROM pragma_index_list(?)';
const INSERT_ITEM_SQL = `
  INSERT INTO grocery_items (
    id, name, category, quantity, notes, status, added_by, device,
    added_at, updated_at, purchased_at, is_deleted, sync_version
  ) VALUES (
    :id, :name, :category, :quantity, :notes, :status, :added_by, :device,
    :added_at, :updated_at, :purchased_at, :is_deleted, :sync_version
  )`;
const INSERT_MUTATION_SQL = `
  INSERT INTO processed_mutations (mutation_id, status, reason, processed_at)
  VALUES (:mutation_id, :status, :reason, :processed_at)`;
const INSERT_THEME_RULE_SQL = `
  INSERT INTO theme_rules (
    key, name, kind, yearly_date, lead_days, trail_days, priority, enabled,
    artwork, quotes
  ) VALUES (
    :key, :name, :kind, :yearly_date, :lead_days, :trail_days, :priority,
    :enabled, :artwork, :quotes
  )`;
const INSERT_PHOTO_SQL = `
  INSERT INTO photos (
    id, sha256, file_name, taken_local, width, height, camera, lens,
    focal_length, aperture, shutter, iso, keywords, is_favorite, is_removed,
    created_at
  ) VALUES (
    :id, :sha256, :file_name, :taken_local, :width, :height, :camera, :lens,
    :focal_length, :aperture, :shutter, :iso, :keywords, :is_favorite,
    :is_removed, :created_at
  )`;
const INSERT_STAPLE_SQL = `
  INSERT INTO catalog_items (
    id, name, category, purchase_count, last_purchased_at, placement,
    sync_version
  ) VALUES (
    :id, :name, :category, :purchase_count, :last_purchased_at, :placement,
    :sync_version
  )`;
const INSERT_STORE_SQL = `
  INSERT INTO stores (id, name, aisle_order, is_deleted, sync_version)
  VALUES (:id, :name, :aisle_order, :is_deleted, :sync_version)`;
const INSERT_SESSION_SQL = `
  INSERT INTO shopping_sessions (
    id, store_id, started_by, device, started_at, expires_at, ended_at
  ) VALUES (
    :id, :store_id, :started_by, :device, :started_at, :expires_at, :ended_at
  )`;
// By rowid, which is the order that the migrations insert the rules in.
const SEEDED_RULES_SQL = `
  SELECT key, name, kind, yearly_date, lead_days, trail_days, priority, enabled
  FROM theme_rules ORDER BY rowid`;
const SEEDED_ARTWORK_SQL =
  'SELECT key, artwork FROM theme_rules ORDER BY rowid';

// The migration that makes the staples catalog and fills it from the list.
const CATALOG_MIGRATION = 6;
// The migration that makes the stores and gives each item a store_id.
const STORES_MIGRATION = 7;

const UPGRADED_AT = Temporal.Instant.from('2026-12-01T09:30:00Z');
const SYNC_VERSION_BEFORE_UPGRADE = 7;

const ADDED_AT = epochMs('2026-11-28T16:10:00.000Z');
const PURCHASED_AT = epochMs('2026-11-28T17:45:00.000Z');

const NEEDED_ITEM: ItemRow = {
  id: '019ad3c2-5e10-7a3b-8c4d-9e0f1a2b3c4d',
  name: 'Eggs',
  category: 'dairy',
  // At its lower bound, as sync_version is, so that a CHECK tightened by one
  // refuses the item.
  quantity: 1,
  notes: '',
  status: 'needed',
  added_by: 'alex',
  device: 'alex-phone',
  added_at: ADDED_AT,
  updated_at: ADDED_AT,
  purchased_at: null,
  is_deleted: 0,
  sync_version: 1,
};

// Checked off, then deleted: a tombstone keeps every field (SYNC-6).
const PURCHASED_DELETED_ITEM: ItemRow = {
  ...NEEDED_ITEM,
  status: 'purchased',
  updated_at: epochMs('2026-11-28T19:02:00.000Z'),
  purchased_at: PURCHASED_AT,
  is_deleted: 1,
  sync_version: 3,
};

// Each value set here is past one of today's limits in fields.ts, whose
// schemas refuse it.
const PAST_THE_LIMITS: ItemRow = {
  ...NEEDED_ITEM,
  id: 'NOT A UUIDV7',
  name: 'n'.repeat(81),
  notes: 'n'.repeat(501),
  quantity: 100,
  category: 'garden',
  added_by: 'Alex Example',
  // Too long, and uppercase.
  device: 'D'.repeat(33),
};

const APPLIED_MUTATION: MutationRow = {
  mutation_id: '019ad3c2-6a00-7b1c-9d2e-3f4a5b6c7d8e',
  status: 'applied',
  reason: null,
  processed_at: epochMs('2026-11-28T16:10:02.000Z'),
};

const REJECTED_MUTATION: MutationRow = {
  ...APPLIED_MUTATION,
  status: 'rejected',
  reason: 'item-deleted',
};

// The rules that the migrations seed, in their order, written out here apart
// from the SQL, so that a slip in either one fails a test.
const SEEDED_RULES: readonly Omit<ThemeRuleRow, 'artwork' | 'quotes'>[] = [
  {
    key: 'spring',
    name: 'Spring',
    kind: 'season',
    yearly_date: '{"type":"fixed","month":3,"day":20}',
    lead_days: null,
    trail_days: null,
    priority: 10,
    enabled: 1,
  },
  {
    key: 'summer',
    name: 'Summer',
    kind: 'season',
    yearly_date: '{"type":"fixed","month":6,"day":21}',
    lead_days: null,
    trail_days: null,
    priority: 10,
    enabled: 1,
  },
  {
    key: 'fall',
    name: 'Fall',
    kind: 'season',
    yearly_date: '{"type":"fixed","month":9,"day":22}',
    lead_days: null,
    trail_days: null,
    priority: 10,
    enabled: 1,
  },
  {
    key: 'winter',
    name: 'Winter',
    kind: 'season',
    yearly_date: '{"type":"fixed","month":12,"day":21}',
    lead_days: null,
    trail_days: null,
    priority: 10,
    enabled: 1,
  },
  {
    key: 'halloween',
    name: 'Halloween',
    kind: 'holiday',
    yearly_date: '{"type":"fixed","month":10,"day":31}',
    lead_days: 30,
    trail_days: 0,
    priority: 100,
    enabled: 1,
  },
  {
    key: 'thanksgiving',
    name: 'Thanksgiving',
    kind: 'holiday',
    yearly_date: '{"type":"nthWeekday","month":11,"weekday":4,"n":4}',
    lead_days: 6,
    trail_days: 0,
    priority: 100,
    enabled: 1,
  },
  {
    key: 'christmas',
    name: 'Christmas',
    kind: 'holiday',
    yearly_date: '{"type":"fixed","month":12,"day":25}',
    lead_days: 24,
    trail_days: 0,
    priority: 100,
    enabled: 1,
  },
  {
    key: 'newyear',
    name: "New Year's",
    kind: 'holiday',
    yearly_date: '{"type":"fixed","month":1,"day":1}',
    lead_days: 6,
    trail_days: 0,
    priority: 100,
    enabled: 1,
  },
  {
    key: 'july4',
    name: '4th of July',
    kind: 'holiday',
    yearly_date: '{"type":"fixed","month":7,"day":4}',
    lead_days: 5,
    trail_days: 1,
    priority: 100,
    enabled: 1,
  },
  {
    key: 'easter',
    name: 'Easter',
    kind: 'holiday',
    yearly_date: '{"type":"easter"}',
    lead_days: 6,
    trail_days: 0,
    priority: 100,
    enabled: 1,
  },
  {
    key: 'valentines',
    name: "Valentine's Day",
    kind: 'holiday',
    yearly_date: '{"type":"fixed","month":2,"day":14}',
    lead_days: 6,
    trail_days: 0,
    priority: 100,
    enabled: 1,
  },
  {
    key: 'presidentsday',
    name: "Presidents' Day",
    kind: 'holiday',
    yearly_date: '{"type":"nthWeekday","month":2,"weekday":1,"n":3}',
    lead_days: 0,
    trail_days: 0,
    priority: 100,
    enabled: 1,
  },
  {
    key: 'stpatricks',
    name: "St. Patrick's Day",
    kind: 'holiday',
    yearly_date: '{"type":"fixed","month":3,"day":17}',
    lead_days: 2,
    trail_days: 0,
    priority: 100,
    enabled: 1,
  },
  {
    key: 'mothersday',
    name: "Mother's Day",
    kind: 'holiday',
    yearly_date: '{"type":"nthWeekday","month":5,"weekday":7,"n":2}',
    lead_days: 2,
    trail_days: 0,
    priority: 100,
    enabled: 1,
  },
  {
    key: 'memorialday',
    name: 'Memorial Day',
    kind: 'holiday',
    yearly_date: '{"type":"lastWeekday","month":5,"weekday":1}',
    lead_days: 2,
    trail_days: 0,
    priority: 100,
    enabled: 1,
  },
  {
    key: 'fathersday',
    name: "Father's Day",
    kind: 'holiday',
    yearly_date: '{"type":"nthWeekday","month":6,"weekday":7,"n":3}',
    lead_days: 2,
    trail_days: 0,
    priority: 100,
    enabled: 1,
  },
  {
    key: 'laborday',
    name: 'Labor Day',
    kind: 'holiday',
    yearly_date: '{"type":"nthWeekday","month":9,"weekday":1,"n":1}',
    lead_days: 2,
    trail_days: 0,
    priority: 100,
    enabled: 1,
  },
  {
    key: 'columbusday',
    name: 'Columbus Day',
    kind: 'holiday',
    yearly_date: '{"type":"nthWeekday","month":10,"weekday":1,"n":2}',
    lead_days: 0,
    trail_days: 0,
    priority: 0,
    enabled: 1,
  },
  {
    key: 'veteransday',
    name: 'Veterans Day',
    kind: 'holiday',
    yearly_date: '{"type":"fixed","month":11,"day":11}',
    lead_days: 0,
    trail_days: 0,
    priority: 100,
    enabled: 1,
  },
];

// Each emoji is an escape, so that a migration file that lost one, to an
// editor's encoding for example, fails.
const SEEDED_ARTWORK = [
  { key: 'spring', artwork: '{"type":"emoji","emoji":"\u{1F337}"}' },
  { key: 'summer', artwork: '{"type":"emoji","emoji":"\u{1F31E}"}' },
  { key: 'fall', artwork: '{"type":"emoji","emoji":"\u{1F342}"}' },
  { key: 'winter', artwork: '{"type":"emoji","emoji":"\u{26C4}"}' },
  { key: 'halloween', artwork: '{"type":"emoji","emoji":"\u{1F383}"}' },
  { key: 'thanksgiving', artwork: '{"type":"emoji","emoji":"\u{1F983}"}' },
  { key: 'christmas', artwork: '{"type":"emoji","emoji":"\u{1F384}"}' },
  { key: 'newyear', artwork: '{"type":"emoji","emoji":"\u{1F389}"}' },
  { key: 'july4', artwork: '{"type":"emoji","emoji":"\u{1F386}"}' },
  { key: 'easter', artwork: '{"type":"emoji","emoji":"\u{1F423}"}' },
  { key: 'valentines', artwork: '{"type":"emoji","emoji":"\u{1F49D}"}' },
  { key: 'presidentsday', artwork: '{"type":"emoji","emoji":"\u{1F3A9}"}' },
  { key: 'stpatricks', artwork: '{"type":"emoji","emoji":"\u{1F340}"}' },
  { key: 'mothersday', artwork: '{"type":"emoji","emoji":"\u{1F490}"}' },
  { key: 'memorialday', artwork: '{"type":"emoji","emoji":"\u{1F33A}"}' },
  { key: 'fathersday', artwork: '{"type":"emoji","emoji":"\u{1F454}"}' },
  { key: 'laborday', artwork: '{"type":"emoji","emoji":"\u{1F528}"}' },
  { key: 'columbusday', artwork: '{"type":"emoji","emoji":"\u{26F5}"}' },
  { key: 'veteransday', artwork: '{"type":"emoji","emoji":"\u{1F985}"}' },
];

// A rule's quotes, read loosely: which fields each one has, and what they
// hold, is for a test to say.
const quotesSchema = z.array(z.record(z.string(), z.unknown()));

// A seeded quote's fields in their order, each with no space at either end,
// and the text 140 characters long at most.
const SEEDED_QUOTE: readonly (readonly [string, unknown])[] = [
  ['text', expect.stringMatching(/^(?=.{1,140}$)\S(.*\S)?$/)],
  ['author', expect.stringMatching(/^\S(.*\S)?$/)],
];

// Made up. Its lead and trail days are at their lower bound, so that a CHECK
// tightened by one refuses it, and its priority is above every seeded rule's,
// so that a CHECK at today's highest does too.
const HOLIDAY_RULE: ThemeRuleRow = {
  key: 'picnic',
  name: 'Picnic Day',
  kind: 'holiday',
  yearly_date: '{"type":"fixed","month":8,"day":1}',
  lead_days: 0,
  trail_days: 0,
  priority: 200,
  enabled: 1,
  artwork: '{"type":"emoji","emoji":"\u{1F9FA}"}',
  quotes: '[{"text":"Bring a blanket.","author":"Alex Example"}]',
};

// Made up, and off. A season lasts until the next one starts, so it has no
// lead or trail days.
const SEASON_RULE: ThemeRuleRow = {
  ...HOLIDAY_RULE,
  key: 'mud',
  name: 'Mud Season',
  kind: 'season',
  yearly_date: '{"type":"fixed","month":4,"day":1}',
  lead_days: null,
  trail_days: null,
  priority: 10,
  enabled: 0,
};

// Each value set here is past a limit that belongs to the schema that reads a
// rule.
const RULE_PAST_THE_LIMITS: ThemeRuleRow = {
  ...HOLIDAY_RULE,
  // Capitals, spaces and 510 characters.
  key: `Not A Key ${'k'.repeat(500)}`,
  name: 'n'.repeat(500),
  yearly_date: '{"type":"fullMoon","month":13}',
  lead_days: 9999,
  trail_days: 9999,
  priority: -5,
  artwork: '{"type":"image","file":"lanterns.webp"}',
  quotes: '[{"text":"","source":"A letter","year":1856}]',
};

// Made up, with everything a photo can have: a favorite that has been
// removed. Its numbers are the smallest whole ones, and below 1 where a
// fraction is allowed, so that a CHECK tightened by one refuses it.
const FULL_PHOTO: PhotoRow = {
  id: '01a2a4f4-3ec0-7b1d-8c2e-4f5a6b7c8d9e',
  sha256: 'a1b2c3d4'.repeat(8),
  file_name: 'IMG_0042.jpg',
  taken_local: '2026-11-22T16:17:14',
  width: 1,
  height: 1,
  camera: 'Example Camera',
  lens: 'Example 50mm F1.4',
  focal_length: 0.5,
  aperture: 0.5,
  shutter: '1/250',
  iso: 1,
  keywords: '["fall","Lake"]',
  is_favorite: 1,
  is_removed: 1,
  created_at: epochMs('2026-12-23T22:10:00.000Z'),
};

// The same photo, saved again after another edit: another file, so another
// hash.
const NEWER_SAVE: PhotoRow = {
  ...FULL_PHOTO,
  id: '01a2a4f5-2920-7c2e-9d3f-5a6b7c8d9e0f',
  sha256: 'e5f60718'.repeat(8),
  is_removed: 0,
  created_at: epochMs('2026-12-23T22:11:00.000Z'),
};

// From a file that says nothing of the shot. A portrait, so that a CHECK for
// landscape photos alone refuses it.
const BARE_PHOTO: PhotoRow = {
  ...FULL_PHOTO,
  taken_local: null,
  width: 4000,
  height: 6000,
  camera: null,
  lens: null,
  focal_length: null,
  aperture: null,
  shutter: null,
  iso: null,
  keywords: '[]',
  is_favorite: 0,
  is_removed: 0,
};

// Each value set here is past a limit that belongs to the code that writes a
// row.
const PHOTO_PAST_THE_LIMITS: PhotoRow = {
  ...FULL_PHOTO,
  id: 'NOT A UUIDV7',
  sha256: 'NOT A SHA-256',
  file_name: '',
  taken_local: 'last fall',
  width: 1_000_000,
  height: 1_000_000,
  camera: 'n'.repeat(500),
  lens: '',
  focal_length: 9999.5,
  aperture: 999.5,
  shutter: 'bulb',
  iso: 99_999_999,
  keywords: '{"season":"fall"}',
};

// Past the limits that the photo above doesn't reach: its empty texts are
// long here, its long one is empty, and the keywords are many. The aperture
// alone is missing, as with a lens with no electronics, and the row is older
// than the photo, as when a camera's clock runs ahead.
const PHOTO_PAST_THE_OTHER_LIMITS: PhotoRow = {
  ...FULL_PHOTO,
  file_name: 'n'.repeat(500),
  camera: '',
  lens: 'n'.repeat(500),
  aperture: null,
  keywords: JSON.stringify(Array.from({ length: 500 }, () => 'fall')),
  created_at: 0,
};

// Bought once, in the first push of all, so its count and its version are the
// lowest that a purchase can leave.
const BOUGHT_ONCE: StapleRow = {
  id: '019ad3c2-7b00-7d1e-8f2a-9e0f1a2b3c4d',
  name: 'Eggs',
  category: 'dairy',
  purchase_count: 1,
  last_purchased_at: PURCHASED_AT,
  placement: 'ranked',
  sync_version: 1,
};

// Its one purchase went to another name.
const HIDDEN_AT_0: StapleRow = {
  ...BOUGHT_ONCE,
  purchase_count: 0,
  last_purchased_at: null,
  placement: 'hidden',
};

// Each value set here is past one of today's limits, which the shared schemas
// hold. Its last purchase was at the epoch, as on a phone whose clock had been
// reset.
const STAPLE_PAST_THE_LIMITS: StapleRow = {
  ...BOUGHT_ONCE,
  id: 'NOT A UUIDV7',
  name: 'n'.repeat(81),
  category: 'garden',
  purchase_count: 1_000_000,
  last_purchased_at: 0,
  placement: 'pinned',
};

// Made up, and added in the first push of all, so its version is the lowest
// that a store can have.
const CORNER_MARKET: StoreRow = {
  id: '01a222b8-51e6-7a92-8c5d-3f0b7e9d4a61',
  name: 'Corner Market',
  aisle_order: '["produce","bakery","frozen"]',
  is_deleted: 0,
  sync_version: 1,
};

// It keeps the categories' own order, as a removed store keeps the order that
// it had.
const REMOVED_STORE: StoreRow = {
  ...CORNER_MARKET,
  aisle_order: '[]',
  is_deleted: 1,
};

// Each value set here is past one of today's limits, which the shared schemas
// hold: an aisle off the list, twice.
const STORE_PAST_THE_LIMITS: StoreRow = {
  ...CORNER_MARKET,
  id: 'NOT A UUIDV7',
  name: 'n'.repeat(41),
  aisle_order: '["garden","garden"]',
};

// Past the limits that the store above doesn't reach. The JSON's shape is for
// its reader to check: the table asks only whether it's JSON (DATA-3).
const STORE_PAST_THE_OTHER_LIMITS: StoreRow = {
  ...CORNER_MARKET,
  name: '',
  aisle_order: '{"first":"produce"}',
};

// Made up, and nobody has ended it.
const OPEN_SESSION: SessionRow = {
  id: '01a2c77a-bffa-7b6e-9d15-7c2e8f4a0b93',
  store_id: CORNER_MARKET.id,
  started_by: 'alex',
  device: 'alex-phone',
  started_at: epochMs('2026-12-30T15:04:00.250Z'),
  expires_at: epochMs('2026-12-30T17:04:00.250Z'),
  ended_at: null,
};

const ENDED_SESSION: SessionRow = {
  ...OPEN_SESSION,
  id: '01a2c308-016c-7d41-8a90-5b3f6c1e2d74',
  started_at: epochMs('2026-12-29T18:20:11.500Z'),
  expires_at: epochMs('2026-12-29T20:20:11.500Z'),
  ended_at: epochMs('2026-12-29T19:02:45.000Z'),
};

// Its store is one that this phone had made and not sent yet, so no table has
// it, and its short name and its device are past today's limits.
const SESSION_AT_AN_UNKNOWN_STORE: SessionRow = {
  ...ENDED_SESSION,
  id: 'session-2',
  store_id: 'NOT A UUIDV7',
  started_by: 'Alex Example',
  device: 'D'.repeat(33),
};

// The server's clock was set back a day while it was on, so by its times it
// ran out, and was ended, before it started.
const SESSION_OVER_BEFORE_IT_STARTED: SessionRow = {
  ...ENDED_SESSION,
  id: 'session-3',
  expires_at: epochMs('2026-12-28T20:35:00.000Z'),
  ended_at: epochMs('2026-12-28T18:40:00.000Z'),
};

/** An instant as the tables hold it: epoch milliseconds in UTC (DATA-3). */
function epochMs(instant: string): number {
  return Temporal.Instant.from(instant).epochMilliseconds;
}

/** Each column as it would be declared, such as "name TEXT NOT NULL". */
function columnDefinitions(db: Database.Database, table: string): string[] {
  return db
    .prepare<[string], ColumnInfo>(COLUMNS_SQL)
    .all(table)
    .map(({ name, type, notnull, defaultValue, pk }) => {
      const notNull = notnull === 1 ? ' NOT NULL' : '';
      const withDefault =
        defaultValue === null ? '' : ` DEFAULT ${defaultValue}`;
      const primaryKey = pk > 0 ? ' PRIMARY KEY' : '';
      return `${name} ${type}${notNull}${withDefault}${primaryKey}`;
    });
}

/** A table's indexes, leaving out its primary key's, with their columns. */
function indexes(db: Database.Database, table: string): unknown[] {
  return db
    .prepare<[string], IndexInfo>(INDEXES_SQL)
    .all(table)
    .map((index) => ({
      ...index,
      columns: db.prepare(INDEX_COLUMNS_SQL).pluck().all(index.name),
    }));
}

function insertItem(db: Database.Database, item: ItemRow): void {
  db.prepare<ItemRow>(INSERT_ITEM_SQL).run(item);
}

function itemRows(db: Database.Database): unknown[] {
  return db.prepare('SELECT * FROM grocery_items ORDER BY id').all();
}

function insertMutation(db: Database.Database, mutation: MutationRow): void {
  db.prepare<MutationRow>(INSERT_MUTATION_SQL).run(mutation);
}

function mutationRows(db: Database.Database): unknown[] {
  return db
    .prepare('SELECT * FROM processed_mutations ORDER BY mutation_id')
    .all();
}

function insertThemeRule(db: Database.Database, rule: ThemeRuleRow): void {
  db.prepare<ThemeRuleRow>(INSERT_THEME_RULE_SQL).run(rule);
}

/** One rule, whole, by its key: the table holds the seeded ones too. */
function themeRule(
  db: Database.Database,
  key: string,
): ThemeRuleRow | undefined {
  return db
    .prepare<[string], ThemeRuleRow>('SELECT * FROM theme_rules WHERE key = ?')
    .get(key);
}

/** A rule's quotes, parsed. It throws when there's no such rule. */
function quotesOf(
  db: Database.Database,
  key: string,
): z.infer<typeof quotesSchema> {
  return quotesSchema.parse(JSON.parse(themeRule(db, key)?.quotes ?? ''));
}

function insertPhoto(db: Database.Database, photo: PhotoRow): void {
  db.prepare<PhotoRow>(INSERT_PHOTO_SQL).run(photo);
}

function photoRows(db: Database.Database): unknown[] {
  return db.prepare('SELECT * FROM photos ORDER BY id').all();
}

function insertStaple(db: Database.Database, staple: StapleRow): void {
  db.prepare<StapleRow>(INSERT_STAPLE_SQL).run(staple);
}

function stapleRows(db: Database.Database): unknown[] {
  return db.prepare('SELECT * FROM catalog_items ORDER BY id').all();
}

function insertStore(db: Database.Database, store: StoreRow): void {
  db.prepare<StoreRow>(INSERT_STORE_SQL).run(store);
}

function storeRows(db: Database.Database): unknown[] {
  return db.prepare('SELECT * FROM stores ORDER BY id').all();
}

function insertSession(db: Database.Database, session: SessionRow): void {
  db.prepare<SessionRow>(INSERT_SESSION_SQL).run(session);
}

function sessionRows(db: Database.Database): unknown[] {
  return db.prepare('SELECT * FROM shopping_sessions ORDER BY rowid').all();
}

/** Copies the migrations numbered from `first` to `last` into `dir`. */
function copyMigrations(dir: string, first: number, last: number): void {
  const files = readdirSync(MIGRATIONS_DIR).toSorted();
  for (const file of files.slice(first - 1, last)) {
    copyFileSync(join(MIGRATIONS_DIR, file), join(dir, file));
  }
}

/**
 * Copies every migration but the newest into `dir`, and returns the newest
 * one's number, which is the count, because the migrator refuses a gap.
 */
function copyEarlierMigrations(dir: string): number {
  const newest = readdirSync(MIGRATIONS_DIR).length;
  copyMigrations(dir, 1, newest - 1);
  return newest;
}

/**
 * The database that one migration leaves of a list with these items, inserted
 * in their order. The migrations before it run first and those after it never
 * do, so that this goes on testing the one that ran on the host.
 */
async function migrateList(
  migration: number,
  items: readonly ItemRow[],
): Promise<Database.Database> {
  const root = makeTempDir();
  const options = {
    migrationsDir: join(root, 'migrations'),
    backupsDir: join(root, 'backups'),
    clock: () => UPGRADED_AT,
    log: captureLogs().log,
  };
  mkdirSync(options.migrationsDir);
  mkdirSync(options.backupsDir);
  const db = openTestDatabase(':memory:');
  copyMigrations(options.migrationsDir, 1, migration - 1);
  await migrate(db, options);
  for (const item of items) insertItem(db, item);
  copyMigrations(options.migrationsDir, migration, migration);
  await migrate(db, options);
  return db;
}

describe('the migrations', () => {
  it('make every table STRICT', async () => {
    const db = await openMigratedDatabase();

    const tables = db.prepare<[], TableInfo>(USER_TABLES_SQL).all();

    expect(tables).toEqual([
      { name: 'catalog_items', strict: 1 },
      { name: 'grocery_items', strict: 1 },
      { name: 'photos', strict: 1 },
      { name: 'processed_mutations', strict: 1 },
      { name: 'shopping_sessions', strict: 1 },
      { name: 'stores', strict: 1 },
      { name: 'sync_state', strict: 1 },
      { name: 'theme_rules', strict: 1 },
    ]);
  });

  it('start sync_state with one row at version 0', async () => {
    const db = await openMigratedDatabase();

    const rows = db.prepare('SELECT id, version FROM sync_state').all();

    expect(rows).toEqual([{ id: 1, version: 0 }]);
  });

  it('keep sync_state from holding a second row', async () => {
    const db = await openMigratedDatabase();
    const insertSecondRow = db.prepare(
      'INSERT INTO sync_state (id, version) VALUES (2, 0)',
    );

    expect(() => insertSecondRow.run()).toThrow('CHECK constraint failed');
  });

  // The path the host's database takes when a migration ships, so it tests
  // whichever migration is the newest.
  it('upgrade a database from the version before the newest, backing it up and keeping its sync version', async () => {
    const root = makeTempDir();
    const earlierDir = join(root, 'earlier-migrations');
    const backupsDir = join(root, 'backups');
    mkdirSync(earlierDir);
    mkdirSync(backupsDir);
    const newest = copyEarlierMigrations(earlierDir);
    const db = openTestDatabase(':memory:');
    const options = {
      backupsDir,
      clock: () => UPGRADED_AT,
      log: captureLogs().log,
    };
    await migrate(db, { ...options, migrationsDir: earlierDir });
    db.prepare('UPDATE sync_state SET version = ? WHERE id = 1').run(
      SYNC_VERSION_BEFORE_UPGRADE,
    );

    await migrate(db, { ...options, migrationsDir: MIGRATIONS_DIR });

    expect({
      backups: readdirSync(backupsDir),
      userVersion: db.pragma('user_version', { simple: true }),
      syncVersion: db.prepare('SELECT version FROM sync_state').pluck().get(),
    }).toEqual({
      backups: [`pre-migration-v${String(newest - 1)}-20261201T093000Z.db`],
      userVersion: newest,
      syncVersion: SYNC_VERSION_BEFORE_UPGRADE,
    });
  });
});

describe('grocery_items', () => {
  it('has exactly its columns, each with its type, NOT NULL but purchased_at and store_id, and none with a default', async () => {
    const db = await openMigratedDatabase();

    const columns = columnDefinitions(db, 'grocery_items');

    expect(columns).toEqual([
      'id TEXT NOT NULL PRIMARY KEY',
      'name TEXT NOT NULL',
      'category TEXT NOT NULL',
      'quantity INTEGER NOT NULL',
      'notes TEXT NOT NULL',
      'status TEXT NOT NULL',
      'added_by TEXT NOT NULL',
      'device TEXT NOT NULL',
      'added_at INTEGER NOT NULL',
      'updated_at INTEGER NOT NULL',
      'purchased_at INTEGER',
      'is_deleted INTEGER NOT NULL',
      'sync_version INTEGER NOT NULL',
      'store_id TEXT',
    ]);
  });

  // The pull reads the rows above a version in version order, then by ID. A
  // table rebuild drops this index, and this test is what says so.
  it('has one index of its own, on sync_version and then id', async () => {
    const db = await openMigratedDatabase();

    const tableIndexes = indexes(db, 'grocery_items');

    expect(tableIndexes).toEqual([
      {
        name: 'grocery_items_by_sync_version',
        unique: 0,
        partial: 0,
        columns: ['sync_version', 'id'],
      },
    ]);
  });

  // As the image from before the stores adds one after a rollback, so this
  // fails when store_id can't be NULL, or has a default.
  it('takes a needed item without a store_id, which is then NULL', async () => {
    const db = await openMigratedDatabase();

    insertItem(db, NEEDED_ITEM);

    expect(itemRows(db)).toEqual([{ ...NEEDED_ITEM, store_id: null }]);
  });

  it('takes a purchased, deleted item', async () => {
    const db = await openMigratedDatabase();

    insertItem(db, PURCHASED_DELETED_ITEM);

    expect(itemRows(db)).toEqual([
      { ...PURCHASED_DELETED_ITEM, store_id: null },
    ]);
  });

  // An item can name a store whose own AddStore was refused, so no foreign
  // key holds it to the stores there are, and the ID's shape is for the
  // shared schemas.
  it.each([CORNER_MARKET.id, 'NOT A UUIDV7'])(
    'takes an item for the store %s, which no row has',
    async (storeId) => {
      const db = await openMigratedDatabase();
      insertItem(db, NEEDED_ITEM);

      db.prepare('UPDATE grocery_items SET store_id = ?').run(storeId);

      expect(itemRows(db)).toEqual([{ ...NEEDED_ITEM, store_id: storeId }]);
    },
  );

  // A limit that may grow lives in the shared schemas alone (DATA-12), so
  // this fails when a CHECK holds one.
  it("takes an item past each of today's limits", async () => {
    const db = await openMigratedDatabase();

    insertItem(db, PAST_THE_LIMITS);

    expect(itemRows(db)).toEqual([{ ...PAST_THE_LIMITS, store_id: null }]);
  });

  // Changes apply in the order the server receives them, not by their
  // clocks, so a phone whose clock is behind the wall's can check off an item
  // at a time before the wall added it.
  it('takes an item checked off at a time before it was added', async () => {
    const db = await openMigratedDatabase();
    const earlier = epochMs('2026-11-28T16:05:00.000Z');
    const item: ItemRow = {
      ...NEEDED_ITEM,
      status: 'purchased',
      updated_at: earlier,
      purchased_at: earlier,
    };

    insertItem(db, item);

    expect(itemRows(db)).toEqual([{ ...item, store_id: null }]);
  });

  it.each<{ what: string; item: ItemRow; check: string }>([
    {
      what: 'a quantity of 0',
      item: { ...NEEDED_ITEM, quantity: 0 },
      check: 'quantity_at_least_1',
    },
    {
      // Deleting is is_deleted's job, never a status (SYNC-6). No purchase
      // time, so that only the status is wrong: with one, the status isn't
      // purchased, and purchased_at_exactly_when_purchased fails too.
      what: 'a status off the list',
      item: { ...NEEDED_ITEM, status: 'deleted' },
      check: 'status_needed_or_purchased',
    },
    {
      what: 'a deleted flag of 2',
      item: { ...NEEDED_ITEM, is_deleted: 2 },
      check: 'is_deleted_0_or_1',
    },
    {
      what: 'a sync version of 0',
      item: { ...NEEDED_ITEM, sync_version: 0 },
      check: 'sync_version_at_least_1',
    },
    {
      what: 'a purchase time while needed',
      item: { ...NEEDED_ITEM, purchased_at: PURCHASED_AT },
      check: 'purchased_at_exactly_when_purchased',
    },
    {
      what: 'no purchase time once purchased',
      item: { ...NEEDED_ITEM, status: 'purchased' },
      check: 'purchased_at_exactly_when_purchased',
    },
  ])('refuses $what, by $check', async ({ item, check }) => {
    const db = await openMigratedDatabase();

    expect(() => {
      insertItem(db, item);
    }).toThrow(`CHECK constraint failed: ${check}`);
  });

  it('refuses a second row under one ID', async () => {
    const db = await openMigratedDatabase();
    insertItem(db, NEEDED_ITEM);

    expect(() => {
      insertItem(db, { ...NEEDED_ITEM, name: 'Milk' });
    }).toThrow('UNIQUE constraint failed: grocery_items.id');
  });
});

describe('processed_mutations', () => {
  it('has exactly its columns, each with its type, NOT NULL but reason, and none with a default', async () => {
    const db = await openMigratedDatabase();

    const columns = columnDefinitions(db, 'processed_mutations');

    expect(columns).toEqual([
      'mutation_id TEXT NOT NULL PRIMARY KEY',
      'status TEXT NOT NULL',
      'reason TEXT',
      'processed_at INTEGER NOT NULL',
    ]);
  });

  it('takes an applied mutation with no reason', async () => {
    const db = await openMigratedDatabase();

    insertMutation(db, APPLIED_MUTATION);

    expect(mutationRows(db)).toEqual([APPLIED_MUTATION]);
  });

  it('takes a rejected mutation with its reason', async () => {
    const db = await openMigratedDatabase();

    insertMutation(db, REJECTED_MUTATION);

    expect(mutationRows(db)).toEqual([REJECTED_MUTATION]);
  });

  // The reasons are a list that grows, and the mutation ID's shape is the
  // intent schema's to check, as the item's limits are (DATA-12).
  it("takes a rejected mutation with a reason off applyIntent's list and an ID with no UUID's shape", async () => {
    const db = await openMigratedDatabase();
    const mutation: MutationRow = {
      ...REJECTED_MUTATION,
      mutation_id: 'NOT A UUIDV7',
      reason: 'invalid-intent',
    };

    insertMutation(db, mutation);

    expect(mutationRows(db)).toEqual([mutation]);
  });

  it.each<{ what: string; mutation: MutationRow; check: string }>([
    {
      // The push's answer to a retry, never a stored status.
      what: 'a status of duplicate',
      mutation: { ...APPLIED_MUTATION, status: 'duplicate' },
      check: 'status_applied_or_rejected',
    },
    {
      what: 'a reason on an applied mutation',
      mutation: { ...APPLIED_MUTATION, reason: 'item-deleted' },
      check: 'reason_exactly_when_rejected',
    },
    {
      what: 'no reason on a rejected mutation',
      mutation: { ...REJECTED_MUTATION, reason: null },
      check: 'reason_exactly_when_rejected',
    },
  ])('refuses $what, by $check', async ({ mutation, check }) => {
    const db = await openMigratedDatabase();

    expect(() => {
      insertMutation(db, mutation);
    }).toThrow(`CHECK constraint failed: ${check}`);
  });

  // SYNC-4's last line of defense, behind the push's lookup of each mutation
  // ID.
  it('refuses a second row under one mutation ID', async () => {
    const db = await openMigratedDatabase();
    insertMutation(db, APPLIED_MUTATION);

    expect(() => {
      insertMutation(db, REJECTED_MUTATION);
    }).toThrow('UNIQUE constraint failed: processed_mutations.mutation_id');
  });
});

describe('theme_rules', () => {
  it('has exactly its columns, each with its type, NOT NULL but lead_days and trail_days, and none with a default', async () => {
    const db = await openMigratedDatabase();

    const columns = columnDefinitions(db, 'theme_rules');

    expect(columns).toEqual([
      'key TEXT NOT NULL PRIMARY KEY',
      'name TEXT NOT NULL',
      'kind TEXT NOT NULL',
      'yearly_date TEXT NOT NULL',
      'lead_days INTEGER',
      'trail_days INTEGER',
      'priority INTEGER NOT NULL',
      'enabled INTEGER NOT NULL',
      'artwork TEXT NOT NULL',
      'quotes TEXT NOT NULL',
    ]);
  });

  // The primary key's index is counted here, because a list without it would
  // also be empty for a table that isn't there.
  it("has no index but its primary key's", async () => {
    const db = await openMigratedDatabase();

    const origins = db.prepare(INDEX_ORIGINS_SQL).pluck().all('theme_rules');

    expect(origins).toEqual(['pk']);
  });

  it('starts with the four seasons and fifteen holidays, all on', async () => {
    const db = await openMigratedDatabase();

    const rules = db.prepare(SEEDED_RULES_SQL).all();

    expect(rules).toEqual(SEEDED_RULES);
  });

  it('starts with an emoji for each rule as its artwork', async () => {
    const db = await openMigratedDatabase();

    const artwork = db.prepare(SEEDED_ARTWORK_SQL).all();

    expect(artwork).toEqual(SEEDED_ARTWORK);
  });

  it.each(SEEDED_RULES)(
    'starts with 3 to 5 quotes for $key, each a text of at most 140 characters, then its author',
    async ({ key }) => {
      const db = await openMigratedDatabase();

      const quotes = quotesOf(db, key);

      expect(quotes.length).toBeOneOf([3, 4, 5]);
      // As entries, because toEqual ignores the order of an object's fields.
      expect(quotes.map((quote) => Object.entries(quote))).toEqual(
        quotes.map(() => SEEDED_QUOTE),
      );
    },
  );

  it('starts with no quote used twice', async () => {
    const db = await openMigratedDatabase();

    const texts = SEEDED_RULES.flatMap(({ key }) => quotesOf(db, key)).map(
      ({ text }) => text,
    );

    const repeated = texts.filter((text, i) => texts.indexOf(text) !== i);
    expect(repeated).toEqual([]);
  });

  it('takes a holiday with 0 lead and 0 trail days', async () => {
    const db = await openMigratedDatabase();

    insertThemeRule(db, HOLIDAY_RULE);

    expect(themeRule(db, HOLIDAY_RULE.key)).toEqual(HOLIDAY_RULE);
  });

  it('takes a season with no lead or trail days, off', async () => {
    const db = await openMigratedDatabase();

    insertThemeRule(db, SEASON_RULE);

    expect(themeRule(db, SEASON_RULE.key)).toEqual(SEASON_RULE);
  });

  // A limit that may grow lives in the schema that reads a rule alone
  // (DATA-12), so this fails when a CHECK holds one.
  it("takes a rule past each limit that's for its reader to check", async () => {
    const db = await openMigratedDatabase();

    insertThemeRule(db, RULE_PAST_THE_LIMITS);

    expect(themeRule(db, RULE_PAST_THE_LIMITS.key)).toEqual(
      RULE_PAST_THE_LIMITS,
    );
  });

  // The JSON's shape is the reader's to check too: the table asks only
  // whether it's JSON (DATA-3).
  it.each<{ what: string; rule: ThemeRuleRow }>([
    {
      what: 'a yearly date that is a string',
      rule: { ...HOLIDAY_RULE, yearly_date: '"easter"' },
    },
    {
      what: 'artwork that is a list',
      rule: { ...HOLIDAY_RULE, artwork: '["kite.webp","basket.webp"]' },
    },
    {
      what: 'quotes that are an object',
      rule: { ...HOLIDAY_RULE, quotes: '{"en":[],"fr":[]}' },
    },
  ])('takes $what', async ({ rule }) => {
    const db = await openMigratedDatabase();

    insertThemeRule(db, rule);

    expect(themeRule(db, rule.key)).toEqual(rule);
  });

  it.each<{ what: string; rule: ThemeRuleRow; check: string }>([
    {
      // With no lead or trail days, so that only the kind is wrong: with
      // them, a kind that isn't holiday breaks the two-way CHECKs too.
      what: 'a kind off the list',
      rule: { ...SEASON_RULE, kind: 'birthday' },
      check: 'kind_season_or_holiday',
    },
    {
      what: "a yearly date that isn't JSON",
      rule: { ...HOLIDAY_RULE, yearly_date: 'Oct 15' },
      check: 'yearly_date_is_json',
    },
    {
      what: 'an empty yearly date',
      rule: { ...HOLIDAY_RULE, yearly_date: '' },
      check: 'yearly_date_is_json',
    },
    {
      what: 'lead days of -1',
      rule: { ...HOLIDAY_RULE, lead_days: -1 },
      check: 'lead_days_at_least_0',
    },
    {
      what: 'trail days of -1',
      rule: { ...HOLIDAY_RULE, trail_days: -1 },
      check: 'trail_days_at_least_0',
    },
    {
      what: 'an enabled flag of 2',
      rule: { ...HOLIDAY_RULE, enabled: 2 },
      check: 'enabled_0_or_1',
    },
    {
      what: 'an enabled flag of -1',
      rule: { ...HOLIDAY_RULE, enabled: -1 },
      check: 'enabled_0_or_1',
    },
    {
      what: "artwork that isn't JSON",
      rule: { ...HOLIDAY_RULE, artwork: '\u{1F9FA}' },
      check: 'artwork_is_json',
    },
    {
      what: 'quotes cut short',
      rule: { ...HOLIDAY_RULE, quotes: '[{"text":"Bring a blanket.",' },
      check: 'quotes_is_json',
    },
    {
      what: 'a holiday with no lead days',
      rule: { ...HOLIDAY_RULE, lead_days: null },
      check: 'lead_days_exactly_when_holiday',
    },
    {
      what: 'a holiday with no trail days',
      rule: { ...HOLIDAY_RULE, trail_days: null },
      check: 'trail_days_exactly_when_holiday',
    },
    {
      what: 'a season with 0 lead days',
      rule: { ...SEASON_RULE, lead_days: 0 },
      check: 'lead_days_exactly_when_holiday',
    },
    {
      what: 'a season with 0 trail days',
      rule: { ...SEASON_RULE, trail_days: 0 },
      check: 'trail_days_exactly_when_holiday',
    },
  ])('refuses $what, by $check', async ({ rule, check }) => {
    const db = await openMigratedDatabase();

    expect(() => {
      insertThemeRule(db, rule);
    }).toThrow(`CHECK constraint failed: ${check}`);
  });

  it.each([
    'key',
    'name',
    'kind',
    'yearly_date',
    'priority',
    'enabled',
    'artwork',
    'quotes',
  ])('refuses a rule without its %s', async (column) => {
    const db = await openMigratedDatabase();

    expect(() => {
      insertThemeRule(db, { ...HOLIDAY_RULE, [column]: null });
    }).toThrow(`NOT NULL constraint failed: theme_rules.${column}`);
  });

  it('refuses a second rule under a seeded key', async () => {
    const db = await openMigratedDatabase();

    expect(() => {
      insertThemeRule(db, { ...HOLIDAY_RULE, key: 'christmas' });
    }).toThrow('UNIQUE constraint failed: theme_rules.key');
  });
});

describe('photos', () => {
  it('has exactly its columns, each with its type, NOT NULL but taken_local, camera, lens, focal_length, aperture, shutter and iso, and none with a default', async () => {
    const db = await openMigratedDatabase();

    const columns = columnDefinitions(db, 'photos');

    expect(columns).toEqual([
      'id TEXT NOT NULL PRIMARY KEY',
      'sha256 TEXT NOT NULL',
      'file_name TEXT NOT NULL',
      'taken_local TEXT',
      'width INTEGER NOT NULL',
      'height INTEGER NOT NULL',
      'camera TEXT',
      'lens TEXT',
      'focal_length REAL',
      'aperture REAL',
      'shutter TEXT',
      'iso INTEGER',
      'keywords TEXT NOT NULL',
      'is_favorite INTEGER NOT NULL',
      'is_removed INTEGER NOT NULL',
      'created_at INTEGER NOT NULL',
    ]);
  });

  // SQLite makes and names the index that keeps sha256 unique.
  it('has two indexes of its own, one on taken_local alone and a unique one on sha256', async () => {
    const db = await openMigratedDatabase();

    const tableIndexes = indexes(db, 'photos');

    expect(tableIndexes).toEqual([
      {
        name: 'photos_by_taken_local',
        unique: 0,
        partial: 0,
        columns: ['taken_local'],
      },
      {
        name: 'sqlite_autoindex_photos_2',
        unique: 1,
        partial: 0,
        columns: ['sha256'],
      },
    ]);
  });

  it('takes a photo with everything, a favorite that has been removed', async () => {
    const db = await openMigratedDatabase();

    insertPhoto(db, FULL_PHOTO);

    expect(photoRows(db)).toEqual([FULL_PHOTO]);
  });

  it('takes a photo with no date, no camera values and no keywords', async () => {
    const db = await openMigratedDatabase();

    insertPhoto(db, BARE_PHOTO);

    expect(photoRows(db)).toEqual([BARE_PHOTO]);
  });

  // They're two saves of one photo. The newer takes the older one's place in
  // the rotation, and the older one keeps its row.
  it('takes two photos with one taken_local and one file_name', async () => {
    const db = await openMigratedDatabase();

    insertPhoto(db, FULL_PHOTO);
    insertPhoto(db, NEWER_SAVE);

    expect(photoRows(db)).toEqual([FULL_PHOTO, NEWER_SAVE]);
  });

  // A limit lives in the code that writes a row alone (DATA-12), so this
  // fails when a CHECK holds one.
  it("takes photos past each limit that's for their writer to check", async () => {
    const db = await openMigratedDatabase();

    insertPhoto(db, PHOTO_PAST_THE_OTHER_LIMITS);
    insertPhoto(db, PHOTO_PAST_THE_LIMITS);

    expect(photoRows(db)).toEqual([
      PHOTO_PAST_THE_OTHER_LIMITS,
      PHOTO_PAST_THE_LIMITS,
    ]);
  });

  it.each<{ what: string; photo: PhotoRow; check: string }>([
    {
      what: 'a width of 0',
      photo: { ...FULL_PHOTO, width: 0 },
      check: 'width_at_least_1',
    },
    {
      what: 'a height of 0',
      photo: { ...FULL_PHOTO, height: 0 },
      check: 'height_at_least_1',
    },
    {
      what: 'a focal length of 0',
      photo: { ...FULL_PHOTO, focal_length: 0 },
      check: 'focal_length_above_0',
    },
    {
      what: 'an aperture of 0',
      photo: { ...FULL_PHOTO, aperture: 0 },
      check: 'aperture_above_0',
    },
    {
      what: 'an ISO of 0',
      photo: { ...FULL_PHOTO, iso: 0 },
      check: 'iso_at_least_1',
    },
    {
      // Single quotes are JSON5's, which json_valid takes only with a flag.
      what: "keywords that aren't JSON",
      photo: { ...FULL_PHOTO, keywords: "['fall','Lake']" },
      check: 'keywords_is_json',
    },
    {
      what: 'empty keywords',
      photo: { ...FULL_PHOTO, keywords: '' },
      check: 'keywords_is_json',
    },
    {
      what: 'a favorite flag of 2',
      photo: { ...FULL_PHOTO, is_favorite: 2 },
      check: 'is_favorite_0_or_1',
    },
    {
      what: 'a favorite flag of -1',
      photo: { ...FULL_PHOTO, is_favorite: -1 },
      check: 'is_favorite_0_or_1',
    },
    {
      what: 'a removed flag of 2',
      photo: { ...FULL_PHOTO, is_removed: 2 },
      check: 'is_removed_0_or_1',
    },
    {
      what: 'a removed flag of -1',
      photo: { ...FULL_PHOTO, is_removed: -1 },
      check: 'is_removed_0_or_1',
    },
  ])('refuses $what, by $check', async ({ photo, check }) => {
    const db = await openMigratedDatabase();

    expect(() => {
      insertPhoto(db, photo);
    }).toThrow(`CHECK constraint failed: ${check}`);
  });

  it.each([
    'id',
    'sha256',
    'file_name',
    'width',
    'height',
    'keywords',
    'is_favorite',
    'is_removed',
    'created_at',
  ])('refuses a photo without its %s', async (column) => {
    const db = await openMigratedDatabase();

    expect(() => {
      insertPhoto(db, { ...FULL_PHOTO, [column]: null });
    }).toThrow(`NOT NULL constraint failed: photos.${column}`);
  });

  it('refuses a second photo under one ID', async () => {
    const db = await openMigratedDatabase();
    insertPhoto(db, FULL_PHOTO);

    expect(() => {
      insertPhoto(db, { ...NEWER_SAVE, id: FULL_PHOTO.id });
    }).toThrow('UNIQUE constraint failed: photos.id');
  });

  // One file is one photo, however often it comes.
  it('refuses a second photo with one sha256', async () => {
    const db = await openMigratedDatabase();
    insertPhoto(db, FULL_PHOTO);

    expect(() => {
      insertPhoto(db, { ...NEWER_SAVE, sha256: FULL_PHOTO.sha256 });
    }).toThrow('UNIQUE constraint failed: photos.sha256');
  });
});

describe('catalog_items', () => {
  it('has exactly its columns, each with its type, NOT NULL but last_purchased_at, and none with a default', async () => {
    const db = await openMigratedDatabase();

    const columns = columnDefinitions(db, 'catalog_items');

    expect(columns).toEqual([
      'id TEXT NOT NULL PRIMARY KEY',
      'name TEXT NOT NULL',
      'category TEXT NOT NULL',
      'purchase_count INTEGER NOT NULL',
      'last_purchased_at INTEGER',
      'placement TEXT NOT NULL',
      'sync_version INTEGER NOT NULL',
    ]);
  });

  // SQLite makes and names the index that keeps a name unique, and the push
  // finds a staple's name in it.
  it('has two indexes of its own, one on sync_version and then id, and a unique one on name', async () => {
    const db = await openMigratedDatabase();

    const tableIndexes = indexes(db, 'catalog_items');

    expect(tableIndexes).toEqual([
      {
        name: 'catalog_items_by_sync_version',
        unique: 0,
        partial: 0,
        columns: ['sync_version', 'id'],
      },
      {
        name: 'sqlite_autoindex_catalog_items_2',
        unique: 1,
        partial: 0,
        columns: ['name'],
      },
    ]);
  });

  // A limit that may grow lives in the shared schemas alone (DATA-12), so the
  // last of these fails when a CHECK holds one.
  it.each([
    { what: 'a staple bought once', staple: BOUGHT_ONCE },
    {
      what: 'a hidden staple with a count of 0 and no time',
      staple: HIDDEN_AT_0,
    },
    {
      what: "a pinned staple past each of today's limits",
      staple: STAPLE_PAST_THE_LIMITS,
    },
  ])('takes $what', async ({ staple }) => {
    const db = await openMigratedDatabase();

    insertStaple(db, staple);

    expect(stapleRows(db)).toEqual([staple]);
  });

  it.each<{ what: string; staple: StapleRow; check: string }>([
    {
      what: 'a count of -1',
      staple: { ...HIDDEN_AT_0, purchase_count: -1 },
      check: 'purchase_count_at_least_0',
    },
    {
      what: 'a purchase with no time',
      staple: { ...BOUGHT_ONCE, last_purchased_at: null },
      check: 'last_purchased_at_exactly_when_purchased',
    },
    {
      what: 'a time with no purchase',
      staple: { ...BOUGHT_ONCE, purchase_count: 0 },
      check: 'last_purchased_at_exactly_when_purchased',
    },
    {
      what: 'a placement off the list',
      staple: { ...BOUGHT_ONCE, placement: 'archived' },
      check: 'placement_ranked_pinned_or_hidden',
    },
    {
      what: 'a sync version of 0',
      staple: { ...BOUGHT_ONCE, sync_version: 0 },
      check: 'sync_version_at_least_1',
    },
  ])('refuses $what, by $check', async ({ staple, check }) => {
    const db = await openMigratedDatabase();

    expect(() => {
      insertStaple(db, staple);
    }).toThrow(`CHECK constraint failed: ${check}`);
  });

  it.each([
    'id',
    'name',
    'category',
    'purchase_count',
    'placement',
    'sync_version',
  ])('refuses a staple without its %s', async (column) => {
    const db = await openMigratedDatabase();

    expect(() => {
      insertStaple(db, { ...BOUGHT_ONCE, [column]: null });
    }).toThrow(`NOT NULL constraint failed: catalog_items.${column}`);
  });

  it('refuses a second staple under one ID', async () => {
    const db = await openMigratedDatabase();
    insertStaple(db, BOUGHT_ONCE);

    expect(() => {
      insertStaple(db, { ...BOUGHT_ONCE, name: 'Milk' });
    }).toThrow('UNIQUE constraint failed: catalog_items.id');
  });

  it('refuses a second staple under one name in another letter case', async () => {
    const db = await openMigratedDatabase();
    insertStaple(db, BOUGHT_ONCE);

    expect(() => {
      insertStaple(db, { ...BOUGHT_ONCE, id: 'staple-2', name: 'eGGS' });
    }).toThrow('UNIQUE constraint failed: catalog_items.name');
  });
});

describe('stores', () => {
  it('has exactly its columns, each with its type and NOT NULL, and none with a default', async () => {
    const db = await openMigratedDatabase();

    const columns = columnDefinitions(db, 'stores');

    expect(columns).toEqual([
      'id TEXT NOT NULL PRIMARY KEY',
      'name TEXT NOT NULL',
      'aisle_order TEXT NOT NULL',
      'is_deleted INTEGER NOT NULL',
      'sync_version INTEGER NOT NULL',
    ]);
  });

  it('has one index of its own, on sync_version and then id', async () => {
    const db = await openMigratedDatabase();

    const tableIndexes = indexes(db, 'stores');

    expect(tableIndexes).toEqual([
      {
        name: 'stores_by_sync_version',
        unique: 0,
        partial: 0,
        columns: ['sync_version', 'id'],
      },
    ]);
  });

  // A limit that may grow lives in the shared schemas alone (DATA-12), so the
  // last two of these fail when a CHECK holds one.
  it.each([
    { what: 'a store', store: CORNER_MARKET },
    { what: 'a removed store with no order', store: REMOVED_STORE },
    {
      what: "a store past each of today's limits",
      store: STORE_PAST_THE_LIMITS,
    },
    {
      what: "a store with no name and an order that isn't a list",
      store: STORE_PAST_THE_OTHER_LIMITS,
    },
  ])('takes $what', async ({ store }) => {
    const db = await openMigratedDatabase();

    insertStore(db, store);

    expect(storeRows(db)).toEqual([store]);
  });

  // Two of us can each add one with no signal, and a push that failed on the
  // second would fail as a whole.
  it('takes a second store of the same name', async () => {
    const db = await openMigratedDatabase();
    const second = { ...CORNER_MARKET, id: 'store-2' };
    insertStore(db, CORNER_MARKET);

    insertStore(db, second);

    expect(storeRows(db)).toEqual([CORNER_MARKET, second]);
  });

  it.each<{ what: string; store: StoreRow; check: string }>([
    {
      // Single quotes are JSON5's, which json_valid takes only with a flag.
      what: "an order that isn't JSON",
      store: { ...CORNER_MARKET, aisle_order: "['produce','bakery']" },
      check: 'aisle_order_is_json',
    },
    {
      what: 'an empty order',
      store: { ...CORNER_MARKET, aisle_order: '' },
      check: 'aisle_order_is_json',
    },
    {
      what: 'a deleted flag of 2',
      store: { ...CORNER_MARKET, is_deleted: 2 },
      check: 'is_deleted_0_or_1',
    },
    {
      what: 'a deleted flag of -1',
      store: { ...CORNER_MARKET, is_deleted: -1 },
      check: 'is_deleted_0_or_1',
    },
    {
      what: 'a sync version of 0',
      store: { ...CORNER_MARKET, sync_version: 0 },
      check: 'sync_version_at_least_1',
    },
  ])('refuses $what, by $check', async ({ store, check }) => {
    const db = await openMigratedDatabase();

    expect(() => {
      insertStore(db, store);
    }).toThrow(`CHECK constraint failed: ${check}`);
  });

  it.each(['id', 'name', 'aisle_order', 'is_deleted', 'sync_version'])(
    'refuses a store without its %s',
    async (column) => {
      const db = await openMigratedDatabase();

      expect(() => {
        insertStore(db, { ...CORNER_MARKET, [column]: null });
      }).toThrow(`NOT NULL constraint failed: stores.${column}`);
    },
  );

  it('refuses a second store under one ID', async () => {
    const db = await openMigratedDatabase();
    insertStore(db, CORNER_MARKET);

    expect(() => {
      insertStore(db, { ...CORNER_MARKET, name: 'Farm Stand' });
    }).toThrow('UNIQUE constraint failed: stores.id');
  });
});

describe('shopping_sessions', () => {
  it('has exactly its columns, each with its type, NOT NULL but ended_at, and none with a default', async () => {
    const db = await openMigratedDatabase();

    const columns = columnDefinitions(db, 'shopping_sessions');

    expect(columns).toEqual([
      'id TEXT NOT NULL PRIMARY KEY',
      'store_id TEXT NOT NULL',
      'started_by TEXT NOT NULL',
      'device TEXT NOT NULL',
      'started_at INTEGER NOT NULL',
      'expires_at INTEGER NOT NULL',
      'ended_at INTEGER',
    ]);
  });

  // null for its column, because it's on an expression.
  it('has one index of its own, unique and partial, on whether a session is open', async () => {
    const db = await openMigratedDatabase();

    const tableIndexes = indexes(db, 'shopping_sessions');

    expect(tableIndexes).toEqual([
      {
        name: 'shopping_sessions_one_open',
        unique: 1,
        partial: 1,
        columns: [null],
      },
    ]);
  });

  // One session at a time is a rule for the open ones alone, and a limit that
  // may grow lives in the shared schemas (DATA-12). So this fails when the
  // index holds a session that's over, when store_id has a foreign key, and
  // when a CHECK compares the times.
  it('takes sessions that are over beside the open one, with one at a store that no table has and one that ran out before it started', async () => {
    const db = await openMigratedDatabase();
    insertStore(db, CORNER_MARKET);
    const sessions = [
      ENDED_SESSION,
      SESSION_AT_AN_UNKNOWN_STORE,
      OPEN_SESSION,
      SESSION_OVER_BEFORE_IT_STARTED,
    ];

    for (const session of sessions) insertSession(db, session);

    expect(sessionRows(db)).toEqual(sessions);
  });

  it('refuses a second open session, whoever started it and at another store', async () => {
    const db = await openMigratedDatabase();
    insertSession(db, OPEN_SESSION);

    expect(() => {
      insertSession(db, {
        id: 'session-2',
        store_id: 'store-2',
        started_by: 'sam',
        device: 'sam-phone',
        started_at: epochMs('2026-12-30T16:00:00.000Z'),
        expires_at: epochMs('2026-12-30T18:00:00.000Z'),
        ended_at: null,
      });
    }).toThrow("UNIQUE constraint failed: index 'shopping_sessions_one_open'");
  });

  // The first is over, so only the ID is taken.
  it('refuses a second session under one ID', async () => {
    const db = await openMigratedDatabase();
    insertSession(db, ENDED_SESSION);

    expect(() => {
      insertSession(db, { ...OPEN_SESSION, id: ENDED_SESSION.id });
    }).toThrow('UNIQUE constraint failed: shopping_sessions.id');
  });

  it.each([
    'id',
    'store_id',
    'started_by',
    'device',
    'started_at',
    'expires_at',
  ])('refuses a session without its %s', async (column) => {
    const db = await openMigratedDatabase();

    expect(() => {
      insertSession(db, { ...OPEN_SESSION, [column]: null });
    }).toThrow(`NOT NULL constraint failed: shopping_sessions.${column}`);
  });
});

// What the catalog starts with: what we'd bought by then, counted from the
// list's rows.
describe("the catalog's migration", () => {
  it('makes no staple of a list on which nothing was bought', async () => {
    const db = await migrateList(CATALOG_MIGRATION, [
      NEEDED_ITEM,
      { ...NEEDED_ITEM, id: 'item-2', name: 'Milk', is_deleted: 1 },
    ]);

    expect(stapleRows(db)).toEqual([]);
  });

  it('makes a staple of each name bought, a removed item too, and leaves the items as they were', async () => {
    const eggs = { ...PURCHASED_DELETED_ITEM, id: 'item-1' };
    const milk: ItemRow = {
      ...PURCHASED_DELETED_ITEM,
      id: 'item-2',
      name: 'Milk',
      purchased_at: ADDED_AT,
      is_deleted: 0,
      sync_version: 8,
    };

    const db = await migrateList(CATALOG_MIGRATION, [eggs, milk]);

    expect({ staples: stapleRows(db), items: itemRows(db) }).toEqual({
      staples: [
        { ...BOUGHT_ONCE, id: 'item-1', sync_version: 3 },
        {
          ...BOUGHT_ONCE,
          id: 'item-2',
          name: 'Milk',
          last_purchased_at: ADDED_AT,
          sync_version: 8,
        },
      ],
      items: [eggs, milk],
    });
  });

  // The third purchase comes a millisecond less than 12 hours after the second
  // and is its trip's, and the second comes exactly 12 hours after the first.
  // The latest is neither the first nor the last by row, by ID, by version or
  // by when it last changed, so a staple that took its values from any other
  // row shows, and so does a gap measured in any order but the purchases'.
  it('counts four purchases of a name on three trips as three, and gives the staple the values of the latest', async () => {
    const eggs: ItemRow = { ...NEEDED_ITEM, status: 'purchased' };
    const second: ItemRow = {
      ...eggs,
      id: 'item-5',
      category: 'other',
      purchased_at: epochMs('2026-11-10T21:00:00.000Z'),
      updated_at: epochMs('2026-11-10T21:00:00.000Z'),
      sync_version: 2,
    };
    const latest: ItemRow = {
      ...eggs,
      id: 'item-3',
      name: 'EGGS',
      category: 'deli',
      purchased_at: epochMs('2026-11-20T18:30:00.250Z'),
      updated_at: epochMs('2026-11-20T18:30:00.250Z'),
      sync_version: 6,
    };
    const third: ItemRow = {
      ...eggs,
      id: 'item-1',
      name: 'eggs',
      category: 'pantry',
      purchased_at: epochMs('2026-11-11T08:59:59.999Z'),
      updated_at: epochMs('2026-11-11T08:59:59.999Z'),
      sync_version: 4,
    };
    // Twelve of them, and its notes changed after every other purchase.
    const first: ItemRow = {
      ...eggs,
      id: 'item-2',
      quantity: 12,
      purchased_at: epochMs('2026-11-10T09:00:00.000Z'),
      updated_at: epochMs('2026-11-28T09:00:00.000Z'),
      sync_version: 9,
    };
    const needed: ItemRow = { ...NEEDED_ITEM, id: 'item-4', sync_version: 7 };

    const db = await migrateList(CATALOG_MIGRATION, [
      second,
      latest,
      needed,
      third,
      first,
    ]);

    expect(stapleRows(db)).toEqual([
      {
        id: 'item-3',
        name: 'EGGS',
        category: 'deli',
        purchase_count: 3,
        last_purchased_at: epochMs('2026-11-20T18:30:00.250Z'),
        placement: 'ranked',
        sync_version: 6,
      },
    ]);
  });
});

describe("the stores' migration", () => {
  it('leaves the items as they were, each for any store, and makes no store', async () => {
    const eggs: ItemRow = { ...PURCHASED_DELETED_ITEM, id: 'item-1' };
    const milk: ItemRow = {
      ...NEEDED_ITEM,
      id: 'item-2',
      name: 'Milk',
      sync_version: 8,
    };

    const db = await migrateList(STORES_MIGRATION, [eggs, milk]);

    expect({ items: itemRows(db), stores: storeRows(db) }).toEqual({
      items: [
        { ...eggs, store_id: null },
        { ...milk, store_id: null },
      ],
      stores: [],
    });
  });
});
