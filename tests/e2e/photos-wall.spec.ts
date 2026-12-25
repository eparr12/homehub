import type { APIRequestContext, Page } from '@playwright/test';
import { z } from 'zod';
import { photoImagePath } from '../../src/shared/photos.ts';
import { expect, test } from './fixtures.ts';
import { waitForBothPulls } from './page-checks.ts';

const PHOTOS = 3;
const IMAGE = { status: 200, type: 'image/webp' };
// What the test reads of the server's list.
const LIST_ANSWER = z.object({ photos: z.array(z.object({ id: z.string() })) });

test.use({ photos: PHOTOS });

test("keeps each photo's wall version once an image has shown it, which then comes in airplane mode too and is asked of the server once, and keeps none that was never shown", async ({
  page,
  context,
  request,
}) => {
  const ids = await readServerIds(request);
  const wallVersions = ids.map((id) => photoImagePath(id, 'wall'));
  // Two, because a worker that kept only the last one would pass with one.
  const shown = wallVersions.slice(0, 2);
  await openTwice(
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

  for (const path of shown) await show(page, path);
  // The worker puts an image into the cache once it has answered with it.
  await expect.poll(() => findCached(page, wallVersions)).toEqual(shown);
  const online = await fetchImages(page, shown);
  await context.setOffline(true);
  const offline = await fetchImages(page, shown);

  expect({
    online,
    offline,
    askedByWorker,
    kept: await findCached(page, wallVersions),
  }).toEqual({
    online: [IMAGE, IMAGE],
    offline: [IMAGE, IMAGE],
    askedByWorker: shown,
    kept: shown,
  });
});

/**
 * Opens the wall on a new device, and then again, because no worker controls a
 * device's first page. That one is left only once it has every thumbnail, so
 * the second has nothing to download ahead of time.
 */
async function openTwice(
  page: Page,
  thumbnails: readonly string[],
): Promise<void> {
  await page.goto('/wall');
  await waitForBothPulls(page);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await expect.poll(() => findCached(page, thumbnails)).toEqual(thumbnails);
  await page.reload();
  await waitForBothPulls(page);
}

/** The IDs of the photos that the server lists. */
async function readServerIds(request: APIRequestContext): Promise<string[]> {
  const response = await request.get('/api/photos');
  const body: unknown = await response.json();
  return LIST_ANSWER.parse(body).photos.map(({ id }) => id);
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

/** Shows the image as a screen does, in an img element, and waits until it can be drawn. */
async function show(page: Page, path: string): Promise<void> {
  await page.evaluate(async (src) => {
    const image = new Image();
    image.src = src;
    await image.decode();
  }, path);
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
