import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type Database from 'better-sqlite3';
import { type Level, type Logger, pino } from 'pino';
import { expect, onTestFinished } from 'vitest';
import { type AppDependencies, createApp } from './app.ts';
import type { AllowedUsers } from './config.ts';
import { openDatabase } from './db/connection.ts';
import { MIGRATIONS_DIR, migrate } from './db/migrator.ts';
import { createChangeNotifier } from './features/events/notifier.ts';
import { createWeatherService } from './features/weather/service.ts';

/** The users that route tests allow, as parseConfig builds them from ALLOWED_USERS. */
export const ALLOWED_USERS: AllowedUsers = new Map([
  ['alex@example.com', 'alex'],
  ['zoë@example.com', 'zoe'],
]);

/** The version that test apps report, a made-up commit like an image's GIT_SHA. */
export const TEST_VERSION = '0123456789abcdef0123456789abcdef01234567';

/**
 * What a test app's clock always reads, so that a test can expect what the
 * app records, such as when a push was processed (TS-8).
 */
export const TEST_INSTANT = Temporal.Instant.from('2026-11-28T16:10:02.537Z');

/** The home's time zone in test apps. */
export const TEST_HOME_TIME_ZONE = 'America/New_York';

/**
 * Matches any number in an expected value. Typed unknown because expect.any()
 * returns `any`, which strict linting refuses inside an object (TS-1).
 */
export const ANY_NUMBER: unknown = expect.any(Number);

/** The weather of a server without a location, which asks nobody for it. */
export const NO_WEATHER: AppDependencies['weather'] = createWeatherService({
  home: undefined,
  clock: () => TEST_INSTANT,
  timeZone: TEST_HOME_TIME_ZONE,
  log: pino({ level: 'silent' }),
});

/** The identity headers that Tailscale Serve adds to a request from Alex. */
export const ALEX_HEADERS = {
  'Tailscale-User-Login': 'alex@example.com',
  'Tailscale-User-Name': 'Alex Example',
} as const;

/** The nth ID that countIds() gives: a UUIDv7 that sorts by `n`. */
export function testId(n: number): string {
  return `019ad3c2-7b00-7d1e-8f2a-${n.toString(16).padStart(12, '0')}`;
}

/** Makes a newId that gives testId(1), testId(2) and so on, no ID twice. */
export function countIds(): () => string {
  let count = 0;
  return () => {
    count += 1;
    return testId(count);
  };
}

/** Creates an empty folder that's deleted when the current test finishes. */
export function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'homehub-test-'));
  // onTestFinished runs hooks in reverse order, so this one runs after the
  // hooks that close the databases opened inside the folder: Windows can't
  // delete an open database file.
  onTestFinished(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

/** Opens a database that's closed when the current test finishes. */
export function openTestDatabase(filename: string): Database.Database {
  const db = openDatabase(filename);
  onTestFinished(() => {
    db.close();
  });
  return db;
}

/** Opens an in-memory database built by the real migrations (TEST-6). */
export async function openMigratedDatabase(): Promise<Database.Database> {
  const db = openTestDatabase(':memory:');
  await migrate(db, {
    migrationsDir: MIGRATIONS_DIR,
    // Never written: the migrator doesn't back up a new database, and if it
    // ever did, this missing folder would fail the test.
    backupsDir: join(tmpdir(), 'homehub-test-no-backups'),
    clock: () => Temporal.Instant.fromEpochMilliseconds(0),
    log: pino({ level: 'silent' }),
  });
  return db;
}

/**
 * Builds the app on a migrated in-memory database, with a clock that reads
 * TEST_INSTANT, the IDs of countIds(), at home in TEST_HOME_TIME_ZONE, with no
 * birthdays, allowing ALLOWED_USERS, reporting TEST_VERSION and no photo scan
 * yet, with a photo inbox and a folder for the photos' web versions that aren't
 * there, without a location for the weather or a key to read recipes, and with a
 * notifier of its own, with whatever dependencies the test overrides. The
 * notifier, the test's or its own, closes when the test finishes, so that no
 * test leaves a stream held or a heartbeat running.
 */
export async function createTestApp(
  overrides: Partial<AppDependencies> = {},
): Promise<ReturnType<typeof createApp>> {
  const notifier = overrides.notifier ?? createChangeNotifier();
  onTestFinished(() => {
    notifier.close();
  });
  return createApp({
    db: await openMigratedDatabase(),
    log: captureLogs().log,
    clock: () => TEST_INSTANT,
    newId: countIds(),
    homeTimeZone: TEST_HOME_TIME_ZONE,
    birthdays: [],
    allowedUsers: ALLOWED_USERS,
    version: TEST_VERSION,
    photoScan: () => undefined,
    photosInboxDir: join(tmpdir(), 'homehub-test-no-inbox'),
    photosWebDir: join(tmpdir(), 'homehub-test-no-photos'),
    weather: NO_WEATHER,
    readRecipe: undefined,
    ...overrides,
    notifier,
  });
}

/** Reads a Problem Details body, raw, after checking its media type (SRV-4). */
export async function readProblem(response: Response): Promise<unknown> {
  expect(response.headers.get('Content-Type')).toBe('application/problem+json');
  return response.json();
}

/**
 * A logger that keeps every line it writes at `level` or above, parsed, with
 * the level as a label.
 */
export function captureLogs(level: Level = 'info'): {
  readonly log: Logger;
  readonly lines: readonly unknown[];
  /** The same lines as pino wrote them, where a field written twice shows. */
  readonly texts: readonly string[];
} {
  const lines: unknown[] = [];
  const texts: string[] = [];
  const log = pino(
    {
      level,
      base: null,
      timestamp: false,
      formatters: { level: (label) => ({ level: label }) },
    },
    {
      write: (line: string) => {
        texts.push(line);
        lines.push(JSON.parse(line));
      },
    },
  );
  return { log, lines, texts };
}
