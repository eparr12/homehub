import { type ReactNode, useEffect, useEffectEvent, useState } from 'react';
import { focusOnMount } from '../../components/focus-on-mount.ts';
import type {
  GroceryActionResult,
  GroceryActions,
} from '../../data/grocery-actions.ts';
import type { Trip } from '../../data/grocery-db.ts';
import type { LocalItem } from '../../data/local-item.ts';
import type { LocalStore } from '../../data/local-store.ts';
import { type Device, useDevice } from '../../data/use-device.ts';
import { useGroceryActions } from '../../data/use-grocery-actions.ts';
import { useGroceryItems } from '../../data/use-grocery-items.ts';
import { useNow } from '../../data/use-now.ts';
import { useRejectedChanges } from '../../data/use-rejected-changes.ts';
import { useStores } from '../../data/use-stores.ts';
import { useSyncStatus } from '../../data/use-sync-status.ts';
import { useTrip } from '../../data/use-trip.ts';
import { AddItemForm } from './AddItemForm.tsx';
import { BUTTON, QUIET_BUTTON } from './controls.ts';
import { DeviceNameForm } from './DeviceNameForm.tsx';
import { type EditOutcome, EditItemPanel } from './EditItemPanel.tsx';
import { type FocusedEdit, ItemList, type ItemListProps } from './ItemList.tsx';
import {
  type GroceryLayout,
  GroceryLayoutContext,
  useGroceryLayout,
  useLayoutStyles,
} from './layout.ts';
import { PhoneSheet, type PhoneView } from './PhoneSheet.tsx';
import { QuickAdd } from './QuickAdd.tsx';
import { RejectedChanges } from './RejectedChanges.tsx';
import { SyncStatus } from './SyncStatus.tsx';
import { findStore, findTripStore, isToGetAt } from './trip-view.ts';
import { TripList, type TripOn } from './TripList.tsx';
import { type ActionRunner, useActionRunner } from './use-action-runner.ts';
import { useExpiring } from './use-expiring.ts';
import { useSteadyRows } from './use-steady-rows.ts';

/**
 * What takes focus as the list shows: nothing, as it first shows and after a
 * removal on the wall; the phone's "Add an item", after the add sheet or a
 * removal, and its "Go shopping", after that view or a trip; the heading of a
 * trip that has just started; or a row's Edit, after its edit sheet.
 */
type ListFocus =
  | { readonly kind: 'nothing' }
  | { readonly kind: 'add-an-item' }
  | { readonly kind: 'go-shopping' }
  | { readonly kind: 'trip' }
  | ({ readonly kind: 'edit' } & FocusedEdit);

/**
 * What shows below the alert once the device is set up: the list, which is a
 * trip's while the phone is on one; an item's edit sheet, in the place of the
 * list and of the wall's add form and staples; or one of the views that only
 * the phone has in the list's place.
 */
type Shown =
  | { readonly view: 'list'; readonly focus: ListFocus }
  | {
      readonly view: 'edit-sheet';
      readonly itemId: string;
      /** Whether this device's removal of the item is out: from Remove's tap until it has answered. */
      readonly isRemoving: boolean;
    }
  | PhoneView;

const FOCUS_NOTHING: ListFocus = { kind: 'nothing' };
const FOCUS_ADD_AN_ITEM: ListFocus = { kind: 'add-an-item' };
const LIST_FOCUSING_NOTHING: Shown = { view: 'list', focus: FOCUS_NOTHING };
const LIST_FOCUSING_ADD_AN_ITEM: Shown = {
  view: 'list',
  focus: FOCUS_ADD_AN_ITEM,
};
const LIST_FOCUSING_GO_SHOPPING: Shown = {
  view: 'list',
  focus: { kind: 'go-shopping' },
};
const LIST_FOCUSING_THE_TRIP: Shown = { view: 'list', focus: { kind: 'trip' } };
// What the runner is given once another device's removal has closed the open
// sheet, so that the view says what a change to the item would answer, and
// the next change that goes through takes it away.
const ITEM_GONE = { ok: false, reason: 'item-deleted' } as const;
// How long the whole view takes no tap once what stands above the list has
// changed: as long as animate-settle in styles/index.css.
const SETTLES_FOR_MS = 500;
// How often the phone asks whether its trip is over.
const TRIP_CHECK_MS = 60_000;

interface GroceryViewProps {
  readonly layout: GroceryLayout;
}

/**
 * The grocery list on one screen. Until the list, the device, the stores and
 * the trip have all been read, it says it's loading, so that the whole list
 * never shows for a moment before a trip's. Then it shows where the sync
 * stands, with why it has stopped and Try again while it has, the changes the
 * server refused, an alert for a change that didn't go through, and one of
 * three: the form that names the device, the first thing a device asks, even
 * before its first sync; a note, while the device has its name but not the
 * short name its first sync brings; or the list, once it has both, since an
 * action before then would only answer not-set-up, with the form that adds an
 * item, each item's edit sheet, on the wall the staples, and on the phone the
 * stores and the trips.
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
  const stores = useStores();
  const trip = useTrip();
  const status = useSyncStatus();
  const rejected = useRejectedChanges();
  const { problem, run } = useActionRunner();
  const isSettling = useSettling(
    [status?.stopped?.kind, rejected?.length ?? 0, problem].join(),
  );
  const styles = useLayoutStyles();
  if (
    items === undefined ||
    device === undefined ||
    stores === undefined ||
    trip === undefined
  ) {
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
        <DeviceContent
          device={device}
          items={items}
          stores={stores}
          trip={trip}
          run={run}
        />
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

interface ListAndSheetsProps {
  readonly items: readonly LocalItem[];
  readonly stores: readonly LocalStore[];
  /** The trip that this device started, on or over by now, or null for none. */
  readonly trip: Trip | null;
  readonly run: ActionRunner['run'];
}

interface DeviceContentProps extends ListAndSheetsProps {
  readonly device: Device;
}

/** The form, the note or the list, as far as the device has been set up. */
function DeviceContent({ device, run, ...list }: DeviceContentProps) {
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
  return <ListAndSheets {...list} run={run} />;
}

/**
 * The list, or a sheet in its place: an item's edit sheet, or one of the views
 * that only the phone has. A sheet takes the list's place, rather than a layer
 * over it, because on the wall the view sits in a card's dialog, which a second
 * layer would trap focus inside twice. On the wall the list's view stays
 * mounted under an edit sheet, hidden, so that its add form keeps a half-typed
 * item. The edited item is found in the live list at every render, so the sheet
 * closes by itself once a removal of it arrives, and the focus goes where a
 * removal puts it. When another device removed it, the view's alert says it's
 * no longer on the list. A store's sheet closes by itself too, to Go shopping,
 * without a word.
 */
function ListAndSheets({
  items,
  stores,
  trip: started,
  run,
}: ListAndSheetsProps) {
  const layout = useGroceryLayout();
  const trip = useTripOn(started, stores);
  const [state, setShown] = useState<Shown>(LIST_FOCUSING_NOTHING);
  const shown = follow(state, stores, trip !== undefined);
  // Kept too, not only drawn, or a trip that ends by itself would bring back
  // the Go shopping that it started from. As it's drawn, with no effect (WEB-2).
  if (shown !== state) setShown(shown);
  // In the place of what's shown here and of nothing else, because an answer
  // can come once another view has taken its place.
  const showInstead = (next: Shown) => {
    setShown((current) => (current === shown ? next : current));
  };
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
        stores={stores}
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
      stores={stores}
      trip={trip}
      run={run}
      focus={shown.view === 'list' ? shown.focus : focusAfterRemoval(layout)}
      onShow={showInstead}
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
  if (shown.view === 'list' || shown.view === 'edit-sheet') return listView;
  return (
    <PhoneSheet
      shown={shown}
      stores={stores}
      run={run}
      onShow={showInstead}
      onBack={() => {
        showInstead(
          shown.view === 'add-sheet'
            ? LIST_FOCUSING_ADD_AN_ITEM
            : LIST_FOCUSING_GO_SHOPPING,
        );
      }}
    />
  );
}

/**
 * The trip that this device is on, or undefined for none, asked again every
 * TRIP_CHECK_MS, so that one that was left on ends by itself while the app is
 * open. Only the phone's list shows it.
 */
function useTripOn(
  trip: Trip | null,
  stores: readonly LocalStore[],
): TripOn | undefined {
  const nowMs = useNow(TRIP_CHECK_MS);
  if (trip === null) return undefined;
  const store = findTripStore(trip, stores, nowMs);
  return store === undefined ? undefined : { store, startedAt: trip.startedAt };
}

/**
 * What shows now that the stores and the trip are as they are: the trip's list
 * in place of the Go shopping that it started from, and Go shopping in place of
 * the sheet of a store that's gone, as after another device's removal.
 */
function follow(
  shown: Shown,
  stores: readonly LocalStore[],
  isOnTrip: boolean,
): Shown {
  if (shown.view === 'go-shopping' && isOnTrip) return LIST_FOCUSING_THE_TRIP;
  const isStoreGone =
    shown.view === 'store-sheet' &&
    shown.storeId !== undefined &&
    findStore(stores, shown.storeId) === undefined;
  return isStoreGone ? { view: 'go-shopping' } : shown;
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

interface ListPlaceProps {
  /** The trip whose list it is, or undefined for the whole list. */
  readonly trip: TripOn | undefined;
  readonly run: ActionRunner['run'];
  readonly focus: ListFocus;
  /** Shows a sheet in the list's place, or the list with the focus elsewhere. */
  readonly onShow: (shown: Shown) => void;
}

interface ListViewProps extends ListPlaceProps {
  readonly items: readonly LocalItem[];
  readonly stores: readonly LocalStore[];
  /** Whether an edit sheet is open in its place, under which the wall's stays mounted, hidden. */
  readonly isHidden: boolean;
}

/** The list, under the phone's buttons, and on the wall in its place beside the staples. */
function ListView({
  items,
  stores,
  isHidden,
  run,
  focus,
  onShow,
  ...place
}: ListViewProps) {
  const layout = useGroceryLayout();
  const actions = useGroceryActions();
  const { placed, takeTap } = useSteadyRows(items);
  const list: ItemListProps = {
    items,
    placed,
    stores,
    onToggle: (item) => {
      if (!takeTap(item)) return;
      // Voided because run() never rejects: what went wrong shows in the
      // alert.
      void run(() => toggle(actions, item));
    },
    onEdit: (item) => {
      onShow({ view: 'edit-sheet', itemId: item.id, isRemoving: false });
    },
    focusedEdit: focus.kind === 'edit' ? focus : undefined,
  };
  if (layout === 'wall') {
    return (
      <WallPanes items={items} stores={stores} run={run} isHidden={isHidden}>
        <ItemList {...list} />
      </WallPanes>
    );
  }
  return (
    <PhoneList {...place} list={list} run={run} focus={focus} onShow={onShow} />
  );
}

interface PhoneListProps extends ListPlaceProps {
  readonly list: ItemListProps;
}

/**
 * The phone's list: the whole one, under Add an item and Go shopping, or while
 * it's on a trip the trip's, under Done shopping and Add an item. Each is a
 * view of its own, so that the one that takes the other's place settles.
 */
function PhoneList({ list, trip, run, focus, onShow }: PhoneListProps) {
  const actions = useGroceryActions();
  const { target } = useLayoutStyles();
  const finishTrip = async (): Promise<void> => {
    if (await run(() => actions.endTrip())) onShow(LIST_FOCUSING_GO_SHOPPING);
  };
  const addAnItem = (
    <button
      type="button"
      ref={addAnItemRef(focus, list, trip)}
      onClick={() => {
        onShow({ view: 'add-sheet' });
      }}
      className={`${BUTTON} ${target}`}
    >
      Add an item
    </button>
  );
  if (trip !== undefined) {
    return (
      <TripList
        {...list}
        trip={trip}
        takesFocus={focus.kind === 'trip'}
        onDone={() => {
          // Voided because run() never rejects, as above.
          void finishTrip();
        }}
      >
        {addAnItem}
      </TripList>
    );
  }
  return (
    <div className="flex animate-settle flex-col gap-6">
      <div className="flex flex-wrap gap-4">
        {addAnItem}
        <button
          type="button"
          ref={focus.kind === 'go-shopping' ? focusOnMount : undefined}
          onClick={() => {
            onShow({ view: 'go-shopping' });
          }}
          className={`${QUIET_BUTTON} px-4 ${target}`}
        >
          Go shopping
        </button>
      </div>
      <ItemList {...list} />
    </div>
  );
}

/**
 * What focuses the phone's Add an item, if anything: the add sheet and a
 * removal leave the focus there. So does an edit on a trip that has sent the
 * item to another store, because the row whose Edit would have taken it isn't
 * on the trip's list.
 */
function addAnItemRef(
  focus: ListFocus,
  { placed, stores }: ItemListProps,
  trip: TripOn | undefined,
): FocusedEdit['ref'] | undefined {
  if (focus.kind === 'add-an-item') return focusOnMount;
  if (focus.kind !== 'edit' || trip === undefined) return undefined;
  const edited = placed.find(({ id }) => id === focus.itemId);
  const isElsewhere =
    edited !== undefined && !isToGetAt(trip.store, edited, stores);
  return isElsewhere ? focus.ref : undefined;
}

interface WallPanesProps {
  readonly items: readonly LocalItem[];
  readonly stores: readonly LocalStore[];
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
function WallPanes({ items, stores, run, isHidden, children }: WallPanesProps) {
  const [name, setName] = useState('');
  return (
    <div
      hidden={isHidden}
      className="flex min-h-0 flex-1 animate-settle flex-col gap-6"
    >
      <AddItemForm
        stores={stores}
        run={run}
        name={name}
        onNameChange={setName}
      />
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

/**
 * The list as an edit sheet leaves it: with that row's Edit focused once the
 * item is kept, and focused as a removal leaves it once it's removed. Only
 * while what's shown is still that item's sheet, as withRemoving checks too:
 * a removal can answer after its sheet has closed by itself, and by then
 * another item's sheet, one of the phone's views or the list with its own focus
 * may have taken the sheet's place, which the late answer leaves as it is.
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
