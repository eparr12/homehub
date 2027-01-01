import { z } from 'zod';

// Loopback only: Tailscale Serve on the same machine must be the server's one
// client, because that's what makes its identity headers trustworthy (SEC-2).
// Only the container sets HOST=0.0.0.0, and Compose publishes 127.0.0.1 alone.
const DEFAULT_HOST = '127.0.0.1';
// Not 8080: on the desktop, where development happens too, the container
// holds it. The image and compose.yaml set PORT=8080 themselves.
const DEFAULT_PORT = 8081;
const MAX_TCP_PORT = 65_535;
// The repo's gitignored data/ folder in development. The container sets
// DATA_DIR=/data, where Compose mounts the volume.
const DEFAULT_DATA_DIR = 'data';
// The image sets GIT_SHA to the commit it was built from (OBS-6); anywhere
// else, the server reports this.
const DEFAULT_VERSION = 'dev';
const DEVELOPMENT = 'development';
// The default, so DEV_USER is refused unless NODE_ENV says development (SEC-3).
const PRODUCTION = 'production';
const DEFAULT_HOME_TIME_ZONE = 'America/New_York';
// A region and a place, as in America/Indiana/Indianapolis, whose zone knows
// when the home's clocks change. Temporal also takes EST, -05:00, and a date
// and time with a zone in brackets, and none of them has this shape.
const REGION_AND_PLACE = /^[\w+-]+(?:\/[\w+-]+)+$/;
// Etc/GMT+5 has the shape, but names no place, and its clocks never change.
const FIXED_OFFSET_REGION = /^etc\//i;
const EPOCH = Temporal.Instant.fromEpochMilliseconds(0);
const INVALID_HOME_TZ = `Set HOME_TZ to the home's time zone by region and place, such as ${DEFAULT_HOME_TIME_ZONE}`;
const ENTRY_SEPARATOR = ',';
// A pair splits at its last "=": a login may contain one, a short name can't.
// A birthday's splits at its first, as parseBirthday says.
const PAIR_SEPARATOR = '=';
const SHORT_NAME = /^[a-z0-9-]+$/;
const MISSING_ALLOWED_USERS =
  'Set ALLOWED_USERS to the allowed Tailscale logins, each with a short name, as comma-separated login=shortname pairs, such as alex@example.com=alex,sam@example.com=sam';
// With "'s birthday" after it, a name of 29 characters makes one of 40, a
// holiday's longest in features/themes/rules.ts.
const MAX_BIRTHDAY_NAME_LENGTH = 29;
const MONTH_AND_DAY = /^\d{2}-\d{2}$/;
// Any leap year will do: a birthday has no year, and may be on Feb 29.
const LEAP_YEAR = '2000';
const INVALID_HOME_LOCATION =
  "Set HOME_LOCATION to the home's latitude and longitude, such as 38.89,-77.04";
const MAX_LATITUDE = 90;
const MAX_LONGITUDE = 180;
// Number() alone would also take an empty text for 0, and 1e2 for 100.
const DECIMAL_NUMBER = /^-?\d+(?:\.\d+)?$/;
// Two decimals: about half a mile, which is all that a forecast needs.
const LOCATION_STEPS_PER_DEGREE = 100;
// The key goes into a header, and fetch's error for one that it can't send
// quotes it, which would take the key to the log (SEC-7).
const VISIBLE_ASCII = /^[\x21-\x7e]+$/;
const INVALID_RECIPE_API_KEY =
  'Set RECIPE_API_KEY to a key from platform.claude.com, as it was copied, without spaces';
const DEFAULT_RECIPE_MODEL = 'claude-opus-5-6';

/**
 * Each allowed Tailscale login, in lowercase, and the short name that logs
 * and the app show instead of it (SEC-3, SEC-7). A Map, because a plain object
 * would match a login such as "constructor" to an inherited property.
 */
export type AllowedUsers = ReadonlyMap<string, string>;

/**
 * Whose birthday comes on which day of every year. A setting and never a row
 * of theme_rules, because a migration would put the real ones in a public repo
 * for good (GIT-7).
 */
export interface Birthday {
  readonly name: string;
  readonly month: number;
  readonly day: number;
}

/**
 * Where the home is, in decimal degrees, for its weather. The real one is in
 * the host's .env alone, as the birthdays are (GIT-7).
 */
export interface HomeLocation {
  readonly latitude: number;
  readonly longitude: number;
}

type Parsed<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: string };

interface Pair {
  readonly login: string;
  readonly shortName: string;
}

const environmentSchema = z.object({
  HOST: z.ipv4().default(DEFAULT_HOST),
  PORT: z.coerce.number().int().min(1).max(MAX_TCP_PORT).default(DEFAULT_PORT),
  DATA_DIR: z.string().min(1).default(DEFAULT_DATA_DIR),
  GIT_SHA: z.string().min(1).default(DEFAULT_VERSION),
  NODE_ENV: z.enum([DEVELOPMENT, PRODUCTION]).default(PRODUCTION),
  HOME_TZ: z
    .string()
    .trim()
    .refine(namesRegionAndPlace, INVALID_HOME_TZ)
    .default(DEFAULT_HOME_TIME_ZONE),
  HOME_LOCATION: z
    .string()
    .trim()
    .default('')
    .transform((value, ctx) => {
      const location = parseHomeLocation(value);
      if (location.ok) return location.value;
      ctx.addIssue(location.error);
      return z.NEVER;
    }),
  BIRTHDAYS: z
    .string()
    .trim()
    .default('')
    .transform((value, ctx) => {
      const birthdays = parseBirthdays(value);
      if (birthdays.ok) return birthdays.value;
      ctx.addIssue(birthdays.error);
      return z.NEVER;
    }),
  // Never ANTHROPIC_API_KEY: Claude Code takes a key by that name in place of
  // the plan that it runs on, and bills it (ADR-0018).
  RECIPE_API_KEY: z
    .string()
    .trim()
    .default('')
    .refine(
      (key) => key === '' || VISIBLE_ASCII.test(key),
      INVALID_RECIPE_API_KEY,
    )
    // None is fine, and then no recipe can be read.
    .transform((key) => (key === '' ? undefined : key)),
  RECIPE_MODEL: z.string().trim().min(1).default(DEFAULT_RECIPE_MODEL),
  ALLOWED_USERS: z
    .string({ error: MISSING_ALLOWED_USERS })
    .trim()
    .min(1, MISSING_ALLOWED_USERS)
    .transform((value, ctx) => {
      const users = parseAllowedUsers(value);
      if (users.ok) return users.value;
      ctx.addIssue(users.error);
      return z.NEVER;
    }),
  DEV_USER: z.string().optional(),
});

type Environment = z.infer<typeof environmentSchema>;

// Zod counts a name's characters here as it does a holiday's in rules.ts.
const birthdayNameSchema = z.string().min(1).max(MAX_BIRTHDAY_NAME_LENGTH);

// Runs only once every variable has parsed, because DEV_USER's check needs
// NODE_ENV and ALLOWED_USERS.
const configSchema = environmentSchema.transform((env, ctx) => {
  const devUser = parseDevUser(env);
  if (!devUser.ok) {
    ctx.addIssue({
      code: 'custom',
      message: devUser.error,
      path: ['DEV_USER'],
    });
    return z.NEVER;
  }
  return {
    host: env.HOST,
    port: env.PORT,
    dataDir: env.DATA_DIR,
    allowedUsers: env.ALLOWED_USERS,
    devUser: devUser.value,
    homeTimeZone: env.HOME_TZ,
    homeLocation: env.HOME_LOCATION,
    birthdays: env.BIRTHDAYS,
    recipeApiKey: env.RECIPE_API_KEY,
    recipeModel: env.RECIPE_MODEL,
    version: env.GIT_SHA,
  };
});

export type Config = z.infer<typeof configSchema>;

export type ConfigResult = Parsed<Config>;

/**
 * Parses the server's settings from environment variables (SRV-9). Errors
 * name the variable and an entry's position, never a value, because values
 * are email addresses, birthdays, where the home is and a key, and main.ts logs
 * the error (SEC-7).
 */
export function parseConfig(
  env: Readonly<Record<string, string | undefined>>,
): ConfigResult {
  const result = configSchema.safeParse(env);
  if (!result.success) {
    return { ok: false, error: z.prettifyError(result.error) };
  }
  return { ok: true, value: result.data };
}

/** Whether a name is a time zone's, by its region and place. */
function namesRegionAndPlace(name: string): boolean {
  if (!REGION_AND_PLACE.test(name) || FIXED_OFFSET_REGION.test(name)) {
    return false;
  }
  // Only trying a name tells whether Temporal takes it. Any instant will do,
  // so the epoch does, with no read of the clock (TS-8).
  try {
    EPOCH.toZonedDateTimeISO(name);
    return true;
  } catch {
    return false;
  }
}

/** Reads "latitude,longitude". None is fine, and then there's no weather. */
function parseHomeLocation(value: string): Parsed<HomeLocation | undefined> {
  if (value === '') return { ok: true, value: undefined };
  const [first = '', second = '', ...others] = value.split(ENTRY_SEPARATOR);
  const latitude = parseDegrees(first, MAX_LATITUDE);
  const longitude = parseDegrees(second, MAX_LONGITUDE);
  if (latitude === undefined || longitude === undefined || others.length > 0) {
    return rejected(INVALID_HOME_LOCATION);
  }
  return { ok: true, value: { latitude, longitude } };
}

/** Reads and rounds a number of degrees, unless it's past the most there are. */
function parseDegrees(text: string, max: number): number | undefined {
  const trimmed = text.trim();
  if (!DECIMAL_NUMBER.test(trimmed)) return undefined;
  const degrees = Number(trimmed);
  if (Math.abs(degrees) > max) return undefined;
  return (
    Math.round(degrees * LOCATION_STEPS_PER_DEGREE) / LOCATION_STEPS_PER_DEGREE
  );
}

/** Reads comma-separated "Name=MM-DD" pairs, in their order. None is fine. */
function parseBirthdays(value: string): Parsed<readonly Birthday[]> {
  if (value === '') return { ok: true, value: [] };
  const birthdays: Birthday[] = [];
  for (const [index, entry] of value.split(ENTRY_SEPARATOR).entries()) {
    const birthday = parseBirthday(entry);
    if (birthday === undefined) {
      return rejected(
        `Entry ${String(index + 1)} isn't a name of at most ${String(MAX_BIRTHDAY_NAME_LENGTH)} characters and a month and day, such as Alex=05-14`,
      );
    }
    birthdays.push(birthday);
  }
  return { ok: true, value: birthdays };
}

/**
 * Splits "Name=MM-DD" at its first "=", unless either side is wrong. A name
 * holds no "=", so two pairs with no comma between them are refused. Split at
 * the last one, they'd read as one birthday, with the first lost in its name.
 */
function parseBirthday(entry: string): Birthday | undefined {
  const separator = entry.indexOf(PAIR_SEPARATOR);
  if (separator === -1) return undefined;
  const name = entry.slice(0, separator).trim();
  const date = parseMonthAndDay(
    entry.slice(separator + PAIR_SEPARATOR.length).trim(),
  );
  if (date === undefined || !birthdayNameSchema.safeParse(name).success) {
    return undefined;
  }
  return { name, ...date };
}

/** Reads "MM-DD", unless the month has no such day. Feb has its 29. */
function parseMonthAndDay(text: string): Omit<Birthday, 'name'> | undefined {
  if (!MONTH_AND_DAY.test(text)) return undefined;
  // Only trying a date tells whether Temporal takes it.
  try {
    const { month, day } = Temporal.PlainDate.from(`${LEAP_YEAR}-${text}`);
    return { month, day };
  } catch {
    return undefined;
  }
}

function parseAllowedUsers(value: string): Parsed<AllowedUsers> {
  const users = new Map<string, string>();
  const positions = new Map<string, number>();
  for (const [index, entry] of value.split(ENTRY_SEPARATOR).entries()) {
    const position = index + 1;
    const pair = parsePair(entry);
    if (pair === undefined) {
      return rejected(`Entry ${String(position)} isn't a login=shortname pair`);
    }
    if (!SHORT_NAME.test(pair.shortName)) {
      return rejected(
        `Entry ${String(position)} has a short name with characters other than lowercase letters, digits and hyphens`,
      );
    }
    const first = positions.get(pair.login);
    if (first !== undefined) {
      return rejected(
        `Entry ${String(position)} repeats the login in entry ${String(first)}`,
      );
    }
    positions.set(pair.login, position);
    users.set(pair.login, pair.shortName);
  }
  return { ok: true, value: users };
}

/** Splits "login=shortname" at its last "=", unless either side is empty. */
function parsePair(entry: string): Pair | undefined {
  const separator = entry.lastIndexOf(PAIR_SEPARATOR);
  if (separator === -1) return undefined;
  const login = normalizeLogin(entry.slice(0, separator));
  const shortName = entry.slice(separator + PAIR_SEPARATOR.length).trim();
  if (login === '' || shortName === '') return undefined;
  return { login, shortName };
}

function parseDevUser({
  NODE_ENV,
  ALLOWED_USERS,
  DEV_USER,
}: Environment): Parsed<string | undefined> {
  if (DEV_USER === undefined) return { ok: true, value: undefined };
  if (NODE_ENV !== DEVELOPMENT) {
    return rejected('DEV_USER works only when NODE_ENV is development');
  }
  const login = normalizeLogin(DEV_USER);
  if (!ALLOWED_USERS.has(login)) {
    return rejected('DEV_USER must be one of the logins in ALLOWED_USERS');
  }
  return { ok: true, value: login };
}

/** Logins compare trimmed and in lowercase. */
function normalizeLogin(login: string): string {
  return login.trim().toLowerCase();
}

function rejected(error: string): Parsed<never> {
  return { ok: false, error };
}
