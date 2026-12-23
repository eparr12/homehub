import type { Page } from '@playwright/test';
import { v7 } from 'uuid';
import { expect, test } from './fixtures.ts';
import { pushItems } from './grocery-items.ts';

const EVENTS_PATH = '/api/events';
const PULL_PATH = '/api/grocery/sync/pull';
// The page's first sync, and the one that its stream's opening asks for.
const PULLS_BEFORE_THE_CHANGE = 2;
// grocery-db.ts's name for the device's database, frozen once devices hold it.
const DATABASE_NAME = 'homehub';
const ITEM_NAME = 'Oat milk';

test("shows another device's change on an open page within seconds, through the page's one event stream", async ({
  page,
  request,
}) => {
  const streamTypes: (string | undefined)[] = [];
  const pulls: string[] = [];
  page.on('response', (response) => {
    const { pathname } = new URL(response.url());
    if (pathname === EVENTS_PATH) {
      streamTypes.push(response.headers()['content-type']);
    }
    if (pathname === PULL_PATH) pulls.push(response.url());
  });
  await page.goto('/');
  // With these two in, the page pulls no more until its heartbeat, 30 s after
  // its last sync, so only the event can bring the change below in time.
  await expect
    .poll(() => pulls.length)
    .toBeGreaterThanOrEqual(PULLS_BEFORE_THE_CHANGE);
  expect(streamTypes).toEqual(['text/event-stream']);

  // As another device.
  const item = { name: ITEM_NAME, itemId: v7() };
  const answer = await pushItems(request, [item]);
  expect(answer).toMatchObject({ results: [{ status: 'applied' }] });

  await expect.poll(() => readItemName(page, item.itemId)).toBe(ITEM_NAME);
});

/**
 * The name of the item in the page's own database, or undefined while the
 * screens' table doesn't hold it. Read through IndexedDB itself, so that none
 * of the app's code reads it for the test.
 */
async function readItemName(
  page: Page,
  itemId: string,
): Promise<string | undefined> {
  return page.evaluate(
    async ({ databaseName, id }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const opening = indexedDB.open(databaseName);
        opening.onsuccess = () => {
          resolve(opening.result);
        };
        opening.onerror = () => {
          reject(opening.error ?? new Error('The database did not open'));
        };
      });
      try {
        const item = await new Promise<unknown>((resolve, reject) => {
          const reading = db.transaction('items').objectStore('items').get(id);
          reading.onsuccess = () => {
            resolve(reading.result);
          };
          reading.onerror = () => {
            reject(reading.error ?? new Error('The item could not be read'));
          };
        });
        return typeof item === 'object' &&
          item !== null &&
          'name' in item &&
          typeof item.name === 'string'
          ? item.name
          : undefined;
      } finally {
        db.close();
      }
    },
    { databaseName: DATABASE_NAME, id: itemId },
  );
}
