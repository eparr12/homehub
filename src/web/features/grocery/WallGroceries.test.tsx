import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { GroceryIntent } from '../../../shared/grocery/intents.ts';
import { createTestAppData } from '../../data/test-app-data.ts';
import { testId } from '../../data/test-support.ts';
import {
  ADD_APPLES,
  ADD_BAGELS,
  ADD_GROCERIES,
  ADD_SPINACH,
  ADD_YOGURT,
  createSyncedTestApp,
  renderInApp,
  SAM,
  WALL_DEVICE,
} from './test-support.tsx';
import {
  TILE_ITEMS,
  WallGroceries,
  WallGroceryTile,
} from './WallGroceries.tsx';

const LOADING = 'Loading the list…';
const NOTHING_TO_BUY = 'Nothing to buy.';
// What the tile says in the items' place until the device's first sync.
const LIST_APPEARS = 'The list appears once this device has synced.';
const SYNCED_JUST_NOW = 'Synced just now.';
const NOT_SYNCED_YET = 'Not synced yet.';
// A 400 to the pull, with the ID that finds its line in the server's log.
const REFUSED_WITH_AN_ID = {
  kind: 'refused',
  status: 400,
  requestId: '3f1c8a2e-6b4d-4e9a-8c7f-0d2b5a9e1c63',
} as const;
// What the tile says in the line's place while the sync has stopped: why, and
// that Try again is in the open card. The request's ID is the open card's.
const STOPPED_BY_A_400 =
  'Sync has stopped: the server refused a request (400). Open this card to try again.';
// Fixed, so that nothing in the test reads the clock (TEST-7).
const OCCURRED_AT = '2026-11-28T15:30:00.000Z';
// Above every ID that addItems gives an item, so that no mutation shares one.
const FIRST_MUTATION = 1_000;

/**
 * sam's additions of Item 1 to Item `count` on the wall, in the order of their
 * IDs. The even ones go under Produce, which the list shows first, and the odd
 * ones under Dairy, so that the list's order is neither the IDs' nor the
 * names'.
 */
function addItems(count: number): GroceryIntent[] {
  return Array.from({ length: count }, (_, index): GroceryIntent => {
    const n = index + 1;
    return {
      intent: 'AddItem',
      mutationId: testId(FIRST_MUTATION + n),
      itemId: testId(n),
      occurredAt: OCCURRED_AT,
      device: WALL_DEVICE,
      name: itemName(n),
      category: n % 2 === 0 ? 'produce' : 'dairy',
      quantity: 1,
      notes: '',
    };
  });
}

function itemName(n: number): string {
  return `Item ${String(n)}`;
}

/** The tile's items as shown, each its text. */
function readItems(): string[] {
  return within(screen.getByRole('list'))
    .getAllByRole('listitem')
    .map((item) => item.textContent);
}

/** Whether the first node comes before the second in the page. */
function comesBefore(first: Node, second: Node): boolean {
  return (
    (first.compareDocumentPosition(second) &
      Node.DOCUMENT_POSITION_FOLLOWING) !==
    0
  );
}

describe('WallGroceryTile', () => {
  it('says it is loading until the list is read, then that there is nothing to buy', async () => {
    const app = await createSyncedTestApp([]);
    renderInApp(<WallGroceryTile />, app);
    const loading = screen.getByRole('status').textContent;

    await screen.findByText(NOTHING_TO_BUY);

    expect({
      loading,
      status: screen.queryByRole('status'),
      list: screen.queryByRole('list'),
    }).toEqual({ loading: LOADING, status: null, list: null });
  });

  // Until its first sync a device holds nothing of the list, so it can't say
  // that nothing is needed: a wall whose login is refused, or that can't reach
  // the server, never gets one.
  it('says that the list appears once this device has synced, in the place of the items, on a device that never has', async () => {
    const app = createTestAppData();
    renderInApp(<WallGroceryTile />, app);

    const sentence = await screen.findByText(LIST_APPEARS);

    expect({
      isUnderTheLine: comesBefore(screen.getByText(NOT_SYNCED_YET), sentence),
      nothingToBuy: screen.queryByText(NOTHING_TO_BUY),
      list: screen.queryByRole('list'),
      loading: screen.queryByRole('status'),
    }).toEqual({
      isUnderTheLine: true,
      nothingToBuy: null,
      list: null,
      loading: null,
    });
  });

  // As a new wall does before its card is opened, which asks for its name.
  it('names what the first sync brought on a device that has no name yet', async () => {
    const app = createTestAppData();
    app.server.pushAs(SAM, [ADD_APPLES]);
    await app.syncOnce();
    renderInApp(<WallGroceryTile />, app);

    await screen.findByRole('list');

    expect({
      items: readItems(),
      sentence: screen.queryByText(LIST_APPEARS),
    }).toEqual({ items: ['Apples × 6'], sentence: null });
  });

  it("names what's needed in the list's order, with a quantity above 1 and no notes, under the sync line", async () => {
    const app = await createSyncedTestApp(ADD_GROCERIES);
    renderInApp(<WallGroceryTile />, app);

    const line = await screen.findByText(SYNCED_JUST_NOW);
    const list = await screen.findByRole('list');

    expect({
      items: readItems(),
      isUnderTheLine: comesBefore(line, list),
    }).toEqual({
      items: ['Spinach', 'Apples × 6', 'Bagels', 'Yogurt × 2'],
      isUnderTheLine: true,
    });
  });

  it('leaves out what was bought', async () => {
    const app = await createSyncedTestApp(ADD_GROCERIES);
    await app.actions.markPurchased(ADD_YOGURT.itemId);
    await app.actions.markPurchased(ADD_SPINACH.itemId);
    renderInApp(<WallGroceryTile />, app);

    await screen.findByRole('list');

    expect(readItems()).toEqual(['Apples × 6', 'Bagels']);
  });

  it('says there is nothing to buy once all of it was bought', async () => {
    const app = await createSyncedTestApp(ADD_GROCERIES);
    for (const { itemId } of [
      ADD_YOGURT,
      ADD_BAGELS,
      ADD_SPINACH,
      ADD_APPLES,
    ]) {
      await app.actions.markPurchased(itemId);
    }
    renderInApp(<WallGroceryTile />, app);

    await screen.findByText(NOTHING_TO_BUY);

    expect(screen.queryByRole('list')).toBeNull();
  });

  // Item 10, which would come fifth, is bought.
  it('names all of exactly nine needed, beside one bought, and says no more', async () => {
    const app = await createSyncedTestApp(addItems(10));
    await app.actions.markPurchased(testId(10));
    renderInApp(<WallGroceryTile />, app);

    await screen.findByRole('list');

    expect({
      items: readItems(),
      more: screen.queryByText(/more$/),
    }).toEqual({
      items: [2, 4, 6, 8, 1, 3, 5, 7, 9].map(itemName),
      more: null,
    });
  });

  it.each([
    { needed: 10, more: 'and 1 more', first: [2, 4, 6, 8, 10, 1, 3, 5, 7] },
    {
      needed: 40,
      more: 'and 31 more',
      first: [2, 4, 6, 8, 10, 12, 14, 16, 18],
    },
  ])(
    'names the first nine of $needed needed, and says "$more" under them',
    async ({ needed, more, first }) => {
      const app = await createSyncedTestApp(addItems(needed));
      renderInApp(<WallGroceryTile />, app);

      const list = await screen.findByRole('list');

      expect({
        items: readItems(),
        isUnderTheItems: comesBefore(list, screen.getByText(more)),
      }).toEqual({ items: first.map(itemName), isUnderTheItems: true });
    },
  );

  it("says why the sync has stopped, and that Try again is in the open card, in the line's place", async () => {
    const app = await createSyncedTestApp(ADD_GROCERIES);
    app.server.answerNext('pull', REFUSED_WITH_AN_ID);
    await app.syncOnce();
    renderInApp(<WallGroceryTile />, app);

    const stop = await screen.findByText(STOPPED_BY_A_400);

    const alert = screen.getByRole('alert');
    expect({
      said: alert.textContent,
      isInTheAlert: alert.contains(stop),
      line: screen.queryByText(SYNCED_JUST_NOW),
      isAboveTheItems: comesBefore(alert, await screen.findByRole('list')),
    }).toEqual({
      said: STOPPED_BY_A_400,
      isInTheAlert: true,
      line: null,
      isAboveTheItems: true,
    });
  });

  // A tap anywhere on the card opens it, so a control on the tile would open
  // the card too.
  it('holds no button, checkbox, link or field, though the sync has stopped', async () => {
    const app = await createSyncedTestApp(ADD_GROCERIES);
    app.server.answerNext('pull', REFUSED_WITH_AN_ID);
    await app.syncOnce();
    renderInApp(<WallGroceryTile />, app);

    await screen.findByText(STOPPED_BY_A_400);
    await screen.findByRole('list');

    expect(
      ['button', 'checkbox', 'link', 'textbox', 'combobox'].flatMap((role) =>
        screen.queryAllByRole(role),
      ),
    ).toEqual([]);
  });

  it('shows nine items at the most', () => {
    expect(TILE_ITEMS).toBe(9);
  });
});

describe('WallGroceries', () => {
  it("shows the add form above the staples and the whole list, bought items too, with the wall's headings", async () => {
    const app = await createSyncedTestApp(ADD_GROCERIES);
    await app.actions.markPurchased(ADD_BAGELS.itemId);
    renderInApp(<WallGroceries />, app);

    await screen.findByRole('region', { name: 'Bought' });

    const form = screen.getByRole('form', { name: 'Add an item' });
    const sections = screen.getAllByRole('region');
    expect({
      isFormAboveThemAll: sections.every((section) =>
        comesBefore(form, section),
      ),
      sections: sections.map((section) => {
        const heading = within(section).getByRole('heading');
        return `${heading.tagName} ${heading.textContent}`;
      }),
    }).toEqual({
      isFormAboveThemAll: true,
      sections: ['H3 Staples', 'H3 Produce', 'H3 Dairy', 'H3 Bought'],
    });
  });
});
