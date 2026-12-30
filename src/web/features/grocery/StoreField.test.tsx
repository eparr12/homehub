import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GroceryIntent } from '../../../shared/grocery/intents.ts';
import type { LocalStore } from '../../data/local-store.ts';
import type { TestAppData } from '../../data/test-app-data.ts';
import { testId } from '../../data/test-support.ts';
import { GroceryView } from './GroceryView.tsx';
import type { GroceryLayout } from './layout.ts';
import {
  ADD_BAGELS,
  ADD_SPINACH,
  ADD_YOGURT,
  comesBefore,
  CORNER_MARKET,
  createSyncedTestApp,
  FARM_STAND,
  queued,
  readSection,
  renderInApp,
  WALL_DEVICE,
} from './test-support.tsx';

const ADD_AN_ITEM = 'Add an item';
const EDIT_YOGURT = 'Edit Yogurt';
const ANY_STORE = 'Any store';
const NOT_SAVED = "That change couldn't be saved on this device. Try again.";

// The server's stores, not in the order of their names.
const STORES = [FARM_STAND, CORNER_MARKET];
// One that this device has never heard of, as after its AddStore was refused.
const NO_STORES_ID = '01a21c07-5e9d-7a68-8f3b-4c1d8e6a2f74';
const YOGURT_AT_CORNER_MARKET: GroceryIntent = {
  ...ADD_YOGURT,
  storeId: CORNER_MARKET.id,
};
const YOGURT_AT_NO_STORE: GroceryIntent = {
  ...ADD_YOGURT,
  storeId: NO_STORES_ID,
};

const LAYOUTS = ['phone', 'wall'] as const;
const FORMS = ['add form', 'edit sheet'] as const;
type Form = (typeof FORMS)[number];
// Each form on each screen.
const EVERY_FORM = LAYOUTS.flatMap((layout) =>
  FORMS.map((form) => ({ layout, form })),
);

/** Opens the view of a device that has these stores, with an item on its list. */
async function openView(
  layout: GroceryLayout,
  stores: readonly LocalStore[] = STORES,
  item: GroceryIntent = ADD_YOGURT,
): Promise<TestAppData> {
  const app = await createSyncedTestApp([item], stores);
  renderInApp(<GroceryView layout={layout} />, app);
  await screen.findByRole('region', { name: 'Dairy' });
  return app;
}

function tap(name: string): void {
  fireEvent.click(screen.getByRole('button', { name }));
}

/** Opens the add form, which the wall shows from the start, or the edit sheet of Yogurt. */
function open(form: Form, layout: GroceryLayout): HTMLElement {
  if (form === 'edit sheet') {
    tap(EDIT_YOGURT);
    return screen.getByRole('region', { name: EDIT_YOGURT });
  }
  if (layout === 'phone') tap(ADD_AN_ITEM);
  return screen.getByRole('form', { name: ADD_AN_ITEM });
}

function selectIn(form: HTMLElement, name: string): HTMLSelectElement {
  return within(form).getByRole<HTMLSelectElement>('combobox', { name });
}

/** What a select shows. */
function shownIn(form: HTMLElement, name: string): string | undefined {
  return selectIn(form, name).selectedOptions[0]?.textContent;
}

/** Picks an option by its label, as a finger picks it from the list. */
function pick(form: HTMLElement, name: string, label: string): void {
  const field = selectIn(form, name);
  within(field).getByRole<HTMLOptionElement>('option', {
    name: label,
  }).selected = true;
  fireEvent.change(field);
}

function type(form: HTMLElement, name: string, text: string): void {
  fireEvent.change(within(form).getByRole('textbox', { name }), {
    target: { value: text },
  });
}

/** Has another device remove Corner Market, and waits until the field doesn't offer it any longer. */
async function removeCornerMarket(app: TestAppData, form: HTMLElement) {
  app.server.putStore({ ...CORNER_MARKET, isDeleted: true });
  await app.syncOnce();
  await waitFor(() => {
    expect(selectIn(form, 'Store').options).toHaveLength(2);
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the Store field', () => {
  it.each(EVERY_FORM)(
    'comes to the $form on the $layout with the first store, and leaves Category the field that it was',
    async ({ layout, form }) => {
      const app = await openView(layout, []);
      const opened = open(form, layout);
      const category = selectIn(opened, 'Category');
      const before = within(opened).queryByRole('combobox', { name: 'Store' });
      app.server.putStore(CORNER_MARKET);

      await app.syncOnce();

      await within(opened).findByRole('combobox', { name: 'Store' });
      expect({
        before,
        isCategoryTheSame: selectIn(opened, 'Category') === category,
      }).toEqual({ before: null, isCategoryTheSame: true });
    },
  );

  it.each(EVERY_FORM)(
    'offers any store and then each by name, between the category and the quantity of the $form on the $layout',
    async ({ layout, form }) => {
      await openView(layout);

      const opened = open(form, layout);

      const store = selectIn(opened, 'Store');
      expect({
        options: Array.from(store.options, ({ textContent }) => textContent),
        shown: shownIn(opened, 'Store'),
        isInItsPlace:
          comesBefore(selectIn(opened, 'Category'), store) &&
          comesBefore(
            store,
            within(opened).getByRole('group', { name: 'Quantity' }),
          ),
      }).toEqual({
        options: [ANY_STORE, 'Corner Market', 'Farm Stand'],
        shown: ANY_STORE,
        isInItsPlace: true,
      });
    },
  );
});

describe("a new item's store", () => {
  it.each(LAYOUTS)(
    'goes out with the item on the %s, and is any store again after it, while the category stays',
    async (layout) => {
      const app = await openView(layout);
      const form = open('add form', layout);
      type(form, 'Name', 'Bagels');
      pick(form, 'Category', 'Bakery');
      pick(form, 'Store', 'Farm Stand');

      tap('Add');

      await screen.findByText('Added Bagels.');
      expect({
        outbox: await app.db.outbox.toArray(),
        store: shownIn(form, 'Store'),
        category: shownIn(form, 'Category'),
      }).toEqual({
        outbox: [
          queued(
            1,
            {
              intent: 'AddItem',
              itemId: testId(1),
              name: 'Bagels',
              category: 'bakery',
              quantity: 1,
              notes: '',
              storeId: FARM_STAND.id,
            },
            2,
          ),
        ],
        store: ANY_STORE,
        category: 'Bakery',
      });
    },
  );

  it("stays picked after an add that couldn't be saved", async () => {
    const app = await openView('phone');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    app.db.outbox.hook('creating', () => {
      throw new Error('The disk is full');
    });
    const form = open('add form', 'phone');
    type(form, 'Name', 'Bagels');
    pick(form, 'Store', 'Farm Stand');

    tap('Add');

    await screen.findByText(NOT_SAVED);
    expect(shownIn(form, 'Store')).toBe('Farm Stand');
  });

  it('is any store when the one that was picked is removed before the add', async () => {
    const app = await openView('phone');
    const form = open('add form', 'phone');
    type(form, 'Name', 'Bagels');
    pick(form, 'Store', 'Corner Market');
    await removeCornerMarket(app, form);
    const shown = shownIn(form, 'Store');

    tap('Add');

    await screen.findByText('Added Bagels.');
    const [entry] = await app.db.outbox.toArray();
    expect({ shown, intent: entry?.intent }).toEqual({
      shown: ANY_STORE,
      // With no storeId.
      intent: queued(
        1,
        {
          intent: 'AddItem',
          itemId: testId(1),
          name: 'Bagels',
          category: 'produce',
          quantity: 1,
          notes: '',
        },
        2,
      ).intent,
    });
  });
});

describe("an item's store on its edit sheet", () => {
  it.each([
    {
      from: 'any store',
      item: ADD_YOGURT,
      shown: ANY_STORE,
      to: 'Farm Stand',
      storeId: FARM_STAND.id,
      row: 'Yogurt × 2 Farm Stand · Plain, the big tub',
    },
    {
      from: 'one store',
      item: YOGURT_AT_CORNER_MARKET,
      shown: 'Corner Market',
      to: 'Farm Stand',
      storeId: FARM_STAND.id,
      row: 'Yogurt × 2 Farm Stand · Plain, the big tub',
    },
    {
      from: 'one store',
      item: YOGURT_AT_CORNER_MARKET,
      shown: 'Corner Market',
      to: ANY_STORE,
      storeId: null,
      row: 'Yogurt × 2 Plain, the big tub',
    },
    {
      from: "a store that this device doesn't have",
      item: YOGURT_AT_NO_STORE,
      shown: ANY_STORE,
      to: 'Farm Stand',
      storeId: FARM_STAND.id,
      row: 'Yogurt × 2 Farm Stand · Plain, the big tub',
    },
  ])(
    'changes from $from to $to with one SetStore on Save',
    async ({ item, shown, to, storeId, row }) => {
      const app = await openView('phone', STORES, item);
      const sheet = open('edit sheet', 'phone');
      const shownFirst = shownIn(sheet, 'Store');
      pick(sheet, 'Store', to);

      tap('Save');

      await screen.findByRole('checkbox', { name: row });
      expect({ shownFirst, outbox: await app.db.outbox.toArray() }).toEqual({
        shownFirst: shown,
        outbox: [
          queued(1, {
            intent: 'SetStore',
            itemId: ADD_YOGURT.itemId,
            storeId,
          }),
        ],
      });
    },
  );

  it('changes after the category and before the quantity', async () => {
    const app = await openView('phone');
    const sheet = open('edit sheet', 'phone');
    tap('One more');
    pick(sheet, 'Store', 'Farm Stand');
    pick(sheet, 'Category', 'Deli');

    tap('Save');

    await screen.findByRole('checkbox', {
      name: 'Yogurt × 3 Farm Stand · Plain, the big tub',
    });
    const entries = await app.db.outbox.toArray();
    expect(entries.map(({ intent }) => intent.intent)).toEqual([
      'SetCategory',
      'SetStore',
      'SetQuantity',
    ]);
  });

  it.each([
    {
      what: 'left alone',
      item: YOGURT_AT_CORNER_MARKET,
      change: () => undefined,
    },
    {
      what: "left alone, though this device doesn't have it",
      item: YOGURT_AT_NO_STORE,
      change: () => undefined,
    },
    {
      what: 'picked back',
      item: YOGURT_AT_CORNER_MARKET,
      change: (sheet: HTMLElement) => {
        pick(sheet, 'Store', ANY_STORE);
        pick(sheet, 'Store', 'Corner Market');
      },
    },
    {
      what: 'picked and removed on another device before the Save',
      item: ADD_YOGURT,
      change: async (sheet: HTMLElement, app: TestAppData) => {
        pick(sheet, 'Store', 'Corner Market');
        await removeCornerMarket(app, sheet);
      },
    },
  ])('sends nothing on Save when it was $what', async ({ item, change }) => {
    const app = await openView('phone', STORES, item);
    const setStore = vi.spyOn(app.actions, 'setStore');
    await change(open('edit sheet', 'phone'), app);

    tap('Save');

    await screen.findByRole('button', { name: EDIT_YOGURT });
    expect(setStore).not.toHaveBeenCalled();
  });

  it('keeps the sheet open, with the store that was picked, and sends nothing after it, when it is turned down', async () => {
    const app = await openView('phone');
    vi.spyOn(app.actions, 'setStore').mockResolvedValue({
      ok: false,
      reason: 'item-deleted',
    });
    const sheet = open('edit sheet', 'phone');
    pick(sheet, 'Store', 'Farm Stand');
    tap('One more');

    tap('Save');

    await screen.findByText('That item is no longer on the list.');
    expect({
      isSheetOpen: sheet.isConnected,
      store: shownIn(sheet, 'Store'),
      outbox: await app.db.outbox.count(),
    }).toEqual({ isSheetOpen: true, store: 'Farm Stand', outbox: 0 });
  });
});

describe("an item's store on its row", () => {
  it.each(LAYOUTS)(
    'comes before the notes on the %s, and alone without any, under Bought too, and a row says nothing of one that this device does not have',
    async (layout) => {
      const app = await createSyncedTestApp(
        [
          YOGURT_AT_CORNER_MARKET,
          { ...ADD_SPINACH, notes: '', storeId: FARM_STAND.id },
          {
            ...YOGURT_AT_NO_STORE,
            itemId: testId(101),
            mutationId: testId(102),
            name: 'Eggs',
            quantity: 1,
            notes: 'Large',
          },
          { ...ADD_BAGELS, storeId: CORNER_MARKET.id },
          {
            intent: 'MarkPurchased',
            mutationId: testId(103),
            itemId: ADD_BAGELS.itemId,
            occurredAt: '2026-11-28T15:40:09.118Z',
            device: WALL_DEVICE,
          },
        ],
        STORES,
      );

      renderInApp(<GroceryView layout={layout} />, app);

      await screen.findByRole('region', { name: 'Dairy' });
      const sections = ['Produce', 'Dairy', 'Bought'].map((name) =>
        readSection(screen.getByRole('region', { name })),
      );
      expect(sections).toEqual([
        { heading: 'Produce', rows: ['[ ] Spinach Farm Stand'] },
        {
          heading: 'Dairy',
          rows: [
            '[ ] Yogurt × 2 Corner Market · Plain, the big tub',
            '[ ] Eggs Large',
          ],
        },
        { heading: 'Bought', rows: ['[x] ~Bagels~ Corner Market'] },
      ]);
    },
  );
});
