import type { GroceryIntent } from '../../../shared/grocery/intents.ts';
import { INVALID_MUTATION_REASON } from '../../../shared/grocery/sync.ts';
import type {
  GroceryActionReason,
  StapleAdded,
} from '../../data/grocery-actions.ts';
import type { RejectedChange } from '../../data/grocery-db.ts';
import type { SyncStopReason } from '../../data/sync-manager.ts';
import type { SyncStatus } from '../../data/use-sync-status.ts';
import { CATEGORY_LABELS, listedCategory } from './categories.ts';

/** U+00D7, between a name and a quantity above 1. */
export const TIMES = '×';

const A_MINUTE_MS = 60_000;
const MINUTES_IN_AN_HOUR = 60;
const HOURS_IN_A_DAY = 24;
const HTTP_UNAUTHORIZED = 401;

/** What describeSync reads of useSyncStatus's answer. */
type SyncTimes = Pick<SyncStatus, 'waiting' | 'waitingSince' | 'lastSyncedAt'>;

/**
 * How long ago an instant was, in a quiet line read at a glance, so it's
 * coarse: just now under a minute, then whole minutes, hours or days. An
 * instant later than nowMs, as a clock set back can leave, is just now.
 */
export function describeAge(nowMs: number, instant: string): string {
  const time = Date.parse(instant);
  if (Number.isNaN(time)) return "at a time this version can't read";
  const minutes = Math.floor((nowMs - time) / A_MINUTE_MS);
  if (minutes < 1) return 'just now';
  if (minutes < MINUTES_IN_AN_HOUR) return `${String(minutes)} min ago`;
  const hours = Math.floor(minutes / MINUTES_IN_AN_HOUR);
  if (hours < HOURS_IN_A_DAY) return `${String(hours)} h ago`;
  const days = Math.floor(hours / HOURS_IN_A_DAY);
  return days === 1 ? '1 day ago' : `${String(days)} days ago`;
}

/**
 * Where the sync stands, in the quiet line beside the list: when it last went
 * through, or that it never has, offline or not, and then how many changes
 * wait to go out and how old the oldest is.
 */
export function describeSync(
  status: SyncTimes,
  isOffline: boolean,
  nowMs: number,
): string {
  const lastSync = describeLastSync(status.lastSyncedAt, isOffline, nowMs);
  // The oldest waiting change's time, there exactly when a change waits.
  if (status.waitingSince === undefined) return lastSync;
  const age = describeAge(nowMs, status.waitingSince);
  const waiting =
    status.waiting === 1
      ? `1 change waiting to go out, made ${age}.`
      : `${String(status.waiting)} changes waiting to go out, the oldest made ${age}.`;
  return `${lastSync} ${waiting}`;
}

function describeLastSync(
  lastSyncedAt: string | undefined,
  isOffline: boolean,
  nowMs: number,
): string {
  if (lastSyncedAt === undefined) {
    return isOffline ? 'Offline, never synced.' : 'Not synced yet.';
  }
  const age = describeAge(nowMs, lastSyncedAt);
  return isOffline ? `Offline, last synced ${age}.` : `Synced ${age}.`;
}

/** Why the sync has stopped, which the screens show beside Try again. */
export function describeStop(stop: SyncStopReason): string {
  if (stop.kind === 'unreadable') {
    return "Sync has stopped: the server sent an answer this version can't read. Reload the app to get the new version.";
  }
  if (stop.status === HTTP_UNAUTHORIZED) {
    return "Sync has stopped: this device's Tailscale login isn't allowed to use HomeHub.";
  }
  return `Sync has stopped: the server refused a request (${String(stop.status)}).`;
}

/**
 * What a change the server refused tried, and why it didn't go through.
 * itemName is the item's name on the server's row, a deleted item's too, or
 * undefined while the device has no such row; an AddItem carries its own. A
 * change to a staple names neither: its ID can be an item's too, whose name
 * the staple may not have. A change to a store names it only by a name that the
 * change carries.
 */
export function describeRejected(
  change: Pick<RejectedChange, 'intent' | 'reason'>,
  itemName: string | undefined,
): string {
  const tried = describeAttempt(change.intent, itemName ?? 'an item');
  return `${tried} didn't go through: ${describeReason(change.reason)}.`;
}

function describeAttempt(intent: GroceryIntent, itemName: string): string {
  switch (intent.intent) {
    case 'AddItem':
      return `Adding ${intent.name}`;
    case 'MarkPurchased':
      return `Checking off ${itemName}`;
    case 'NeedAgain':
      return `Putting ${itemName} back on the list`;
    case 'SetQuantity':
      return `Changing the quantity of ${itemName} to ${String(intent.quantity)}`;
    case 'EditNotes':
      return `Changing the notes of ${itemName}`;
    case 'DeleteItem':
      return `Removing ${itemName}`;
    case 'RenameItem':
      return `Renaming ${itemName} to ${intent.name}`;
    case 'SetCategory':
      // Through listedCategory, as the list names it: a rollback can leave a
      // newer app's move to a category this version doesn't know.
      return `Moving ${itemName} to ${CATEGORY_LABELS[listedCategory(intent.category)]}`;
    case 'PinStaple':
      return 'Pinning a staple';
    case 'HideStaple':
      return 'Hiding a staple';
    case 'RankStaple':
      return 'Putting a staple back in the ranking';
    case 'SetStore':
      return `Changing the store of ${itemName}`;
    case 'AddStore':
      return `Adding the store ${intent.name}`;
    case 'RenameStore':
      return `Renaming a store to ${intent.name}`;
    case 'SetAisleOrder':
      return "Changing a store's aisles";
    case 'DeleteStore':
      return 'Removing a store';
    default:
      // A newer app's intent, which a rollback can leave in the outbox: the
      // outbox's type can't tell.
      return 'A change';
  }
}

// The reason is text, because a newer server may give one this version
// doesn't know, which the sentence keeps as it came.
function describeReason(reason: string): string {
  switch (reason) {
    case 'item-deleted':
      return 'it had been removed on another device';
    case 'item-not-found':
      return 'the server has no such item';
    case 'item-exists':
      return "it's already on the list";
    case 'staple-not-found':
      return 'the server has no such staple';
    case 'store-not-found':
      return 'the server has no such store';
    case 'store-deleted':
      return 'the store had been removed on another device';
    case 'store-exists':
      return 'the store is there already';
    case INVALID_MUTATION_REASON:
      return "the server couldn't read the change";
    default:
      return `the server refused it (${reason})`;
  }
}

/** What a tap on a staple did, which the wall says for a moment. */
export function describeStapleAdded(
  name: string,
  { kind, quantity }: Pick<StapleAdded, 'kind' | 'quantity'>,
): string {
  if (kind === 'one-more') {
    return `${name}: now ${String(quantity)} on the list.`;
  }
  return quantity > 1
    ? `Added ${name} ${TIMES} ${String(quantity)}.`
    : `Added ${name}.`;
}

/**
 * Why there's no staple to show: none has what's typed in its name, or with
 * nothing typed, there's none to offer.
 */
export function describeNoStaples(typed: string): string {
  const name = typed.trim();
  return name === ''
    ? 'No staples to show. Whatever you check off shows up here.'
    : `No staple has “${name}” in its name. Add puts it on the list.`;
}

/** How many needed items, one or more, a trip leaves out for other stores. */
export function describeElsewhere(count: number): string {
  return count === 1
    ? 'Not shown: 1 item for another store.'
    : `Not shown: ${String(count)} items for other stores.`;
}

/** Whether the wall will say that this phone is shopping, before its trip starts. */
export function describeWallNotice(isOffline: boolean): string {
  return isOffline
    ? "No signal, so the wall won't say that you're shopping."
    : "The wall will say that you're shopping, until you tap Done shopping.";
}

/**
 * Where one of us is shopping, for the wall. storeName is undefined for a store
 * that the wall doesn't have.
 */
export function describeShopping(storeName: string | undefined): string {
  return storeName === undefined
    ? 'One of us is shopping.'
    : `Shopping at ${storeName}.`;
}

/** Why an action turned a change down, or did only a part of what was asked. */
export function describeRefusal(reason: GroceryActionReason): string {
  // No default: a reason added to the union fails the typecheck until it has
  // a sentence (TS2366).
  switch (reason) {
    case 'item-deleted':
    case 'item-not-found':
      return 'That item is no longer on the list.';
    case 'item-exists':
      return 'That item is already on the list.';
    case 'staple-not-found':
      return 'That staple is no longer in the catalog.';
    case 'store-not-found':
    case 'store-deleted':
      return 'That store has been removed.';
    case 'store-exists':
      return 'That store is there already.';
    case 'not-set-up':
      return "This device can't change the list until it has a name and has synced once.";
    case 'invalid-input':
      return "That value isn't allowed.";
    case 'wall-not-told':
      return "Your trip has started, but the wall couldn't be told, so it won't say that you're shopping.";
  }
}
