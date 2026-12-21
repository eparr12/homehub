import { type ReactNode, useState } from 'react';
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
import { ItemList } from './ItemList.tsx';
import {
  type GroceryLayout,
  GroceryLayoutContext,
  useGroceryLayout,
  useLayoutStyles,
} from './layout.ts';
import { SyncLine } from './SyncStatus.tsx';
import { type ActionRunner, useActionRunner } from './use-action-runner.ts';

/**
 * What the phone shows below the alert: the list as it first shows, the add
 * form in the list's place, or the list again once the form is left.
 */
type PhoneShown = 'list' | 'sheet' | 'list-again';

interface GroceryViewProps {
  readonly layout: GroceryLayout;
}

/**
 * The grocery list on one screen. Until the list and the device have both
 * been read, it says it's loading. Then it shows the sync line, an alert for
 * a change that didn't go through, and one of three: the form that names the
 * device, the first thing a device asks, even before its first sync; a note,
 * while the device has its name but not the short name its first sync brings;
 * or the list, once it has both, since an action before then would only
 * answer not-set-up, with the form that adds an item.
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
      <SyncLine />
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
  return <ListAndForm items={items} run={run} />;
}

interface ListAndFormProps {
  readonly items: readonly LocalItem[];
  readonly run: ActionRunner['run'];
}

/** The list, with the add form above it on the wall, and behind a button on the phone. */
function ListAndForm({ items, run }: ListAndFormProps) {
  const layout = useGroceryLayout();
  const actions = useGroceryActions();
  const list = (
    <ItemList
      items={items}
      onToggle={(item) => {
        // Voided because run() never rejects: what went wrong shows in the
        // alert.
        void run(() => toggle(actions, item));
      }}
    />
  );
  if (layout === 'phone') return <PhoneSheet list={list} run={run} />;
  return (
    <div className="flex flex-col gap-6">
      <AddItemForm run={run} />
      {list}
    </div>
  );
}

interface PhoneSheetProps {
  readonly list: ReactNode;
  readonly run: ActionRunner['run'];
}

/**
 * The phone's list under "Add an item", which opens the add form in the
 * list's place, as a sheet, not a layer over it: on the wall the view will sit
 * in a card's dialog, which a second layer would trap focus inside twice.
 * Back to the list shows the list again, with "Add an item" focused as it was
 * when the sheet opened; as the list first shows, nothing takes focus.
 */
function PhoneSheet({ list, run }: PhoneSheetProps) {
  const [shown, setShown] = useState<PhoneShown>('list');
  const styles = useLayoutStyles();
  if (shown === 'sheet') {
    return (
      <div className="flex flex-col gap-6">
        <AddItemForm run={run} />
        <button
          type="button"
          onClick={() => {
            setShown('list-again');
          }}
          className={`${QUIET_BUTTON} self-start px-4 ${styles.target}`}
        >
          Back to the list
        </button>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-6">
      <button
        type="button"
        ref={shown === 'list-again' ? focusOnMount : undefined}
        onClick={() => {
          setShown('sheet');
        }}
        className={`${BUTTON} self-start ${styles.target}`}
      >
        Add an item
      </button>
      {list}
    </div>
  );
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
