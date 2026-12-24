import type Database from 'better-sqlite3';

/** The theme_rules table's one read. */
export interface ThemesRepo {
  /**
   * The rules that are on, by key, each row as the table holds it, with its
   * JSON as text. Nothing here checks a row, so its type is unknown until
   * parseStoredTheme has read it (TS-5).
   */
  readonly listEnabledRules: () => readonly unknown[];
}

/**
 * listEnabledRules's query, exported so that a test can read its plan. It
 * reads the table in its primary key's order, so nothing sorts (DATA-8). It
 * has no LIMIT (SRV-7), because the table holds a row for each season and
 * holiday, and only a migration adds one.
 */
export const ENABLED_RULES_SQL = `
  SELECT key, name, kind, yearly_date, lead_days, trail_days, priority,
    artwork, quotes
  FROM theme_rules
  WHERE enabled = 1
  ORDER BY key`;

/**
 * Creates the themes repo: the SQL for theme_rules, and no business rules
 * (ARCH-5). It prepares its statement once, here, and preparing one before its
 * table exists throws, so `db` must be one that migrate() has run on.
 */
export function createThemesRepo(db: Database.Database): ThemesRepo {
  const selectEnabledRules = db.prepare<[]>(ENABLED_RULES_SQL);
  return { listEnabledRules: () => selectEnabledRules.all() };
}
