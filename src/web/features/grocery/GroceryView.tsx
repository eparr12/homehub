import { type ReactNode, useEffect, useEffectEvent, useState } from 'react';
import { focusOnMount } from '../../components/focus-on-mount.ts';
import type {
  GroceryActionResult,
  GroceryActions,
} from '../../data/grocery-actions.ts';
import type { LocalItem } from '../../data/local-item.ts';
import { type Device, useDevice } from '../../data/use-device.ts';
import { useGroceryActions } from '../../data/use-grocery-actions.ts';
import { useGroceryItems } from '../../data/use-grocery-items.ts';
import { useRejectedChanges } from '../../data/use-rejected-changes.ts';
import { useSyncStatus } from '../../data/use-sync-status.ts';
import { AddItemForm } from './AddItemForm.tsx';
import { BUTTON, QUIET_BUTTON } from './controls.ts';
import { DeviceNameForm } from './DeviceNameForm.tsx';
import { type EditOutcome, EditItemPanel } from './EditItemPanel.tsx';
import { type FocusedEdit, ItemList } from './ItemList.tsx';
import {
  type GroceryLayout,
  GroceryLayoutContext,
  useGroceryLayout,
  useLayoutStyles,
} from './layout.ts';
import { QuickAdd } from './QuickAdd.tsx';
import { RejectedChanges } from './RejectedChanges.tsx';
import { SyncStatus } from './SyncStatus.tsx';
import { type ActionRunner, useActionRunner } from './use-action-runner.ts';
import { useExpiring } from './use-expiring.ts';
import { useSteadyRows } from './use-steady-rows.ts';

/**
 * What takes focus as the list shows: nothing, as it first shows and after a
 * removal on the wall; the phone's "Add an item", after the add sheet or a
 * removal; or a row's Edit, after its edit sheet.
 */
type ListFocus =
  | { readonly kind: 'nothing' }
  | { readonly kind: 'add-an-item' }
  | ({ readonly kind: 'edit' } & FocusedEdit);

/**
 * What shows below the alert once the device is set up: the list, the
 * phone's add sheet in the list's place, or an item's edit sheet in the place
 * of the list and of the wall's add form and staples.
 */
type Shown =
  | { readonly view: 'list'; readonly focus: ListFocus }
  | { readonly view: 'add-sheet' }
  | {
      readonly view: 'edit-sheet';
      readonly itemId: string;
      /** Whether this device's removal of the item is out: from Remove's tap until it has answered. */
      readonly isRemoving: boolean;
    };

const FOCUS_NOTHING: ListFocus = { kind: 'nothing' };
const FOCUS_ADD_AN_ITEM: ListFocus = { kind: 'add-an-item' };
const LIST_FOCUSING_NOTHING: Shown = { view: 'list', focus: FOCUS_NOTHING };
const LIST_FOCUSING_ADD_AN_ITEM: Shown = {
  view: 'list',
  focus: FOCUS_ADD_AN_ITEM,
};
// What the runner is given once another device's removal has closed the open
// sheet, so that the view says what a change to the item would answer, and
// the next change that goes through takes it away.
const ITEM_GONE = { ok: false, reason: 'item-deleted' } as const;
// How long the whole view takes no tap once what stands above the list has
// changed: as long as animate-settle in styles/index.css.
const SETTLES_FOR_MS = 500;

interface GroceryViewProps {
  readonly layout: GroceryLayout;
}

/**
 * The grocery list on one screen. Until the list and the device have both
 * been read, it says it's loading. Then it shows where the sync stands, with
 * why it has stopped and Try again while it has, the changes the server
 * refused, an alert for a change that didn't go through, and one of three:
 * the form that names the device, the first thing a device asks, even before
 * its first sync; a note, while the device has its name but not the short
 * name its first sync brings; or the list, once it has both, since an action
 * before then would only answer not-set-up, with the form that adds an item,
 * each item's edit sheet and, on the wall, the staples.
 */
export function GroceryView({ layout }: GroceryViewProps) {
  return (
    <GroceryLayoutContext value={layout}>
      <GroceryContent />
    </GroceryLayoutContext>
  );
}

/**
 * The view, for the screen that the context names. Three things come and go
 * above the list, with a tap or with the server's answer: why the sync has
 * stopped, the refused changes and the alert. Each time the list moves, so the
 * whole view then settles.
 */
function GroceryContent() {
  const items = useGroceryItems();
  const device = useDevice();
  const status = useSyncStatus();
  const rejected = useRejectedChanges();
  const { problem, run } = useActionRunner();
  const isSettling = useSettling(
    [status?.stopped?.kind, rejected?.length ?? 0, problem].join(),
  );
  const styles = useLayoutStyles();
  if (items === undefined || device === undefined) {
    return (
      <p role="status" className={styles.text}>
        Loading the list…
      </p>
    );
  }
  return (
    <div
      className={`${styles.view} ${styles.text} ${isSettling ? 'pointer-events-none' : ''}`}
    >
      {/* Above the name form too: a login that isn't allowed stops a new
          device's first sync, before it has a short name. */}
      <SyncStatus status={status} />
      <RejectedChanges changes={rejected} run={run} />
      {/* Pinned to the top of the phone's screen, so that it shows wherever
          the list was tapped. It stays pinned only inside its parent, so it's
          a child of the whole view, not of a block with the line. On the wall
          only the staples' frame and the list's scroll, under it. */}
      <p role="alert" className="sticky top-0 z-10 bg-surface font-semibold">
        {problem}
      </p>
      {/* A margin, not the column's gap, so that an empty alert adds no space. */}
      <div className={styles.fill}>
        <DeviceContent items={items} device={device} run={run} />
      </div>
    </div>
  );
}

/**
 * Whether the whole view takes no tap: for half a second once what stands above
 * the list, told as one text, is another, so that a tap that was meant for where
 * the list stood before lands on nothing. A change within that half second begins
 * it again, which animate-settle wouldn't, because it plays once. The text is
 * compared as the view is drawn, so the taps stop in the same draw that moves the
 * list, with no effect (WEB-2).
 */
function useSettling(above: string): boolean {
  const [last, setLast] = useState(above);
  const [isSettling = false, settle] = useExpiring<boolean>(SETTLES_FOR_MS);
  if (above !== last) {
    setLast(above);
    settle(true);
  }
  return isSettling;
}

interface DeviceContentProps {
  readonly items: readonly LocalItem[];
  readonly device: Device;
  readonly run: ActionRunner['run'];
}

/** The form, the note or the list, as far as the device has been set up. */
function DeviceContent({ items, device, run }: DeviceContentProps) {
  const actions = useGroceryActions();
  if (device.deviceName === undefined) {
    return (
      <DeviceNameForm
        shortName={device.shortName}
        onSave={(deviceName) => {
          // Voided because run() never rejects: what went wrong shows in the
          // alert.
          void run(() => actions.setDeviceName(deviceName));
        }}
      />
    );
  }
  if (device.shortName === undefined) {
    return (
      <p>The list appears, and can be changed, once this device has synced.</p>
    );
  }
  return <ListAndSheets items={items} run={run} />;
}

interface ListAndSheetsProps {
  readonly items: readonly LocalItem[];
  readonly run: ActionRunner['run'];
}

/**
 * The list, or a sheet in its place: the phone's add form, or an item's edit
 * sheet. A sheet takes the list's place, rather than a layer over it, because
 * on the wall the view sits in a card's dialog, which a second layer would
 * trap focus inside twice. On the wall the list's view stays mounted under an
 * edit sheet, hidden, so that its add form keeps a half-typed item. The
 * edited item is found in the live list at every render, so the sheet closes
 * by itself once a removal of it arrives, and the focus goes where a removal
 * puts it. When another device removed it, the view's alert says it's no
 * longer on the list.
 */
function ListAndSheets({ items, run }: ListAndSheetsProps) {
  const layout = useGroceryLayout();
  const [shown, setShown] = useState<Shown>(LIST_FOCUSING_NOTHING);
  const edited =
    shown.view === 'edit-sheet'
      ? items.find((item) => item.id === shown.itemId)
      : undefined;
  useSayWhenGone(lostItemId(shown, edited), run);
  const sheet =
    edited === undefined ? undefined : (
      <EditItemPanel
        key={edited.id}
        item={edited}
        run={run}
        onRemoving={(isRemoving) => {
          setShown((current) => withRemoving(current, edited.id, isRemoving));
        }}
        onDone={(outcome) => {
          setShown((current) =>
            listAfterEdit(current, outcome, edited.id, layout),
          );
        }}
      />
    );
  const listView = (
    <ListView
      items={items}
      run={run}
      focus={shown.view === 'list' ? shown.focus : focusAfterRemoval(layout)}
      onShow={setShown}
      isHidden={sheet !== undefined}
    />
  );
  // The list's view always second, so that React keeps it, and what its form
  // holds, as the sheet comes and goes before it.
  if (layout === 'wall') {
    return (
      <>
        {sheet}
        {listView}
      </>
    );
  }
  if (sheet !== undefined) return sheet;
  if (shown.view === 'add-sheet') {
    return (
      <AddSheet
        run={run}
        onBack={() => {
          setShown(LIST_FOCUSING_ADD_AN_ITEM);
        }}
      />
    );
  }
  return listView;
}

/**
 * The item of the open sheet once it's gone from the list without this
 * device's Remove, which another device's removal does. Told apart by the
 * flag set at Remove's tap, never by which answer comes first, because the
 * list can lose the item before this device's removal has answered.
 */
function lostItemId(
  shown: Shown,
  edited: LocalItem | undefined,
): string | undefined {
  if (shown.view !== 'edit-sheet' || shown.isRemoving) return undefined;
  return edited === undefined ? shown.itemId : undefined;
}

/**
 * Says in the view's alert that the item is no longer on the list once a lost
 * item's sheet has closed, through the runner, so that the next change that
 * goes through takes it away. An effect, because what closes the sheet is
 * another device's change (WEB-2), and the saying is an effect event, because
 * run is a new function at every render, so an effect that listed it would
 * say it again at each one.
 */
function useSayWhenGone(
  itemId: string | undefined,
  run: ActionRunner['run'],
): void {
  const sayGone = useEffectEvent(() => {
    // Voided because run() never rejects.
    void run(() => Promise.resolve(ITEM_GONE));
  });
  useEffect(() => {
    if (itemId !== undefined) sayGone();
  }, [itemId]);
}

/** The edit sheet as it was, with whether its removal is out, while it's still that item's sheet. */
function withRemoving(
  shown: Shown,
  itemId: string,
  isRemoving: boolean,
): Shown {
  return shown.view === 'edit-sheet' && shown.itemId === itemId
    ? { ...shown, isRemoving }
    : shown;
}

interface ListViewProps {
  readonly items: readonly LocalItem[];
  readonly run: ActionRunner['run'];
  readonly focus: ListFocus;
  /** Shows a sheet in the list's place. */
  readonly onShow: (shown: Shown) => void;
  /** Whether an edit sheet is open in its place, under which the wall's stays mounted, hidden. */
  readonly isHidden: boolean;
}

/** The list, under "Add an item" on the phone, and on the wall in its place beside the staples. */
function ListView({ items, run, focus, onShow, isHidden }: ListViewProps) {
  const layout = useGroceryLayout();
  const actions = useGroceryActions();
  const styles = useLayoutStyles();
  const { placed, takeTap } = useSteadyRows(items);
  const list = (
    <ItemList
      items={items}
      placed={placed}
      onToggle={(item) => {
        if (!takeTap(item)) return;
        // Voided because run() never rejects: what went wrong shows in the
        // alert.
        void run(() => toggle(actions, item));
      }}
      onEdit={(item) => {
        onShow({ view: 'edit-sheet', itemId: item.id, isRemoving: false });
      }}
      focusedEdit={focus.kind === 'edit' ? focus : undefined}
    />
  );
  if (layout === 'wall') {
    return (
      <WallPanes items={items} run={run} isHidden={isHidden}>
        {list}
      </WallPanes>
    );
  }
  return (
    <div className="flex animate-settle flex-col gap-6">
      <button
        type="button"
        ref={focus.kind === 'add-an-item' ? focusOnMount : undefined}
        onClick={() => {
          onShow({ view: 'add-sheet' });
        }}
        className={`${BUTTON} self-start ${styles.target}`}
      >
        Add an item
      </button>
      {list}
    </div>
  );
}

interface WallPanesProps {
  readonly items: readonly LocalItem[];
  readonly run: ActionRunner['run'];
  /** Whether an edit sheet is open in its place. */
  readonly isHidden: boolean;
  /** The list. */
  readonly children: ReactNode;
}

/**
 * The wall's add form, and under it the staples on the left and the list on
 * the right, each in a frame of its own, which takes the rest of the open
 * card's height and scrolls by itself. The form's name is held here, because
 * it's the staples' search too.
 */
function WallPanes({ items, run, isHidden, children }: WallPanesProps) {
  const [name, setName] = useState('');
  return (
    <div
      hidden={isHidden}
      className="flex min-h-0 flex-1 animate-settle flex-col gap-6"
    >
      <AddItemForm run={run} name={name} onNameChange={setName} />
      <div className="flex min-h-0 flex-1 gap-12">
        <QuickAdd
          items={items}
          run={run}
          typed={name}
          onSearchDone={() => {
            setName('');
          }}
        />
        {/* 28.75rem, with the room for focus rings that the staples' frame has
            around it. */}
        <div className="-m-1.5 w-118 shrink-0 overflow-y-auto p-1.5">
          {children}
        </div>
      </div>
    </div>
  );
}

interface AddSheetProps {
  readonly run: ActionRunner['run'];
  /** Shows the list again. */
  readonly onBack: () => void;
}

/**
 * The phone's add form, in the list's place, with Back to the list under it.
 * Its name is held here, so that it's empty each time the sheet opens.
 */
function AddSheet({ run, onBack }: AddSheetProps) {
  const [name, setName] = useState('');
  const styles = useLayoutStyles();
  return (
    <div className="flex animate-settle flex-col gap-6">
      <AddItemForm run={run} name={name} onNameChange={setName} />
      <button
        type="button"
        onClick={onBack}
        className={`${QUIET_BUTTON} self-start px-4 ${styles.target}`}
      >
        Back to the list
      </button>
    </div>
  );
}

/**
 * The list as an edit sheet leaves it: with that row's Edit focused once the
 * item is kept, and focused as a removal leaves it once it's removed. Only
 * while what's shown is still that item's sheet, as withRemoving checks too:
 * a removal can answer after its sheet has closed by itself, and by then
 * another item's sheet, the add sheet or the list with its own focus may have
 * taken the sheet's place, which the late answer leaves as it is.
 */
function listAfterEdit(
  shown: Shown,
  outcome: EditOutcome,
  itemId: string,
  layout: GroceryLayout,
): Shown {
  if (shown.view !== 'edit-sheet' || shown.itemId !== itemId) return shown;
  if (outcome === 'kept') {
    return {
      view: 'list',
      focus: { kind: 'edit', itemId, ref: createFocusThatFollows() },
    };
  }
  return { view: 'list', focus: focusAfterRemoval(layout) };
}

/**
 * What takes focus once the open sheet's item is removed, on this device or
 * another: "Add an item" on the phone, and nothing on the wall, whose add
 * form's name would bring up the touch keyboard.
 */
function focusAfterRemoval(layout: GroceryLayout): ListFocus {
  return layout === 'phone' ? FOCUS_ADD_AN_ITEM : FOCUS_NOTHING;
}

/**
 * A ref callback that focuses the first element it's given, then follows the
 * row. A row's element mounts again whenever the row moves to another
 * section, as a Save that changes the category moves it, or a check-off on
 * any device: the new one takes the focus only when the one before it still
 * had it as it went, never once the focus has moved on, where focusOnMount
 * would take it at every move. React lets go of a ref before it takes the
 * element out of the page, so the element going can still be asked.
 */
function createFocusThatFollows(): (element: HTMLElement | null) => void {
  let shownElement: HTMLElement | null = null;
  let isToFocus = true;
  return (element) => {
    if (element === null) {
      isToFocus = shownElement?.ownerDocument.activeElement === shownElement;
      shownElement = null;
      return;
    }
    if (isToFocus) element.focus();
    isToFocus = false;
    shownElement = element;
  };
}

/** Checks a needed item off, or puts a checked-off one back on the list. */
function toggle(
  actions: GroceryActions,
  item: LocalItem,
): Promise<GroceryActionResult> {
  return item.status === 'purchased'
    ? actions.needAgain(item.id)
    : actions.markPurchased(item.id);
}
