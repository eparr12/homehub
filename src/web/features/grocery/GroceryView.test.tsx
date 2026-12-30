import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GroceryIntent } from '../../../shared/grocery/intents.ts';
import type { GroceryActions } from '../../data/grocery-actions.ts';
import { type GroceryDb, readMeta } from '../../data/grocery-db.ts';
import type { LocalItem } from '../../data/local-item.ts';
import {
  createTestAppData,
  type TestAppData,
} from '../../data/test-app-data.ts';
import {
  fakeTimersForDexie,
  TEST_DEVICE_NAME,
  testId,
} from '../../data/test-support.ts';
import { useDevice } from '../../data/use-device.ts';
import { useGroceryItems } from '../../data/use-grocery-items.ts';
import { useRejectedChanges } from '../../data/use-rejected-changes.ts';
import { GroceryView } from './GroceryView.tsx';
import type { GroceryLayout } from './layout.ts';
import {
  ADD_APPLES,
  ADD_BAGELS,
  ADD_GROCERIES,
  ADD_SPINACH,
  ADD_YOGURT,
  createSyncedTestApp,
  holdTable,
  renderInApp,
  SAM,
  settleUntil,
  WALL_DEVICE,
} from './test-support.tsx';

// createTestClock's start, when createSyncedTestApp's sync settles and when
// a tap that doesn't move the clock is made.
const CLOCK_START = '2026-11-28T16:10:00.000Z';
const TWO_MINUTES_MS = 120_000;
const TWO_MINUTES_LATER = '2026-11-28T16:12:00.000Z';
const THREE_MINUTES_MS = 180_000;
// The line reads the clock every 60 s: a millisecond short of that, and the
// millisecond that completes it, as literals (sync.md, A wait is measured on
// the fake clock against a literal).
const JUST_BEFORE_THE_REFRESH_MS = 59_999;
const THE_LAST_MS = 1;
// A tapped row stays in its place for a second after the last tap on any, and
// for half a second another tap on it is the same one: a millisecond short of
// each, as literals too. The whole view takes no tap for as long as that half
// second, once what stands above the list has changed.
const JUST_BEFORE_THE_ROWS_MOVE_MS = 999;
const JUST_BEFORE_ANOTHER_TAP_MS = 499;
// How long a test on the real clock waits for a tapped row to move: longer than
// that second, which is all that findBy waits by itself.
const ROWS_MOVE_LIMIT_MS = 3_000;

const LOADING = 'Loading the list…';
const NAME_FORM = 'Name this device';
// The phone's button above the list, and the form it opens, which the wall
// shows above the list.
const ADD_AN_ITEM = 'Add an item';
const BACK_TO_THE_LIST = 'Back to the list';
// The wall's staples, under the form and beside the list.
const STAPLES = 'Staples';
const LIST_ONCE_SYNCED =
  'The list appears, and can be changed, once this device has synced.';
const EMPTY = 'The list is empty.';
const NOTHING_LEFT = 'Nothing left to buy.';
const NOT_SAVED = "That change couldn't be saved on this device. Try again.";
const CHANGE_FAILED = 'grocery change failed';
const NO_LONGER_ON_THE_LIST = 'That item is no longer on the list.';
const NAME_MISSING = 'Give the item a name.';
// Every category's label, in GROCERY_CATEGORIES' order.
const CATEGORY_LABELS = [
  'Produce',
  'Bakery',
  'Deli',
  'Meat',
  'Dairy',
  'Frozen',
  'Pantry',
  'Snacks',
  'Beverages',
  'Household',
  'Personal care',
  'Other',
];
// The edit sheet's buttons.
const SAVE = 'Save';
const CANCEL = 'Cancel';
const REMOVE = 'Remove from the list';

// What Hono's requestId middleware makes: a UUIDv4.
const REQUEST_ID = '3f1c8a2e-6b4d-4e9a-8c7f-0d2b5a9e1c63';
// A 400 with the request's ID, as our server answers one, and a 401 with
// none, as a page from something in front of the server would carry none.
const REFUSED_WITH_AN_ID = {
  kind: 'refused',
  status: 400,
  requestId: REQUEST_ID,
} as const;
const NOT_ALLOWED_WITHOUT_AN_ID = {
  kind: 'refused',
  status: 401,
  requestId: undefined,
} as const;
const STOPPED_BY_A_400 =
  'Sync has stopped: the server refused a request (400).';
const STOPPED_BY_A_401 =
  "Sync has stopped: this device's Tailscale login isn't allowed to use HomeHub.";
// A 200 that this version can't read, which only a newer server sends.
const UNREADABLE = { kind: 'unreadable' } as const;
const STOPPED_BY_AN_UNREADABLE_ANSWER =
  "Sync has stopped: the server sent an answer this version can't read. Reload the app to get the new version.";
const TRY_AGAIN = 'Try again';
const DISMISS = 'Dismiss';
const REFUSED_CHANGES = "Changes that didn't go through";

// What makes an element a live region, which a screen reader reads out again
// each time what it holds changes.
const LIVE_REGION =
  '[aria-live], [role="alert"], [role="log"], [role="marquee"], [role="status"], [role="timer"], output';

// Each row's name, which a tap finds it by: the item's name, then × and the
// quantity when it's above 1, then the notes.
const SPINACH_ROW = 'Spinach Baby leaves';
const YOGURT_ROW = 'Yogurt × 2 Plain, the big tub';
const APPLES_ROW = 'Apples × 6';
const BAGELS_ROW = 'Bagels';

// The sections of a list that needs the four items, as readList reads them.
const PRODUCE = {
  heading: 'Produce',
  rows: [`[ ] ${SPINACH_ROW}`, `[ ] ${APPLES_ROW}`],
};
const BAKERY = { heading: 'Bakery', rows: [`[ ] ${BAGELS_ROW}`] };
const DAIRY = { heading: 'Dairy', rows: [`[ ] ${YOGURT_ROW}`] };

// A newer server's row, in a category this version doesn't know.
const WIPES_FROM_A_NEWER_SERVER: LocalItem = {
  id: '01a222b4-2c8e-7d35-b6f1-9e0a3d5c7b42',
  name: 'Wipes',
  category: 'baby',
  quantity: 3,
  notes: 'Unscented',
  status: 'needed',
  addedBy: SAM,
  device: WALL_DEVICE,
  addedAt: '2026-11-28T15:04:12.733Z',
  updatedAt: '2026-11-28T15:04:12.733Z',
  purchasedAt: null,
  isDeleted: false,
};
// The same row with a value this version's schemas refuse, which a newer
// server could send, so that Save has to leave that value alone to save the
// other. 45 runs of 11 characters and 6 more make 501, one over the limit.
const WIPES_BY_THE_150: LocalItem = {
  ...WIPES_FROM_A_NEWER_SERVER,
  quantity: 150,
};
const WIPES_WITH_501_CHARACTERS_OF_NOTES: LocalItem = {
  ...WIPES_FROM_A_NEWER_SERVER,
  notes: `${'Unscented. '.repeat(45)}Gentle`,
};
// Wipes, then 6 runs of 11 characters and 10 more, make 81, one over the
// limit.
const WIPES_WITH_81_CHARACTERS_OF_NAME: LocalItem = {
  ...WIPES_FROM_A_NEWER_SERVER,
  name: `Wipes${', unscented'.repeat(6)}, big pack`,
};

// sam's removals on the wall.
const REMOVE_YOGURT = removeOnTheWall(
  ADD_YOGURT.itemId,
  '01a222d1-5c3e-7a90-9f12-3b6d8e0a4c71',
  '2026-11-28T15:52:36.417Z',
);
const REMOVE_BAGELS = removeOnTheWall(
  ADD_BAGELS.itemId,
  '01a222d2-8e4f-7b13-a6c9-1d5f7b3e9a02',
  '2026-11-28T15:53:08.982Z',
);
// sam's changes to Yogurt on the wall, while its sheet is open here.
const SET_YOGURT_TO_5: GroceryIntent = {
  intent: 'SetQuantity',
  mutationId: '01a222d3-2b7f-7c45-8d19-6e0a4f2c8b37',
  itemId: ADD_YOGURT.itemId,
  quantity: 5,
  occurredAt: '2026-11-28T15:54:41.205Z',
  device: WALL_DEVICE,
};
const SET_YOGURT_NOTES: GroceryIntent = {
  intent: 'EditNotes',
  mutationId: '01a222d4-6c1a-7e83-9b52-0f7d3a8c1e64',
  itemId: ADD_YOGURT.itemId,
  notes: 'Greek, the small tub',
  occurredAt: '2026-11-28T15:55:17.693Z',
  device: WALL_DEVICE,
};
const RENAME_YOGURT: GroceryIntent = {
  intent: 'RenameItem',
  mutationId: '01a222d5-9a3e-7c61-8b24-5e0f7d1a3c96',
  itemId: ADD_YOGURT.itemId,
  name: 'Greek yogurt',
  occurredAt: '2026-11-28T15:56:02.381Z',
  device: WALL_DEVICE,
};
const MOVE_YOGURT: GroceryIntent = {
  intent: 'SetCategory',
  mutationId: '01a222d6-3f8b-7d02-a9e5-2c6b4f8d0e13',
  itemId: ADD_YOGURT.itemId,
  category: 'frozen',
  occurredAt: '2026-11-28T15:56:40.127Z',
  device: WALL_DEVICE,
};

// The sentences for three changes this device made, in that order, which the
// server refused. No other order puts them so: not their sentences', their
// reasons', their items' IDs', nor the reverse of any.
const YOGURT_REFUSED =
  "Changing the quantity of Yogurt to 3 didn't go through: the server refused it (item-on-hold).";
const BAGELS_REFUSED =
  "Checking off Bagels didn't go through: it had been removed on another device.";
const APPLES_REFUSED =
  "Changing the notes of Apples didn't go through: the server has no such item.";

// sam's check-offs on the wall. The latest first puts Apples, Spinach,
// Bagels, Yogurt, which is neither the order of the items' IDs, names,
// categories or check-offs, nor the reverse of one.
const CHECK_OFF_YOGURT = checkOff(
  ADD_YOGURT.itemId,
  '01a222c1-4b7a-7e92-8d05-2f6c9a1e3b58',
  '2026-11-28T15:40:03.118Z',
);
const CHECK_OFF_BAGELS = checkOff(
  ADD_BAGELS.itemId,
  '01a222c2-9e3d-7a41-a7c8-6d0b2f5e9c13',
  '2026-11-28T15:41:27.904Z',
);
const CHECK_OFF_SPINACH = checkOff(
  ADD_SPINACH.itemId,
  '01a222c3-1f6b-7c08-9b2e-4a7d0c3f6e91',
  '2026-11-28T15:44:50.256Z',
);
const CHECK_OFF_APPLES = checkOff(
  ADD_APPLES.itemId,
  '01a222c4-7c2e-7f53-8e6a-0d9c4b1a7f24',
  '2026-11-28T15:47:09.631Z',
);

/** sam's check-off of the item on the wall. */
function checkOff(
  itemId: string,
  mutationId: string,
  occurredAt: string,
): GroceryIntent {
  return {
    intent: 'MarkPurchased',
    mutationId,
    itemId,
    occurredAt,
    device: WALL_DEVICE,
  };
}

/** sam's removal of the item on the wall. */
function removeOnTheWall(
  itemId: string,
  mutationId: string,
  occurredAt: string,
): GroceryIntent {
  return {
    intent: 'DeleteItem',
    mutationId,
    itemId,
    occurredAt,
    device: WALL_DEVICE,
  };
}

/** A new name, category, quantity or notes, as the edit sheet's Save sends them. */
type SavedChange =
  | {
      readonly intent: 'RenameItem';
      readonly itemId: string;
      readonly name: string;
    }
  | {
      readonly intent: 'SetCategory';
      readonly itemId: string;
      readonly category: string;
    }
  | {
      readonly intent: 'SetQuantity';
      readonly itemId: string;
      readonly quantity: number;
    }
  | {
      readonly intent: 'EditNotes';
      readonly itemId: string;
      readonly notes: string;
    };

/**
 * The outbox entry of the change this device queues nth: its seq, its nth ID,
 * the clock's start and its name.
 */
function queued(seq: number, change: SavedChange) {
  return {
    seq,
    intent: {
      ...change,
      mutationId: testId(seq),
      occurredAt: CLOCK_START,
      device: TEST_DEVICE_NAME,
    },
  };
}

/**
 * Spies on the four actions that the edit sheet's Save runs, each still doing
 * its work, and answers a reader of every call made to them since.
 */
function spyOnTheSheetsActions(actions: GroceryActions): () => unknown[] {
  const spies = [
    vi.spyOn(actions, 'renameItem'),
    vi.spyOn(actions, 'setCategory'),
    vi.spyOn(actions, 'setQuantity'),
    vi.spyOn(actions, 'editNotes'),
  ];
  return () => spies.flatMap((spy): unknown[] => spy.mock.calls);
}

/** The change this device queues first: its first ID, the clock's start and its name. */
function firstChange(
  intent: 'MarkPurchased' | 'NeedAgain' | 'DeleteItem',
  itemId: string,
) {
  return {
    intent,
    mutationId: testId(1),
    itemId,
    occurredAt: CLOCK_START,
    device: TEST_DEVICE_NAME,
  };
}

/**
 * The changes that wait to go out, the first one first, each as its intent and
 * its item's ID. Read as a change is written, in a transaction that starts only
 * once those of the taps before it are done: a plain read would overtake them.
 */
async function readQueue({ db }: TestAppData): Promise<string[]> {
  const entries = await db.transaction('rw', db.outbox, () =>
    db.outbox.orderBy('seq').toArray(),
  );
  return entries.map(({ intent }) => `${intent.intent} ${intent.itemId}`);
}

/** A section as the test reads it: its heading, and each row as readRow writes it. */
interface ShownSection {
  readonly heading: string;
  readonly rows: readonly string[];
}

/**
 * The element that holds the list's sections and anything beside them, found
 * by the first of them, which on the wall comes after the staples.
 */
function getList(): HTMLElement {
  const staples = screen.queryByRole('region', { name: STAPLES });
  const firstSection = screen
    .getAllByRole('region')
    .find((region) => region !== staples);
  const list = firstSection?.parentElement ?? null;
  if (list === null) throw new Error('The list has no section');
  return list;
}

/**
 * The list as shown, in order: each section as readSection reads it, and the
 * text of anything beside them, so that a stray sentence shows too.
 */
function readList(): (ShownSection | string)[] {
  return Array.from(getList().children, (child) =>
    child instanceof HTMLElement && child.tagName === 'SECTION'
      ? readSection(child)
      : child.textContent,
  );
}

/** Whether the first node comes before the second in the page. */
function comesBefore(first: Node, second: Node): boolean {
  return (
    (first.compareDocumentPosition(second) &
      Node.DOCUMENT_POSITION_FOLLOWING) !==
    0
  );
}

function readSection(section: HTMLElement): ShownSection {
  return {
    heading: within(section).getByRole('heading').textContent,
    rows: within(section).getAllByRole('listitem').map(readRow),
  };
}

/**
 * A row as [x] or [ ] for its checkbox, then its label's text with what's
 * struck through between tildes, such as "[x] ~Yogurt~ × 2 Plain, the big
 * tub". The label's, because the row holds its Edit beside it.
 */
function readRow(row: HTMLElement): string {
  const box = within(row).getByRole<HTMLInputElement>('checkbox');
  const label = box.closest('label');
  if (label === null) throw new Error('The row has no label');
  const struck = label.querySelector('s')?.textContent;
  const text =
    struck === undefined
      ? label.textContent
      : label.textContent.replace(struck, `~${struck}~`);
  return `${box.checked ? '[x]' : '[ ]'} ${text}`;
}

/** Taps a row on its label, which fills the row, as a finger anywhere on it would. */
function tapRow(name: string): void {
  const row = screen.getByRole('checkbox', { name }).closest('label');
  if (row === null) throw new Error(`The row ${name} has no label`);
  fireEvent.click(row);
}

/** Whether the row shows its item as checked off, wherever the row is. */
function isChecked(name: string): boolean {
  return screen.getByRole<HTMLInputElement>('checkbox', { name }).checked;
}

/** Whether the element is in a view that takes no tap for now (index.css). */
function settles(element: HTMLElement): boolean {
  return element.closest('.animate-settle') !== null;
}

/** Whether the whole view takes no tap for now. */
function isViewOff(): boolean {
  return getViewAlert().closest('.pointer-events-none') !== null;
}

/** Waits for a section that shows only once a row that was tapped has moved. */
async function findSectionOnceRowsMove(name: string): Promise<void> {
  await screen.findByRole('region', { name }, { timeout: ROWS_MOVE_LIMIT_MS });
}

/** Waits on the fake clock until the button with that name shows. */
async function settleUntilButton(name: string): Promise<void> {
  await settleUntil(() => screen.queryByRole('button', { name }) !== null);
}

/** Waits on the fake clock until that many refused changes show, each with its Dismiss. */
async function settleUntilRefused(count: number): Promise<void> {
  await settleUntil(
    () => screen.queryAllByRole('button', { name: DISMISS }).length === count,
  );
}

/** Moves the fake clock on, and has React draw what that changed. */
function passTime(ms: number): void {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

/**
 * Opens the list of the four groceries on a fake clock. The app has synced
 * before the timers are faked, so that nothing syncs as the clock moves on.
 */
async function openOnAFakeClock(layout: GroceryLayout): Promise<TestAppData> {
  const app = await createSyncedTestApp(ADD_GROCERIES);
  fakeTimersForDexie();
  renderInApp(<GroceryView layout={layout} />, app);
  await settleUntil(
    () => screen.queryByRole('region', { name: 'Dairy' }) !== null,
  );
  return app;
}

/** Changes what stands above the list, and answers once that has been drawn. */
type Step = (app: TestAppData) => Promise<void> | void;

/** Has the server refuse a pull, which stops the sync. */
async function stopTheSync({ server, syncOnce }: TestAppData): Promise<void> {
  server.answerNext('pull', REFUSED_WITH_AN_ID);
  await syncOnce();
  await settleUntilButton(TRY_AGAIN);
}

/**
 * Has the server refuse two changes made here. Two, because a rule that asks
 * only whether there are any would pass with one.
 */
async function haveTwoChangesRefused({
  actions,
  server,
  syncOnce,
}: TestAppData): Promise<void> {
  await actions.setQuantity(ADD_YOGURT.itemId, 3);
  await actions.editNotes(ADD_APPLES.itemId, 'Honeycrisp');
  server.refuse(testId(1), 'item-on-hold');
  server.refuse(testId(2), 'item-on-hold');
  await syncOnce();
  await settleUntilRefused(2);
}

/**
 * Taps the row of an item that another tab of the app has just removed, before
 * this one's list has redrawn without it, which the alert then says.
 */
async function bringTheAlert({ actions }: TestAppData): Promise<void> {
  await actions.deleteItem(ADD_YOGURT.itemId);
  tapRow(YOGURT_ROW);
  await settleUntil(() => getViewAlert().textContent !== '');
}

/**
 * The view's alert for a tap: the second of the alerts outside any form or
 * section, such as the edit sheet, which hold the alerts of their fields,
 * since the sync's, which says why the sync has stopped, is above everything
 * else.
 */
function getViewAlert(): HTMLElement {
  const [, viewAlert] = screen
    .getAllByRole('alert')
    .filter((alert) => alert.closest('form, section') === null);
  if (viewAlert === undefined) throw new Error('The view has no alert');
  return viewAlert;
}

/** The sync's alert, found by the Try again that it holds while the sync has stopped. */
async function findTheStop(): Promise<HTMLElement> {
  const tryAgain = await screen.findByRole('button', { name: TRY_AGAIN });
  const stop = tryAgain.closest<HTMLElement>('[role="alert"]');
  if (stop === null) throw new Error('Try again is in no alert');
  return stop;
}

/** Taps the row's Edit, once the list shows, and answers the sheet it opens. */
async function openTheEditSheet(itemName: string): Promise<HTMLElement> {
  fireEvent.click(
    await screen.findByRole('button', { name: `Edit ${itemName}` }),
  );
  return screen.getByRole('region', { name: `Edit ${itemName}` });
}

function nameOf(sheet: HTMLElement): HTMLInputElement {
  return within(sheet).getByRole<HTMLInputElement>('textbox', {
    name: 'Name',
  });
}

function typeName(sheet: HTMLElement, name: string): void {
  fireEvent.change(nameOf(sheet), { target: { value: name } });
}

function categoryOf(sheet: HTMLElement): HTMLSelectElement {
  return within(sheet).getByRole<HTMLSelectElement>('combobox', {
    name: 'Category',
  });
}

/** Picks a category by its label, as a finger picks it from the list. */
function chooseCategory(sheet: HTMLElement, label: string): void {
  const field = categoryOf(sheet);
  within(field).getByRole<HTMLOptionElement>('option', {
    name: label,
  }).selected = true;
  fireEvent.change(field);
}

function notesOf(sheet: HTMLElement): HTMLTextAreaElement {
  return within(sheet).getByRole<HTMLTextAreaElement>('textbox', {
    name: 'Notes',
  });
}

function typeNotes(sheet: HTMLElement, notes: string): void {
  fireEvent.change(notesOf(sheet), { target: { value: notes } });
}

function stepUp(sheet: HTMLElement): void {
  fireEvent.click(within(sheet).getByRole('button', { name: 'One more' }));
}

/** Taps one of the sheet's buttons by its name. */
function tapOnTheSheet(sheet: HTMLElement, name: string): void {
  fireEvent.click(within(sheet).getByRole('button', { name }));
}

/**
 * Taps Remove from the list on the item's sheet and waits for the sheet to
 * close, which it does by itself, as the list loses the item, while the
 * removal's answer is held back.
 */
async function removeFromItsSheet(itemName: string): Promise<void> {
  tapOnTheSheet(await openTheEditSheet(itemName), REMOVE);
  await waitFor(() => {
    expect(
      screen.queryByRole('region', { name: `Edit ${itemName}` }),
    ).toBeNull();
  });
}

/** What the edit sheet shows: its heading, then each field, the category by its label. */
function readSheet(sheet: HTMLElement) {
  const quantity = within(sheet).getByRole('group', { name: 'Quantity' });
  return {
    heading: within(sheet).getByRole('heading').textContent,
    name: nameOf(sheet).value,
    category: categoryOf(sheet).selectedOptions[0]?.textContent,
    quantity: quantity.querySelector('[aria-live]')?.textContent,
    notes: notesOf(sheet).value,
  };
}

/**
 * Each refused change's sentence, in the section's order. It fails unless the
 * row's Dismiss is described by its sentence, as a screen reader tells it.
 */
function readRefused(section: HTMLElement): string[] {
  return within(section)
    .getAllByRole('listitem')
    .map((row) => {
      const sentence = within(row).getByText(/didn't go through/).textContent;
      within(row).getByRole('button', {
        name: DISMISS,
        description: sentence,
      });
      return sentence;
    });
}

/** Taps the phone's "Add an item", once the list shows. */
async function openTheSheet(): Promise<void> {
  fireEvent.click(await screen.findByRole('button', { name: ADD_AN_ITEM }));
}

/** The value the name form's field offers. */
function offeredName(): string {
  return screen.getByRole<HTMLInputElement>('textbox', { name: 'Device name' })
    .value;
}

/**
 * Holds back each removal's answer, once its write is in, until the function
 * it returns lets go and gives the answer a turn to reach the view: so the
 * list loses the item, and its sheet closes by itself, before the removal
 * has answered.
 */
function holdTheRemovalsAnswer(actions: GroceryActions): () => Promise<void> {
  const removeNow = actions.deleteItem;
  const answer = Promise.withResolvers<undefined>();
  vi.spyOn(actions, 'deleteItem').mockImplementation(async (itemId) => {
    const result = await removeNow(itemId);
    await answer.promise;
    return result;
  });
  return async () => {
    await act(async () => {
      answer.resolve(undefined);
      await new Promise<void>((resolve) => {
        setImmediate(resolve);
      });
    });
  };
}

interface ReadProbeProps {
  /** Called once the probe's read is in. */
  readonly onRead: () => void;
}

/**
 * Reads the device's names as the view does. Drawn after the view, it starts
 * its read after the view's, so once it's in, so is the view's.
 */
function DeviceRead({ onRead }: ReadProbeProps) {
  const isRead = useDevice() !== undefined;
  useEffect(() => {
    if (isRead) onRead();
  }, [isRead, onRead]);
  return null;
}

/** Reads the list as the view does, as DeviceRead reads the device's names. */
function ListRead({ onRead }: ReadProbeProps) {
  const isRead = useGroceryItems() !== undefined;
  useEffect(() => {
    if (isRead) onRead();
  }, [isRead, onRead]);
  return null;
}

/** Reads the refused changes as the view does, as DeviceRead reads the device's names. */
function RefusedRead({ onRead }: ReadProbeProps) {
  const isRead = useRejectedChanges() !== undefined;
  useEffect(() => {
    if (isRead) onRead();
  }, [isRead, onRead]);
  return null;
}

/** Keeps the element's text as first shown and after each change, until stop(). */
function watchText(element: HTMLElement) {
  const shown = [element.textContent];
  const observer = new MutationObserver(() => {
    shown.push(element.textContent);
  });
  observer.observe(element, {
    childList: true,
    characterData: true,
    subtree: true,
  });
  return {
    stop: () => {
      observer.disconnect();
      return shown;
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('GroceryView before the list', () => {
  // Each read in turn is held back, so that the other one is in first, as
  // either can be on a device.
  it.each([
    {
      held: 'the list',
      read: "the device's names",
      hold: (db: GroceryDb) => holdTable(db, db.items),
      Probe: DeviceRead,
    },
    {
      held: "the device's names",
      read: 'the list',
      hold: (db: GroceryDb) => holdTable(db, db.meta),
      Probe: ListRead,
    },
  ])(
    'shows only that the list is loading while it waits for $held, with $read in',
    async ({ hold, Probe }) => {
      const app = await createSyncedTestApp(ADD_GROCERIES);
      const release = hold(app.db);
      let isProbeRead = false;
      const { container } = renderInApp(
        <>
          <GroceryView layout="phone" />
          <Probe
            onRead={() => {
              isProbeRead = true;
            }}
          />
        </>,
        app,
      );
      const first = screen.getByRole('status').textContent;
      const watch = watchText(container);
      await waitFor(() => {
        expect(isProbeRead).toBe(true);
      });

      await release();

      await screen.findByRole('region', { name: 'Dairy' });
      expect({
        first,
        beforeTheList: watch
          .stop()
          .filter((text) => !text.includes(YOGURT_ROW)),
      }).toEqual({ first: LOADING, beforeTheList: [LOADING] });
    },
  );

  it.each([
    { layout: 'phone', name: 'phone', level: 2 },
    { layout: 'wall', name: 'wall', level: 3 },
  ] as const)(
    'asks a new device for its name before its first sync, offering $name on the $layout',
    async ({ layout, name, level }) => {
      const app = createTestAppData();
      renderInApp(<GroceryView layout={layout} />, app);

      const form = await screen.findByRole('form', { name: NAME_FORM });

      expect({
        heading: within(form).getByRole('heading', { level }).textContent,
        offered: offeredName(),
        note: screen.queryByText(LIST_ONCE_SYNCED),
        list: screen.queryByText(EMPTY),
      }).toEqual({ heading: NAME_FORM, offered: name, note: null, list: null });
    },
  );

  it.each([
    { layout: 'phone', name: 'alex-phone' },
    { layout: 'wall', name: 'wall' },
  ] as const)(
    'asks a device that has synced and has no name for one, offering $name on the $layout, with no list',
    async ({ layout, name }) => {
      const app = createTestAppData();
      app.server.pushAs(SAM, ADD_GROCERIES);
      await app.syncOnce();
      renderInApp(<GroceryView layout={layout} />, app);

      await screen.findByRole('form', { name: NAME_FORM });

      expect({
        offered: offeredName(),
        sections: screen.queryAllByRole('region'),
        rows: screen.queryAllByRole('checkbox'),
      }).toEqual({ offered: name, sections: [], rows: [] });
    },
  );

  it('shows the list once the name is saved', async () => {
    const app = createTestAppData();
    app.server.pushAs(SAM, ADD_GROCERIES);
    await app.syncOnce();
    renderInApp(<GroceryView layout="phone" />, app);
    await screen.findByRole('form', { name: NAME_FORM });

    fireEvent.click(screen.getByRole('button', { name: 'Save the name' }));

    await screen.findByRole('region', { name: 'Dairy' });
    expect({
      deviceName: await readMeta(app.db, 'deviceName'),
      form: screen.queryByRole('form'),
      list: readList(),
    }).toEqual({
      deviceName: 'alex-phone',
      form: null,
      list: [PRODUCE, BAKERY, DAIRY],
    });
  });

  it('says that a named device which has never synced shows the list once it has', async () => {
    const app = createTestAppData();
    await app.actions.setDeviceName(TEST_DEVICE_NAME);
    const { container } = renderInApp(<GroceryView layout="phone" />, app);

    await waitFor(() => {
      expect(container.textContent).toBe(`Not synced yet.${LIST_ONCE_SYNCED}`);
    });
  });
});

describe('GroceryView with the list', () => {
  it('says the list is empty, under when it synced', async () => {
    const app = await createSyncedTestApp([]);
    const { container } = renderInApp(<GroceryView layout="phone" />, app);

    await waitFor(() => {
      expect(container.textContent).toBe(
        `Synced just now.${ADD_AN_ITEM}${EMPTY}`,
      );
    });
  });

  it('says how long ago it synced, reading the clock again a minute after it last did and not a millisecond before', async () => {
    // Synced before the timers are faked, so that the heartbeat its sync
    // started stays on the real clock and can't sync again as this test moves
    // the fake one on.
    const app = await createSyncedTestApp([]);
    fakeTimersForDexie();
    const { container } = renderInApp(<GroceryView layout="phone" />, app);
    await settleUntil(() => screen.queryByText('Synced just now.') !== null);
    app.clock.advance(THREE_MINUTES_MS);

    act(() => {
      vi.advanceTimersByTime(JUST_BEFORE_THE_REFRESH_MS);
    });
    const before = container.textContent;
    act(() => {
      vi.advanceTimersByTime(THE_LAST_MS);
    });

    expect({ before, after: container.textContent }).toEqual({
      before: `Synced just now.${ADD_AN_ITEM}${EMPTY}`,
      after: `Synced 3 min ago.${ADD_AN_ITEM}${EMPTY}`,
    });
  });

  it('keeps the line out of live regions, which would read it out again each time its age moved on', async () => {
    const app = await createSyncedTestApp([]);
    renderInApp(<GroceryView layout="phone" />, app);

    const line = await screen.findByText('Synced just now.');

    expect(line.closest(LIVE_REGION)).toBeNull();
  });

  it("lists the needed items by category, in the categories' order, with a quantity above 1 and the notes", async () => {
    const app = await createSyncedTestApp(ADD_GROCERIES);
    renderInApp(<GroceryView layout="phone" />, app);

    await screen.findByRole('region', { name: 'Dairy' });

    expect(readList()).toEqual([PRODUCE, BAKERY, DAIRY]);
  });

  it("lists an item in a category this version doesn't know under Other", async () => {
    const app = await createSyncedTestApp(ADD_GROCERIES);
    app.server.putRow(WIPES_FROM_A_NEWER_SERVER);
    await app.syncOnce();
    renderInApp(<GroceryView layout="phone" />, app);

    await screen.findByRole('region', { name: 'Other' });

    expect(readList()).toEqual([
      PRODUCE,
      BAKERY,
      DAIRY,
      { heading: 'Other', rows: ['[ ] Wipes × 3 Unscented'] },
    ]);
  });

  it.each([
    { layout: 'phone', tag: 'H2' },
    { layout: 'wall', tag: 'H3' },
  ] as const)(
    'heads each section with an $tag on the $layout',
    async ({ layout, tag }) => {
      const app = await createSyncedTestApp([
        ...ADD_GROCERIES,
        CHECK_OFF_YOGURT,
      ]);
      renderInApp(<GroceryView layout={layout} />, app);

      await screen.findByRole('region', { name: 'Bought' });

      // The list's own, because the wall's add form has a heading of its own.
      expect(
        within(getList())
          .getAllByRole('heading')
          .map((heading) => `${heading.tagName} ${heading.textContent}`),
      ).toEqual([`${tag} Produce`, `${tag} Bakery`, `${tag} Bought`]);
    },
  );

  it('checks an item off when its row is tapped, moves it under Bought, the last section, and queues one MarkPurchased', async () => {
    const app = await createSyncedTestApp(ADD_GROCERIES);
    renderInApp(<GroceryView layout="phone" />, app);
    await screen.findByRole('region', { name: 'Dairy' });

    tapRow(YOGURT_ROW);

    await findSectionOnceRowsMove('Bought');
    expect({
      list: readList(),
      outbox: await app.db.outbox.toArray(),
    }).toEqual({
      list: [
        PRODUCE,
        BAKERY,
        { heading: 'Bought', rows: ['[x] ~Yogurt~ × 2 Plain, the big tub'] },
      ],
      outbox: [
        { seq: 1, intent: firstChange('MarkPurchased', ADD_YOGURT.itemId) },
      ],
    });
  });

  it('lists the latest checked off first under Bought, and says nothing is left to buy', async () => {
    const app = await createSyncedTestApp([
      ...ADD_GROCERIES,
      CHECK_OFF_BAGELS,
      CHECK_OFF_APPLES,
      CHECK_OFF_YOGURT,
      CHECK_OFF_SPINACH,
    ]);
    renderInApp(<GroceryView layout="phone" />, app);

    await screen.findByRole('region', { name: 'Bought' });

    expect(readList()).toEqual([
      NOTHING_LEFT,
      {
        heading: 'Bought',
        rows: [
          '[x] ~Apples~ × 6',
          '[x] ~Spinach~ Baby leaves',
          '[x] ~Bagels~',
          '[x] ~Yogurt~ × 2 Plain, the big tub',
        ],
      },
    ]);
  });

  it('puts a checked-off item back under its category when its row is tapped, and queues one NeedAgain', async () => {
    const app = await createSyncedTestApp([...ADD_GROCERIES, CHECK_OFF_YOGURT]);
    renderInApp(<GroceryView layout="phone" />, app);
    await screen.findByRole('region', { name: 'Bought' });

    tapRow(YOGURT_ROW);

    await findSectionOnceRowsMove('Dairy');
    expect({
      list: readList(),
      outbox: await app.db.outbox.toArray(),
    }).toEqual({
      list: [PRODUCE, BAKERY, DAIRY],
      outbox: [{ seq: 1, intent: firstChange('NeedAgain', ADD_YOGURT.itemId) }],
    });
  });

  it("shows another device's change once a sync brings it", async () => {
    const app = await createSyncedTestApp(ADD_GROCERIES);
    renderInApp(<GroceryView layout="phone" />, app);
    await screen.findByRole('region', { name: 'Dairy' });

    app.server.pushAs(SAM, [CHECK_OFF_YOGURT]);
    await app.syncOnce();

    await screen.findByRole('region', { name: 'Bought' });
    expect(readList()).toEqual([
      PRODUCE,
      BAKERY,
      { heading: 'Bought', rows: ['[x] ~Yogurt~ × 2 Plain, the big tub'] },
    ]);
  });
});

describe('GroceryView after a tap on a row', () => {
  it.each(['phone', 'wall'] as const)(
    'keeps the rows that were tapped in their places, checked, until a second after the last tap that counted, then moves them together, on the %s',
    async (layout) => {
      await openOnAFakeClock(layout);
      tapRow(SPINACH_ROW);
      await settleUntil(() => isChecked(SPINACH_ROW));
      passTime(JUST_BEFORE_THE_ROWS_MOVE_MS);
      tapRow(YOGURT_ROW);
      await settleUntil(() => isChecked(YOGURT_ROW));

      passTime(JUST_BEFORE_ANOTHER_TAP_MS);
      // Doesn't count, and so keeps nothing any longer.
      tapRow(YOGURT_ROW);
      passTime(JUST_BEFORE_THE_ROWS_MOVE_MS - JUST_BEFORE_ANOTHER_TAP_MS);
      const before = readList();
      passTime(THE_LAST_MS);

      expect({ before, after: readList() }).toEqual({
        before: [
          {
            heading: 'Produce',
            rows: ['[x] ~Spinach~ Baby leaves', `[ ] ${APPLES_ROW}`],
          },
          BAKERY,
          { heading: 'Dairy', rows: ['[x] ~Yogurt~ × 2 Plain, the big tub'] },
        ],
        after: [
          { heading: 'Produce', rows: [`[ ] ${APPLES_ROW}`] },
          BAKERY,
          {
            heading: 'Bought',
            rows: [
              '[x] ~Spinach~ Baby leaves',
              '[x] ~Yogurt~ × 2 Plain, the big tub',
            ],
          },
        ],
      });
    },
  );

  it('takes a second tap on a row for the same one until half a second after the first, and then takes the check-off back, with every row where it was for a second more', async () => {
    const app = await openOnAFakeClock('phone');
    tapRow(BAGELS_ROW);
    tapRow(SPINACH_ROW);
    await settleUntil(() => isChecked(SPINACH_ROW));
    passTime(JUST_BEFORE_ANOTHER_TAP_MS);
    tapRow(SPINACH_ROW);
    const afterTheSameTap = await readQueue(app);
    passTime(THE_LAST_MS);

    tapRow(SPINACH_ROW);

    await settleUntil(() => !isChecked(SPINACH_ROW));
    const queue = await readQueue(app);
    passTime(JUST_BEFORE_THE_ROWS_MOVE_MS);
    const checkedOff = [
      `MarkPurchased ${ADD_BAGELS.itemId}`,
      `MarkPurchased ${ADD_SPINACH.itemId}`,
    ];
    expect({ afterTheSameTap, queue, list: readList() }).toEqual({
      afterTheSameTap: checkedOff,
      queue: [...checkedOff, `NeedAgain ${ADD_SPINACH.itemId}`],
      list: [PRODUCE, { heading: 'Bakery', rows: ['[x] ~Bagels~'] }, DAIRY],
    });
  });

  it('counts a tap on another row at once, and still not one on the row before it, and keeps every row in its place as the last item is checked off', async () => {
    const app = await openOnAFakeClock('phone');

    tapRow(SPINACH_ROW);
    tapRow(YOGURT_ROW);
    // Before then, a second tap on Spinach would check it off again, which
    // changes nothing and so queues nothing.
    await settleUntil(() => isChecked(YOGURT_ROW));
    tapRow(SPINACH_ROW);
    tapRow(APPLES_ROW);
    tapRow(BAGELS_ROW);

    await settleUntil(() => isChecked(BAGELS_ROW));
    expect({ queue: await readQueue(app), list: readList() }).toEqual({
      queue: [
        `MarkPurchased ${ADD_SPINACH.itemId}`,
        `MarkPurchased ${ADD_YOGURT.itemId}`,
        `MarkPurchased ${ADD_APPLES.itemId}`,
        `MarkPurchased ${ADD_BAGELS.itemId}`,
      ],
      list: [
        {
          heading: 'Produce',
          rows: ['[x] ~Spinach~ Baby leaves', '[x] ~Apples~ × 6'],
        },
        { heading: 'Bakery', rows: ['[x] ~Bagels~'] },
        { heading: 'Dairy', rows: ['[x] ~Yogurt~ × 2 Plain, the big tub'] },
      ],
    });
  });

  it('keeps a row that is put back on the list under Bought, unchecked, until a second after the tap', async () => {
    await openOnAFakeClock('phone');
    tapRow(YOGURT_ROW);
    await settleUntil(() => isChecked(YOGURT_ROW));
    passTime(JUST_BEFORE_THE_ROWS_MOVE_MS + THE_LAST_MS);

    tapRow(YOGURT_ROW);

    await settleUntil(() => !isChecked(YOGURT_ROW));
    passTime(JUST_BEFORE_THE_ROWS_MOVE_MS);
    const before = readList();
    passTime(THE_LAST_MS);
    expect({ before, after: readList() }).toEqual({
      before: [
        PRODUCE,
        BAKERY,
        { heading: 'Bought', rows: [`[ ] ${YOGURT_ROW}`] },
      ],
      after: [PRODUCE, BAKERY, DAIRY],
    });
  });

  it('moves a row at once when another device checks it off, while one that was tapped here stays where it is', async () => {
    const app = await openOnAFakeClock('phone');
    tapRow(SPINACH_ROW);
    await settleUntil(() => isChecked(SPINACH_ROW));
    app.server.pushAs(SAM, [CHECK_OFF_YOGURT]);

    await app.syncOnce();

    await settleUntil(() => isChecked(YOGURT_ROW));
    expect(readList()).toEqual([
      {
        heading: 'Produce',
        rows: ['[x] ~Spinach~ Baby leaves', `[ ] ${APPLES_ROW}`],
      },
      BAKERY,
      { heading: 'Bought', rows: ['[x] ~Yogurt~ × 2 Plain, the big tub'] },
    ]);
  });
});

// What the class does shows only in a browser, in the end-to-end tests.
describe("GroceryView as a view takes another's place", () => {
  it('has the add sheet, the list and the edit sheet settle on the phone', async () => {
    const app = await createSyncedTestApp(ADD_GROCERIES);
    renderInApp(<GroceryView layout="phone" />, app);
    await openTheSheet();
    const isAddSheetSettling = settles(screen.getByRole('form'));

    fireEvent.click(screen.getByRole('button', { name: BACK_TO_THE_LIST }));

    expect({
      isAddSheetSettling,
      isListSettling: settles(getList()),
      isEditSheetSettling: settles(await openTheEditSheet('Yogurt')),
    }).toEqual({
      isAddSheetSettling: true,
      isListSettling: true,
      isEditSheetSettling: true,
    });
  });

  it('has the edit sheet settle on the wall, and after it the form, the staples and the list', async () => {
    const app = await createSyncedTestApp(ADD_GROCERIES);
    renderInApp(<GroceryView layout="wall" />, app);
    const sheet = await openTheEditSheet('Yogurt');

    tapOnTheSheet(sheet, CANCEL);

    expect({
      sheet: settles(sheet),
      form: settles(screen.getByRole('form')),
      staples: settles(screen.getByRole('region', { name: STAPLES })),
      list: settles(getList()),
    }).toEqual({ sheet: true, form: true, staples: true, list: true });
  });
});

describe('GroceryView as what stands above the list changes', () => {
  it.each<{ change: string; first?: Step; make: Step }>([
    { change: 'the sync has stopped', make: stopTheSync },
    {
      change: 'Try again has started it',
      first: stopTheSync,
      make: () => {
        fireEvent.click(screen.getByRole('button', { name: TRY_AGAIN }));
      },
    },
    {
      change: 'the server has refused two changes',
      make: haveTwoChangesRefused,
    },
    {
      change: 'one of the two is dismissed',
      first: haveTwoChangesRefused,
      make: async () => {
        const [dismiss] = screen.getAllByRole('button', { name: DISMISS });
        if (dismiss === undefined) throw new Error('There is no Dismiss');
        fireEvent.click(dismiss);
        await settleUntilRefused(1);
      },
    },
    { change: 'the alert has come', make: bringTheAlert },
    {
      // A longer sentence takes another line, which moves the list too.
      change: 'the alert says something else',
      first: bringTheAlert,
      make: async ({ db }) => {
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        // As a full disk would refuse the change's outbox entry.
        db.outbox.hook('creating', () => {
          throw new Error('The disk is full');
        });
        tapRow(SPINACH_ROW);
        await settleUntil(() => getViewAlert().textContent === NOT_SAVED);
      },
    },
    {
      change: 'the alert has left with a check-off',
      first: bringTheAlert,
      make: async () => {
        tapRow(SPINACH_ROW);
        await settleUntil(() => getViewAlert().textContent === '');
      },
    },
  ])(
    'has the whole view take no tap for half a second once $change',
    async ({ first, make }) => {
      const app = await openOnAFakeClock('phone');
      await first?.(app);
      // What came first has had its own half second.
      passTime(JUST_BEFORE_ANOTHER_TAP_MS + THE_LAST_MS);
      const before = isViewOff();

      await make(app);

      const onceDrawn = isViewOff();
      passTime(JUST_BEFORE_ANOTHER_TAP_MS);
      const justBefore = isViewOff();
      passTime(THE_LAST_MS);
      expect({ before, onceDrawn, justBefore, after: isViewOff() }).toEqual({
        before: false,
        onceDrawn: true,
        justBefore: true,
        after: false,
      });
    },
  );

  it('takes no tap for half a second from the last of two changes, when the server still refuses after Try again', async () => {
    const app = await openOnAFakeClock('phone');
    await stopTheSync(app);
    app.server.answerNext('pull', REFUSED_WITH_AN_ID);
    fireEvent.click(screen.getByRole('button', { name: TRY_AGAIN }));
    // The answer takes most of the first change's half second.
    passTime(300);

    await settleUntilButton(TRY_AGAIN);

    passTime(JUST_BEFORE_ANOTHER_TAP_MS);
    const justBefore = isViewOff();
    passTime(THE_LAST_MS);
    expect({ justBefore, after: isViewOff() }).toEqual({
      justBefore: true,
      after: false,
    });
  });

  it('takes the next tap at once after a check-off with nothing above the list to leave', async () => {
    await openOnAFakeClock('phone');

    tapRow(SPINACH_ROW);

    const rightAfter = isViewOff();
    await settleUntil(() => isChecked(SPINACH_ROW));
    expect({ rightAfter, onceChecked: isViewOff() }).toEqual({
      rightAfter: false,
      onceChecked: false,
    });
  });
});

describe('GroceryView when something goes wrong', () => {
  it('shows and changes the list offline, and the line says how many changes wait and since when', async () => {
    const app = await createSyncedTestApp(ADD_GROCERIES);
    app.clock.advance(TWO_MINUTES_MS);
    renderInApp(<GroceryView layout="phone" />, app, { isOnline: false });
    await screen.findByText('Offline, last synced 2 min ago.');

    tapRow(SPINACH_ROW);

    // The list and the line each answer to a live query of their own.
    await findSectionOnceRowsMove('Bought');
    await screen.findByText(
      'Offline, last synced 2 min ago. 1 change waiting to go out, made just now.',
    );
    expect({
      list: readList(),
      outbox: await app.db.outbox.toArray(),
    }).toEqual({
      list: [
        { heading: 'Produce', rows: [`[ ] ${APPLES_ROW}`] },
        BAKERY,
        DAIRY,
        { heading: 'Bought', rows: ['[x] ~Spinach~ Baby leaves'] },
      ],
      outbox: [
        {
          seq: 1,
          intent: {
            ...firstChange('MarkPurchased', ADD_SPINACH.itemId),
            occurredAt: TWO_MINUTES_LATER,
          },
        },
      ],
    });
  });

  it("says a change couldn't be saved on the device, logs it once, and clears that once the next change is saved", async () => {
    const app = await createSyncedTestApp(ADD_GROCERIES);
    const logError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    // Typed unknown because expect.stringContaining() returns `any`, which
    // strict linting refuses inside an object (TS-1).
    const sayingDiskFull: unknown = expect.stringContaining('The disk is full');
    renderInApp(<GroceryView layout="phone" />, app);
    await screen.findByRole('region', { name: 'Dairy' });
    // As a full disk would refuse the change's outbox entry.
    const refuse = () => {
      throw new Error('The disk is full');
    };
    app.db.outbox.hook('creating', refuse);
    tapRow(YOGURT_ROW);
    await screen.findByText(NOT_SAVED);
    app.db.outbox.hook('creating').unsubscribe(refuse);

    tapRow(SPINACH_ROW);

    await findSectionOnceRowsMove('Bought');
    await waitFor(() => {
      expect(getViewAlert().textContent).toBe('');
    });
    expect({
      logged: logError.mock.calls,
      list: readList(),
      // The alert is pinned to the top of the screen, which it reaches only
      // from above the list: under it, it would never follow a tap made
      // higher up.
      isAlertAboveTheList: comesBefore(getViewAlert(), getList()),
    }).toEqual({
      logged: [
        [CHANGE_FAILED, expect.objectContaining({ message: sayingDiskFull })],
      ],
      list: [
        { heading: 'Produce', rows: [`[ ] ${APPLES_ROW}`] },
        BAKERY,
        DAIRY,
        { heading: 'Bought', rows: ['[x] ~Spinach~ Baby leaves'] },
      ],
      isAlertAboveTheList: true,
    });
  });

  it("says the name couldn't be saved on the device, and logs it once", async () => {
    const app = createTestAppData();
    const logError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    const sayingDiskFull: unknown = expect.stringContaining('The disk is full');
    renderInApp(<GroceryView layout="phone" />, app);
    await screen.findByRole('form', { name: NAME_FORM });
    app.db.meta.hook('creating', () => {
      throw new Error('The disk is full');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Save the name' }));

    await screen.findByText(NOT_SAVED);
    expect({
      logged: logError.mock.calls,
      deviceName: await readMeta(app.db, 'deviceName'),
      offered: offeredName(),
    }).toEqual({
      logged: [
        [CHANGE_FAILED, expect.objectContaining({ message: sayingDiskFull })],
      ],
      deviceName: undefined,
      offered: 'phone',
    });
  });

  it('says why the list turned a tap down', async () => {
    const app = await createSyncedTestApp(ADD_GROCERIES);
    renderInApp(<GroceryView layout="phone" />, app);
    await screen.findByRole('region', { name: 'Dairy' });
    // Another tab of the app removes Yogurt, and the tap comes before this
    // one's list has redrawn without it.
    await app.actions.deleteItem(ADD_YOGURT.itemId);

    tapRow(YOGURT_ROW);

    await screen.findByText('That item is no longer on the list.');
    expect(await app.db.outbox.toArray()).toEqual([
      { seq: 1, intent: firstChange('DeleteItem', ADD_YOGURT.itemId) },
    ]);
  });

  it('says why a 400 stopped the sync, with "Request " and its ID, and syncs again on Try again', async () => {
    const app = await createSyncedTestApp(ADD_GROCERIES);
    app.server.answerNext('pull', REFUSED_WITH_AN_ID);
    await app.syncOnce();
    // So that the line says "just now" once Try again's sync has gone through.
    app.clock.advance(TWO_MINUTES_MS);
    renderInApp(<GroceryView layout="phone" />, app);
    const stop = await findTheStop();
    const said = stop.textContent;
    const sent = app.server.requests.length;

    fireEvent.click(within(stop).getByRole('button', { name: TRY_AGAIN }));

    // Try again clears the stop before its request leaves, so the test waits
    // for the request, then for the sync to go through.
    await waitFor(() => {
      expect(app.server.requests.length).toBeGreaterThan(sent);
    });
    await screen.findByText('Synced just now.');
    expect({
      said,
      afterTryAgain: stop.textContent,
      requests: app.server.requests.slice(sent),
    }).toEqual({
      said: `${STOPPED_BY_A_400}Request ${REQUEST_ID}${TRY_AGAIN}`,
      afterTryAgain: '',
      requests: [{ kind: 'pull', since: 1, catalogSince: 0, storesSince: 0 }],
    });
  });

  it("shows the 401 that stops a new device's first sync above the line, the alert and the name form, with no Request line without an ID", async () => {
    const app = createTestAppData();
    app.server.answerNext('me', NOT_ALLOWED_WITHOUT_AN_ID);
    await app.syncOnce();
    renderInApp(<GroceryView layout="phone" />, app);

    const stop = await findTheStop();

    const form = screen.getByRole('form', { name: NAME_FORM });
    expect({
      said: stop.textContent,
      isAboveTheLine: comesBefore(stop, screen.getByText('Not synced yet.')),
      isAboveTheAlert: comesBefore(stop, getViewAlert()),
      isAboveTheForm: comesBefore(stop, form),
    }).toEqual({
      said: `${STOPPED_BY_A_401}${TRY_AGAIN}`,
      isAboveTheLine: true,
      isAboveTheAlert: true,
      isAboveTheForm: true,
    });
  });

  it("says why an answer this version can't read stopped the sync, with Try again and no Request line", async () => {
    const app = await createSyncedTestApp(ADD_GROCERIES);
    app.server.answerNext('pull', UNREADABLE);
    await app.syncOnce();
    renderInApp(<GroceryView layout="phone" />, app);

    const stop = await findTheStop();

    expect(stop.textContent).toBe(
      `${STOPPED_BY_AN_UNREADABLE_ANSWER}${TRY_AGAIN}`,
    );
  });

  it('lists the changes the server refused in the order they were made, each naming its item, a removed one too, and Dismiss takes away that one alone', async () => {
    const app = await createSyncedTestApp(ADD_GROCERIES);
    // sam removes Bagels on the wall before this device's check-off of it
    // reaches the server.
    app.server.pushAs(SAM, [REMOVE_BAGELS]);
    await app.actions.setQuantity(ADD_YOGURT.itemId, 3);
    await app.actions.markPurchased(ADD_BAGELS.itemId);
    await app.actions.editNotes(ADD_APPLES.itemId, 'Honeycrisp');
    app.server.refuse(testId(1), 'item-on-hold');
    app.server.refuse(testId(3), 'item-not-found');
    await app.syncOnce();
    renderInApp(<GroceryView layout="phone" />, app);
    const section = await screen.findByRole('region', {
      name: REFUSED_CHANGES,
    });
    // Each sentence names its item once that row's read is in.
    await waitFor(() => {
      expect(readRefused(section)).toEqual([
        YOGURT_REFUSED,
        BAGELS_REFUSED,
        APPLES_REFUSED,
      ]);
    });
    const [, bagels] = within(section).getAllByRole('button', {
      name: DISMISS,
    });
    if (bagels === undefined) throw new Error('Bagels has no Dismiss');

    fireEvent.click(bagels);

    await waitFor(() => {
      expect(readRefused(section)).toEqual([YOGURT_REFUSED, APPLES_REFUSED]);
    });
  });

  it('shows the refused changes under the sync line, and above the alert and the list', async () => {
    const app = await createSyncedTestApp(ADD_GROCERIES);
    await app.actions.setQuantity(ADD_YOGURT.itemId, 3);
    app.server.refuse(testId(1), 'item-on-hold');
    await app.syncOnce();
    renderInApp(<GroceryView layout="phone" />, app);

    const section = await screen.findByRole('region', {
      name: REFUSED_CHANGES,
    });

    expect({
      isUnderTheLine: comesBefore(
        await screen.findByText('Synced just now.'),
        section,
      ),
      isAboveTheAlert: comesBefore(section, getViewAlert()),
      isAboveTheList: comesBefore(
        section,
        screen.getByRole('region', { name: 'Produce' }),
      ),
    }).toEqual({
      isUnderTheLine: true,
      isAboveTheAlert: true,
      isAboveTheList: true,
    });
  });

  it('shows no section of refused changes while there are none', async () => {
    const app = await createSyncedTestApp(ADD_GROCERIES);
    let isProbeRead = false;
    renderInApp(
      <>
        <GroceryView layout="phone" />
        <RefusedRead
          onRead={() => {
            isProbeRead = true;
          }}
        />
      </>,
      app,
    );
    await screen.findByRole('region', { name: 'Dairy' });

    await waitFor(() => {
      expect(isProbeRead).toBe(true);
    });

    expect(screen.queryByText(REFUSED_CHANGES)).toBeNull();
  });

  it("says in the view's alert that a dismissal couldn't be saved on the device, logs it once, and keeps the change", async () => {
    const app = await createSyncedTestApp(ADD_GROCERIES);
    await app.actions.setQuantity(ADD_YOGURT.itemId, 3);
    app.server.refuse(testId(1), 'item-on-hold');
    await app.syncOnce();
    const logError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    const sayingDiskFull: unknown = expect.stringContaining('The disk is full');
    renderInApp(<GroceryView layout="phone" />, app);
    const section = await screen.findByRole('region', {
      name: REFUSED_CHANGES,
    });
    // As a full disk would refuse the removal.
    app.db.rejected.hook('deleting', () => {
      throw new Error('The disk is full');
    });

    fireEvent.click(within(section).getByRole('button', { name: DISMISS }));

    await screen.findByText(NOT_SAVED);
    expect({
      logged: logError.mock.calls,
      alert: getViewAlert().textContent,
      kept: await app.db.rejected.count(),
    }).toEqual({
      logged: [
        [CHANGE_FAILED, expect.objectContaining({ message: sayingDiskFull })],
      ],
      alert: NOT_SAVED,
      kept: 1,
    });
  });
});

describe('GroceryView adding an item', () => {
  it.each(['phone', 'wall'] as const)(
    'gives nothing focus as the list first shows on the %s',
    async (layout) => {
      const app = await createSyncedTestApp(ADD_GROCERIES);
      renderInApp(<GroceryView layout={layout} />, app);

      await screen.findByRole('region', { name: 'Dairy' });
      // One more turn: when the render that drew the list runs long, React
      // runs its effects in a turn of their own, which can come after findBy's
      // own wait, and a form that focused its name there would pass.
      await act(async () => {
        await new Promise<void>((resolve) => {
          setImmediate(resolve);
        });
      });

      expect(document.activeElement).toBe(document.body);
    },
  );

  it("opens the form in the list's place on the phone, under the alert, with Back to the list under it", async () => {
    const app = await createSyncedTestApp(ADD_GROCERIES);
    renderInApp(<GroceryView layout="phone" />, app);

    await openTheSheet();

    const form = screen.getByRole('form', { name: ADD_AN_ITEM });
    const back = screen.getByRole('button', { name: BACK_TO_THE_LIST });
    expect({
      sections: screen.queryAllByRole('region'),
      rows: screen.queryAllByRole('checkbox'),
      opener: screen.queryByRole('button', { name: ADD_AN_ITEM }),
      isAlertAboveTheForm: comesBefore(getViewAlert(), form),
      isBackUnderTheForm: comesBefore(form, back),
    }).toEqual({
      sections: [],
      rows: [],
      opener: null,
      isAlertAboveTheForm: true,
      isBackUnderTheForm: true,
    });
  });

  it("says in the view's alert that an add couldn't be saved", async () => {
    const app = await createSyncedTestApp(ADD_GROCERIES);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    renderInApp(<GroceryView layout="phone" />, app);
    await openTheSheet();
    // As a full disk would refuse the add's outbox entry.
    app.db.outbox.hook('creating', () => {
      throw new Error('The disk is full');
    });
    fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), {
      target: { value: 'Bread' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Add' }));

    await screen.findByText(NOT_SAVED);
    expect(getViewAlert().textContent).toBe(NOT_SAVED);
  });

  it("adds the item on the next tap on Add after an add that couldn't be saved, and empties the view's alert", async () => {
    const app = await createSyncedTestApp(ADD_GROCERIES);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    renderInApp(<GroceryView layout="phone" />, app);
    await openTheSheet();
    // As a full disk would refuse the add's outbox entry, until room is made.
    let isDiskFull = true;
    app.db.outbox.hook('creating', () => {
      if (isDiskFull) throw new Error('The disk is full');
    });
    fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), {
      target: { value: 'Bread' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await screen.findByText(NOT_SAVED);
    isDiskFull = false;

    fireEvent.click(screen.getByRole('button', { name: 'Add' }));

    await screen.findByText('Added Bread.');
    expect({
      alert: getViewAlert().textContent,
      queued: await app.db.outbox.count(),
    }).toEqual({ alert: '', queued: 1 });
  });

  it('focuses the name as the sheet opens', async () => {
    const app = await createSyncedTestApp(ADD_GROCERIES);
    renderInApp(<GroceryView layout="phone" />, app);

    await openTheSheet();

    expect(document.activeElement).toBe(
      screen.getByRole('textbox', { name: 'Name' }),
    );
  });

  it('brings the list back under "Add an item", focused, on Back to the list', async () => {
    const app = await createSyncedTestApp(ADD_GROCERIES);
    renderInApp(<GroceryView layout="phone" />, app);
    await openTheSheet();

    fireEvent.click(screen.getByRole('button', { name: BACK_TO_THE_LIST }));

    const opener = screen.getByRole('button', { name: ADD_AN_ITEM });
    expect({
      list: readList(),
      form: screen.queryByRole('form'),
      isOpenerAboveTheList: comesBefore(opener, getList()),
      isOpenerFocused: document.activeElement === opener,
    }).toEqual({
      list: [PRODUCE, BAKERY, DAIRY],
      form: null,
      isOpenerAboveTheList: true,
      isOpenerFocused: true,
    });
  });

  // As it always has: the wall's form, whose name the staples share, keeps a
  // half-typed one under an edit sheet, and the phone's sheet doesn't.
  it('starts with an empty name each time the sheet opens on the phone', async () => {
    const app = await createSyncedTestApp(ADD_GROCERIES);
    renderInApp(<GroceryView layout="phone" />, app);
    await openTheSheet();
    typeName(screen.getByRole('form', { name: ADD_AN_ITEM }), 'Oat mi');
    fireEvent.click(screen.getByRole('button', { name: BACK_TO_THE_LIST }));

    await openTheSheet();

    expect(nameOf(screen.getByRole('form', { name: ADD_AN_ITEM })).value).toBe(
      '',
    );
  });

  it("shows the form under the alert and above the staples and the list on the wall, with its heading at the sections' level and no button to open or leave it", async () => {
    const app = await createSyncedTestApp(ADD_GROCERIES);
    renderInApp(<GroceryView layout="wall" />, app);

    await screen.findByRole('region', { name: 'Dairy' });

    const form = screen.getByRole('form', { name: ADD_AN_ITEM });
    const staples = screen.getByRole('region', { name: STAPLES });
    expect({
      heading: within(form).getByRole('heading').tagName,
      isAlertAboveTheForm: comesBefore(getViewAlert(), form),
      isFormAboveTheStaples: comesBefore(form, staples),
      areStaplesBeforeTheList: comesBefore(staples, getList()),
      buttons: [ADD_AN_ITEM, BACK_TO_THE_LIST].map((name) =>
        screen.queryByRole('button', { name }),
      ),
      list: readList(),
    }).toEqual({
      heading: 'H3',
      isAlertAboveTheForm: true,
      isFormAboveTheStaples: true,
      areStaplesBeforeTheList: true,
      buttons: [null, null],
      list: [PRODUCE, BAKERY, DAIRY],
    });
  });
});

describe('GroceryView editing an item', () => {
  it("opens the item's sheet in the list's place on its Edit, under the alert, with its name, category, quantity and notes in that order, and its heading focused", async () => {
    const app = await createSyncedTestApp(ADD_GROCERIES);
    renderInApp(<GroceryView layout="phone" />, app);

    const sheet = await openTheEditSheet('Yogurt');

    const quantity = within(sheet).getByRole('group', { name: 'Quantity' });
    expect({
      ...readSheet(sheet),
      isInTheFieldsOrder:
        comesBefore(nameOf(sheet), categoryOf(sheet)) &&
        comesBefore(categoryOf(sheet), quantity) &&
        comesBefore(quantity, notesOf(sheet)),
      isHeadingFocused:
        document.activeElement === within(sheet).getByRole('heading'),
      isAlertAboveTheSheet: comesBefore(getViewAlert(), sheet),
      rows: screen.queryAllByRole('checkbox'),
      opener: screen.queryByRole('button', { name: ADD_AN_ITEM }),
    }).toEqual({
      heading: 'Edit Yogurt',
      name: 'Yogurt',
      category: 'Dairy',
      quantity: '2',
      notes: 'Plain, the big tub',
      isInTheFieldsOrder: true,
      isHeadingFocused: true,
      isAlertAboveTheSheet: true,
      rows: [],
      opener: null,
    });
  });

  it('limits the name to 80 characters, as the shared schema does', async () => {
    const app = await createSyncedTestApp(ADD_GROCERIES);
    renderInApp(<GroceryView layout="phone" />, app);

    const sheet = await openTheEditSheet('Yogurt');

    expect(nameOf(sheet).maxLength).toBe(80);
  });

  it('limits the notes to 500 characters, as the shared schema does', async () => {
    const app = await createSyncedTestApp(ADD_GROCERIES);
    renderInApp(<GroceryView layout="phone" />, app);

    const sheet = await openTheEditSheet('Yogurt');

    expect(notesOf(sheet).maxLength).toBe(500);
  });

  it("offers every category by its label, in the list's order", async () => {
    const app = await createSyncedTestApp(ADD_GROCERIES);
    renderInApp(<GroceryView layout="phone" />, app);

    const sheet = await openTheEditSheet('Yogurt');

    expect(
      within(categoryOf(sheet))
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(CATEGORY_LABELS);
  });

  it.each([
    {
      field: 'name',
      change: RENAME_YOGURT,
      edit: (sheet: HTMLElement) => {
        stepUp(sheet);
      },
      read: (sheet: HTMLElement) => readSheet(sheet).name,
      shown: 'Greek yogurt',
      entry: queued(1, {
        intent: 'SetQuantity',
        itemId: ADD_YOGURT.itemId,
        quantity: 3,
      }),
      row: 'Greek yogurt × 3 Plain, the big tub',
    },
    {
      field: 'category',
      change: MOVE_YOGURT,
      edit: (sheet: HTMLElement) => {
        typeNotes(sheet, 'Greek');
      },
      read: (sheet: HTMLElement) => readSheet(sheet).category,
      shown: 'Frozen',
      entry: queued(1, {
        intent: 'EditNotes',
        itemId: ADD_YOGURT.itemId,
        notes: 'Greek',
      }),
      row: 'Yogurt × 2 Greek',
    },
    {
      field: 'quantity',
      change: SET_YOGURT_TO_5,
      edit: (sheet: HTMLElement) => {
        typeNotes(sheet, 'Greek');
      },
      read: (sheet: HTMLElement) => readSheet(sheet).quantity,
      shown: '5',
      entry: queued(1, {
        intent: 'EditNotes',
        itemId: ADD_YOGURT.itemId,
        notes: 'Greek',
      }),
      row: 'Yogurt × 5 Greek',
    },
    {
      field: 'notes',
      change: SET_YOGURT_NOTES,
      edit: (sheet: HTMLElement) => {
        stepUp(sheet);
      },
      read: (sheet: HTMLElement) => readSheet(sheet).notes,
      shown: 'Greek, the small tub',
      entry: queued(1, {
        intent: 'SetQuantity',
        itemId: ADD_YOGURT.itemId,
        quantity: 3,
      }),
      row: 'Yogurt × 3 Greek, the small tub',
    },
  ])(
    "shows another device's change to the $field while it's left alone, and keeps it on Save, sending only what was changed here",
    async ({ change, edit, read, shown, entry, row }) => {
      const app = await createSyncedTestApp(ADD_GROCERIES);
      renderInApp(<GroceryView layout="phone" />, app);
      const sheet = await openTheEditSheet('Yogurt');
      edit(sheet);
      app.server.pushAs(SAM, [change]);
      await app.syncOnce();
      await waitFor(() => {
        expect(read(sheet)).toBe(shown);
      });

      tapOnTheSheet(sheet, SAVE);

      await screen.findByRole('checkbox', { name: row });
      expect(await app.db.outbox.toArray()).toEqual([entry]);
    },
  );

  it("queues one SetQuantity, then one EditNotes, for a new quantity and new notes, and shows the list with that row's Edit focused", async () => {
    const app = await createSyncedTestApp(ADD_GROCERIES);
    renderInApp(<GroceryView layout="phone" />, app);
    const sheet = await openTheEditSheet('Yogurt');
    stepUp(sheet);
    typeNotes(sheet, 'Greek, the big tub');

    tapOnTheSheet(sheet, SAVE);

    // The list shows its old rows until its live query answers.
    await screen.findByRole('checkbox', {
      name: 'Yogurt × 3 Greek, the big tub',
    });
    expect({
      outbox: await app.db.outbox.toArray(),
      list: readList(),
      isEditFocused:
        document.activeElement ===
        screen.getByRole('button', { name: 'Edit Yogurt' }),
    }).toEqual({
      outbox: [
        queued(1, {
          intent: 'SetQuantity',
          itemId: ADD_YOGURT.itemId,
          quantity: 3,
        }),
        queued(2, {
          intent: 'EditNotes',
          itemId: ADD_YOGURT.itemId,
          notes: 'Greek, the big tub',
        }),
      ],
      list: [
        PRODUCE,
        BAKERY,
        { heading: 'Dairy', rows: ['[ ] Yogurt × 3 Greek, the big tub'] },
      ],
      isEditFocused: true,
    });
  });

  it("queues one RenameItem, with the name trimmed, for a new name, and shows the list with the renamed row's Edit focused", async () => {
    const app = await createSyncedTestApp(ADD_GROCERIES);
    renderInApp(<GroceryView layout="phone" />, app);
    const sheet = await openTheEditSheet('Yogurt');
    typeName(sheet, '  Greek yogurt\t');

    tapOnTheSheet(sheet, SAVE);

    await screen.findByRole('checkbox', {
      name: 'Greek yogurt × 2 Plain, the big tub',
    });
    expect({
      outbox: await app.db.outbox.toArray(),
      list: readList(),
      isEditFocused:
        document.activeElement ===
        screen.getByRole('button', { name: 'Edit Greek yogurt' }),
    }).toEqual({
      outbox: [
        queued(1, {
          intent: 'RenameItem',
          itemId: ADD_YOGURT.itemId,
          name: 'Greek yogurt',
        }),
      ],
      list: [
        PRODUCE,
        BAKERY,
        { heading: 'Dairy', rows: ['[ ] Greek yogurt × 2 Plain, the big tub'] },
      ],
      isEditFocused: true,
    });
  });

  it('queues one RenameItem for a name that differs only in a capital letter', async () => {
    const app = await createSyncedTestApp(ADD_GROCERIES);
    renderInApp(<GroceryView layout="phone" />, app);
    const sheet = await openTheEditSheet('Yogurt');
    typeName(sheet, 'yogurt');

    tapOnTheSheet(sheet, SAVE);

    await screen.findByRole('checkbox', {
      name: 'yogurt × 2 Plain, the big tub',
    });
    expect(await app.db.outbox.toArray()).toEqual([
      queued(1, {
        intent: 'RenameItem',
        itemId: ADD_YOGURT.itemId,
        name: 'yogurt',
      }),
    ]);
  });

  it("queues one SetCategory for a new category, and shows the row under its new heading with its Edit focused, though the row's element is a new one there", async () => {
    const app = await createSyncedTestApp(ADD_GROCERIES);
    renderInApp(<GroceryView layout="phone" />, app);
    const sheet = await openTheEditSheet('Yogurt');
    chooseCategory(sheet, 'Deli');

    tapOnTheSheet(sheet, SAVE);

    const deli = await screen.findByRole('region', { name: 'Deli' });
    expect({
      outbox: await app.db.outbox.toArray(),
      list: readList(),
      isEditFocused:
        document.activeElement ===
        within(deli).getByRole('button', { name: 'Edit Yogurt' }),
    }).toEqual({
      outbox: [
        queued(1, {
          intent: 'SetCategory',
          itemId: ADD_YOGURT.itemId,
          category: 'deli',
        }),
      ],
      list: [PRODUCE, BAKERY, { heading: 'Deli', rows: [`[ ] ${YOGURT_ROW}`] }],
      isEditFocused: true,
    });
  });

  it('queues a RenameItem, a SetCategory, a SetQuantity and an EditNotes, in that order, once every field has changed', async () => {
    const app = await createSyncedTestApp(ADD_GROCERIES);
    renderInApp(<GroceryView layout="phone" />, app);
    const sheet = await openTheEditSheet('Yogurt');
    typeName(sheet, 'Greek yogurt');
    chooseCategory(sheet, 'Deli');
    stepUp(sheet);
    typeNotes(sheet, 'The small tub');

    tapOnTheSheet(sheet, SAVE);

    // The last change shows last, once the list's live query has them all.
    await screen.findByRole('checkbox', {
      name: 'Greek yogurt × 3 The small tub',
    });
    expect({
      outbox: await app.db.outbox.toArray(),
      list: readList(),
    }).toEqual({
      outbox: [
        queued(1, {
          intent: 'RenameItem',
          itemId: ADD_YOGURT.itemId,
          name: 'Greek yogurt',
        }),
        queued(2, {
          intent: 'SetCategory',
          itemId: ADD_YOGURT.itemId,
          category: 'deli',
        }),
        queued(3, {
          intent: 'SetQuantity',
          itemId: ADD_YOGURT.itemId,
          quantity: 3,
        }),
        queued(4, {
          intent: 'EditNotes',
          itemId: ADD_YOGURT.itemId,
          notes: 'The small tub',
        }),
      ],
      list: [
        PRODUCE,
        BAKERY,
        { heading: 'Deli', rows: ['[ ] Greek yogurt × 3 The small tub'] },
      ],
    });
  });

  it.each([
    { change: 'emptied', name: '' },
    { change: 'left with spaces alone', name: ' \t ' },
  ])(
    'asks for a name under its field, which is invalid, described by the question and focused, and sends nothing, on Save with the name $change',
    async ({ name }) => {
      const app = await createSyncedTestApp(ADD_GROCERIES);
      const calls = spyOnTheSheetsActions(app.actions);
      renderInApp(<GroceryView layout="phone" />, app);
      const sheet = await openTheEditSheet('Yogurt');
      typeName(sheet, name);
      chooseCategory(sheet, 'Deli');
      stepUp(sheet);

      tapOnTheSheet(sheet, SAVE);

      const asked = within(sheet).getByRole('alert');
      expect({
        asked: asked.textContent,
        isUnderTheName:
          comesBefore(nameOf(sheet), asked) &&
          comesBefore(asked, categoryOf(sheet)),
        isNameInvalid: nameOf(sheet).getAttribute('aria-invalid'),
        isNameDescribed:
          within(sheet).queryByRole('textbox', {
            name: 'Name',
            description: NAME_MISSING,
          }) === nameOf(sheet),
        isNameFocused: document.activeElement === nameOf(sheet),
        isSheetOpen: sheet.isConnected,
        calls: calls(),
        outbox: await app.db.outbox.toArray(),
      }).toEqual({
        asked: NAME_MISSING,
        isUnderTheName: true,
        isNameInvalid: 'true',
        isNameDescribed: true,
        isNameFocused: true,
        isSheetOpen: true,
        calls: [],
        outbox: [],
      });
    },
  );

  it('takes the question away, and the name is valid again, on the next Save with a name', async () => {
    const app = await createSyncedTestApp(ADD_GROCERIES);
    // Turned down, so that the sheet stays open to be read.
    vi.spyOn(app.actions, 'renameItem').mockResolvedValue({
      ok: false,
      reason: 'item-deleted',
    });
    renderInApp(<GroceryView layout="phone" />, app);
    const sheet = await openTheEditSheet('Yogurt');
    typeName(sheet, '');
    tapOnTheSheet(sheet, SAVE);
    const askedFirst = within(sheet).getByRole('alert').textContent;
    typeName(sheet, 'Greek yogurt');

    tapOnTheSheet(sheet, SAVE);

    await screen.findByText(NO_LONGER_ON_THE_LIST);
    expect({
      askedFirst,
      asked: within(sheet).getByRole('alert').textContent,
      isNameInvalid: nameOf(sheet).getAttribute('aria-invalid'),
    }).toEqual({ askedFirst: NAME_MISSING, asked: '', isNameInvalid: 'false' });
  });

  it.each([
    {
      change: 'the quantity alone has changed',
      edit: (sheet: HTMLElement) => {
        stepUp(sheet);
      },
      entry: queued(1, {
        intent: 'SetQuantity',
        itemId: ADD_YOGURT.itemId,
        quantity: 3,
      }),
      row: 'Yogurt × 3 Plain, the big tub',
    },
    {
      change: 'the notes alone have changed',
      edit: (sheet: HTMLElement) => {
        typeNotes(sheet, 'Greek');
      },
      entry: queued(1, {
        intent: 'EditNotes',
        itemId: ADD_YOGURT.itemId,
        notes: 'Greek',
      }),
      row: 'Yogurt × 2 Greek',
    },
    {
      change: 'the notes alone are emptied',
      edit: (sheet: HTMLElement) => {
        typeNotes(sheet, '');
      },
      entry: queued(1, {
        intent: 'EditNotes',
        itemId: ADD_YOGURT.itemId,
        notes: '',
      }),
      row: 'Yogurt × 2',
    },
  ])('queues one intent on Save once $change', async ({ edit, entry, row }) => {
    const app = await createSyncedTestApp(ADD_GROCERIES);
    renderInApp(<GroceryView layout="phone" />, app);
    const sheet = await openTheEditSheet('Yogurt');
    edit(sheet);

    tapOnTheSheet(sheet, SAVE);

    await screen.findByRole('checkbox', { name: row });
    expect(await app.db.outbox.toArray()).toEqual([entry]);
  });

  it.each([
    {
      held: "a category this version doesn't know",
      row: WIPES_FROM_A_NEWER_SERVER,
      edit: (sheet: HTMLElement) => {
        stepUp(sheet);
      },
      entry: queued(1, {
        intent: 'SetQuantity',
        itemId: WIPES_FROM_A_NEWER_SERVER.id,
        quantity: 4,
      }),
      shown: 'Wipes × 4 Unscented',
    },
    {
      held: 'a name of 81 characters',
      row: WIPES_WITH_81_CHARACTERS_OF_NAME,
      edit: (sheet: HTMLElement) => {
        typeNotes(sheet, 'Unscented, the big pack');
      },
      entry: queued(1, {
        intent: 'EditNotes',
        itemId: WIPES_FROM_A_NEWER_SERVER.id,
        notes: 'Unscented, the big pack',
      }),
      shown: `${WIPES_WITH_81_CHARACTERS_OF_NAME.name} × 3 Unscented, the big pack`,
    },
    {
      held: 'a quantity of 150',
      row: WIPES_BY_THE_150,
      edit: (sheet: HTMLElement) => {
        typeNotes(sheet, 'Unscented, the big pack');
      },
      entry: queued(1, {
        intent: 'EditNotes',
        itemId: WIPES_FROM_A_NEWER_SERVER.id,
        notes: 'Unscented, the big pack',
      }),
      shown: 'Wipes × 150 Unscented, the big pack',
    },
    {
      held: 'notes of 501 characters',
      row: WIPES_WITH_501_CHARACTERS_OF_NOTES,
      edit: (sheet: HTMLElement) => {
        stepUp(sheet);
      },
      entry: queued(1, {
        intent: 'SetQuantity',
        itemId: WIPES_FROM_A_NEWER_SERVER.id,
        quantity: 4,
      }),
      shown: `Wipes × 4 ${WIPES_WITH_501_CHARACTERS_OF_NOTES.notes}`,
    },
  ])(
    "saves the other value alone for a newer server's item with $held, which this version's schemas refuse",
    async ({ row, edit, entry, shown }) => {
      const app = await createSyncedTestApp(ADD_GROCERIES);
      app.server.putRow(row);
      await app.syncOnce();
      renderInApp(<GroceryView layout="phone" />, app);
      const sheet = await openTheEditSheet(row.name);
      edit(sheet);

      tapOnTheSheet(sheet, SAVE);

      await screen.findByRole('checkbox', { name: shown });
      expect(await app.db.outbox.toArray()).toEqual([entry]);
    },
  );

  it("shows a category this version doesn't know as Other, and queues one SetCategory once Other is picked", async () => {
    const app = await createSyncedTestApp(ADD_GROCERIES);
    app.server.putRow(WIPES_FROM_A_NEWER_SERVER);
    await app.syncOnce();
    renderInApp(<GroceryView layout="phone" />, app);
    const sheet = await openTheEditSheet('Wipes');
    const shownFirst = readSheet(sheet).category;
    chooseCategory(sheet, 'Other');

    tapOnTheSheet(sheet, SAVE);

    // The row stays under Other, so the list shows nothing new: its Edit
    // shows that the sheet has closed, which it does once the change is in.
    await screen.findByRole('button', { name: 'Edit Wipes' });
    expect({
      shownFirst,
      outbox: await app.db.outbox.toArray(),
    }).toEqual({
      shownFirst: 'Other',
      outbox: [
        queued(1, {
          intent: 'SetCategory',
          itemId: WIPES_FROM_A_NEWER_SERVER.id,
          category: 'other',
        }),
      ],
    });
  });

  it.each([
    { action: 'setQuantity', entries: [] },
    {
      action: 'editNotes',
      entries: [
        queued(1, {
          intent: 'SetQuantity',
          itemId: ADD_YOGURT.itemId,
          quantity: 3,
        }),
      ],
    },
  ] as const)(
    'keeps the sheet open with what was typed, says why in the alert and sends nothing after it when $action is turned down',
    async ({ action, entries }) => {
      const app = await createSyncedTestApp(ADD_GROCERIES);
      vi.spyOn(app.actions, action).mockResolvedValue({
        ok: false,
        reason: 'item-deleted',
      });
      renderInApp(<GroceryView layout="phone" />, app);
      const sheet = await openTheEditSheet('Yogurt');
      stepUp(sheet);
      typeNotes(sheet, 'Greek');

      tapOnTheSheet(sheet, SAVE);

      await screen.findByText(NO_LONGER_ON_THE_LIST);
      expect({
        alert: getViewAlert().textContent,
        isSheetOpen: sheet.isConnected,
        sheet: readSheet(sheet),
        outbox: await app.db.outbox.toArray(),
      }).toEqual({
        alert: NO_LONGER_ON_THE_LIST,
        isSheetOpen: true,
        sheet: {
          heading: 'Edit Yogurt',
          name: 'Yogurt',
          category: 'Dairy',
          quantity: '3',
          notes: 'Greek',
        },
        outbox: entries,
      });
    },
  );

  // Each edits the field whose action is turned down and those after it, so
  // that what comes after it shows, and none before it, so that the item, and
  // with it the heading, stays as it was.
  it.each([
    {
      action: 'renameItem',
      edit: (sheet: HTMLElement) => {
        typeName(sheet, 'Greek yogurt');
        chooseCategory(sheet, 'Deli');
        stepUp(sheet);
        typeNotes(sheet, 'Greek');
      },
      sheet: {
        heading: 'Edit Yogurt',
        name: 'Greek yogurt',
        category: 'Deli',
        quantity: '3',
        notes: 'Greek',
      },
    },
    {
      action: 'setCategory',
      edit: (sheet: HTMLElement) => {
        chooseCategory(sheet, 'Deli');
        stepUp(sheet);
        typeNotes(sheet, 'Greek');
      },
      sheet: {
        heading: 'Edit Yogurt',
        name: 'Yogurt',
        category: 'Deli',
        quantity: '3',
        notes: 'Greek',
      },
    },
  ] as const)(
    'keeps the sheet open with what was typed and picked under its heading as it was, says why in the alert and sends nothing after it when $action is turned down',
    async ({ action, edit, sheet: shown }) => {
      const app = await createSyncedTestApp(ADD_GROCERIES);
      vi.spyOn(app.actions, action).mockResolvedValue({
        ok: false,
        reason: 'item-deleted',
      });
      renderInApp(<GroceryView layout="phone" />, app);
      const sheet = await openTheEditSheet('Yogurt');
      edit(sheet);

      tapOnTheSheet(sheet, SAVE);

      await screen.findByText(NO_LONGER_ON_THE_LIST);
      expect({
        alert: getViewAlert().textContent,
        isSheetOpen: sheet.isConnected,
        sheet: readSheet(sheet),
        outbox: await app.db.outbox.toArray(),
      }).toEqual({
        alert: NO_LONGER_ON_THE_LIST,
        isSheetOpen: true,
        sheet: shown,
        outbox: [],
      });
    },
  );

  it.each([
    {
      button: SAVE,
      change: 'nothing changed',
      edit: () => undefined,
    },
    {
      button: SAVE,
      change: 'only space around the notes',
      edit: (sheet: HTMLElement) => {
        typeNotes(sheet, '  Plain, the big tub  ');
      },
    },
    {
      button: SAVE,
      change: 'only space around the name',
      edit: (sheet: HTMLElement) => {
        typeName(sheet, ' Yogurt\n');
      },
    },
    {
      button: SAVE,
      change: 'a category picked and picked back',
      edit: (sheet: HTMLElement) => {
        chooseCategory(sheet, 'Deli');
        chooseCategory(sheet, 'Dairy');
      },
    },
    {
      button: CANCEL,
      change: 'nothing changed',
      edit: () => undefined,
    },
    {
      button: CANCEL,
      change: 'only space around the notes',
      edit: (sheet: HTMLElement) => {
        typeNotes(sheet, '  Plain, the big tub  ');
      },
    },
  ])(
    "sends nothing on $button with $change, and shows the list with that row's Edit focused",
    async ({ button, edit }) => {
      const app = await createSyncedTestApp(ADD_GROCERIES);
      const calls = spyOnTheSheetsActions(app.actions);
      renderInApp(<GroceryView layout="phone" />, app);
      const sheet = await openTheEditSheet('Yogurt');
      edit(sheet);

      tapOnTheSheet(sheet, button);

      const editYogurt = await screen.findByRole('button', {
        name: 'Edit Yogurt',
      });
      expect({
        calls: calls(),
        outbox: await app.db.outbox.toArray(),
        list: readList(),
        isEditFocused: document.activeElement === editYogurt,
      }).toEqual({
        calls: [],
        outbox: [],
        list: [PRODUCE, BAKERY, DAIRY],
        isEditFocused: true,
      });
    },
  );

  it('drops what was changed on Cancel, so that the sheet opens again on the item as it is', async () => {
    const app = await createSyncedTestApp(ADD_GROCERIES);
    renderInApp(<GroceryView layout="phone" />, app);
    const sheet = await openTheEditSheet('Yogurt');
    typeName(sheet, 'Greek yogurt');
    chooseCategory(sheet, 'Deli');
    stepUp(sheet);
    typeNotes(sheet, 'Greek');
    tapOnTheSheet(sheet, CANCEL);

    const reopened = await openTheEditSheet('Yogurt');

    expect({
      outbox: await app.db.outbox.toArray(),
      sheet: readSheet(reopened),
    }).toEqual({
      outbox: [],
      sheet: {
        heading: 'Edit Yogurt',
        name: 'Yogurt',
        category: 'Dairy',
        quantity: '2',
        notes: 'Plain, the big tub',
      },
    });
  });

  it.each([
    {
      layout: 'phone',
      focus: '"Add an item"',
      getFocused: () => screen.getByRole('button', { name: ADD_AN_ITEM }),
    },
    {
      layout: 'wall',
      focus: 'nothing',
      getFocused: () => document.body,
    },
  ] as const)(
    'queues one DeleteItem on Remove from the list, and shows the list without the item, with $focus focused, on the $layout',
    async ({ layout, getFocused }) => {
      const app = await createSyncedTestApp(ADD_GROCERIES);
      renderInApp(<GroceryView layout={layout} />, app);
      const sheet = await openTheEditSheet('Yogurt');

      tapOnTheSheet(sheet, REMOVE);

      await screen.findByRole('region', { name: 'Produce' });
      await waitFor(() => {
        expect(screen.queryByRole('region', { name: 'Dairy' })).toBeNull();
      });
      expect({
        outbox: await app.db.outbox.toArray(),
        list: readList(),
        isFocused: document.activeElement === getFocused(),
      }).toEqual({
        outbox: [
          { seq: 1, intent: firstChange('DeleteItem', ADD_YOGURT.itemId) },
        ],
        list: [PRODUCE, BAKERY],
        isFocused: true,
      });
    },
  );

  it("keeps the sheet open when the removal couldn't be saved on the device, and says so in the view's alert", async () => {
    const app = await createSyncedTestApp(ADD_GROCERIES);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    renderInApp(<GroceryView layout="phone" />, app);
    const sheet = await openTheEditSheet('Yogurt');
    // As a full disk would refuse the removal's outbox entry.
    app.db.outbox.hook('creating', () => {
      throw new Error('The disk is full');
    });

    tapOnTheSheet(sheet, REMOVE);

    await screen.findByText(NOT_SAVED);
    expect({
      alert: getViewAlert().textContent,
      isSheetOpen: sheet.isConnected,
      outbox: await app.db.outbox.toArray(),
    }).toEqual({ alert: NOT_SAVED, isSheetOpen: true, outbox: [] });
  });

  it("opens a checked-off item's sheet from its Edit under Bought, where Remove from the list takes the item off", async () => {
    const app = await createSyncedTestApp([...ADD_GROCERIES, CHECK_OFF_YOGURT]);
    renderInApp(<GroceryView layout="phone" />, app);
    const bought = await screen.findByRole('region', { name: 'Bought' });
    fireEvent.click(
      within(bought).getByRole('button', { name: 'Edit Yogurt' }),
    );
    const sheet = screen.getByRole('region', { name: 'Edit Yogurt' });

    tapOnTheSheet(sheet, REMOVE);

    // The list shows its old rows until its live query answers.
    await screen.findByRole('region', { name: 'Produce' });
    await waitFor(() => {
      expect(screen.queryByRole('region', { name: 'Bought' })).toBeNull();
    });
    expect({
      outbox: await app.db.outbox.toArray(),
      list: readList(),
    }).toEqual({
      outbox: [
        { seq: 1, intent: firstChange('DeleteItem', ADD_YOGURT.itemId) },
      ],
      list: [PRODUCE, BAKERY],
    });
  });

  it.each([
    {
      layout: 'phone',
      focus: '"Add an item"',
      getFocused: () => screen.getByRole('button', { name: ADD_AN_ITEM }),
    },
    {
      layout: 'wall',
      focus: 'nothing',
      getFocused: () => document.body,
    },
  ] as const)(
    "closes the sheet by itself once a sync brings another device's removal of its item, says the item is no longer on the list, and focuses $focus, on the $layout",
    async ({ layout, getFocused }) => {
      const app = await createSyncedTestApp(ADD_GROCERIES);
      renderInApp(<GroceryView layout={layout} />, app);
      await openTheEditSheet('Yogurt');
      app.server.pushAs(SAM, [REMOVE_YOGURT]);

      await app.syncOnce();

      await screen.findByText(NO_LONGER_ON_THE_LIST);
      expect({
        sheet: screen.queryByRole('region', { name: 'Edit Yogurt' }),
        list: readList(),
        alert: getViewAlert().textContent,
        isFocused: document.activeElement === getFocused(),
      }).toEqual({
        sheet: null,
        list: [PRODUCE, BAKERY],
        alert: NO_LONGER_ON_THE_LIST,
        isFocused: true,
      });
    },
  );

  it("takes away the sentence that another device's removal left with the next change that goes through", async () => {
    const app = await createSyncedTestApp(ADD_GROCERIES);
    renderInApp(<GroceryView layout="phone" />, app);
    await openTheEditSheet('Yogurt');
    app.server.pushAs(SAM, [REMOVE_YOGURT]);
    await app.syncOnce();
    await screen.findByText(NO_LONGER_ON_THE_LIST);

    tapRow(SPINACH_ROW);

    await findSectionOnceRowsMove('Bought');
    await waitFor(() => {
      expect(getViewAlert().textContent).toBe('');
    });
    // One more turn, in which a sentence said again at every render would
    // be back.
    await act(async () => {
      await new Promise<void>((resolve) => {
        setImmediate(resolve);
      });
    });
    expect(getViewAlert().textContent).toBe('');
  });

  it("says nothing after this device's own Remove, though the list loses the item and closes the sheet by itself before the removal has answered", async () => {
    const app = await createSyncedTestApp(ADD_GROCERIES);
    const letTheAnswerGo = holdTheRemovalsAnswer(app.actions);
    renderInApp(<GroceryView layout="phone" />, app);
    const sheet = await openTheEditSheet('Yogurt');
    const said = watchText(getViewAlert());
    tapOnTheSheet(sheet, REMOVE);
    await waitFor(() => {
      expect(screen.queryByRole('region', { name: 'Edit Yogurt' })).toBeNull();
    });
    // One more turn, in which an effect of the sheet's closing would say
    // something.
    await act(async () => {
      await new Promise<void>((resolve) => {
        setImmediate(resolve);
      });
    });

    await letTheAnswerGo();

    expect({
      said: said.stop(),
      outbox: await app.db.outbox.toArray(),
      isOpenerFocused:
        document.activeElement ===
        screen.getByRole('button', { name: ADD_AN_ITEM }),
    }).toEqual({
      said: [''],
      outbox: [
        { seq: 1, intent: firstChange('DeleteItem', ADD_YOGURT.itemId) },
      ],
      isOpenerFocused: true,
    });
  });

  // A removal can answer after its sheet has closed by itself. Whatever was
  // opened in between stays as it is.
  it("keeps another item's sheet open, with its heading focused, when this device's removal answers after its own sheet closed by itself", async () => {
    const app = await createSyncedTestApp(ADD_GROCERIES);
    const letTheAnswerGo = holdTheRemovalsAnswer(app.actions);
    renderInApp(<GroceryView layout="phone" />, app);
    await removeFromItsSheet('Yogurt');
    const sheet = await openTheEditSheet('Bagels');

    await letTheAnswerGo();

    expect({
      isSheetOpen: sheet.isConnected,
      isHeadingFocused:
        document.activeElement === within(sheet).getByRole('heading'),
    }).toEqual({ isSheetOpen: true, isHeadingFocused: true });
  });

  it("keeps the add sheet open, with its name focused, when this device's removal answers after its sheet closed by itself", async () => {
    const app = await createSyncedTestApp(ADD_GROCERIES);
    const letTheAnswerGo = holdTheRemovalsAnswer(app.actions);
    renderInApp(<GroceryView layout="phone" />, app);
    await removeFromItsSheet('Yogurt');
    await openTheSheet();
    const form = screen.getByRole('form', { name: ADD_AN_ITEM });

    await letTheAnswerGo();

    expect({
      isFormOpen: form.isConnected,
      isNameFocused:
        document.activeElement ===
        within(form).getByRole('textbox', { name: 'Name' }),
    }).toEqual({ isFormOpen: true, isNameFocused: true });
  });

  it("leaves the focus on another row's Edit, once that row's sheet has been opened and cancelled, when this device's removal answers after its own sheet closed by itself", async () => {
    const app = await createSyncedTestApp(ADD_GROCERIES);
    const letTheAnswerGo = holdTheRemovalsAnswer(app.actions);
    renderInApp(<GroceryView layout="phone" />, app);
    await removeFromItsSheet('Yogurt');
    tapOnTheSheet(await openTheEditSheet('Bagels'), CANCEL);
    const editBagels = screen.getByRole('button', { name: 'Edit Bagels' });
    const isEditFocusedFirst = document.activeElement === editBagels;

    await letTheAnswerGo();

    expect({
      isEditFocusedFirst,
      isEditFocused: document.activeElement === editBagels,
    }).toEqual({ isEditFocusedFirst: true, isEditFocused: true });
  });

  it("says so when another device removes the item of the next sheet opened after this device's own Remove", async () => {
    const app = await createSyncedTestApp(ADD_GROCERIES);
    renderInApp(<GroceryView layout="phone" />, app);
    tapOnTheSheet(await openTheEditSheet('Yogurt'), REMOVE);
    await waitFor(() => {
      expect(screen.queryByRole('region', { name: 'Dairy' })).toBeNull();
    });
    await openTheEditSheet('Bagels');
    app.server.pushAs(SAM, [REMOVE_BAGELS]);

    await app.syncOnce();

    await screen.findByText(NO_LONGER_ON_THE_LIST);
    expect({
      sheet: screen.queryByRole('region', { name: 'Edit Bagels' }),
      alert: getViewAlert().textContent,
    }).toEqual({ sheet: null, alert: NO_LONGER_ON_THE_LIST });
  });

  it("says so when another device removes the item after this device's removal of it couldn't be saved", async () => {
    const app = await createSyncedTestApp(ADD_GROCERIES);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    renderInApp(<GroceryView layout="phone" />, app);
    const sheet = await openTheEditSheet('Yogurt');
    // As a full disk would refuse the removal's outbox entry.
    const refuse = () => {
      throw new Error('The disk is full');
    };
    app.db.outbox.hook('creating', refuse);
    tapOnTheSheet(sheet, REMOVE);
    await screen.findByText(NOT_SAVED);
    app.db.outbox.hook('creating').unsubscribe(refuse);
    app.server.pushAs(SAM, [REMOVE_YOGURT]);

    await app.syncOnce();

    await screen.findByText(NO_LONGER_ON_THE_LIST);
    expect({
      sheet: screen.queryByRole('region', { name: 'Edit Yogurt' }),
      alert: getViewAlert().textContent,
    }).toEqual({ sheet: null, alert: NO_LONGER_ON_THE_LIST });
  });

  it("moves the focus with the row when another device's check-off moves it while its Edit still has the focus", async () => {
    const app = await createSyncedTestApp(ADD_GROCERIES);
    renderInApp(<GroceryView layout="phone" />, app);
    tapOnTheSheet(await openTheEditSheet('Yogurt'), CANCEL);
    const before = document.activeElement;
    app.server.pushAs(SAM, [CHECK_OFF_YOGURT]);

    await app.syncOnce();

    const bought = await screen.findByRole('region', { name: 'Bought' });
    const editInBought = within(bought).getByRole('button', {
      name: 'Edit Yogurt',
    });
    expect({
      isNewElement: editInBought !== before,
      isFocused: document.activeElement === editInBought,
    }).toEqual({ isNewElement: true, isFocused: true });
  });

  // The focus moves on as the next tap would move it: to a button, or, on a
  // tap where nothing takes the focus, to the page's body.
  it.each([
    {
      where: '"Add an item"',
      moveOn: () => {
        screen.getByRole('button', { name: ADD_AN_ITEM }).focus();
      },
      getFocused: () => screen.getByRole('button', { name: ADD_AN_ITEM }),
    },
    {
      where: "the page's body",
      moveOn: () => {
        screen.getByRole('button', { name: 'Edit Yogurt' }).blur();
      },
      getFocused: () => document.body,
    },
  ])(
    "gives the row's Edit the focus as the list shows again, and never once the focus has moved on to $where, when a check-off later moves the row",
    async ({ moveOn, getFocused }) => {
      const app = await createSyncedTestApp(ADD_GROCERIES);
      renderInApp(<GroceryView layout="phone" />, app);
      const sheet = await openTheEditSheet('Yogurt');
      tapOnTheSheet(sheet, CANCEL);
      const isEditFocusedFirst =
        document.activeElement ===
        screen.getByRole('button', { name: 'Edit Yogurt' });
      moveOn();
      app.server.pushAs(SAM, [CHECK_OFF_YOGURT]);

      await app.syncOnce();

      await screen.findByRole('region', { name: 'Bought' });
      expect({
        isEditFocusedFirst,
        isFocusWhereItMoved: document.activeElement === getFocused(),
      }).toEqual({ isEditFocusedFirst: true, isFocusWhereItMoved: true });
    },
  );

  it("opens the sheet on the wall in the place of the add form and the list, with its heading at the sections' level, focused", async () => {
    const app = await createSyncedTestApp(ADD_GROCERIES);
    renderInApp(<GroceryView layout="wall" />, app);

    const sheet = await openTheEditSheet('Yogurt');

    const heading = within(sheet).getByRole('heading');
    expect({
      heading: heading.tagName,
      isHeadingFocused: document.activeElement === heading,
      form: screen.queryByRole('form'),
      rows: screen.queryAllByRole('checkbox'),
    }).toEqual({
      heading: 'H3',
      isHeadingFocused: true,
      form: null,
      rows: [],
    });
  });

  it("keeps a half-typed item in the wall's add form, which doesn't show while an item's sheet is open, and gives that row's Edit the focus after Cancel", async () => {
    const app = await createSyncedTestApp(ADD_GROCERIES);
    renderInApp(<GroceryView layout="wall" />, app);
    const typed = await screen.findByRole('form', { name: ADD_AN_ITEM });
    typeName(typed, 'Oat mi');
    fireEvent.change(within(typed).getByRole('textbox', { name: 'Notes' }), {
      target: { value: 'The barista one' },
    });
    const sheet = await openTheEditSheet('Yogurt');
    const formUnderTheSheet = screen.queryByRole('form');

    tapOnTheSheet(sheet, CANCEL);

    const editYogurt = await screen.findByRole('button', {
      name: 'Edit Yogurt',
    });
    const form = screen.getByRole('form', { name: ADD_AN_ITEM });
    expect({
      formUnderTheSheet,
      name: nameOf(form).value,
      notes: within(form).getByRole<HTMLInputElement>('textbox', {
        name: 'Notes',
      }).value,
      isEditFocused: document.activeElement === editYogurt,
    }).toEqual({
      formUnderTheSheet: null,
      name: 'Oat mi',
      notes: 'The barista one',
      isEditFocused: true,
    });
  });
});
