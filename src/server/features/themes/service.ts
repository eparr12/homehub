import type { Birthday } from '../../config.ts';
import { createBirthdayRules } from './birthdays.ts';
import { resolveTheme } from './engine.ts';
import { createFindPhotoThemes, type FindPhotoThemes } from './photo-themes.ts';
import type { ThemesRepo } from './repo.ts';
import { parseStoredTheme, type ShownTheme } from './rules.ts';

// Exactly three, the one spelling of an instant on the wire (SRV-5):
// Temporal's default toString() drops a whole second's fraction, and
// nextChangeAt is always a whole second.
const INSTANT_FRACTION_DIGITS = 3;

/**
 * A holiday to come, today's included. Every birthday has one key, and two can
 * have one date, so only the name tells them apart.
 */
export interface UpcomingTheme extends ShownTheme {
  /** Its next day, as YYYY-MM-DD in the home's time zone (SRV-5). */
  readonly date: string;
}

/** The answer of GET /api/themes/current. */
export interface CurrentThemes {
  /** Null when no rule shows, which takes a table with no season on. */
  readonly theme: ShownTheme | null;
  /**
   * The keys of every theme whose dates hold today, each once, sorted: the
   * season's too while a holiday's theme shows. They're the themes that a
   * photo taken today belongs to, and the photos' rotation reads them.
   */
  readonly active: readonly string[];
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
  /** From the settings, not the table: each is a holiday of one day. */
  readonly birthdays: readonly Birthday[];
}

/** What the themes' route and the photos ask for (ARCH-5). */
export interface ThemesService {
  /**
   * The theme that shows now, those that are active, the holidays to come and
   * when to ask again. Throws when a rule that's on is one the schema refuses.
   */
  readonly current: () => CurrentThemes;
  /**
   * The keys of the themes that a photo belongs to, by the rules that
   * current() goes by. Throws when a rule that's on is one the schema refuses.
   */
  readonly findPhotoThemes: FindPhotoThemes;
}

/**
 * Creates the themes service: the engine's answer, over the repo's SQL and the
 * birthdays.
 */
export function createThemesService({
  repo,
  clock,
  timeZone,
  birthdays,
}: ThemesServiceDependencies): ThemesService {
  // Once, because a setting can't change while the server runs.
  const birthdayRules = createBirthdayRules(birthdays);
  const listRules = () => [
    ...repo.listEnabledRules().map(readRule),
    ...birthdayRules,
  ];
  let finder: FindPhotoThemes | undefined;
  return {
    current: () => {
      // Read and checked for every answer, not once as the server starts: a
      // rule that a migration got wrong then fails this answer alone, where
      // refusing to start would take the grocery list down for a theme.
      const rules = listRules();
      const now = clock();
      const { theme, upcoming, nextChangeAt } = resolveTheme(
        rules,
        now,
        timeZone,
      );
      // By these rules, and not by the finder below, which keeps those that it
      // was made with.
      const findThemesNow = createFindPhotoThemes(rules);
      const takenNow = now.toZonedDateTimeISO(timeZone).toPlainDateTime();
      return {
        theme: theme?.shown ?? null,
        active: findThemesNow(takenNow.toString(), []),
        upcoming: upcoming.map(({ rule, date }) => ({
          ...rule.shown,
          date: date.toString(),
        })),
        nextChangeAt: nextChangeAt.toString({
          fractionalSecondDigits: INSTANT_FRACTION_DIGITS,
        }),
      };
    },
    findPhotoThemes: (takenLocal, keywords) => {
      // Made for the first photo, for the reason above, then kept with the days
      // that it works out, because only a migration changes a rule. A rule
      // that's refused throws before there's anything to keep.
      finder ??= createFindPhotoThemes(listRules());
      return finder(takenLocal, keywords);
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
