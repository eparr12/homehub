import type { APIRequestContext, Page } from '@playwright/test';
import { z } from 'zod';
import { photoImagePath } from '../../src/shared/photos.ts';
import { expect, test } from './fixtures.ts';
import { waitForBothPulls } from './page-checks.ts';
import { ANY_TEST_SERVER_ORIGIN } from './test-server.ts';

const LIST_PATH = '/api/photos';
// grocery-db.ts's name for the device's database, frozen since devices hold it,
// with the table and the key that the list is under.
const LIST_ROW = { database: 'homehub', table: 'meta', key: 'photos' };
// In airplane mode, each request that a page makes as it loads fails, and the
// browser logs it at its URL: the sync's pull, the theme's and the photo
// list's.
const REQUESTS_THAT_FAIL = [
  String.raw`/api/grocery/sync/pull\?since=\d+&catalogSince=\d+`,
  '/api/themes/current',
  LIST_PATH,
].map(
  (path) =>
    new RegExp(
      `^console error at ${ANY_TEST_SERVER_ORIGIN}${path}: Failed to load resource: `,
    ),
);
const PHOTOS = 3;
// A picture of 600 by 900 in a thumbnail's box of 400 by 400.
const THUMBNAIL_WIDTH_PX = 267;
// What the test reads of the server's list, keeping each photo whole.
const LIST_ANSWER = z.object({
  photos: z.array(z.looseObject({ id: z.string() })),
});

test.use({ photos: PHOTOS });

test('has the whole photo list and every thumbnail in airplane mode after one visit', async ({
  page,
  context,
  request,
  browserName,
  expectProblem,
}) => {
  for (const problem of REQUESTS_THAT_FAIL) expectProblem(problem);
  const listed = await readServerList(request);
  const thumbnails = listed.map(({ id }) => photoImagePath(id, 'thumb'));
  await page.goto('/');
  // Nothing is still out as the network goes: a request that the test doesn't
  // expect would fail with it.
  await waitForBothPulls(page);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await expect.poll(() => countCached(page, thumbnails)).toBe(PHOTOS);

  await context.setOffline(true);
  // In a page of its own, opened offline, so that the server has answered none
  // of its requests, and so that a worker controls it.
  const offlinePage = await context.newPage();
  // Only in Chromium, as in service-worker.spec.ts: WebKit answers a page's
  // script and stylesheet from its memory without asking the worker.
  const notFromWorker: string[] = [];
  offlinePage.on('response', (response) => {
    if (!response.fromServiceWorker()) notFromWorker.push(response.url());
  });
  await offlinePage.goto('/');

  expect({
    kept: await readKeptList(offlinePage),
    images: await Promise.all(
      thumbnails.map((path) => readImage(offlinePage, path)),
    ),
  }).toEqual({
    kept: listed,
    images: thumbnails.map(() => ({
      status: 200,
      type: 'image/webp',
      width: THUMBNAIL_WIDTH_PX,
    })),
  });
  if (browserName === 'chromium') expect(notFromWorker).toEqual([]);
});

// Only the event can bring it that soon: the page asks for its list by itself
// every five minutes.
test('drops a photo from an open page within moments of its removal on another device', async ({
  page,
  request,
}) => {
  const listed = await readServerList(request);
  const [removed, ...others] = listed;
  await page.goto('/');
  // By then the page's event stream is open.
  await waitForBothPulls(page);
  await expect.poll(() => readKeptList(page)).toEqual(listed);

  const response = await request.patch(`${LIST_PATH}/${String(removed?.id)}`, {
    data: { isRemoved: true },
  });

  await expect(response).toBeOK();
  await expect.poll(() => readKeptList(page)).toEqual(others);
});

/** The photos as the server lists them. */
async function readServerList(
  request: APIRequestContext,
): Promise<z.infer<typeof LIST_ANSWER>['photos']> {
  const response = await request.get(LIST_PATH);
  const body: unknown = await response.json();
  return LIST_ANSWER.parse(body).photos;
}

/** How many of the images are in Cache Storage, under any cache's name. */
async function countCached(
  page: Page,
  paths: readonly string[],
): Promise<number> {
  return page.evaluate(async (images) => {
    const found = await Promise.all(images.map((path) => caches.match(path)));
    return found.filter((response) => response !== undefined).length;
  }, paths);
}

/**
 * What a page gets for the image at that path, and how wide an img element
 * draws it. Asked for with no-store, because the browser's own HTTP cache
 * answers offline too, for an image that it has.
 */
async function readImage(
  page: Page,
  path: string,
): Promise<{ status: number; type: string | null; width: number }> {
  return page.evaluate(async (src) => {
    const response = await fetch(src, { cache: 'no-store' });
    const image = new Image();
    image.src = src;
    // Rejects for an image that doesn't come or can't be drawn.
    await image.decode();
    return {
      status: response.status,
      type: response.headers.get('Content-Type'),
      width: image.naturalWidth,
    };
  }, path);
}

/**
 * The photo list in the device's own database, or undefined when it has none.
 * Read through IndexedDB itself, so that none of the app's code reads it for
 * the test, and only once the app has made the database: opened before, it would
 * be a new one with no tables.
 */
async function readKeptList(page: Page): Promise<unknown> {
  return page.evaluate(async ({ database, table, key }) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const opening = indexedDB.open(database);
      opening.onsuccess = () => {
        resolve(opening.result);
      };
      opening.onerror = () => {
        reject(opening.error ?? new Error('The database did not open'));
      };
    });
    try {
      const row = await new Promise<unknown>((resolve, reject) => {
        const reading = db.transaction(table).objectStore(table).get(key);
        reading.onsuccess = () => {
          resolve(reading.result);
        };
        reading.onerror = () => {
          reject(reading.error ?? new Error('The list could not be read'));
        };
      });
      return typeof row === 'object' && row !== null && 'value' in row
        ? row.value
        : undefined;
    } finally {
      db.close();
    }
  }, LIST_ROW);
}
