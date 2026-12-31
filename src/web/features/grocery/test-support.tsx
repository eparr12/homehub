import {
  act,
  fireEvent,
  render,
  type RenderResult,
  screen,
  within,
} from '@testing-library/react';
import type { Table } from 'dexie';
import type { ReactElement, ReactNode } from 'react';
import { vi } from 'vitest';
import type { GroceryIntent } from '../../../shared/grocery/intents.ts';
import { MAX_PUSH_MUTATIONS } from '../../../shared/grocery/sync.ts';
import { type AppData, AppDataContext } from '../../data/app-data.ts';
import {
  ConnectivityContext,
  createConnectivity,
} from '../../data/connectivity.ts';
import type { GroceryDb, MetaKey } from '../../data/grocery-db.ts';
import type { LocalStore } from '../../data/local-store.ts';
import {
  createTestAppData,
  type TestAppData,
} from '../../data/test-app-data.ts';
import { TEST_DEVICE_NAME, testId } from '../../data/test-support.ts';

/** The other user, whose pushes a test's device pulls. */
export const SAM = 'sam';

/** Where sam's changes are made. */
export const WALL_DEVICE = 'wall';

// The four items' IDs sort Spinach, Yogurt, Apples, Bagels, which is neither
// the categories' order (Spinach and Apples, then Bagels, then Yogurt) nor the
// names'. Each field differs from item to item, and two items share a
// category, so that a section's own order shows too.
export const ADD_SPINACH = {
  intent: 'AddItem',
  mutationId: '01a222b0-3e60-7d21-8f4a-0b6c9e2d5a73',
  itemId: '01a222b0-3e5f-7a14-9c2d-6b8f0e1a4c37',
  occurredAt: '2026-11-28T15:02:11.204Z',
  device: WALL_DEVICE,
  name: 'Spinach',
  category: 'produce',
  quantity: 1,
  notes: 'Baby leaves',
} as const satisfies GroceryIntent;
export const ADD_YOGURT = {
  intent: 'AddItem',
  mutationId: '01a222b1-7d2d-7a5e-b1c4-8f3e6a0d9b52',
  itemId: '01a222b1-7d2c-7f08-a6e3-1c9b5d4f2e80',
  occurredAt: '2026-11-28T15:02:40.917Z',
  device: WALL_DEVICE,
  name: 'Yogurt',
  category: 'dairy',
  quantity: 2,
  notes: 'Plain, the big tub',
} as const satisfies GroceryIntent;
export const ADD_APPLES = {
  intent: 'AddItem',
  mutationId: '01a222b2-0a9f-7e17-9d6b-3c5a8f2e0b41',
  itemId: '01a222b2-0a9e-7c63-8b5f-e2d47a6c1f09',
  occurredAt: '2026-11-28T15:03:05.360Z',
  device: WALL_DEVICE,
  name: 'Apples',
  category: 'produce',
  quantity: 6,
  notes: '',
} as const satisfies GroceryIntent;
export const ADD_BAGELS = {
  intent: 'AddItem',
  mutationId: '01a222b3-6f42-7c80-a3e9-7d1b4c6f8a25',
  itemId: '01a222b3-6f41-7b9d-9e08-5a3c2d7b8e16',
  occurredAt: '2026-11-28T15:03:27.588Z',
  device: WALL_DEVICE,
  name: 'Bagels',
  category: 'bakery',
  quantity: 1,
  notes: '',
} as const satisfies GroceryIntent;

/** The four items above, as sam adds them on the wall. */
export const ADD_GROCERIES: readonly GroceryIntent[] = [
  ADD_YOGURT,
  ADD_BAGELS,
  ADD_SPINACH,
  ADD_APPLES,
];

/** A store that passes the dairy first and then the produce, which the categories' order has the other way round, and names no other aisle. */
export const CORNER_MARKET: LocalStore = {
  id: '01a21c04-2b8e-7a13-8f56-1e9c4d7b0a62',
  name: 'Corner Market',
  aisleOrder: ['dairy', 'produce'],
  isDeleted: false,
};
/** Another, which comes before the first by its ID and after it by its name. */
export const FARM_STAND: LocalStore = {
  id: '01a21c03-6f1d-7e85-9b24-c0d7a3e5f816',
  name: 'Farm Stand',
  aisleOrder: [],
  isDeleted: false,
};

/** Every category's label, in GROCERY_CATEGORIES' order. */
export const EVERY_CATEGORY = [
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

// createTestClock's start, when a tap that doesn't move the clock is made.
const CLOCK_START = '2026-11-28T16:10:00.000Z';

/** What an intent asks for, without what every change carries. */
type Change = GroceryIntent extends infer Intent
  ? Intent extends GroceryIntent
    ? Omit<Intent, 'mutationId' | 'occurredAt' | 'device'>
    : never
  : never;

/**
 * The outbox entry of the change that this device queues nth, at the clock's
 * start: its nth ID names the change, unless the action made one for a new item
 * or store first.
 */
export function queued(seq: number, change: Change, idCount = seq) {
  return {
    seq,
    intent: {
      ...change,
      mutationId: testId(idCount),
      occurredAt: CLOCK_START,
      device: TEST_DEVICE_NAME,
    },
  };
}

// The most turns that settleUntil runs before it gives up.
const MAX_TURNS = 1_000;

/**
 * A device named TEST_DEVICE_NAME that has synced once, after sam pushed
 * these intents, 25 to a push, as the server takes them: its short name is
 * TEST_SHORT_NAME, and its list holds what the intents made. The server has
 * these stores, and so has the device. Call it inside a test.
 */
export async function createSyncedTestApp(
  pushed: readonly GroceryIntent[],
  stores: readonly LocalStore[] = [],
): Promise<TestAppData> {
  const app = createTestAppData();
  for (const store of stores) app.server.putStore(store);
  for (let start = 0; start < pushed.length; start += MAX_PUSH_MUTATIONS) {
    app.server.pushAs(SAM, pushed.slice(start, start + MAX_PUSH_MUTATIONS));
  }
  await app.actions.setDeviceName(TEST_DEVICE_NAME);
  await app.syncOnce();
  return app;
}

/** What the browser reports to renderInApp's connectivity store. */
interface RenderInAppOptions {
  /** Whether the browser says it has a network; true unless a test says not. */
  readonly isOnline?: boolean;
}

/**
 * Renders ui under the app's data layer and a connectivity store. They go in
 * through Testing Library's wrapper option, because rerender(ui) replaces
 * whatever was wrapped around ui the first time.
 */
export function renderInApp(
  ui: ReactElement,
  app: AppData,
  { isOnline = true }: RenderInAppOptions = {},
): RenderResult {
  const connectivity = createConnectivity({
    navigator: { onLine: isOnline },
    addEventListener: () => undefined,
  });
  return render(ui, {
    wrapper: ({ children }: { readonly children: ReactNode }) => (
      <AppDataContext value={app}>
        <ConnectivityContext value={connectivity}>
          {children}
        </ConnectivityContext>
      </AppDataContext>
    ),
  });
}

/**
 * Holds one of the database's tables as another tab's write would, until the
 * function it returns lets go: a read from it waits until then, and a read
 * from another doesn't.
 */
export function holdTable(db: GroceryDb, held: Table): () => Promise<void> {
  let isHeld = true;
  const holding = db.transaction('rw', held, async () => {
    // Each read keeps the transaction open for one more turn, and it awaits
    // only Dexie's own calls (CLAUDE.md).
    while (isHeld) await held.count();
  });
  return async () => {
    isHeld = false;
    await holding;
  };
}

/**
 * Holds one of meta's rows, such as the trip, until the function it returns
 * lets go: a read of it waits until then, and a read of any other row doesn't.
 */
export function holdMetaRow(db: GroceryDb, held: MetaKey): () => void {
  let isHeld = true;
  const readNow = db.meta.get.bind(db.meta) as (
    key: unknown,
  ) => ReturnType<typeof db.meta.get>;
  vi.spyOn(db.meta, 'get').mockImplementation((key: unknown) =>
    db.transaction('r', db.meta, async () => {
      // As holdTable keeps its transaction open.
      while (isHeld && key === held) await db.meta.count();
      return readNow(key);
    }),
  );
  return () => {
    isHeld = false;
  };
}

/**
 * Has every write to one of the tables fail, as a full disk would, until the
 * function it returns makes room, and keeps what's logged of it off the tests'
 * output. Its test restores the mocks.
 */
export function fillTheDisk(
  { db }: AppData,
  table: 'outbox' | 'meta',
): () => void {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  let isFull = true;
  const refuse = () => {
    if (isFull) throw new Error('The disk is full');
  };
  db.table(table).hook('creating', refuse);
  db.table(table).hook('updating', refuse);
  db.table(table).hook('deleting', refuse);
  return () => {
    isFull = false;
  };
}

/** Whether the first node comes before the second in the page. */
export function comesBefore(first: Node, second: Node): boolean {
  return (
    (first.compareDocumentPosition(second) &
      Node.DOCUMENT_POSITION_FOLLOWING) !==
    0
  );
}

/** A section as the tests read it: its heading, and each row as readRow writes it. */
export interface ShownSection {
  readonly heading: string;
  readonly rows: readonly string[];
}

export function readSection(section: HTMLElement): ShownSection {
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
export function tapRow(name: string): void {
  const row = screen.getByRole('checkbox', { name }).closest('label');
  if (row === null) throw new Error(`The row ${name} has no label`);
  fireEvent.click(row);
}

/** Whether the row shows its item as checked off, wherever the row is. */
export function isChecked(name: string): boolean {
  return screen.getByRole<HTMLInputElement>('checkbox', { name }).checked;
}

/** Whether the element is in a view that takes no tap for now (index.css). */
export function settles(element: HTMLElement): boolean {
  return element.closest('.animate-settle') !== null;
}

/** Moves the fake clock on, and has React draw what that changed. */
export function passTime(ms: number): void {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

/**
 * Under fakeTimersForDexie(), from data/test-support.ts, runs the timers that
 * are due and one real turn of the event loop, inside act(), until the
 * condition holds, and fails after MAX_TURNS. Dexie's liveQuery starts each
 * query in a setTimeout of 0, which only the test runs, and fake-indexeddb
 * answers in setImmediate, so a screen under fake timers stays on what it
 * showed before its first read until both have run. Testing Library's waitFor
 * hangs under fake timers (CLAUDE.md).
 */
export async function settleUntil(condition: () => boolean): Promise<void> {
  for (let turn = 0; turn < MAX_TURNS; turn += 1) {
    if (condition()) return;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
      await new Promise<void>((resolve) => {
        setImmediate(resolve);
      });
    });
  }
  throw new Error(`The condition didn't hold in ${String(MAX_TURNS)} turns`);
}
