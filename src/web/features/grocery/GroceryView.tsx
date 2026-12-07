import type {
  GroceryActionResult,
  GroceryActions,
} from '../../data/grocery-actions.ts';
import type { LocalItem } from '../../data/local-item.ts';
import { type Device, useDevice } from '../../data/use-device.ts';
import { useGroceryActions } from '../../data/use-grocery-actions.ts';
import { useGroceryItems } from '../../data/use-grocery-items.ts';
import { DeviceNameForm } from './DeviceNameForm.tsx';
import { ItemList } from './ItemList.tsx';
import {
  type GroceryLayout,
  GroceryLayoutContext,
  useLayoutStyles,
} from './layout.ts';
import { SyncLine } from './SyncStatus.tsx';
import { type ActionRunner, useActionRunner } from './use-action-runner.ts';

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
 * answer not-set-up.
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
    <div className={`flex flex-col gap-4 ${styles.text}`}>
      <div>
        <SyncLine />
        <p role="alert" className="font-semibold">
          {runner.problem}
        </p>
      </div>
      <DeviceContent items={items} device={device} run={runner.run} />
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
  return (
    <ItemList
      items={items}
      onToggle={(item) => {
        // Voided because run() never rejects: what went wrong shows in the
        // alert.
        void run(() => toggle(actions, item));
      }}
    />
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
