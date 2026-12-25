import type { APIRequestContext, Page, Request } from '@playwright/test';
import { z } from 'zod';
import { photoImagePath } from '../../src/shared/photos.ts';
import { expect, test } from './fixtures.ts';

const PULL_PATH = '/api/grocery/sync/pull';
// Portraits, so two to a slide: the slide on the wall, the next one, and two
// photos that the wall has no use for yet.
const PHOTOS = 6;
const PHOTOS_PER_SLIDE = 2;
const IMAGE = { status: 200, type: 'image/webp' };
// Each is half a second before a turn of 30 s ends, and in the turn after the
// last one's. The timers run on, so the wall looks at the clock again half a
// second later, and finds the turn that it has moved on to.
const FIRST_TURN = '2026-12-24T17:00:29.500Z';
const SECOND_TURN = '2026-12-24T17:00:59.500Z';
const THIRD_TURN = '2026-12-24T17:01:29.500Z';
// What the test reads of the server's list.
const LIST_ANSWER = z.object({ photos: z.array(z.object({ id: z.string() })) });

test.use({ photos: PHOTOS });

test('keeps the photos that are on the wall and those that are next, each asked of the server once, and takes turns with them alone in airplane mode', async ({
  page,
  context,
  request,
}) => {
  const ids = await readServerIds(request);
  const wallVersions = ids.map((id) => photoImagePath(id, 'wall'));
  const first = wallVersions.slice(0, PHOTOS_PER_SLIDE);
  const second = wallVersions.slice(PHOTOS_PER_SLIDE, 2 * PHOTOS_PER_SLIDE);
  const both = [...first, ...second];
  // Every chance is a half, so that the photos take their turns in the list's
  // order, and the last two are the ones that the wall looks for offline.
  await page.addInitScript(() => {
    Math.random = () => 0.5;
  });
  await page.clock.setFixedTime(FIRST_TURN);
  await openFirstPage(
    page,
    ids.map((id) => photoImagePath(id, 'thumb')),
  );
  // Playwright tells the worker's own requests from the page's in Chromium
  // alone, which the wall runs.
  const askedByWorker: string[] = [];
  context.on('request', (asked) => {
    if (asked.serviceWorker() === null) return;
    askedByWorker.push(new URL(asked.url()).pathname);
  });

  await Promise.all([waitForTwoPulls(page), page.reload()]);
  await expect.poll(() => readSlide(page)).toEqual(first);
  // The worker puts an image into the cache once it has answered with it.
  await expect.poll(() => findCached(page, wallVersions)).toEqual(both);
  const online = await fetchImages(page, both);
  await context.setOffline(true);
  // The app has to know before the next turn, which looks for the last two.
  await expect(page.getByText('Offline', { exact: true })).toBeVisible();
  await page.clock.setFixedTime(SECOND_TURN);
  await expect.poll(() => readSlide(page)).toEqual(second);
  await page.clock.setFixedTime(THIRD_TURN);
  await expect.poll(() => readSlide(page)).toEqual(first);

  expect({
    online,
    offline: await fetchImages(page, both),
    askedByWorker: askedByWorker.toSorted(),
    kept: await findCached(page, wallVersions),
  }).toEqual({
    online: both.map(() => IMAGE),
    offline: both.map(() => IMAGE),
    askedByWorker: both,
    kept: both,
  });
});

/**
 * Opens the wall on a new device. No worker controls a device's first page, so
 * the test needs a second one, and this one is left only once a worker is there
 * for it and every thumbnail is too: the second then has nothing to download but
 * what the wall shows.
 */
async function openFirstPage(
  page: Page,
  thumbnails: readonly string[],
): Promise<void> {
  await Promise.all([waitForTwoPulls(page), page.goto('/wall')]);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await expect.poll(() => findCached(page, thumbnails)).toEqual(thumbnails);
}

/**
 * waitForBothPulls, from page-checks.ts, for a page whose clock stands still:
 * Playwright's clock takes the page's performance with it, and with that the
 * browser's list of the requests. So this one hears of each pull from
 * Playwright, and has to be there before the page loads.
 */
async function waitForTwoPulls(page: Page): Promise<void> {
  const isPull = (asked: Request) =>
    new URL(asked.url()).pathname === PULL_PATH;
  await page.waitForEvent('requestfinished', isPull);
  await page.waitForEvent('requestfinished', isPull);
}

/** The IDs of the photos that the server lists. */
async function readServerIds(request: APIRequestContext): Promise<string[]> {
  const response = await request.get('/api/photos');
  const body: unknown = await response.json();
  return LIST_ANSWER.parse(body).photos.map(({ id }) => id);
}

/** The images on the Photos card, from the left: a slide's, and the next one's too while that fades in. */
async function readSlide(page: Page): Promise<string[]> {
  return page
    .getByRole('region', { name: 'Photos' })
    .locator('img')
    .evaluateAll((images: HTMLImageElement[]) =>
      images.map(({ src }) => new URL(src).pathname),
    );
}

/** The images of these that are in Cache Storage. */
async function findCached(
  page: Page,
  paths: readonly string[],
): Promise<string[]> {
  return page.evaluate(async (images) => {
    const found = await Promise.all(images.map((path) => caches.match(path)));
    return images.filter((_, index) => found[index] !== undefined);
  }, paths);
}

/**
 * What a page gets for each image, past the browser's own HTTP cache, which
 * answers offline too.
 */
async function fetchImages(
  page: Page,
  paths: readonly string[],
): Promise<(typeof IMAGE)[]> {
  return page.evaluate(
    (images) =>
      Promise.all(
        images.map(async (path) => {
          const response = await fetch(path, { cache: 'no-store' });
          return {
            status: response.status,
            type: response.headers.get('Content-Type') ?? '',
          };
        }),
      ),
    paths,
  );
}
