import type { APIRequestContext, Locator, Page } from '@playwright/test';
import { v7 } from 'uuid';
import type { GroceryIntent } from '../../src/shared/grocery/intents.ts';
import type { GroceryItem } from '../../src/shared/grocery/item.ts';
import { expect } from './fixtures.ts';
import { openCard } from './page-checks.ts';

// What three or more specs do with the grocery list, on the server or on a
// screen, written once (GEN-8). A screen is a device's page, or the wall's
// open card.

const PUSH_PATH = '/api/grocery/sync/push';
// Fixed, so that adding an item reads no clock (TEST-7).
const ADDED_AT = '2026-12-05T15:30:00.000Z';

/** What the sync line says when the last sync went through just now and no change is waiting. */
export const SYNCED_JUST_NOW = 'Synced just now.';

/** The longest name that a store can have, in the widest letter and with no space to break at. */
export const LONGEST_STORE_NAME = 'W'.repeat(40);

/** An item that pushItems adds. A test that reads it back by its ID gives it one. */
export interface ItemToPush {
  readonly name: string;
  readonly itemId?: string;
  /** Dairy when it doesn't say. */
  readonly category?: GroceryItem['category'];
  /** How many to buy: 1 when it doesn't say. */
  readonly quantity?: number;
  /** None when it doesn't say. */
  readonly notes?: string;
  /** Whether it's checked off as well. */
  readonly isBought?: boolean;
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
  const mutations = items.flatMap(
    ({
      name,
      itemId = v7(),
      category = 'dairy',
      quantity = 1,
      notes = '',
      isBought = false,
    }): GroceryIntent[] => {
      const added = { itemId, occurredAt: ADDED_AT, device: 'other-phone' };
      const add: GroceryIntent = {
        intent: 'AddItem',
        mutationId: v7(),
        ...added,
        name,
        category,
        quantity,
        notes,
      };
      if (!isBought) return [add];
      return [add, { intent: 'MarkPurchased', mutationId: v7(), ...added }];
    },
  );
  return push(request, mutations);
}

/** Adds a store with that name and no order of its aisles to the server's, as pushItems adds an item. Returns its ID. */
export async function pushStore(
  request: APIRequestContext,
  name: string,
): Promise<string> {
  const itemId = v7();
  await push(request, [
    {
      intent: 'AddStore',
      mutationId: v7(),
      itemId,
      occurredAt: ADDED_AT,
      device: 'other-phone',
      name,
      aisleOrder: [],
    },
  ]);
  return itemId;
}

async function push(
  request: APIRequestContext,
  mutations: readonly GroceryIntent[],
): Promise<unknown> {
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

/** The Edit beside the row of the item with that name. */
export function editButton(screen: Page | Locator, name: string): Locator {
  return screen.getByRole('button', { name: `Edit ${name}`, exact: true });
}

/** The edit sheet of the item with that name. */
export function editSheet(screen: Page | Locator, name: string): Locator {
  return screen.getByRole('region', { name: `Edit ${name}`, exact: true });
}

/** The form that adds an item: the phone's sheet, or the one in the wall's open card. */
export function addForm(screen: Page | Locator): Locator {
  return screen.getByRole('form', { name: 'Add an item' });
}

/** The field that picks an item's store, in the add form or an edit sheet. It's there once the device has a store. */
export function storeField(sheet: Locator): Locator {
  return sheet.getByRole('combobox', { name: 'Store' });
}

/** The sync line while it says exactly that. The wall's tile has one too, under its open card. */
export function syncLine(screen: Page | Locator, sentence: string): Locator {
  return screen.getByText(sentence, { exact: true });
}

/**
 * Adds an item from its name, and a category by its label, through the add
 * form that's open, and waits until the form says it added it.
 */
export async function addFromTheForm(
  screen: Page | Locator,
  name: string,
  category?: string,
): Promise<void> {
  const form = addForm(screen);
  await form.getByRole('textbox', { name: 'Name' }).fill(name);
  if (category !== undefined) {
    await form
      .getByRole('combobox', { name: 'Category' })
      .selectOption({ label: category });
  }
  await form.getByRole('button', { name: 'Add', exact: true }).tap();
  await expect(form.getByRole('status')).toHaveText(`Added ${name}.`);
}

/**
 * Waits until the form that names a new device offers that name, and saves
 * it. A phone's form offers phone until the page's first sync brings the
 * short name.
 */
export async function saveDeviceName(
  screen: Page | Locator,
  offered: string,
): Promise<void> {
  await expect(
    screen.getByRole('textbox', { name: 'Device name' }),
  ).toHaveValue(offered);
  await screen.getByRole('button', { name: 'Save the name' }).tap();
}

/**
 * Opens the wall's Groceries card on a new device, saves the name that it
 * offers, wall, and waits for the add form. Returns the open card, whose
 * page() is the wall's page.
 */
export async function openGroceries(page: Page): Promise<Locator> {
  const card = await openCard(page, 'Groceries');
  await saveDeviceName(card, 'wall');
  await expect(addForm(card)).toBeVisible();
  return card;
}
