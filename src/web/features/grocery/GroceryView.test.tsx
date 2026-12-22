import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type { Table } from 'dexie';
import { useEffect } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GroceryIntent } from '../../../shared/grocery/intents.ts';
import { type GroceryDb, readMeta } from '../../data/grocery-db.ts';
import type { LocalItem } from '../../data/local-item.ts';
import { createTestAppData } from '../../data/test-app-data.ts';
import {
  fakeTimersForDexie,
  TEST_DEVICE_NAME,
  testId,
} from '../../data/test-support.ts';
import { useDevice } from '../../data/use-device.ts';
import { useGroceryItems } from '../../data/use-grocery-items.ts';
import { GroceryView } from './GroceryView.tsx';
import {
  ADD_APPLES,
  ADD_BAGELS,
  ADD_GROCERIES,
  ADD_SPINACH,
  ADD_YOGURT,
  createSyncedTestApp,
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

const LOADING = 'Loading the list…';
const NAME_FORM = 'Name this device';
// The phone's button above the list, and the form it opens, which the wall
// shows above the list.
const ADD_AN_ITEM = 'Add an item';
const BACK_TO_THE_LIST = 'Back to the list';
const NOT_REACHED =
  "This device hasn't reached HomeHub yet. The list appears, and can be changed, once it has synced.";
const EMPTY = 'The list is empty.';
const NOTHING_LEFT = 'Nothing left to buy.';
const NOT_SAVED = "That change couldn't be saved on this device. Try again.";
const CHANGE_FAILED = 'grocery change failed';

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

/** A section as the test reads it: its heading, and each row as readRow writes it. */
interface ShownSection {
  readonly heading: string;
  readonly rows: readonly string[];
}

/** The element that holds the list's sections and anything beside them. */
function getList(): HTMLElement {
  const [firstSection] = screen.getAllByRole('region');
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
 * A row as [x] or [ ] for its checkbox, then its text with what's struck
 * through between tildes, such as "[x] ~Yogurt~ × 2 Plain, the big tub".
 */
function readRow(row: HTMLElement): string {
  const box = within(row).getByRole<HTMLInputElement>('checkbox');
  const struck = row.querySelector('s')?.textContent;
  const text =
    struck === undefined
      ? row.textContent
      : row.textContent.replace(struck, `~${struck}~`);
  return `${box.checked ? '[x]' : '[ ]'} ${text}`;
}

/** Taps a row on its label, which fills the row, as a finger anywhere on it would. */
function tapRow(name: string): void {
  const row = screen.getByRole('checkbox', { name }).closest('label');
  if (row === null) throw new Error(`The row ${name} has no label`);
  fireEvent.click(row);
}

/** The view's own alert, the one outside any form. */
function getViewAlert(): HTMLElement {
  const viewAlert = screen
    .getAllByRole('alert')
    .find((alert) => alert.closest('form') === null);
  if (viewAlert === undefined) throw new Error('The view has no alert');
  return viewAlert;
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
 * Holds one of the database's tables as another tab's write would, until the
 * function it returns lets go: a read from it waits until then, and a read
 * from another doesn't.
 */
function holdTable(db: GroceryDb, held: Table): () => Promise<void> {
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
        note: screen.queryByText(NOT_REACHED),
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
      expect(container.textContent).toBe(`Not synced yet.${NOT_REACHED}`);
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

    await screen.findByRole('region', { name: 'Bought' });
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

    await screen.findByRole('region', { name: 'Dairy' });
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

describe('GroceryView when something goes wrong', () => {
  it('shows and changes the list offline, and the line says how many changes wait and since when', async () => {
    const app = await createSyncedTestApp(ADD_GROCERIES);
    app.clock.advance(TWO_MINUTES_MS);
    renderInApp(<GroceryView layout="phone" />, app, { isOnline: false });
    await screen.findByText('Offline, last synced 2 min ago.');

    tapRow(SPINACH_ROW);

    // The list and the line each answer to a live query of their own.
    await screen.findByRole('region', { name: 'Bought' });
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

    await screen.findByRole('region', { name: 'Bought' });
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toBe('');
    });
    expect({
      logged: logError.mock.calls,
      list: readList(),
      // The alert is pinned to the top of the screen, which it reaches only
      // from above the list: under it, it would never follow a tap made
      // higher up.
      isAlertAboveTheList: comesBefore(screen.getByRole('alert'), getList()),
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

  it("shows the form under the alert and above the list on the wall, with its heading at the sections' level and no button to open or leave it", async () => {
    const app = await createSyncedTestApp(ADD_GROCERIES);
    renderInApp(<GroceryView layout="wall" />, app);

    await screen.findByRole('region', { name: 'Dairy' });

    const form = screen.getByRole('form', { name: ADD_AN_ITEM });
    expect({
      heading: within(form).getByRole('heading').tagName,
      isAlertAboveTheForm: comesBefore(getViewAlert(), form),
      isFormAboveTheList: comesBefore(form, getList()),
      buttons: [ADD_AN_ITEM, BACK_TO_THE_LIST].map((name) =>
        screen.queryByRole('button', { name }),
      ),
      list: readList(),
    }).toEqual({
      heading: 'H3',
      isAlertAboveTheForm: true,
      isFormAboveTheList: true,
      buttons: [null, null],
      list: [PRODUCE, BAKERY, DAIRY],
    });
  });
});
