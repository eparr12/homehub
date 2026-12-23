import type { Page } from '@playwright/test';
import { v7 } from 'uuid';
import type { GroceryIntent } from '../../src/shared/grocery/intents.ts';
import { expect, test } from './fixtures.ts';

const EVENTS_PATH = '/api/events';
const PULL_PATH = '/api/grocery/sync/pull';
const PUSH_PATH = '/api/grocery/sync/push';
// The page's first sync, and the one that its stream's opening asks for.
const PULLS_BEFORE_THE_CHANGE = 2;
// grocery-db.ts's name for the device's database, frozen once devices hold it.
const DATABASE_NAME = 'homehub';
const ITEM_NAME = 'Oat milk';
// Fixed, so that nothing in the test reads the clock (TEST-7).
const OCCURRED_AT = '2026-12-05T15:30:00.000Z';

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
  // With these two in, the page asks for nothing more until its heartbeat, 30 s
  // after its last sync, so only the event can bring the change below in time.
  await expect
    .poll(() => pulls.length)
    .toBeGreaterThanOrEqual(PULLS_BEFORE_THE_CHANGE);
  expect(streamTypes).toEqual(['text/event-stream']);

  // As another device: IDs made for this run, and only this item read back.
  const addItem: GroceryIntent = {
    intent: 'AddItem',
    mutationId: v7(),
    itemId: v7(),
    occurredAt: OCCURRED_AT,
    device: 'other-phone',
    name: ITEM_NAME,
    category: 'dairy',
    quantity: 1,
    notes: '',
  };
  const pushed = await request.post(PUSH_PATH, {
    data: { mutations: [addItem] },
  });
  const answer: unknown = await pushed.json();
  expect(answer).toMatchObject({ results: [{ status: 'applied' }] });

  await expect.poll(() => readItemName(page, addItem.itemId)).toBe(ITEM_NAME);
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
