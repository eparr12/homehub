// The servers that the end-to-end tests run against, one for each test: where
// each listens, where their data goes and the one login they let in. Shared by
// playwright.config.ts, global-setup.ts, start-server.ts, run-server.ts and
// the specs.
import { fileURLToPath } from 'node:url';

/**
 * The first test server's port, to which each server adds its index. Never
 * 8081, which `npm run dev` holds, or 8080, which the container holds on the
 * desktop.
 */
export const FIRST_TEST_SERVER_PORT = 8181;

// A server's index is its worker's parallelIndex, plus the number of workers
// for a test's second server, so this only has to be more than twice the
// workers that any machine runs.
const MAX_TEST_SERVER_INDEX = 99;

/**
 * The port of the test server with that index, a whole number from 0 to
 * MAX_TEST_SERVER_INDEX. Throws for anything else.
 */
export function testServerPort(index: number): number {
  if (!Number.isInteger(index) || index < 0 || index > MAX_TEST_SERVER_INDEX) {
    throw new RangeError(
      `A test server's index is a whole number from 0 to ${String(MAX_TEST_SERVER_INDEX)}, not ${String(index)}`,
    );
  }
  return FIRST_TEST_SERVER_PORT + index;
}

/** 127.0.0.1, not localhost, because the server listens on IPv4 only. */
export function testServerOrigin(index: number): string {
  return `http://127.0.0.1:${String(testServerPort(index))}`;
}

/**
 * The source of a pattern that matches any test server's origin, for the
 * specs' problem patterns, which are made before a test knows which server
 * it has. Any port will do: the security policy lets a page ask no origin
 * but its own (SEC-8).
 */
export const ANY_TEST_SERVER_ORIGIN = String.raw`http://127\.0\.0\.1:\d+`;

/**
 * Where each test server makes its own data folder. Named from this file's
 * own location, and never read from the environment or an argument, so
 * nothing can point global-setup.ts's delete at data/ or anywhere else. It's
 * gitignored, and outside test-results/, which Playwright empties at the
 * start of every run.
 */
export const E2E_DATA_DIR = fileURLToPath(
  new URL('../../e2e-data', import.meta.url),
);

/** The one login on a test server's ALLOWED_USERS. */
export const TEST_LOGIN = 'playwright@example.com';

/** The short name that ALLOWED_USERS gives TEST_LOGIN. */
export const TEST_SHORT_NAME = 'playwright';

/**
 * What Tailscale Serve would add to each request from TEST_LOGIN, so the real
 * identity middleware runs (SEC-3).
 */
export const TEST_LOGIN_HEADERS = {
  'Tailscale-User-Login': TEST_LOGIN,
} as const;
