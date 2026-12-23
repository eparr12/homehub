import { setTimeout as delay } from 'node:timers/promises';
import { test as base, type BrowserContext, expect } from '@playwright/test';
import { startTestServer, type TestServer } from './run-server.ts';

/**
 * Declares a page problem that the current test causes on purpose: the test
 * passes with problems that match the pattern, and fails if none does. Call
 * it before the problem can happen. A browser reports a problem on its own
 * schedule, which can be after the test's last line, so the guard waits up
 * to expectedProblemWait while an expected problem is missing, then compares.
 * Problems read "console error at <url>: <text>", "uncaught error: <message>"
 * or "policy violation: <directive> blocked <what>".
 */
export type ExpectProblem = (pattern: RegExp) => void;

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
 * Playwright's test with two things of ours. Each test gets a server and an
 * empty database of its own (TEST-8), which every page, context and request
 * of the test asks. And a guard fails any test whose pages log a console
 * error, throw an uncaught error or break the Content Security Policy
 * (SEC-8), unless the test expected that problem. Warnings pass: AppUpdates
 * warns about a failed update check, a case it handles.
 */
export const test = base.extend<{
  server: TestServer;
  expectProblem: ExpectProblem;
  /** The longest the guard waits for an expected problem, in milliseconds. */
  expectedProblemWait: number;
}>({
  // No two workers have the same parallelIndex at one time, and a worker runs
  // one test at a time, so the index's port is free once stop() has waited for
  // the last test's server to go.
  server: async ({}, use, testInfo) => {
    const server = await startTestServer(testInfo.parallelIndex);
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
  expectProblem: [
    async ({ context, expectedProblemWait }, use) => {
      const problems = await recordProblems(context);
      const expected: RegExp[] = [];

      await use((pattern) => {
        expected.push(pattern);
      });

      await waitForExpected(problems, expected, expectedProblemWait);
      expect(compareProblems(problems, expected)).toEqual({
        unexpected: [],
        neverHappened: [],
      });
    },
    { auto: true },
  ],
});

export { expect };

/**
 * Records the problems of every page in the context, from before its first
 * page opens. The list it returns grows as problems arrive.
 */
async function recordProblems(
  context: BrowserContext,
): Promise<readonly string[]> {
  const problems: string[] = [];
  context.on('console', (message) => {
    if (message.type() !== 'error') return;
    // A failed request reports the resource's URL, and a console.error call
    // its script's, so a test can expect a problem from one place.
    const { url } = message.location();
    const source = url === '' ? '' : ` at ${url}`;
    problems.push(`console error${source}: ${message.text()}`);
  });
  context.on('weberror', (webError) => {
    problems.push(`uncaught error: ${webError.error().message}`);
  });
  await context.exposeFunction(REPORT_VIOLATION, (description: string) => {
    problems.push(`policy violation: ${description}`);
  });
  await context.addInitScript(reportPolicyViolations);
  return problems;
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
