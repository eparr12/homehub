import { setTimeout as delay } from 'node:timers/promises';
import {
  test as base,
  type BrowserContext,
  type BrowserContextOptions,
  expect,
  type Page,
} from '@playwright/test';
import { startTestServer, type TestServer } from './run-server.ts';

/**
 * Declares a page problem that the current test causes on purpose: the test
 * passes with problems that match the pattern, and fails if none does. Call
 * it before the problem can happen. A browser reports a problem on its own
 * schedule, which can be after the test's last line, so the guard waits up
 * to expectedProblemWait while an expected problem is missing, then compares.
 * Problems read "console error at <url>: <text>", "uncaught error: <message>"
 * or "policy violation: <directive> blocked <what>", and a second device's
 * start with its name, such as "wall: uncaught error: <message>", because
 * every device asks the one server and its problems name the same URLs.
 */
export type ExpectProblem = (pattern: RegExp) => void;

/**
 * Opens a second device in the test, such as the wall beside a phone, and
 * returns its page. The page is in a browser context of its own, which takes
 * the test's own options, its server and its login among them, under the
 * ones given, so the two devices share the server and nothing else. The
 * guard watches it as it watches the test's own page, under its name (see
 * ExpectProblem), and closes it once the test has ended and its problems
 * have been compared.
 */
export type OpenDevice = (
  name: string,
  options: BrowserContextOptions,
) => Promise<Page>;

/** What the guard hands a test, through the fixtures of the same names. */
interface Guard {
  readonly expectProblem: ExpectProblem;
  readonly openDevice: OpenDevice;
}

declare global {
  interface Window {
    /** Exposed in every page of a test's context, by the guard below. */
    reportPolicyViolation: (description: string) => Promise<void>;
  }
}

const REPORT_VIOLATION = 'reportPolicyViolation' satisfies keyof Window;

// The same limit as Playwright's assertions.
const EXPECTED_PROBLEM_WAIT_MS = 5_000;
const EXPECTED_PROBLEM_CHECK_MS = 25;

/**
 * Playwright's test with two things of ours. Each test gets a server of its
 * own, which every page, context and request of the test asks, with a database
 * that's empty but for the photos that the test asks for (TEST-8). And a guard
 * fails any test whose pages, on its own device or on one that it opened, log a
 * console error, throw an uncaught error or break the Content Security Policy
 * (SEC-8), unless the test expected that problem. Warnings pass: AppUpdates
 * warns about a failed update check, a case it handles.
 */
export const test = base.extend<{
  /** How many made-up photos the test's server starts with. */
  photos: number;
  server: TestServer;
  /** The guard itself, which fails tests by being there: a test takes the two below. */
  guard: Guard;
  expectProblem: ExpectProblem;
  openDevice: OpenDevice;
  /** The longest the guard waits for an expected problem, in milliseconds. */
  expectedProblemWait: number;
}>({
  // An option, which a spec sets with test.use({ photos: 3 }).
  photos: [0, { option: true }],
  // No two workers have the same parallelIndex at one time, and a worker runs
  // one test at a time, so the index's port is free once stop() has waited for
  // the last test's server to go.
  server: async ({ photos }, use, testInfo) => {
    const server = await startTestServer(testInfo.parallelIndex, photos);
    await use(server);
    // Rejects for a server that ended by itself, which fails the test.
    await server.stop();
    if (testInfo.status === testInfo.expectedStatus) return;
    // Each line holds the machine's host name, so it goes into no commit,
    // issue or pull request.
    await testInfo.attach('server-log', {
      body: server.output(),
      contentType: 'text/plain',
    });
  },
  // Playwright makes every context and request context with it, so a test gets
  // its server whether or not it names one.
  baseURL: async ({ server }, use) => {
    await use(server.origin);
  },
  // An option, so that a test of the guard can cut the wait short.
  expectedProblemWait: [EXPECTED_PROBLEM_WAIT_MS, { option: true }],
  // One fixture for the problems and the devices, because fixtures end in the
  // reverse of the order they start in: a device's own fixture would close it
  // before the guard had waited for the problems it still owes.
  guard: [
    async ({ browser, context, expectedProblemWait }, use) => {
      const problems: string[] = [];
      const expected: RegExp[] = [];
      const devices: BrowserContext[] = [];
      await recordProblems(context, (problem) => {
        problems.push(problem);
      });

      await use({
        expectProblem: (pattern) => {
          expected.push(pattern);
        },
        openDevice: async (name, options) => {
          const device = await browser.newContext(options);
          devices.push(device);
          await recordProblems(device, (problem) => {
            problems.push(`${name}: ${problem}`);
          });
          return device.newPage();
        },
      });

      try {
        await waitForExpected(problems, expected, expectedProblemWait);
        expect(compareProblems(problems, expected)).toEqual({
          unexpected: [],
          neverHappened: [],
        });
      } finally {
        await Promise.all(devices.map((device) => device.close()));
      }
    },
    { auto: true },
  ],
  expectProblem: async ({ guard }, use) => {
    await use(guard.expectProblem);
  },
  openDevice: async ({ guard }, use) => {
    await use(guard.openDevice);
  },
});

export { expect };

/**
 * Hands record each problem of every page in the context as it arrives, from
 * before the context's first page opens.
 */
async function recordProblems(
  context: BrowserContext,
  record: (problem: string) => void,
): Promise<void> {
  context.on('console', (message) => {
    if (message.type() !== 'error') return;
    // A failed request reports the resource's URL, and a console.error call
    // its script's, so a test can expect a problem from one place.
    const { url } = message.location();
    const source = url === '' ? '' : ` at ${url}`;
    record(`console error${source}: ${message.text()}`);
  });
  context.on('weberror', (webError) => {
    record(`uncaught error: ${webError.error().message}`);
  });
  await context.exposeFunction(REPORT_VIOLATION, (description: string) => {
    record(`policy violation: ${description}`);
  });
  await context.addInitScript(reportPolicyViolations);
}

/**
 * Waits while an expected problem is missing, for at most waitMs, and not at
 * all once every pattern matches a problem. The list grows as problems
 * arrive.
 */
async function waitForExpected(
  problems: readonly string[],
  expected: readonly RegExp[],
  waitMs: number,
): Promise<void> {
  for (let waited = 0; waited < waitMs; waited += EXPECTED_PROBLEM_CHECK_MS) {
    if (neverHappened(problems, expected).length === 0) return;
    await delay(EXPECTED_PROBLEM_CHECK_MS);
  }
}

/** The problems that no pattern expected, and the patterns that matched none. */
function compareProblems(
  problems: readonly string[],
  expected: readonly RegExp[],
): { unexpected: string[]; neverHappened: string[] } {
  return {
    unexpected: problems.filter(
      (problem) => !expected.some((pattern) => pattern.test(problem)),
    ),
    neverHappened: neverHappened(problems, expected),
  };
}

/** The patterns that match no problem, written as text. */
function neverHappened(
  problems: readonly string[],
  expected: readonly RegExp[],
): string[] {
  return expected
    .filter((pattern) => !problems.some((problem) => pattern.test(problem)))
    .map(String);
}

/**
 * Runs in each page before the page's own scripts. A violation is reported
 * as an event whether or not the page catches the error, as Zod does when it
 * probes for eval.
 */
function reportPolicyViolations(): void {
  document.addEventListener('securitypolicyviolation', (event) => {
    // Voided because the test side only records the description.
    void window.reportPolicyViolation(
      `${event.effectiveDirective} blocked ${event.blockedURI}`,
    );
  });
}
