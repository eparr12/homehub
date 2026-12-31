import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GroceryIntent } from '../../../shared/grocery/intents.ts';
import type { SentRequest } from '../../data/fake-server.ts';
import type { GroceryActions } from '../../data/grocery-actions.ts';
import { readMeta } from '../../data/grocery-db.ts';
import type { LocalStore } from '../../data/local-store.ts';
import type { TestAppData } from '../../data/test-app-data.ts';
import {
  fakeTimersForDexie,
  TEST_DEVICE_NAME,
  testId,
} from '../../data/test-support.ts';
import { GroceryView } from './GroceryView.tsx';
import type { GroceryLayout } from './layout.ts';
import {
  ADD_APPLES,
  ADD_BAGELS,
  ADD_SPINACH,
  ADD_YOGURT,
  CORNER_MARKET,
  createSyncedTestApp,
  EVERY_CATEGORY,
  FARM_STAND,
  fillTheDisk,
  isChecked,
  passTime,
  queued,
  readSection,
  renderInApp,
  SAM,
  settles,
  settleUntil,
  type ShownSection,
  tapRow,
  WALL_DEVICE,
} from './test-support.tsx';

const ADD_AN_ITEM = 'Add an item';
const GO_SHOPPING = 'Go shopping';
const BACK_TO_THE_LIST = 'Back to the list';
const ADD_A_STORE = 'Add a store';
const EDIT_CORNER_MARKET = 'Edit Corner Market';
const START_AT_CORNER_MARKET = 'Start shopping at Corner Market';
const AT_CORNER_MARKET = 'Shopping at Corner Market';
const DONE_SHOPPING = 'Done shopping';
const SAVE = 'Save';
const CANCEL = 'Cancel';
const REMOVE = 'Remove this store';
const NOT_SAVED = "That change couldn't be saved on this device. Try again.";
const STORE_REMOVED = 'That store has been removed.';
const WALL_NOT_TOLD =
  "Your trip has started, but the wall couldn't be told, so it won't say that you're shopping.";

// A tapped row stays in its place for a second after the last tap on any, and
// the view looks at the clock every minute: a millisecond short of each, and
// the one that completes it, as literals.
const JUST_UNDER_1_S = 999;
const JUST_UNDER_A_MINUTE = 59_999;
const THE_LAST_MS = 1;
const AN_HOUR_MS = 3_600_000;
const TWELVE_HOURS_MS = 43_200_000;

// The server's stores, not in the order of their names.
const STORES = [FARM_STAND, CORNER_MARKET];
// A newer server's, with a name of 41 characters, one over this version's
// limit, and an aisle that this version doesn't know.
const NEWER_STORE: LocalStore = {
  ...CORNER_MARKET,
  name: `${'Corner '.repeat(5)}Market`,
  aisleOrder: ['dairy', 'baby', 'produce'],
};

// What sam put on the list: at any store, at Corner Market and at Farm Stand.
const GROCERIES: readonly GroceryIntent[] = [
  { ...ADD_BAGELS, storeId: FARM_STAND.id },
  ADD_YOGURT,
  { ...ADD_SPINACH, storeId: CORNER_MARKET.id },
  ADD_APPLES,
];
const YOGURT_ROW = 'Yogurt × 2 Plain, the big tub';
const SPINACH_ROW = 'Spinach Baby leaves';
const DAIRY = { heading: 'Dairy', rows: [`[ ] ${YOGURT_ROW}`] };
const PRODUCE = {
  heading: 'Produce',
  rows: [`[ ] ${SPINACH_ROW}`, '[ ] Apples × 6'],
};
// The whole list, where a row says which store its item is for.
const WHOLE_LIST = [
  {
    heading: 'Produce',
    rows: ['[ ] Spinach Corner Market · Baby leaves', '[ ] Apples × 6'],
  },
  { heading: 'Bakery', rows: ['[ ] Bagels Farm Stand'] },
  DAIRY,
];

/** sam's change to a store, or removal of one, on another device. */
function onTheOtherDevice(
  n: number,
  change:
    | { readonly intent: 'RenameStore'; readonly name: string }
    | {
        readonly intent: 'SetAisleOrder';
        readonly aisleOrder: readonly ['bakery'];
      }
    | { readonly intent: 'DeleteStore' },
  { id }: LocalStore = CORNER_MARKET,
): GroceryIntent {
  return {
    ...change,
    mutationId: `01a222d7-4c1e-7b52-8f06-${String(n).padStart(12, '0')}`,
    itemId: id,
    occurredAt: '2026-11-28T15:58:20.316Z',
    device: WALL_DEVICE,
  };
}

/** Opens the view of a device that has these stores and what sam put on the list. */
async function openView(
  stores: readonly LocalStore[] = STORES,
  layout: GroceryLayout = 'phone',
): Promise<TestAppData> {
  const app = await createSyncedTestApp(GROCERIES, stores);
  renderInApp(<GroceryView layout={layout} />, app);
  return app;
}

function tap(name: string): void {
  fireEvent.click(screen.getByRole('button', { name }));
}

/** Taps Go shopping, once the list shows, and answers the view that it opens. */
async function goShopping(): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole('button', { name: GO_SHOPPING }));
  return screen.getByRole('region', { name: GO_SHOPPING });
}

/** Opens a store's sheet from there, by the name of the button, which is the sheet's too. */
async function openStoreSheet(name: string): Promise<HTMLElement> {
  await goShopping();
  tap(name);
  return screen.getByRole('region', { name });
}

/** Starts shopping at Corner Market, and waits for the trip's list. */
async function startATrip(): Promise<void> {
  await goShopping();
  tap(START_AT_CORNER_MARKET);
  await screen.findByRole('heading', { name: AT_CORNER_MARKET });
}

function nameOf(sheet: HTMLElement): HTMLInputElement {
  return within(sheet).getByRole<HTMLInputElement>('textbox', {
    name: 'Name',
  });
}

function typeName(sheet: HTMLElement, name: string): void {
  fireEvent.change(nameOf(sheet), { target: { value: name } });
}

function getAisles(sheet: HTMLElement): HTMLElement[] {
  const aisles = within(sheet).getByRole('group', { name: 'Aisles' });
  return within(aisles).getAllByRole('button');
}

/** Taps the aisles with these names, one after another, whatever their numbers. */
function tapAisles(sheet: HTMLElement, ...names: string[]): void {
  for (const name of names) {
    const aisles = within(sheet).getByRole('group', { name: 'Aisles' });
    const spelled = new RegExp(`^(\\d+ )?${name}$`);
    fireEvent.click(within(aisles).getByRole('button', { name: spelled }));
  }
}

/** What a store's sheet shows: its heading, its name, its aisles as numbered() writes them, and the buttons under those. */
function readStoreSheet(sheet: HTMLElement) {
  const aisles = getAisles(sheet);
  return {
    heading: within(sheet).getByRole('heading').textContent,
    name: nameOf(sheet).value,
    aisles: aisles.map((aisle) => {
      const isPressed = aisle.getAttribute('aria-pressed') === 'true';
      return `${aisle.textContent.trim()}${isPressed ? ', pressed' : ''}`;
    }),
    buttons: within(sheet)
      .getAllByRole('button')
      .filter((button) => !aisles.includes(button))
      .map((button) => button.textContent),
  };
}

/** Every aisle in the categories' order, those with these names numbered in the order given. */
function numbered(...names: string[]): string[] {
  return EVERY_CATEGORY.map((name) => {
    const number = names.indexOf(name) + 1;
    return number === 0 ? name : `${String(number)} ${name}, pressed`;
  });
}

/** Go shopping's buttons, as a screen reader tells them. */
function readGoShopping(view: HTMLElement): string[] {
  return within(view)
    .getAllByRole('button')
    .map((button) => button.getAttribute('aria-label') ?? button.textContent);
}

/** What's under a heading or a button of the list's, from the top: each section, and the text of anything else. */
function readFrom(first: HTMLElement): (ShownSection | string)[] {
  const list = first.closest('.animate-settle');
  return Array.from(list?.children ?? [], (part) =>
    part instanceof HTMLElement && part.tagName === 'SECTION'
      ? readSection(part)
      : part.textContent,
  );
}

function readTrip(): (ShownSection | string)[] {
  return readFrom(screen.getByRole('heading', { name: AT_CORNER_MARKET }));
}

/** The sections of the whole list, once Go shopping is over them again. */
function readList(): (ShownSection | string)[] {
  const [buttons, list] =
    screen.getByRole('button', { name: GO_SHOPPING }).closest('.animate-settle')
      ?.children ?? [];
  return [
    buttons?.textContent ?? '',
    ...Array.from(list?.children ?? [], (part) =>
      part instanceof HTMLElement ? readSection(part) : '',
    ),
  ];
}

function isOnATrip(): boolean {
  return screen.queryByRole('heading', { name: AT_CORNER_MARKET }) !== null;
}

/** What the server has been asked about shopping, in order. */
function askedOfShopping({ server }: TestAppData): SentRequest[] {
  return server.requests.filter(
    ({ kind }) => kind === 'startShopping' || kind === 'endShopping',
  );
}

/** The element that has the focus, as its tag and its text. */
function readFocus(): string {
  const { tagName, textContent } = document.activeElement ?? document.body;
  return `${tagName} ${textContent}`;
}

/** What the view's alert says. */
function readAlert(): string {
  return screen
    .getAllByRole('alert')
    .filter((alert) => alert.closest('section') === null)
    .map((alert) => alert.textContent)
    .join('');
}

/**
 * Holds back the answers of one action, once its write is in, until the
 * function that it returns lets them go and gives them a turn to reach the
 * view.
 */
function holdTheAnswerOf(
  actions: GroceryActions,
  action: 'renameStore' | 'deleteStore' | 'startTrip' | 'endTrip',
): () => Promise<void> {
  const answer = Promise.withResolvers<undefined>();
  const runNow = actions[action] as (
    ...input: string[]
  ) => Promise<{ ok: true }>;
  vi.spyOn(actions, action).mockImplementation(async (...input: string[]) => {
    const result = await runNow(...input);
    await answer.promise;
    return result;
  });
  return () =>
    act(async () => {
      answer.resolve(undefined);
      await new Promise<void>((resolve) => {
        setImmediate(resolve);
      });
    });
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('Go shopping', () => {
  it("opens in the list's place with its heading focused, says how to begin while there is no store, and settles", async () => {
    await openView([]);

    const view = await goShopping();

    expect({
      text: view.textContent,
      buttons: readGoShopping(view),
      focus: readFocus(),
      rows: screen.queryAllByRole('checkbox'),
      isSettling: settles(view),
    }).toEqual({
      text: 'Go shoppingNo stores yet. Add the one you shop at, and its aisles.Add a storeBack to the list',
      buttons: [ADD_A_STORE, BACK_TO_THE_LIST],
      focus: 'H2 Go shopping',
      rows: [],
      isSettling: true,
    });
  });

  it('lists the stores by name, each with a button that starts there and its Edit beside it', async () => {
    await openView();

    const view = await goShopping();

    expect({
      buttons: readGoShopping(view),
      rows: within(view)
        .getAllByRole('listitem')
        .map((row) => row.textContent),
    }).toEqual({
      buttons: [
        START_AT_CORNER_MARKET,
        EDIT_CORNER_MARKET,
        'Start shopping at Farm Stand',
        'Edit Farm Stand',
        ADD_A_STORE,
        BACK_TO_THE_LIST,
      ],
      rows: [
        'Start shopping at Corner MarketEdit',
        'Start shopping at Farm StandEdit',
      ],
    });
  });

  it.each([
    {
      device: 'an online device',
      isOnline: true,
      says: "The wall will say that you're shopping, until you tap Done shopping.",
    },
    {
      device: 'one with no signal',
      isOnline: false,
      says: "No signal, so the wall won't say that you're shopping.",
    },
  ])(
    'says under its heading, above the stores, whether the wall will say so, on $device',
    async ({ isOnline, says }) => {
      const app = await createSyncedTestApp(GROCERIES, STORES);
      renderInApp(<GroceryView layout="phone" />, app, { isOnline });

      const view = await goShopping();

      expect(Array.from(view.children, (part) => part.textContent)).toEqual([
        GO_SHOPPING,
        says,
        'Start shopping at Corner MarketEditStart shopping at Farm StandEdit',
        ADD_A_STORE,
        BACK_TO_THE_LIST,
      ]);
    },
  );

  it('gives the list back on Back to the list, with Go shopping focused', async () => {
    await openView();
    await goShopping();

    tap(BACK_TO_THE_LIST);

    expect({ list: readList(), focus: readFocus() }).toEqual({
      list: ['Add an itemGo shopping', ...WHOLE_LIST],
      focus: 'BUTTON Go shopping',
    });
  });
});

describe("a store's sheet", () => {
  it("opens empty for Add a store in Go shopping's place, with its heading focused, and settles", async () => {
    await openView([]);

    const sheet = await openStoreSheet(ADD_A_STORE);

    expect({
      ...readStoreSheet(sheet),
      focus: readFocus(),
      goShopping: screen.queryByRole('region', { name: GO_SHOPPING }),
      isSettling: settles(sheet),
    }).toEqual({
      heading: ADD_A_STORE,
      name: '',
      aisles: numbered(),
      buttons: [SAVE, CANCEL],
      focus: 'H2 Add a store',
      goShopping: null,
      isSettling: true,
    });
  });

  it('numbers the aisles in the order of the taps, with none moved, and says how', async () => {
    await openView([]);
    const sheet = await openStoreSheet(ADD_A_STORE);

    tapAisles(sheet, 'Dairy', 'Bakery', 'Produce');

    expect({
      aisles: readStoreSheet(sheet).aisles,
      isExplained: within(sheet).queryByRole('group', {
        name: 'Aisles',
        description:
          'Tap them in the order you pass them. Tap a number to start over from there. The ones without a number come last.',
      }),
    }).toEqual({
      aisles: numbered('Dairy', 'Bakery', 'Produce'),
      isExplained: expect.any(HTMLElement) as unknown,
    });
  });

  it('takes a number and all after it out again on a tap on it, and goes on from there', async () => {
    await openView([]);
    const sheet = await openStoreSheet(ADD_A_STORE);
    tapAisles(sheet, 'Dairy', 'Bakery', 'Produce', 'Frozen');

    tapAisles(sheet, 'Bakery');

    const afterTheTap = readStoreSheet(sheet).aisles;
    tapAisles(sheet, 'Personal care');
    expect({
      afterTheTap,
      afterTheNext: readStoreSheet(sheet).aisles,
    }).toEqual({
      afterTheTap: numbered('Dairy'),
      afterTheNext: numbered('Dairy', 'Personal care'),
    });
  });

  it('adds the store, its name trimmed and its aisles as they were tapped, and shows it in Go shopping, with the heading focused', async () => {
    // There's a store already, whose sheet isn't the one that opens.
    const app = await openView([FARM_STAND]);
    const sheet = await openStoreSheet(ADD_A_STORE);
    typeName(sheet, '  Corner Market ');
    tapAisles(sheet, 'Dairy', 'Bakery', 'Produce');

    tap(SAVE);

    await screen.findByRole('button', { name: START_AT_CORNER_MARKET });
    expect({
      outbox: await app.db.outbox.toArray(),
      sheet: screen.queryByRole('region', { name: ADD_A_STORE }),
      focus: readFocus(),
    }).toEqual({
      outbox: [
        queued(
          1,
          {
            intent: 'AddStore',
            itemId: testId(1),
            name: 'Corner Market',
            aisleOrder: ['dairy', 'bakery', 'produce'],
          },
          2,
        ),
      ],
      sheet: null,
      focus: 'H2 Go shopping',
    });
  });

  it.each([
    { what: 'none', name: '' },
    { what: 'spaces alone', name: ' \t ' },
  ])(
    'asks for a name, focuses its field and sends nothing on Save with $what',
    async ({ name }) => {
      const app = await openView([]);
      const sheet = await openStoreSheet(ADD_A_STORE);
      typeName(sheet, 'Corner');
      typeName(sheet, name);

      tap(SAVE);

      expect({
        asked: within(sheet).getByRole('alert').textContent,
        isNameFocused: document.activeElement === nameOf(sheet),
        maxLength: nameOf(sheet).maxLength,
        outbox: await app.db.outbox.toArray(),
      }).toEqual({
        asked: 'Give the store a name.',
        isNameFocused: true,
        maxLength: 40,
        outbox: [],
      });
    },
  );

  it('adds one store on two quick taps on Save', async () => {
    const app = await openView([]);
    typeName(await openStoreSheet(ADD_A_STORE), 'Corner Market');
    const save = screen.getByRole('button', { name: SAVE });

    fireEvent.click(save);
    fireEvent.click(save);

    await screen.findByRole('button', { name: START_AT_CORNER_MARKET });
    expect(await app.db.outbox.count()).toBe(1);
  });

  it("stays open with what's in it when the store can't be saved on this device, and adds it on the next Save", async () => {
    const app = await openView([]);
    const makeRoom = fillTheDisk(app, 'outbox');
    const sheet = await openStoreSheet(ADD_A_STORE);
    typeName(sheet, 'Corner Market');
    tapAisles(sheet, 'Dairy', 'Bakery');
    tap(SAVE);
    await screen.findByText(NOT_SAVED);
    const { name, aisles } = readStoreSheet(sheet);
    makeRoom();

    tap(SAVE);

    await screen.findByRole('button', { name: START_AT_CORNER_MARKET });
    expect({
      name,
      aisles,
      outbox: await app.db.outbox.count(),
      alert: readAlert(),
    }).toEqual({
      name: 'Corner Market',
      aisles: numbered('Dairy', 'Bakery'),
      outbox: 1,
      alert: '',
    });
  });

  it("opens on Edit with the store's name and aisles, but for an aisle that this version doesn't know, and with Remove this store", async () => {
    // The store that's edited is the second in the list.
    await openView([NEWER_STORE, { ...FARM_STAND, name: 'Apple Barn' }]);

    const sheet = await openStoreSheet(`Edit ${NEWER_STORE.name}`);

    expect({ ...readStoreSheet(sheet), focus: readFocus() }).toEqual({
      heading: 'Edit Corner Corner Corner Corner Corner Market',
      name: 'Corner Corner Corner Corner Corner Market',
      aisles: numbered('Dairy', 'Produce'),
      buttons: [SAVE, CANCEL, REMOVE],
      focus: 'H2 Edit Corner Corner Corner Corner Corner Market',
    });
  });

  // Neither value is one that this version could send back.
  it.each([
    {
      change: 'name',
      edit: (sheet: HTMLElement) => {
        typeName(sheet, ' Corner Shop');
      },
      entry: { intent: 'RenameStore', name: 'Corner Shop' },
    },
    {
      change: 'order',
      edit: (sheet: HTMLElement) => {
        tapAisles(sheet, 'Bakery');
      },
      entry: {
        intent: 'SetAisleOrder',
        aisleOrder: ['dairy', 'produce', 'bakery'],
      },
    },
    {
      change: 'order of the same aisles',
      edit: (sheet: HTMLElement) => {
        // Takes both out, and puts them back the other way round.
        tapAisles(sheet, 'Dairy', 'Produce', 'Dairy');
      },
      entry: { intent: 'SetAisleOrder', aisleOrder: ['produce', 'dairy'] },
    },
  ] as const)(
    "sends the new $change alone, for a newer server's store with a name of 41 characters and an aisle that this version doesn't know",
    async ({ edit, entry }) => {
      const app = await openView([NEWER_STORE]);
      edit(await openStoreSheet(`Edit ${NEWER_STORE.name}`));

      tap(SAVE);

      await screen.findByRole('region', { name: GO_SHOPPING });
      expect(await app.db.outbox.toArray()).toEqual([
        queued(1, { ...entry, itemId: NEWER_STORE.id }),
      ]);
    },
  );

  it.each([
    { button: SAVE, what: 'nothing touched', edit: () => undefined },
    {
      button: SAVE,
      what: 'the name typed again, and an aisle taken out and put back',
      edit: (sheet: HTMLElement) => {
        typeName(sheet, ' Corner Market ');
        tapAisles(sheet, 'Produce', 'Produce');
      },
    },
    {
      button: CANCEL,
      what: 'both changed',
      edit: (sheet: HTMLElement) => {
        typeName(sheet, 'Corner Shop');
        tapAisles(sheet, 'Bakery');
      },
    },
  ])(
    'sends nothing on $button with $what, and gives Go shopping back',
    async ({ button, edit }) => {
      const app = await openView();
      const rename = vi.spyOn(app.actions, 'renameStore');
      const setOrder = vi.spyOn(app.actions, 'setAisleOrder');
      edit(await openStoreSheet(EDIT_CORNER_MARKET));

      tap(button);

      await screen.findByRole('region', { name: GO_SHOPPING });
      expect({
        calls: [...rename.mock.calls, ...setOrder.mock.calls],
        focus: readFocus(),
      }).toEqual({ calls: [], focus: 'H2 Go shopping' });
    },
  );

  it('sends the name and then the order once both have changed', async () => {
    const app = await openView();
    const sheet = await openStoreSheet(EDIT_CORNER_MARKET);
    typeName(sheet, 'Corner Shop');
    // Takes it out, and Produce with it.
    tapAisles(sheet, 'Dairy');

    tap(SAVE);

    await screen.findByRole('button', { name: 'Edit Corner Shop' });
    expect(await app.db.outbox.toArray()).toEqual([
      queued(1, {
        intent: 'RenameStore',
        itemId: CORNER_MARKET.id,
        name: 'Corner Shop',
      }),
      queued(2, {
        intent: 'SetAisleOrder',
        itemId: CORNER_MARKET.id,
        aisleOrder: [],
      }),
    ]);
  });

  it('stops at a name that is turned down, with the sheet still open, and tries again on the next Save', async () => {
    const app = await openView();
    vi.spyOn(app.actions, 'renameStore').mockResolvedValueOnce({
      ok: false,
      reason: 'store-deleted',
    });
    const sheet = await openStoreSheet(EDIT_CORNER_MARKET);
    typeName(sheet, 'Corner Shop');
    tapAisles(sheet, 'Bakery');
    tap(SAVE);
    await screen.findByText(STORE_REMOVED);
    const turnedDown = {
      sheet: readStoreSheet(sheet),
      outbox: await app.db.outbox.toArray(),
    };

    tap(SAVE);

    await screen.findByRole('button', { name: 'Edit Corner Shop' });
    expect({ turnedDown, outbox: await app.db.outbox.count() }).toEqual({
      turnedDown: {
        sheet: {
          heading: EDIT_CORNER_MARKET,
          name: 'Corner Shop',
          aisles: numbered('Dairy', 'Produce', 'Bakery'),
          buttons: [SAVE, CANCEL, REMOVE],
        },
        outbox: [],
      },
      outbox: 2,
    });
  });

  it.each([
    {
      field: 'name',
      change: { intent: 'RenameStore', name: 'Corner Shop' },
      edit: (sheet: HTMLElement) => {
        tapAisles(sheet, 'Bakery');
      },
      shown: {
        heading: 'Edit Corner Shop',
        name: 'Corner Shop',
        aisles: numbered('Dairy', 'Produce', 'Bakery'),
      },
    },
    {
      field: 'order',
      change: { intent: 'SetAisleOrder', aisleOrder: ['bakery'] },
      edit: (sheet: HTMLElement) => {
        typeName(sheet, 'Corner Mart');
      },
      shown: {
        heading: EDIT_CORNER_MARKET,
        name: 'Corner Mart',
        aisles: numbered('Bakery'),
      },
    },
  ] as const)(
    "shows another device's change to the $field while it's left alone here, beside what was changed here",
    async ({ change, edit, shown }) => {
      const app = await openView();
      const sheet = await openStoreSheet(EDIT_CORNER_MARKET);
      edit(sheet);
      app.server.pushAs(SAM, [onTheOtherDevice(1, change)]);

      await app.syncOnce();

      await waitFor(() => {
        expect(readStoreSheet(sheet)).toEqual({
          ...shown,
          buttons: [SAVE, CANCEL, REMOVE],
        });
      });
    },
  );

  // A Save while the removal is out would rename a store that's gone by then,
  // and the alert would say so.
  it("removes the store on Remove this store, without a question or a word, though it's tapped twice, and Save after it with a new name", async () => {
    const app = await openView();
    typeName(await openStoreSheet(EDIT_CORNER_MARKET), 'Corner Shop');

    tap(REMOVE);
    tap(REMOVE);
    tap(SAVE);

    await waitFor(() => {
      expect(
        readGoShopping(screen.getByRole('region', { name: GO_SHOPPING })),
      ).toEqual([
        'Start shopping at Farm Stand',
        'Edit Farm Stand',
        ADD_A_STORE,
        BACK_TO_THE_LIST,
      ]);
    });
    expect({
      outbox: await app.db.outbox.toArray(),
      focus: readFocus(),
      alert: readAlert(),
    }).toEqual({
      outbox: [queued(1, { intent: 'DeleteStore', itemId: CORNER_MARKET.id })],
      focus: 'H2 Go shopping',
      alert: '',
    });
  });

  it("closes by itself once another device's removal of its store arrives, to Go shopping, without a word", async () => {
    const app = await openView();
    typeName(await openStoreSheet(EDIT_CORNER_MARKET), 'Corner Shop');
    app.server.pushAs(SAM, [onTheOtherDevice(1, { intent: 'DeleteStore' })]);

    await app.syncOnce();

    const view = await screen.findByRole('region', { name: GO_SHOPPING });
    expect({
      buttons: readGoShopping(view),
      focus: readFocus(),
      alert: readAlert(),
    }).toEqual({
      buttons: [
        'Start shopping at Farm Stand',
        'Edit Farm Stand',
        ADD_A_STORE,
        BACK_TO_THE_LIST,
      ],
      focus: 'H2 Go shopping',
      alert: '',
    });
  });

  // Whatever has opened since stays as it is, that store's own sheet too.
  it.each([
    {
      answer: 'removal',
      action: 'deleteStore',
      leave: async () => {
        tap(REMOVE);
        await screen.findByRole('region', { name: GO_SHOPPING });
      },
      next: 'Edit Farm Stand',
    },
    {
      answer: 'Save',
      action: 'renameStore',
      leave: () => {
        tap(SAVE);
        tap(CANCEL);
        return Promise.resolve();
      },
      next: 'Edit Corner Shop',
    },
  ] as const)(
    'leaves the next sheet open, with its heading focused, when the $answer answers after its own sheet has closed',
    async ({ action, leave, next }) => {
      const app = await openView();
      const letTheAnswerGo = holdTheAnswerOf(app.actions, action);
      typeName(await openStoreSheet(EDIT_CORNER_MARKET), 'Corner Shop');
      await leave();
      fireEvent.click(await screen.findByRole('button', { name: next }));

      await letTheAnswerGo();

      expect({
        sheet: screen.queryByRole('region', { name: next }) !== null,
        focus: readFocus(),
      }).toEqual({ sheet: true, focus: `H2 ${next}` });
    },
  );
});

describe('a trip', () => {
  it("shows what's left to get there or anywhere, by the store's aisles, and how much is for other stores, once it starts, with its heading focused, and settles", async () => {
    await openView();

    await startATrip();

    expect({
      trip: readTrip(),
      focus: readFocus(),
      isSettling: settles(screen.getByRole('button', { name: DONE_SHOPPING })),
    }).toEqual({
      trip: [
        AT_CORNER_MARKET,
        'Done shoppingAdd an item',
        DAIRY,
        PRODUCE,
        'Not shown: 1 item for another store.',
      ],
      focus: 'H2 Shopping at Corner Market',
      isSettling: true,
    });
  });

  // Farm Stand is the second in the list, and has no order.
  it("is at the store whose Start was tapped, by the categories' own order when it has none", async () => {
    await openView();
    await goShopping();

    tap('Start shopping at Farm Stand');

    const heading = await screen.findByRole('heading', {
      name: 'Shopping at Farm Stand',
    });
    expect(readFrom(heading)).toEqual([
      'Shopping at Farm Stand',
      'Done shoppingAdd an item',
      { heading: 'Produce', rows: ['[ ] Apples × 6'] },
      { heading: 'Bakery', rows: ['[ ] Bagels'] },
      DAIRY,
      'Not shown: 1 item for another store.',
    ]);
  });

  it('goes on where it was after the app was closed, with all that went into the cart, and with nothing focused', async () => {
    const app = await createSyncedTestApp(GROCERIES, STORES);
    await app.actions.startTrip(CORNER_MARKET.id);
    app.clock.advance(AN_HOUR_MS);
    await app.actions.markPurchased(ADD_YOGURT.itemId);
    app.clock.advance(AN_HOUR_MS);
    renderInApp(<GroceryView layout="phone" />, app);

    await screen.findByRole('heading', { name: AT_CORNER_MARKET });

    expect({
      trip: readTrip(),
      isNothingFocused: document.activeElement === document.body,
    }).toEqual({
      trip: [
        AT_CORNER_MARKET,
        'Done shoppingAdd an item',
        PRODUCE,
        {
          heading: 'In the cart',
          rows: ['[x] ~Yogurt~ × 2 Plain, the big tub'],
        },
        'Not shown: 1 item for another store.',
      ],
      isNothingFocused: true,
    });
  });

  it('takes the rows that were tapped into the cart together, a second after the last tap, the latest first, and says once nothing is left to get', async () => {
    const app = await createSyncedTestApp(
      [ADD_YOGURT, { ...ADD_SPINACH, storeId: CORNER_MARKET.id }],
      STORES,
    );
    await app.actions.startTrip(CORNER_MARKET.id);
    fakeTimersForDexie();
    renderInApp(<GroceryView layout="phone" />, app);
    await settleUntil(isOnATrip);
    tapRow(YOGURT_ROW);
    await settleUntil(() => isChecked(YOGURT_ROW));
    passTime(JUST_UNDER_1_S);
    app.clock.advance(JUST_UNDER_1_S);
    tapRow(SPINACH_ROW);
    await settleUntil(() => isChecked(SPINACH_ROW));

    passTime(JUST_UNDER_1_S);
    const before = readTrip();
    passTime(THE_LAST_MS);

    const buttons = [AT_CORNER_MARKET, 'Done shoppingAdd an item'];
    const yogurt = '[x] ~Yogurt~ × 2 Plain, the big tub';
    const spinach = '[x] ~Spinach~ Baby leaves';
    expect({ before, after: readTrip() }).toEqual({
      before: [
        ...buttons,
        { heading: 'Dairy', rows: [yogurt] },
        { heading: 'Produce', rows: [spinach] },
      ],
      after: [
        ...buttons,
        'Nothing left to get here.',
        { heading: 'In the cart', rows: [spinach, yogurt] },
      ],
    });
  });

  it('keeps a row that is put back on the list under In the cart, unchecked, until a second after the tap', async () => {
    const app = await createSyncedTestApp([ADD_YOGURT], STORES);
    await app.actions.startTrip(CORNER_MARKET.id);
    await app.actions.markPurchased(ADD_YOGURT.itemId);
    fakeTimersForDexie();
    renderInApp(<GroceryView layout="phone" />, app);
    await settleUntil(isOnATrip);

    tapRow(YOGURT_ROW);

    await settleUntil(() => !isChecked(YOGURT_ROW));
    passTime(JUST_UNDER_1_S);
    const before = readTrip();
    passTime(THE_LAST_MS);
    const buttons = [AT_CORNER_MARKET, 'Done shoppingAdd an item'];
    expect({ before, after: readTrip() }).toEqual({
      before: [
        ...buttons,
        'Nothing left to get here.',
        { heading: 'In the cart', rows: [`[ ] ${YOGURT_ROW}`] },
      ],
      after: [...buttons, DAIRY],
    });
  });

  it('ends on Done shopping, which gives the whole list back, with Go shopping focused', async () => {
    const app = await openView();
    await startATrip();

    tap(DONE_SHOPPING);

    await screen.findByRole('button', { name: GO_SHOPPING });
    await waitFor(() => {
      expect(readFocus()).toBe('BUTTON Go shopping');
    });
    expect({
      list: readList(),
      trip: await readMeta(app.db, 'trip'),
      isSettling: settles(screen.getByRole('button', { name: GO_SHOPPING })),
    }).toEqual({
      list: ['Add an itemGo shopping', ...WHOLE_LIST],
      trip: undefined,
      isSettling: true,
    });
  });

  it('ends by itself at the first look at the clock from 12 hours after it began on, once a minute, with the whole list in its place', async () => {
    const app = await createSyncedTestApp(GROCERIES, STORES);
    fakeTimersForDexie();
    renderInApp(<GroceryView layout="phone" />, app);
    await settleUntil(
      () => screen.queryByRole('button', { name: GO_SHOPPING }) !== null,
    );
    tap(GO_SHOPPING);
    tap(START_AT_CORNER_MARKET);
    await settleUntil(isOnATrip);
    app.clock.advance(TWELVE_HOURS_MS);

    passTime(JUST_UNDER_A_MINUTE);
    const before = isOnATrip();
    passTime(THE_LAST_MS);

    expect({
      before,
      after: isOnATrip(),
      goShopping: screen.queryByRole('region', { name: GO_SHOPPING }),
      list: readList(),
    }).toEqual({
      before: true,
      after: false,
      goShopping: null,
      list: ['Add an itemGo shopping', ...WHOLE_LIST],
    });
  });

  it.each([
    {
      what: "start, and leaves Go shopping open, when it can't be saved on this device",
      begin: goShopping,
      button: START_AT_CORNER_MARKET,
      left: () => screen.queryByRole('region', { name: GO_SHOPPING }),
    },
    {
      what: "end when that can't be saved on this device",
      begin: startATrip,
      button: DONE_SHOPPING,
      left: () => screen.queryByRole('heading', { name: AT_CORNER_MARKET }),
    },
  ])("doesn't $what, and says so", async ({ begin, button, left }) => {
    const app = await openView();
    await begin();
    fillTheDisk(app, 'meta');

    tap(button);

    await screen.findByText(NOT_SAVED);
    expect({ left: left() !== null, alert: readAlert() }).toEqual({
      left: true,
      alert: NOT_SAVED,
    });
  });

  it('leaves the add sheet open when Done shopping answers after it was opened', async () => {
    const app = await openView();
    const letTheAnswerGo = holdTheAnswerOf(app.actions, 'endTrip');
    await startATrip();
    tap(DONE_SHOPPING);
    await screen.findByRole('button', { name: GO_SHOPPING });
    tap(ADD_AN_ITEM);

    await letTheAnswerGo();

    expect(screen.queryByRole('form', { name: ADD_AN_ITEM })).not.toBeNull();
  });

  it('goes on around the add sheet, which gives it back with Add an item focused', async () => {
    await openView();
    await startATrip();
    tap(ADD_AN_ITEM);

    tap(BACK_TO_THE_LIST);

    expect({ isOnATrip: isOnATrip(), focus: readFocus() }).toEqual({
      isOnATrip: true,
      focus: 'BUTTON Add an item',
    });
  });

  // The row is there until the list's live query answers.
  it.each([
    {
      change: 'stays on it, which keeps the focus on its Edit',
      edit: (sheet: HTMLElement) => {
        fireEvent.click(
          within(sheet).getByRole('button', { name: 'One fewer' }),
        );
      },
      row: 'Yogurt Plain, the big tub',
      focus: 'BUTTON Edit',
      notShown: 'Not shown: 1 item for another store.',
    },
    {
      change: 'goes to another store, which leaves the focus on Add an item',
      edit: (sheet: HTMLElement) => {
        fireEvent.change(
          within(sheet).getByRole('combobox', { name: 'Store' }),
          { target: { value: FARM_STAND.id } },
        );
      },
      row: null,
      focus: 'BUTTON Add an item',
      notShown: 'Not shown: 2 items for other stores.',
    },
  ])(
    'goes on around the edit sheet of an item that $change',
    async ({ edit, row, focus, notShown }) => {
      await openView();
      await startATrip();
      tap('Edit Yogurt');
      edit(screen.getByRole('region', { name: 'Edit Yogurt' }));

      tap(SAVE);

      await screen.findByText(notShown);
      await waitFor(() => {
        expect(screen.queryByRole('checkbox', { name: YOGURT_ROW })).toBeNull();
      });
      expect({
        row:
          row === null ||
          screen.queryByRole('checkbox', { name: row }) !== null,
        focus: readFocus(),
      }).toEqual({ row: true, focus });
    },
  );

  it('is not for the wall, which shows the whole list with no Go shopping, though this device is on one', async () => {
    const app = await createSyncedTestApp(GROCERIES, STORES);
    await app.actions.startTrip(CORNER_MARKET.id);
    renderInApp(<GroceryView layout="wall" />, app);

    await screen.findByRole('region', { name: 'Bakery' });

    expect({
      isOnATrip: isOnATrip(),
      goShopping: screen.queryByRole('button', { name: GO_SHOPPING }),
    }).toEqual({ isOnATrip: false, goShopping: null });
  });
});

describe('what the server hears of a trip', () => {
  // The first ID that the device makes is the trip's session's.
  const START: SentRequest = {
    kind: 'startShopping',
    id: testId(1),
    storeId: CORNER_MARKET.id,
    device: TEST_DEVICE_NAME,
  };

  /** Starts shopping at Corner Market, and waits until the server has heard of it. */
  async function startAndTell(app: TestAppData): Promise<void> {
    await startATrip();
    await waitFor(() => {
      expect(askedOfShopping(app)).toEqual([START]);
    });
  }

  it("is its session, its store and this device's name, once, as it starts, and the view says nothing of it", async () => {
    const app = await openView();

    await startAndTell(app);

    // A sync goes by, in which a second one would have come.
    await app.syncOnce();
    expect({ asked: askedOfShopping(app), alert: readAlert() }).toEqual({
      asked: [START],
      alert: '',
    });
  });

  it("holds the trip's list back by nothing, though its answer never comes", async () => {
    const app = await openView();
    const start = vi
      .spyOn(app.server.api, 'startShopping')
      .mockReturnValue(new Promise(() => undefined));

    await startATrip();

    await waitFor(() => {
      expect(start).toHaveBeenCalledOnce();
    });
    expect({ isOnATrip: isOnATrip(), alert: readAlert() }).toEqual({
      isOnATrip: true,
      alert: '',
    });
  });

  it("is missed with no signal, which leaves the trip on and is said in the view's alert until the next change goes through", async () => {
    const app = await openView();
    app.server.answerNext('startShopping', { kind: 'no-answer' });
    await startATrip();
    await screen.findByText(WALL_NOT_TOLD);
    const untold = { isOnATrip: isOnATrip(), alert: readAlert() };

    tapRow(YOGURT_ROW);

    await waitFor(() => {
      expect(readAlert()).toBe('');
    });
    expect(untold).toEqual({ isOnATrip: true, alert: WALL_NOT_TOLD });
  });

  // The trip before it, which is over by the clock, has left its row.
  it("is nothing when the trip can't be saved on this device, and nothing of the one before it", async () => {
    const app = await createSyncedTestApp(GROCERIES, STORES);
    await app.actions.startTrip(FARM_STAND.id);
    app.clock.advance(TWELVE_HOURS_MS);
    renderInApp(<GroceryView layout="phone" />, app);
    await goShopping();
    const makeRoom = fillTheDisk(app, 'meta');

    tap(START_AT_CORNER_MARKET);

    await screen.findByText(NOT_SAVED);
    makeRoom();
    // A sync goes by, in which the server would have heard of one.
    await app.syncOnce();
    expect({ asked: askedOfShopping(app), alert: readAlert() }).toEqual({
      asked: [],
      alert: NOT_SAVED,
    });
  });

  it('is its end too, with the first sync after Done shopping', async () => {
    const app = await openView();
    await startAndTell(app);
    tap(DONE_SHOPPING);
    await screen.findByRole('button', { name: GO_SHOPPING });
    const beforeTheSync = askedOfShopping(app);

    await app.syncOnce();

    expect({ beforeTheSync, after: askedOfShopping(app) }).toEqual({
      beforeTheSync: [START],
      after: [START, { kind: 'endShopping', id: testId(1) }],
    });
  });
});
