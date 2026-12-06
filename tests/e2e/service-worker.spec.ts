import type { Page, Response } from '@playwright/test';
import { SERVER_PATH_PREFIXES } from '../../src/shared/server-paths.ts';
import { expect, test } from './fixtures.ts';
import { TEST_SERVER_ORIGIN } from './test-server.ts';

const HEALTH_URL = RegExp.escape(`${TEST_SERVER_ORIGIN}/api/health`);
// Offline, the status tile's request for /api/health fails, in whichever
// words the browser uses: Chromium says net::ERR_INTERNET_DISCONNECTED, and
// WebKit "WebKit encountered an internal error". Besides the sync's below,
// any other resource that fails, such as one missing from the precache,
// fails the test.
const HEALTH_UNREACHABLE = new RegExp(
  `^console error at ${HEALTH_URL}: Failed to load resource: `,
);
// So does the sync that each page starts as it loads, at its pull. The
// beforeEach waits for the first visit's sync, which keeps who the user is,
// so a later sync never asks /api/me, and with nothing in the outbox it
// pushes nothing. The browser logs each failed request, so the test fails if
// the built app doesn't start the sync.
const SYNC_URL = `${RegExp.escape(`${TEST_SERVER_ORIGIN}/api/grocery/sync/pull?since=`)}\\d+`;
const SYNC_UNREACHABLE = new RegExp(
  `^console error at ${SYNC_URL}: Failed to load resource: `,
);
const SYNC_REQUEST = new RegExp(`^${SYNC_URL}$`);
const EVENTS_PATH = '/api/events';
const PULL_PATH = '/api/grocery/sync/pull';
// The first sync's pull, and the one that the event stream's opening asks for.
const PULLS_AS_THE_PAGE_SETTLES = 2;
// WebKit shows a JSON response in a <pre> of its own with a style attribute,
// which the server's Content Security Policy blocks. Chromium's JSON view
// has none. Neither problem comes from the app.
const WEBKIT_JSON_VIEW_PROBLEMS = [
  /^policy violation: style-src-attr blocked inline$/,
  new RegExp(
    `^console error at ${HEALTH_URL}: Refused to apply a stylesheet because `,
  ),
];

test.beforeEach(async ({ page }) => {
  const streamAnswered = page.waitForResponse(
    (response) => pathOf(response.url()) === EVENTS_PATH,
  );
  let finishedPulls = 0;
  page.on('requestfinished', (request) => {
    if (pathOf(request.url()) === PULL_PATH) finishedPulls += 1;
  });

  // One visit installs the worker, which precaches the app shell. It doesn't
  // claim this first page, so the next navigation is the first it answers.
  await page.goto('/');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  // Each test then cuts the network or navigates, and a request still
  // waiting for its answer would fail it: the browser logs the stream's
  // request when the network fails it, and WebKit logs a request that a
  // navigation cancels as a JavaScript error, "… cannot load … due to access
  // control checks.", which the guard reports as an uncaught error. In
  // WebKit the worker can be ready before the first sync is done, so the
  // page settles first: the first sync's pull opens the event stream, whose
  // opening asks for a second pull. An open stream ends quietly.
  await streamAnswered;
  await expect
    .poll(() => finishedPulls)
    .toBeGreaterThanOrEqual(PULLS_AS_THE_PAGE_SETTLES);
});

test('serves a reload from the worker, with the security policy', async ({
  page,
}) => {
  const response = answered(await page.reload());

  expect(response.fromServiceWorker()).toBe(true);
  // The precached index.html keeps the headers the server sent with it (SEC-8).
  expect(await response.headerValue('Content-Security-Policy')).toContain(
    "default-src 'self'",
  );
});

test('leaves a navigation to /api/health to the server', async ({
  page,
  browserName,
  expectProblem,
}) => {
  if (browserName === 'webkit') {
    for (const problem of WEBKIT_JSON_VIEW_PROBLEMS) expectProblem(problem);
  }

  const response = answered(await page.goto('/api/health'));

  expect(response.fromServiceWorker()).toBe(false);
});

test('loads the app offline after one visit', async ({
  page,
  context,
  browserName,
  expectProblem,
}) => {
  expectProblem(HEALTH_UNREACHABLE);
  expectProblem(SYNC_UNREACHABLE);
  // Chromium's HTTP cache answers offline for a file the precache lacks, as
  // it would until it evicts the file, so only the worker's answers prove
  // that the precache holds the app shell (WEB-12). Checked in Chromium
  // only: WebKit answers the next page's script and stylesheet from its
  // memory cache without asking the worker, and says so, while a precache
  // miss there fails the load, which the guard reports. The server's own
  // paths are left out: the worker never answers them, and a pull that
  // another test's push asked for can be answered before the network goes.
  const notFromWorker: string[] = [];
  page.on('response', (response) => {
    if (response.fromServiceWorker() || isServerPath(response.url())) return;
    notFromWorker.push(response.url());
  });

  // The reloaded page's sync fails at once. Going to /wall while its request
  // still waits would cancel it, which WebKit logs as the beforeEach says.
  const syncFailed = page.waitForEvent('requestfailed', (request) =>
    SYNC_REQUEST.test(request.url()),
  );

  await context.setOffline(true);
  await page.reload();
  await expect(views(page)).toBeVisible();
  await syncFailed;
  await page.goto('/wall');

  await expect(
    page.getByRole('region', { name: 'Status' }).getByRole('status'),
  ).toContainText(["Can't reach the server", 'Offline']);
  if (browserName === 'chromium') expect(notFromWorker).toEqual([]);
});

/** Whether only the server answers the URL's path, as it does /api/grocery/sync/pull. */
function isServerPath(url: string): boolean {
  const path = pathOf(url);
  return SERVER_PATH_PREFIXES.some(
    (prefix) => path === prefix || path.startsWith(`${prefix}/`),
  );
}

/** A URL's path, without its query. */
function pathOf(url: string): string {
  return new URL(url).pathname;
}

/** A navigation's response, which only about:blank or a hash change lacks. */
function answered(response: Response | null): Response {
  if (response === null) throw new Error('The navigation got no response');
  return response;
}

function views(page: Page) {
  return page.getByRole('navigation', { name: 'Views' });
}
