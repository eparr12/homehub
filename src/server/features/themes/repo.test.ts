import type Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { openMigratedDatabase } from '../../test-support.ts';
import {
  createThemesRepo,
  ENABLED_RULES_SQL,
  type ThemesRepo,
} from './repo.ts';

// The seeded rules by key, all of them on.
const SEEDED_RULES = [
  { key: 'christmas' },
  { key: 'columbusday' },
  { key: 'easter' },
  { key: 'fall' },
  { key: 'fathersday' },
  { key: 'halloween' },
  { key: 'july4' },
  { key: 'laborday' },
  { key: 'memorialday' },
  { key: 'mothersday' },
  { key: 'newyear' },
  { key: 'presidentsday' },
  { key: 'spring' },
  { key: 'stpatricks' },
  { key: 'summer' },
  { key: 'thanksgiving' },
  { key: 'valentines' },
  { key: 'veteransday' },
  { key: 'winter' },
];

// Made up, with no two numbers alike, so that a column read as another shows.
// The schema refuses all three of its JSON columns.
const PICNIC = {
  key: 'picnic',
  name: 'Picnic Day',
  kind: 'holiday',
  yearly_date: '"easter"',
  lead_days: 5,
  trail_days: 2,
  priority: 200,
  artwork: '["kite.webp","basket.webp"]',
  quotes: '{"en":[],"fr":[]}',
};

// SQLite's docs say the plan's wording can change between releases, so the
// plan test reads only what matters: nothing sorts.
const SORT = /\bTEMP B-TREE\b/;

interface PlanLine {
  readonly detail: string;
}

async function openRepo(): Promise<{
  readonly db: Database.Database;
  readonly repo: ThemesRepo;
}> {
  const db = await openMigratedDatabase();
  return { db, repo: createThemesRepo(db) };
}

describe('listEnabledRules', () => {
  // toMatchObject compares the whole list, so one rule more or less fails it.
  it('returns the nineteen seeded rules, by key', async () => {
    const { repo } = await openRepo();

    expect(repo.listEnabledRules()).toMatchObject(SEEDED_RULES);
  });

  // What a row's JSON may hold is the schema's to say.
  it('returns a rule as the table holds it, with JSON that the schema refuses', async () => {
    const { db, repo } = await openRepo();
    db.exec('DELETE FROM theme_rules');
    db.prepare(
      `INSERT INTO theme_rules (
        key, name, kind, yearly_date, lead_days, trail_days, priority, enabled,
        artwork, quotes
      ) VALUES (
        :key, :name, :kind, :yearly_date, :lead_days, :trail_days, :priority, 1,
        :artwork, :quotes
      )`,
    ).run(PICNIC);

    expect(repo.listEnabledRules()).toEqual([PICNIC]);
  });

  it('leaves out a rule once it is off, and lists it again once it is on', async () => {
    const { db, repo } = await openRepo();

    db.exec("UPDATE theme_rules SET enabled = 0 WHERE key = 'christmas'");
    const withChristmasOff = repo.listEnabledRules();
    db.exec("UPDATE theme_rules SET enabled = 1 WHERE key = 'christmas'");

    expect(withChristmasOff).toMatchObject(SEEDED_RULES.slice(1));
    expect(repo.listEnabledRules()).toMatchObject(SEEDED_RULES);
  });

  it('returns nothing when every rule is off', async () => {
    const { db, repo } = await openRepo();
    db.exec('UPDATE theme_rules SET enabled = 0');

    expect(repo.listEnabledRules()).toEqual([]);
  });
});

describe("listEnabledRules's query", () => {
  it("reads the rules in the primary key's order, with no sort of its own", async () => {
    const { db } = await openRepo();

    const plan = db
      .prepare<[], PlanLine>(`EXPLAIN QUERY PLAN ${ENABLED_RULES_SQL}`)
      .all();

    expect(plan).not.toEqual([]);
    expect(plan.filter(({ detail }) => SORT.test(detail))).toEqual([]);
  });
});
