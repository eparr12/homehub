import { useState } from 'react';
import { focusOnMount } from '../../components/focus-on-mount.ts';
import type {
  GroceryActionResult,
  GroceryActions,
} from '../../data/grocery-actions.ts';
import type { LocalItem } from '../../data/local-item.ts';
import { type Device, useDevice } from '../../data/use-device.ts';
import { useGroceryActions } from '../../data/use-grocery-actions.ts';
import { useGroceryItems } from '../../data/use-grocery-items.ts';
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
import { RejectedChanges } from './RejectedChanges.tsx';
import { SyncStatus } from './SyncStatus.tsx';
import { type ActionRunner, useActionRunner } from './use-action-runner.ts';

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
 * of the list and of the wall's add form.
 */
type Shown =
  | { readonly view: 'list'; readonly focus: ListFocus }
  | { readonly view: 'add-sheet' }
  | { readonly view: 'edit-sheet'; readonly itemId: string };

const FOCUS_NOTHING: ListFocus = { kind: 'nothing' };
const LIST_FOCUSING_NOTHING: Shown = { view: 'list', focus: FOCUS_NOTHING };
const LIST_FOCUSING_ADD_AN_ITEM: Shown = {
  view: 'list',
  focus: { kind: 'add-an-item' },
};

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
 * before then would only answer not-set-up, with the form that adds an item
 * and each item's edit sheet.
 */
export function GroceryView({ layout }: GroceryViewProps) {
  return (
    <GroceryLayoutContext value={layout}>
      <GroceryContent />
    </GroceryLayoutContext>
  );
}

function GroceryContent() {
  const items = useGroceryItems();
  const device = useDevice();
  const runner = useActionRunner();
  const styles = useLayoutStyles();
  if (items === undefined || device === undefined) {
    return (
      <p role="status" className={styles.text}>
        Loading the list…
      </p>
    );
  }
  return (
    <div className={`flex flex-col ${styles.text}`}>
      {/* Above the name form too: a login that isn't allowed stops a new
          device's first sync, before it has a short name. */}
      <SyncStatus />
      <RejectedChanges run={runner.run} />
      {/* Pinned to the top of the screen, so that it shows wherever the list
          was tapped. It stays pinned only inside its parent, so it's a child
          of the whole view, not of a block with the line. */}
      <p role="alert" className="sticky top-0 z-10 bg-surface font-semibold">
        {runner.problem}
      </p>
      {/* A margin, not the column's gap, so that an empty alert adds no space. */}
      <div className="mt-4">
        <DeviceContent items={items} device={device} run={runner.run} />
      </div>
    </div>
  );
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
      <p>
        This device hasn't reached HomeHub yet. The list appears, and can be
        changed, once it has synced.
      </p>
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
 * on the wall the view will sit in a card's dialog, which a second layer
 * would trap focus inside twice. The edited item is found in the live list
 * at every render, so the sheet closes by itself once another device's
 * removal of it arrives.
 */
function ListAndSheets({ items, run }: ListAndSheetsProps) {
  const layout = useGroceryLayout();
  const [shown, setShown] = useState<Shown>(LIST_FOCUSING_NOTHING);
  const edited =
    shown.view === 'edit-sheet'
      ? items.find((item) => item.id === shown.itemId)
      : undefined;
  if (edited !== undefined) {
    return (
      <EditItemPanel
        key={edited.id}
        item={edited}
        run={run}
        onDone={(outcome) => {
          setShown(listAfterEdit(outcome, edited.id, layout));
        }}
      />
    );
  }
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
  return (
    <ListView
      items={items}
      run={run}
      focus={shown.view === 'list' ? shown.focus : FOCUS_NOTHING}
      onShow={setShown}
    />
  );
}

interface ListViewProps {
  readonly items: readonly LocalItem[];
  readonly run: ActionRunner['run'];
  readonly focus: ListFocus;
  /** Shows a sheet in the list's place. */
  readonly onShow: (shown: Shown) => void;
}

/** The list, under "Add an item" on the phone, and under the add form on the wall. */
function ListView({ items, run, focus, onShow }: ListViewProps) {
  const layout = useGroceryLayout();
  const actions = useGroceryActions();
  const styles = useLayoutStyles();
  const list = (
    <ItemList
      items={items}
      onToggle={(item) => {
        // Voided because run() never rejects: what went wrong shows in the
        // alert.
        void run(() => toggle(actions, item));
      }}
      onEdit={(item) => {
        onShow({ view: 'edit-sheet', itemId: item.id });
      }}
      focusedEdit={focus.kind === 'edit' ? focus : undefined}
    />
  );
  if (layout === 'wall') {
    return (
      <div className="flex flex-col gap-6">
        <AddItemForm run={run} />
        {list}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-6">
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

interface AddSheetProps {
  readonly run: ActionRunner['run'];
  /** Shows the list again. */
  readonly onBack: () => void;
}

/** The phone's add form, in the list's place, with Back to the list under it. */
function AddSheet({ run, onBack }: AddSheetProps) {
  const styles = useLayoutStyles();
  return (
    <div className="flex flex-col gap-6">
      <AddItemForm run={run} />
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
 * item is kept; with "Add an item" focused once it's removed on the phone;
 * and with nothing focused once it's removed on the wall, whose add form's
 * name would bring up the touch keyboard.
 */
function listAfterEdit(
  outcome: EditOutcome,
  itemId: string,
  layout: GroceryLayout,
): Shown {
  if (outcome === 'kept') {
    return {
      view: 'list',
      focus: { kind: 'edit', itemId, ref: createFocusOnce() },
    };
  }
  return layout === 'phone' ? LIST_FOCUSING_ADD_AN_ITEM : LIST_FOCUSING_NOTHING;
}

/**
 * A ref callback that focuses the first element it's given and no other. A
 * row's element mounts again whenever the row moves to another section, as a
 * check-off on any device moves it, and focusOnMount would take the focus to
 * it each time.
 */
function createFocusOnce(): (element: HTMLElement | null) => void {
  let isUsed = false;
  return (element) => {
    if (isUsed || element === null) return;
    isUsed = true;
    element.focus();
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
