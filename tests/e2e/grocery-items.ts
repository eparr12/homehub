import type { APIRequestContext, Locator, Page } from '@playwright/test';
import { v7 } from 'uuid';
import type { GroceryIntent } from '../../src/shared/grocery/intents.ts';
import { expect } from './fixtures.ts';

const PUSH_PATH = '/api/grocery/sync/push';
// Fixed, so that adding an item reads no clock (TEST-7).
const ADDED_AT = '2026-12-05T15:30:00.000Z';

/** An item that pushItems adds. A test that reads it back by its ID gives it one. */
export interface ItemToPush {
  readonly name: string;
  readonly itemId?: string;
}

/**
 * Adds the items to the server's list, in that order and in one push, as
 * another device would, and checks that the server applied each. Returns the
 * server's answer.
 */
export async function pushItems(
  request: APIRequestContext,
  items: readonly ItemToPush[],
): Promise<unknown> {
  const mutations = items.map(({ name, itemId = v7() }): GroceryIntent => ({
    intent: 'AddItem',
    mutationId: v7(),
    itemId,
    occurredAt: ADDED_AT,
    device: 'other-phone',
    name,
    category: 'dairy',
    quantity: 1,
    notes: '',
  }));
  const pushed = await request.post(PUSH_PATH, { data: { mutations } });
  const answer: unknown = await pushed.json();
  expect(answer).toMatchObject({
    results: mutations.map(() => ({ status: 'applied' })),
  });
  return answer;
}

/**
 * The row of the item with that name, on a device's page or in the wall's open
 * card: a label around its checkbox, which a tap anywhere on it checks off.
 * The inner locator is the page's, because Playwright looks for it inside each
 * label.
 */
export function row(screen: Page | Locator, name: string): Locator {
  const page = 'page' in screen ? screen.page() : screen;
  return screen.locator('label', {
    has: page.getByRole('checkbox', { name, exact: true }),
  });
}
