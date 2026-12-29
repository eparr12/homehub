import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GroceryIntent } from '../../../shared/grocery/intents.ts';
import type { LocalStaple } from '../../data/local-staple.ts';
import type { TestAppData } from '../../data/test-app-data.ts';
import {
  fakeTimersForDexie,
  TEST_DEVICE_NAME,
  testId,
} from '../../data/test-support.ts';
import { GroceryView } from './GroceryView.tsx';
import {
  ADD_YOGURT,
  createSyncedTestApp,
  holdTable,
  renderInApp,
  SAM,
  settleUntil,
  WALL_DEVICE,
} from './test-support.tsx';

// createTestClock's start, when every change that a test makes is made.
const CLOCK_START = '2026-11-28T16:10:00.000Z';
// The status line's 4 s, as literals: a millisecond short of them, and the
// millisecond that completes them.
const JUST_UNDER_4_S = 3_999;
const THE_LAST_MS = 1;
// A millisecond short of the second for which what a search found stays.
const JUST_UNDER_1_S = 999;
// How long after the first tap the second one of the same words comes.
const THREE_SECONDS_MS = 3_000;

const LOADING = 'Loading the staples…';
const NONE = 'No staples to show. Whatever you check off shows up here.';
const HOW_TO_EDIT =
  'Pin a staple to keep it in the grid. Hide one to take it out.';
const EDIT_STAPLES = 'Edit staples';
const DONE = 'Done';
const NOT_SAVED = "That change couldn't be saved on this device. Try again.";
const NOT_ALLOWED = "That value isn't allowed.";

/** The staple with the nth ID of its own kind, bought that often, last a week ago. */
function staple(
  n: number,
  name: string,
  category: string,
  purchaseCount: number,
  placement = 'ranked',
): LocalStaple {
  return {
    id: `01a1c09e-2b7d-7f16-8a35-${String(n).padStart(12, '0')}`,
    name,
    category,
    purchaseCount,
    lastPurchasedAt: '2026-11-21T11:20:05.120Z',
    placement,
  };
}

// By name, by ID, by category and by how often they're bought, these come in
// four different orders, and in a fifth one here. Oat milk is hidden.
const MILK = staple(4, 'Milk', 'dairy', 5);
const APPLES = staple(5, 'Apples', 'produce', 3);
const BUTTER = staple(2, 'Butter', 'dairy', 1, 'pinned');
const SPINACH = staple(3, 'Spinach', 'produce', 8);
const OAT_MILK = staple(1, 'Oat milk', 'dairy', 9, 'hidden');
const BREAD = staple(6, 'Bread', 'bakery', 4);
const STAPLES = [MILK, APPLES, BUTTER, SPINACH, OAT_MILK, BREAD];

// The grid of them, as readGrid reads it, with nothing on the list.
const PRODUCE = { category: 'Produce', staples: ['Spinach', 'Apples'] };
const BAKERY = { category: 'Bakery', staples: ['Bread'] };
const DAIRY = { category: 'Dairy', staples: ['Butter', 'Milk'] };

// The rows of them, as readRows reads them.
const APPLES_ROW = 'Apples | Pin Apples, Hide Apples';
const SPINACH_ROW = 'Spinach | Pin Spinach, Hide Spinach';
const BREAD_ROW = 'Bread | Pin Bread, Hide Bread';
const BUTTER_ROW = 'Butter Pinned | Unpin Butter, Hide Butter';
const MILK_ROW = 'Milk | Pin Milk, Hide Milk';
const OAT_MILK_ROW = 'Oat milk Hidden | Show Oat milk';
const PRODUCE_ROWS = { category: 'Produce', rows: [APPLES_ROW, SPINACH_ROW] };
const BAKERY_ROWS = { category: 'Bakery', rows: [BREAD_ROW] };
const DAIRY_ROWS = {
  category: 'Dairy',
  rows: [BUTTER_ROW, MILK_ROW, OAT_MILK_ROW],
};

// sam's changes on another device.
const ADD_2_MILK = {
  intent: 'AddItem',
  mutationId: '01a222b4-1c5d-7e38-9f07-4b2a6d8c0e95',
  itemId: '01a222b4-1c5c-7a61-8d3e-7f9b5c1a2d04',
  occurredAt: '2026-11-28T15:04:02.671Z',
  device: WALL_DEVICE,
  name: 'milk',
  category: 'dairy',
  quantity: 2,
  notes: 'Whole',
} as const satisfies GroceryIntent;
const SET_MILK_TO_5: GroceryIntent = {
  intent: 'SetQuantity',
  mutationId: '01a222b5-8e2f-7b46-a1d9-0c7e3f5a9b82',
  itemId: ADD_2_MILK.itemId,
  quantity: 5,
  occurredAt: '2026-11-28T15:05:38.190Z',
  device: WALL_DEVICE,
};
const CHECK_OFF_YOGURT: GroceryIntent = {
  intent: 'MarkPurchased',
  mutationId: '01a222c1-4b7a-7e92-8d05-2f6c9a1e3b58',
  itemId: ADD_YOGURT.itemId,
  occurredAt: '2026-11-28T15:40:03.118Z',
  device: WALL_DEVICE,
};

/** The wall's device, synced after sam pushed these intents and the server had counted these staples. */
async function createAppWithStaples(
  staples: readonly LocalStaple[],
  pushed: readonly GroceryIntent[] = [],
): Promise<TestAppData> {
  const app = await createSyncedTestApp(pushed);
  for (const counted of staples) app.server.putStaple(counted);
  await app.syncOnce();
  return app;
}

/** The change this device makes first, to the item or the staple with that ID: its nth ID, the clock's start and its name. */
function changeTo(itemId: string, n = 1) {
  return {
    mutationId: testId(n),
    itemId,
    occurredAt: CLOCK_START,
    device: TEST_DEVICE_NAME,
  };
}

function getStaples(): HTMLElement {
  return screen.getByRole('region', { name: 'Staples' });
}

/** The line beside the title, for what a tap did. */
function getStatus(): HTMLElement {
  return within(getStaples()).getByRole('status');
}

/** Waits for the button of the staple, by what a screen reader calls it: its name, and how many are on the list once any is. */
function findStaple(name: string): Promise<HTMLElement> {
  return within(getStaples()).findByRole('button', { name });
}

/** Opens the wall's view, and waits for the staple's button. */
async function openTheGrid(app: TestAppData, name: string): Promise<void> {
  renderInApp(<GroceryView layout="wall" />, app);
  await screen.findByRole('region', { name: 'Staples' });
  await findStaple(name);
}

/** Waits for a button as findStaple does, but on fake timers. */
async function settleOn(name: string): Promise<HTMLElement> {
  await settleUntil(() => screen.queryByRole('button', { name }) !== null);
  return screen.getByRole('button', { name });
}

/** Opens the wall's view, and waits for Milk's button, on fake timers. */
async function openTheGridOnFakeTimers(app: TestAppData): Promise<void> {
  fakeTimersForDexie();
  renderInApp(<GroceryView layout="wall" />, app);
  await settleOn('Milk');
}

/** Searches for Milk, taps it and waits until the list has it, all on fake timers, whose clock stands still meanwhile. */
async function searchAndTapMilk(): Promise<void> {
  typeName('mil');
  tap(await settleOn('Milk'));
  await settleOn('Milk 1 on the list');
}

/** Opens the wall's view, and Edit staples in the grid's place. */
async function openTheRows(app: TestAppData): Promise<void> {
  await openTheGrid(app, 'Milk');
  fireEvent.click(screen.getByRole('button', { name: EDIT_STAPLES }));
}

/** Each list of staples with its heading, which names it, a level below the region's title. */
function readCategories(): { category: string; list: HTMLElement }[] {
  return within(getStaples())
    .queryAllByRole('heading', { level: 4 })
    .map(({ textContent: category }) => ({
      category,
      list: within(getStaples()).getByRole('list', { name: category }),
    }));
}

/** The grid as shown: each category, with the text of its staples' buttons. */
function readGrid() {
  return readCategories().map(({ category, list }) => ({
    category,
    staples: within(list)
      .getAllByRole('button')
      .map((button) => button.textContent),
  }));
}

/**
 * The rows as shown: each category, with its staples' names, what's under each
 * and what a screen reader calls its buttons, such as "Butter Pinned | Unpin
 * Butter, Hide Butter". It fails unless each button's name ends in the
 * staple's and begins with the word that it shows.
 */
function readRows() {
  return readCategories().map(({ category, list }) => ({
    category,
    rows: within(list).getAllByRole('listitem').map(readRow),
  }));
}

function readRow(row: HTMLElement): string {
  const text = within(row).getByRole('paragraph');
  const name = text.firstChild?.textContent ?? '';
  const buttons = within(row)
    .getAllByRole('button')
    .map(({ textContent: verb }) => {
      within(row).getByRole('button', { name: `${verb} ${name}` });
      return `${verb} ${name}`;
    });
  const under = text.querySelector('span')?.textContent;
  return `${under === undefined ? name : `${name} ${under}`} | ${buttons.join(', ')}`;
}

function nameField(): HTMLInputElement {
  return screen.getByRole<HTMLInputElement>('textbox', { name: 'Name' });
}

/** The rest of the add form as it is on the page now. */
function findForm() {
  const form = screen.getByRole('form', { name: 'Add an item' });
  return {
    category: within(form).getByRole<HTMLSelectElement>('combobox'),
    oneMore: within(form).getByRole('button', { name: 'One more' }),
    quantity: form.querySelector('[aria-live]')?.textContent,
    notes: within(form).getByRole<HTMLInputElement>('textbox', {
      name: 'Notes',
    }),
  };
}

function typeName(name: string): void {
  fireEvent.change(nameField(), { target: { value: name } });
}

/** Taps a button as a finger does, which in Chromium focuses it before it clicks. */
function tap(button: HTMLElement): void {
  button.focus();
  fireEvent.click(button);
}

/** Has every write to the outbox fail, as a full disk would, and keeps what's logged of it off the tests' output. */
function fillTheDisk(app: TestAppData): void {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  app.db.outbox.hook('creating', () => {
    throw new Error('The disk is full');
  });
}

function isTitleFocused(): boolean {
  return (
    document.activeElement === screen.getByRole('heading', { name: 'Staples' })
  );
}

/** Moves the fake clock on, and has React draw what that changed. */
function passTime(ms: number): void {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the grid of staples', () => {
  // The staples are read from meta and the outbox, and the list and the
  // device's names aren't read from the outbox.
  it('says that the staples are loading until they have been read, and nothing of there being none', async () => {
    const app = await createAppWithStaples(STAPLES);
    const release = holdTable(app.db, app.db.outbox);
    renderInApp(<GroceryView layout="wall" />, app);
    await screen.findByRole('region', { name: 'Staples' });
    const whileLoading = {
      status: getStatus().textContent,
      grid: readGrid(),
      none: screen.queryByText(NONE),
    };

    await release();

    await findStaple('Milk');
    expect({ whileLoading, status: getStatus().textContent }).toEqual({
      whileLoading: { status: LOADING, grid: [], none: null },
      status: '',
    });
  });

  it('says that there are none, and that what is checked off shows up, on a device with no staple', async () => {
    const app = await createSyncedTestApp([]);
    renderInApp(<GroceryView layout="wall" />, app);

    const none = await screen.findByText(NONE);

    expect({
      isInTheRegion: getStaples().contains(none),
      status: getStatus().textContent,
    }).toEqual({ isInTheRegion: true, status: '' });
  });

  it("lists the staples by category, in the categories' order, each category's best first, and no hidden one", async () => {
    const app = await createAppWithStaples(STAPLES);

    await openTheGrid(app, 'Milk');

    expect(readGrid()).toEqual([PRODUCE, BAKERY, DAIRY]);
  });

  it('shows nothing of the staples on the phone, beside its list or in its add sheet', async () => {
    const app = await createAppWithStaples(STAPLES, [ADD_YOGURT]);
    renderInApp(<GroceryView layout="phone" />, app);
    const readStaples = () => [
      screen.queryByRole('region', { name: 'Staples' }),
      screen.queryByRole('button', { name: EDIT_STAPLES }),
      screen.queryByRole('button', { name: 'Milk' }),
    ];
    await screen.findByRole('region', { name: 'Dairy' });
    const besideTheList = readStaples();

    fireEvent.click(screen.getByRole('button', { name: 'Add an item' }));

    screen.getByRole('form', { name: 'Add an item' });
    expect({ besideTheList, inTheSheet: readStaples() }).toEqual({
      besideTheList: [null, null, null],
      inTheSheet: [null, null, null],
    });
  });

  it('says how many of a staple the list asks for, as another device leaves it', async () => {
    const app = await createAppWithStaples(STAPLES, [ADD_2_MILK]);
    await openTheGrid(app, 'Milk 2 on the list');
    const before = readGrid();
    app.server.pushAs(SAM, [SET_MILK_TO_5]);

    await app.syncOnce();

    await findStaple('Milk 5 on the list');
    expect({ before, after: readGrid() }).toEqual({
      before: [
        PRODUCE,
        BAKERY,
        { ...DAIRY, staples: ['Butter', 'Milk 2 on the list'] },
      ],
      after: [
        PRODUCE,
        BAKERY,
        { ...DAIRY, staples: ['Butter', 'Milk 5 on the list'] },
      ],
    });
  });

  it("lists a staple whose category this version doesn't know under Other, and adds it there", async () => {
    const wipes = staple(7, 'Wipes', 'baby', 2);
    const app = await createAppWithStaples([wipes]);
    await openTheGrid(app, 'Wipes');
    const grid = readGrid();

    tap(await findStaple('Wipes'));

    await findStaple('Wipes 1 on the list');
    const [entry] = await app.db.outbox.toArray();
    expect({ grid, intent: entry?.intent }).toEqual({
      grid: [{ category: 'Other', staples: ['Wipes'] }],
      intent: {
        ...changeTo(testId(1), 2),
        intent: 'AddItem',
        name: 'Wipes',
        category: 'other',
        quantity: 1,
        notes: '',
      },
    });
  });
});

describe('a tap on a staple', () => {
  it('adds it, says so, counts it on its button and keeps the focus there', async () => {
    const app = await createAppWithStaples(STAPLES);
    await openTheGrid(app, 'Milk');
    const milk = await findStaple('Milk');

    tap(milk);

    const counted = await findStaple('Milk 1 on the list');
    expect({
      status: getStatus().textContent,
      isTheSameButton: counted === milk,
      isFocused: document.activeElement === milk,
      outbox: await app.db.outbox.toArray(),
    }).toEqual({
      status: 'Added Milk.',
      isTheSameButton: true,
      isFocused: true,
      outbox: [
        {
          seq: 1,
          intent: {
            // The action makes the item's ID first, then the mutation's.
            ...changeTo(testId(1), 2),
            intent: 'AddItem',
            name: 'Milk',
            category: 'dairy',
            quantity: 1,
            notes: '',
          },
        },
      ],
    });
  });

  it('adds one more of an item on the list, and says how many the list asks for now', async () => {
    const app = await createAppWithStaples(STAPLES, [ADD_2_MILK]);
    await openTheGrid(app, 'Milk 2 on the list');

    tap(await findStaple('Milk 2 on the list'));

    await findStaple('Milk 3 on the list');
    expect({
      status: getStatus().textContent,
      outbox: await app.db.outbox.toArray(),
    }).toEqual({
      status: 'Milk: now 3 on the list.',
      outbox: [
        {
          seq: 1,
          intent: {
            ...changeTo(ADD_2_MILK.itemId),
            intent: 'SetQuantity',
            quantity: 3,
          },
        },
      ],
    });
  });

  it('puts a bought item back with its quantity and notes, and says how many', async () => {
    const yogurt = staple(8, 'Yogurt', 'dairy', 2);
    const app = await createAppWithStaples(
      [yogurt],
      [ADD_YOGURT, CHECK_OFF_YOGURT],
    );
    await openTheGrid(app, 'Yogurt');

    tap(await findStaple('Yogurt'));

    await findStaple('Yogurt 2 on the list');
    const dairy = screen.getByRole('region', { name: 'Dairy' });
    expect({
      status: getStatus().textContent,
      row: within(dairy).getByRole('listitem').textContent,
      outbox: await app.db.outbox.toArray(),
    }).toEqual({
      status: 'Added Yogurt × 2.',
      row: 'Yogurt × 2 Plain, the big tubEdit',
      outbox: [
        {
          seq: 1,
          intent: { ...changeTo(ADD_YOGURT.itemId), intent: 'NeedAgain' },
        },
      ],
    });
  });

  it('is said for 4 seconds, and not a millisecond less', async () => {
    const app = await createAppWithStaples(STAPLES);
    await openTheGridOnFakeTimers(app);
    tap(await settleOn('Milk'));
    await settleUntil(() => getStatus().textContent !== '');

    passTime(JUST_UNDER_4_S);
    const before = getStatus().textContent;
    passTime(THE_LAST_MS);

    expect({ before, after: getStatus().textContent }).toEqual({
      before: 'Added Milk.',
      after: '',
    });
  });

  // Milk is checked off between the two taps, so the second one says what the
  // first one did.
  it('is said for 4 seconds from the last tap, though that one says the same words', async () => {
    const app = await createAppWithStaples(STAPLES);
    await openTheGridOnFakeTimers(app);
    tap(await settleOn('Milk'));
    await settleOn('Milk 1 on the list');
    passTime(THREE_SECONDS_MS);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Milk' }));
    tap(await settleOn('Milk'));
    await settleOn('Milk 1 on the list');

    passTime(JUST_UNDER_4_S);
    const before = getStatus().textContent;
    passTime(THE_LAST_MS);

    expect({ before, after: getStatus().textContent }).toEqual({
      before: 'Added Milk.',
      after: '',
    });
  });

  it("says in the view's alert that it couldn't be saved, and keeps what's typed, the staples that it found and the focus", async () => {
    const app = await createAppWithStaples(STAPLES);
    await openTheGrid(app, 'Milk');
    fillTheDisk(app);
    typeName('mil');
    const milk = await findStaple('Milk');

    tap(milk);

    const problem = await screen.findByText(NOT_SAVED);
    expect({
      role: problem.getAttribute('role'),
      status: getStatus().textContent,
      typed: nameField().value,
      grid: readGrid(),
      isFocused: document.activeElement === milk,
    }).toEqual({
      role: 'alert',
      status: '',
      typed: 'mil',
      grid: [{ category: 'Dairy', staples: ['Milk'] }],
      isFocused: true,
    });
  });

  it("says in the view's alert that one more than 99 isn't allowed, and leaves 99 on the list, what's typed, the staples that it found and the focus", async () => {
    const app = await createAppWithStaples(STAPLES, [
      { ...ADD_2_MILK, quantity: 99 },
    ]);
    await openTheGrid(app, 'Milk 99 on the list');
    typeName('mil');
    const milk = await findStaple('Milk 99 on the list');

    tap(milk);

    const problem = await screen.findByText(NOT_ALLOWED);
    expect({
      role: problem.getAttribute('role'),
      status: getStatus().textContent,
      typed: nameField().value,
      grid: readGrid(),
      isFocused: document.activeElement === milk,
    }).toEqual({
      role: 'alert',
      status: '',
      typed: 'mil',
      grid: [{ ...DAIRY, staples: ['Milk 99 on the list'] }],
      isFocused: true,
    });
  });
});

describe("the add form's name, as the staples' search", () => {
  it("shows only the staples that have what's typed in their name, and no hidden one", async () => {
    const app = await createAppWithStaples(STAPLES);
    await openTheGrid(app, 'Milk');

    typeName(' L');

    expect(readGrid()).toEqual([
      { ...PRODUCE, staples: ['Apples'] },
      { ...DAIRY, staples: ['Milk'] },
    ]);
  });

  it('is emptied by a tap on what it found, which leaves the rest of the form and moves the focus to the title', async () => {
    const app = await createAppWithStaples(STAPLES);
    await openTheGrid(app, 'Milk');
    const { category, oneMore, notes } = findForm();
    fireEvent.change(category, { target: { value: 'snacks' } });
    fireEvent.click(oneMore);
    fireEvent.change(notes, { target: { value: 'For Friday' } });
    typeName('mil');

    tap(await findStaple('Milk'));

    await findStaple('Milk 1 on the list');
    // Found again: a form made anew would leave the fields from before the tap
    // with what was in them, off the page.
    const form = findForm();
    expect({
      name: nameField().value,
      category: form.category.value,
      quantity: form.quantity,
      notes: form.notes.value,
      status: getStatus().textContent,
      isTitleFocused: isTitleFocused(),
    }).toEqual({
      name: '',
      category: 'snacks',
      quantity: '2',
      notes: 'For Friday',
      status: 'Added Milk.',
      isTitleFocused: true,
    });
  });

  // A second quick tap comes before anyone has read what the first one did, so
  // no other staple may be under the finger by then.
  it('is emptied at once by a tap on what it found, which stays in the grid for a second from the last tap on it, for one more of the same', async () => {
    const app = await createAppWithStaples(STAPLES);
    await openTheGridOnFakeTimers(app);
    await searchAndTapMilk();

    passTime(JUST_UNDER_1_S);
    const beforeTheSecondTap = { name: nameField().value, grid: readGrid() };
    tap(await settleOn('Milk 1 on the list'));
    await settleOn('Milk 2 on the list');
    passTime(JUST_UNDER_1_S);
    const afterIt = { grid: readGrid(), isTitleFocused: isTitleFocused() };
    passTime(THE_LAST_MS);

    expect({ beforeTheSecondTap, afterIt, aSecondAfterIt: readGrid() }).toEqual(
      {
        beforeTheSecondTap: {
          name: '',
          grid: [{ ...DAIRY, staples: ['Milk 1 on the list'] }],
        },
        afterIt: {
          grid: [{ ...DAIRY, staples: ['Milk 2 on the list'] }],
          isTitleFocused: true,
        },
        aSecondAfterIt: [
          PRODUCE,
          BAKERY,
          { ...DAIRY, staples: ['Butter', 'Milk 2 on the list'] },
        ],
      },
    );
  });

  it('narrows the grid at once by what is typed within that second', async () => {
    const app = await createAppWithStaples(STAPLES);
    await openTheGridOnFakeTimers(app);
    await searchAndTapMilk();

    typeName('bre');

    expect(readGrid()).toEqual([BAKERY]);
  });

  it('is left as it is by a tap when it holds spaces alone, which find every staple, and so is the focus', async () => {
    const app = await createAppWithStaples(STAPLES);
    await openTheGrid(app, 'Milk');
    typeName('  ');
    const milk = await findStaple('Milk');

    tap(milk);

    await findStaple('Milk 1 on the list');
    expect({
      typed: nameField().value,
      isFocused: document.activeElement === milk,
    }).toEqual({ typed: '  ', isFocused: true });
  });

  it('says that no staple has it, and that Add puts it on the list, once nothing is found', async () => {
    const app = await createAppWithStaples(STAPLES);
    await openTheGrid(app, 'Milk');

    typeName('Kale ');

    const nothing = screen.getByText(
      'No staple has “Kale” in its name. Add puts it on the list.',
    );
    expect({
      isInTheRegion: getStaples().contains(nothing),
      grid: readGrid(),
    }).toEqual({ isInTheRegion: true, grid: [] });
  });
});

describe('Edit staples', () => {
  it("lists every staple by category and name in the grid's place, a hidden one too, each with its buttons, until Done", async () => {
    const app = await createAppWithStaples(STAPLES);
    await openTheGrid(app, 'Milk');
    const button = screen.getByRole('button', { name: EDIT_STAPLES });

    tap(button);

    const whileEditing = {
      isExplained: getStaples().contains(screen.getByText(HOW_TO_EDIT)),
      rows: readRows(),
      button: button.textContent,
    };
    tap(button);
    expect({
      whileEditing,
      afterDone: {
        explained: screen.queryByText(HOW_TO_EDIT),
        grid: readGrid(),
        button: button.textContent,
        isFocused: document.activeElement === button,
      },
    }).toEqual({
      whileEditing: {
        isExplained: true,
        rows: [PRODUCE_ROWS, BAKERY_ROWS, DAIRY_ROWS],
        button: DONE,
      },
      afterDone: {
        explained: null,
        grid: [PRODUCE, BAKERY, DAIRY],
        button: EDIT_STAPLES,
        isFocused: true,
      },
    });
  });

  it("gives a staple whose placement this version doesn't know a ranked one's buttons", async () => {
    const app = await createAppWithStaples([
      staple(9, 'Figs', 'produce', 2, 'seasonal'),
    ]);
    await openTheGrid(app, 'Figs');

    tap(screen.getByRole('button', { name: EDIT_STAPLES }));

    expect(readRows()).toEqual([
      { category: 'Produce', rows: ['Figs | Pin Figs, Hide Figs'] },
    ]);
  });

  // Each on the staple whose place in the ranking it changes: a list in the
  // ranking's order would move the row.
  it.each([
    {
      button: 'Pin Milk',
      becomes: 'Unpin Milk',
      intent: { ...changeTo(MILK.id), intent: 'PinStaple' },
      rows: [BUTTER_ROW, 'Milk Pinned | Unpin Milk, Hide Milk', OAT_MILK_ROW],
    },
    {
      button: 'Unpin Butter',
      becomes: 'Pin Butter',
      intent: { ...changeTo(BUTTER.id), intent: 'RankStaple' },
      rows: ['Butter | Pin Butter, Hide Butter', MILK_ROW, OAT_MILK_ROW],
    },
    {
      button: 'Hide Butter',
      becomes: 'Show Butter',
      intent: { ...changeTo(BUTTER.id), intent: 'HideStaple' },
      rows: ['Butter Hidden | Show Butter', MILK_ROW, OAT_MILK_ROW],
    },
    {
      button: 'Show Oat milk',
      becomes: 'Hide Oat milk',
      intent: { ...changeTo(OAT_MILK.id), intent: 'RankStaple' },
      rows: [BUTTER_ROW, MILK_ROW, 'Oat milk | Pin Oat milk, Hide Oat milk'],
    },
  ])(
    '$button leaves the row in its place, queues one change and becomes $becomes, with the focus still on it',
    async ({ button: name, becomes, intent, rows }) => {
      const app = await createAppWithStaples(STAPLES);
      await openTheRows(app);
      const button = screen.getByRole('button', { name });

      tap(button);

      const changed = await screen.findByRole('button', { name: becomes });
      expect({
        rows: readRows(),
        isTheSameButton: changed === button,
        isFocused: document.activeElement === button,
        outbox: await app.db.outbox.toArray(),
      }).toEqual({
        rows: [PRODUCE_ROWS, BAKERY_ROWS, { category: 'Dairy', rows }],
        isTheSameButton: true,
        isFocused: true,
        outbox: [{ seq: 1, intent }],
      });
    },
  );

  it("shows only the staples that have what's typed in their name, a hidden one too", async () => {
    const app = await createAppWithStaples(STAPLES);
    await openTheRows(app);

    typeName('MIL');

    expect(readRows()).toEqual([
      { category: 'Dairy', rows: [MILK_ROW, OAT_MILK_ROW] },
    ]);
  });

  it('lists every staple at once, even within the second for which the grid keeps what a search found', async () => {
    const app = await createAppWithStaples(STAPLES);
    await openTheGridOnFakeTimers(app);
    await searchAndTapMilk();

    fireEvent.click(screen.getByRole('button', { name: EDIT_STAPLES }));

    expect(readRows()).toEqual([PRODUCE_ROWS, BAKERY_ROWS, DAIRY_ROWS]);
  });

  it('says that no staple has it once nothing is found', async () => {
    const app = await createAppWithStaples(STAPLES);
    await openTheRows(app);

    typeName('Kale');

    expect({
      nothing: screen.queryByText(
        'No staple has “Kale” in its name. Add puts it on the list.',
      ),
      rows: readRows(),
    }).toEqual({ nothing: expect.any(HTMLElement) as unknown, rows: [] });
  });

  it("says in the view's alert that a pin couldn't be saved, and leaves the row as it was", async () => {
    const app = await createAppWithStaples(STAPLES);
    await openTheRows(app);
    fillTheDisk(app);

    tap(screen.getByRole('button', { name: 'Pin Milk' }));

    const problem = await screen.findByText(NOT_SAVED);
    expect({
      role: problem.getAttribute('role'),
      rows: readRows(),
    }).toEqual({
      role: 'alert',
      rows: [PRODUCE_ROWS, BAKERY_ROWS, DAIRY_ROWS],
    });
  });

  it('shows a staple that another device hides as Hidden, with Show alone', async () => {
    const app = await createAppWithStaples(STAPLES);
    await openTheRows(app);
    app.server.pushAs(SAM, [
      {
        intent: 'HideStaple',
        mutationId: '01a222d7-0b5e-7f29-8c14-6a3d9e7b5f20',
        itemId: BREAD.id,
        occurredAt: '2026-11-28T15:57:20.334Z',
        device: 'sam-phone',
      },
    ]);

    await app.syncOnce();

    await screen.findByRole('button', { name: 'Show Bread' });
    expect(readRows()).toEqual([
      PRODUCE_ROWS,
      { category: 'Bakery', rows: ['Bread Hidden | Show Bread'] },
      DAIRY_ROWS,
    ]);
  });
});
