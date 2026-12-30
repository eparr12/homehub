import type { Page, Response } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { ANY_TEST_SERVER_ORIGIN } from './test-server.ts';

const HEALTH_URL = `${ANY_TEST_SERVER_ORIGIN}/api/health`;
// Offline, the status line's request for /api/health fails, in whichever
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
const SYNC_URL = `${ANY_TEST_SERVER_ORIGIN}/api/grocery/sync/pull\\?since=\\d+&catalogSince=\\d+&storesSince=\\d+`;
const SYNC_UNREACHABLE = new RegExp(
  `^console error at ${SYNC_URL}: Failed to load resource: `,
);
const SYNC_REQUEST = new RegExp(`^${SYNC_URL}$`);
// And so does the theme's request, which each page makes as it loads.
const THEME_PATH = '/api/themes/current';
const THEME_URL = `${ANY_TEST_SERVER_ORIGIN}${THEME_PATH}`;
const THEME_UNREACHABLE = new RegExp(
  `^console error at ${THEME_URL}: Failed to load resource: `,
);
// And the photo list's, which each page makes as it loads too.
const PHOTOS_PATH = '/api/photos';
const PHOTOS_URL = `${ANY_TEST_SERVER_ORIGIN}${PHOTOS_PATH}`;
const PHOTOS_UNREACHABLE = new RegExp(
  `^console error at ${PHOTOS_URL}: Failed to load resource: `,
);
// And the weather's, which the wall alone makes.
const WEATHER_UNREACHABLE = new RegExp(
  `^console error at ${ANY_TEST_SERVER_ORIGIN}/api/weather: Failed to load resource: `,
);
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
  const themeAnswered = page.waitForEvent(
    'requestfinished',
    (request) => pathOf(request.url()) === THEME_PATH,
  );
  const photosAnswered = page.waitForEvent(
    'requestfinished',
    (request) => pathOf(request.url()) === PHOTOS_PATH,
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
  // opening asks for a second pull. A navigation ends an open stream quietly,
  // and a cut network leaves it open. The theme's answer and the photo list
  // have to be in as well.
  await themeAnswered;
  await photosAnswered;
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
  context,
  browserName,
  expectProblem,
}) => {
  expectProblem(HEALTH_UNREACHABLE);
  expectProblem(SYNC_UNREACHABLE);
  expectProblem(THEME_UNREACHABLE);
  expectProblem(PHOTOS_UNREACHABLE);
  expectProblem(WEATHER_UNREACHABLE);
  await context.setOffline(true);
  // In a page of its own, opened offline, so that the server has answered none
  // of its requests.
  const offlinePage = await context.newPage();
  // Chromium's HTTP cache answers offline for a file the precache lacks, as
  // it would until it evicts the file, so only the worker's answers prove
  // that the precache holds the app shell (WEB-12). Checked in Chromium
  // only: WebKit answers the next page's script and stylesheet from its
  // memory cache without asking the worker, and says so, while a precache
  // miss there fails the load, which the guard reports.
  const notFromWorker: string[] = [];
  offlinePage.on('response', (response) => {
    if (response.fromServiceWorker()) return;
    notFromWorker.push(response.url());
  });

  // The new page's sync, its theme's request and its photo list's fail at once.
  // Going to /wall while one still waits would cancel it, which WebKit logs as
  // the beforeEach says.
  const syncFailed = offlinePage.waitForEvent('requestfailed', (request) =>
    SYNC_REQUEST.test(request.url()),
  );
  const themeFailed = offlinePage.waitForEvent(
    'requestfailed',
    (request) => pathOf(request.url()) === THEME_PATH,
  );
  const photosFailed = offlinePage.waitForEvent(
    'requestfailed',
    (request) => pathOf(request.url()) === PHOTOS_PATH,
  );

  await offlinePage.goto('/');
  await expect(views(offlinePage)).toBeVisible();
  await syncFailed;
  await themeFailed;
  await photosFailed;
  await offlinePage.goto('/wall');

  await expect(
    offlinePage.getByRole('region', { name: 'Status' }).getByRole('status'),
  ).toContainText(["Can't reach the server", 'Offline']);
  if (browserName === 'chromium') expect(notFromWorker).toEqual([]);
});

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
