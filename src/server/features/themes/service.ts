import { resolveTheme } from './engine.ts';
import type { ThemesRepo } from './repo.ts';
import { type Artwork, parseStoredTheme, type Quote } from './rules.ts';

// Exactly three, the one spelling of an instant on the wire (SRV-5):
// Temporal's default toString() drops a whole second's fraction, and
// nextChangeAt is always a whole second.
const INSTANT_FRACTION_DIGITS = 3;

/** What the screens show of a theme. */
export interface ShownTheme {
  readonly key: string;
  readonly name: string;
  readonly artwork: Artwork;
  readonly quotes: readonly Quote[];
}

/** A holiday to come, today's included. */
export interface UpcomingTheme extends ShownTheme {
  /** Its next day, as YYYY-MM-DD in the home's time zone (SRV-5). */
  readonly date: string;
}

/** The answer of GET /api/themes/current. */
export interface CurrentThemes {
  /** Null when no rule shows, which takes a table with no season on. */
  readonly theme: ShownTheme | null;
  /** The next holidays, the soonest first, whether or not one's theme shows. */
  readonly upcoming: readonly UpcomingTheme[];
  /** When to ask again: the home's next midnight, as an instant in UTC. */
  readonly nextChangeAt: string;
}

/** What the themes service needs from its caller (TS-11). */
export interface ThemesServiceDependencies {
  readonly repo: ThemesRepo;
  readonly clock: () => Temporal.Instant;
  /** The home's time zone, whose dates decide the theme. */
  readonly timeZone: string;
}

/** The themes' rules, over the engine (ARCH-5). */
export interface ThemesService {
  /**
   * The theme that shows now, the holidays to come and when to ask again.
   * Throws when a rule that's on is one the schema refuses.
   */
  readonly current: () => CurrentThemes;
}

/** Creates the themes service: the engine's answer, over the repo's SQL. */
export function createThemesService({
  repo,
  clock,
  timeZone,
}: ThemesServiceDependencies): ThemesService {
  return {
    current: () => {
      // Read and checked for every answer, not once as the server starts: a
      // rule that a migration got wrong then fails this answer alone, where
      // refusing to start would take the grocery list down for a theme.
      const rules = repo.listEnabledRules().map(readRule);
      const { theme, upcoming, nextChangeAt } = resolveTheme(
        rules,
        clock(),
        timeZone,
      );
      return {
        theme: theme?.shown ?? null,
        upcoming: upcoming.map(({ rule, date }) => ({
          ...rule.shown,
          date: date.toString(),
        })),
        nextChangeAt: nextChangeAt.toString({
          fractionalSecondDigits: INSTANT_FRACTION_DIGITS,
        }),
      };
    },
  };
}

/**
 * A row as a rule for the engine that carries what the screens show of it. The
 * engine hands back the rules it's given, so what's shown comes back with them.
 */
function readRule(row: unknown) {
  const { rule, name, artwork, quotes } = parseStoredTheme(row);
  const shown: ShownTheme = { key: rule.key, name, artwork, quotes };
  return { ...rule, shown };
}
