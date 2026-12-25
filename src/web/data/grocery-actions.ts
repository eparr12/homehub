import { deviceSchema } from '../../shared/grocery/fields.ts';
import {
  type GroceryIntent,
  groceryIntentSchema,
} from '../../shared/grocery/intents.ts';
import type { RejectionReason } from '../../shared/grocery/reducer.ts';
import {
  applyStapleIntent,
  isStapleIntent,
} from '../../shared/grocery/staples.ts';
import { type GroceryDb, readMeta } from './grocery-db.ts';
import type { Now } from './now.ts';
import {
  applyToLocalItem,
  currentItem,
  currentStaples,
  refreshItems,
} from './replay.ts';

/**
 * Why an action turned a change down, having written nothing: the reducers'
 * reasons, a device without its short name or its device name, or input the
 * intent schema refuses.
 */
export type GroceryActionReason =
  RejectionReason | 'not-set-up' | 'invalid-input';

/** What an action answers (TS-7): done, or turned down for a reason. */
export type GroceryActionResult<
  Reason extends GroceryActionReason = GroceryActionReason,
> = { readonly ok: true } | { readonly ok: false; readonly reason: Reason };

/** A new item as a screen's form gives it, before the intent schema reads it. */
export interface NewItem {
  readonly name: string;
  readonly category: string;
  readonly quantity: number;
  readonly notes: string;
}

/**
 * The screens' only way to change the list and the staples (WEB-4). A change
 * applies with the shared reducer on top of what the device shows, and its
 * outbox entry and the screens' row are written in one transaction (SYNC-1,
 * SYNC-3). A staple's has no row to write: currentStaples applies its entry.
 */
export interface GroceryActions {
  readonly addItem: (item: NewItem) => Promise<GroceryActionResult>;
  readonly markPurchased: (itemId: string) => Promise<GroceryActionResult>;
  readonly needAgain: (itemId: string) => Promise<GroceryActionResult>;
  readonly setQuantity: (
    itemId: string,
    quantity: number,
  ) => Promise<GroceryActionResult>;
  readonly editNotes: (
    itemId: string,
    notes: string,
  ) => Promise<GroceryActionResult>;
  readonly deleteItem: (itemId: string) => Promise<GroceryActionResult>;
  readonly renameItem: (
    itemId: string,
    name: string,
  ) => Promise<GroceryActionResult>;
  /** Moves the item to a category, a key of GROCERY_CATEGORIES. */
  readonly setCategory: (
    itemId: string,
    category: string,
  ) => Promise<GroceryActionResult>;
  /** Puts the staple with this ID ahead of every ranked one. */
  readonly pinStaple: (stapleId: string) => Promise<GroceryActionResult>;
  /** Takes the staple out of the ones that are offered. */
  readonly hideStaple: (stapleId: string) => Promise<GroceryActionResult>;
  /** Gives a pinned or a hidden staple back to the ranking. */
  readonly rankStaple: (stapleId: string) => Promise<GroceryActionResult>;
  /** Keeps the name that the device's changes carry, such as alex-phone. */
  readonly setDeviceName: (
    name: string,
  ) => Promise<GroceryActionResult<'invalid-input'>>;
  /** Removes one refused change, by its seq, from the ones the screens show. */
  readonly dismissRejected: (seq: number) => Promise<void>;
}

/** What the actions need from their caller (TS-11). */
export interface GroceryActionsDependencies {
  readonly db: GroceryDb;
  readonly now: Now;
  /** Makes a lowercase UUIDv7, as uuid's v7() does (TS-9). */
  readonly newId: () => string;
  /** Called after the transaction that put a change in the outbox commits. */
  readonly onQueued: () => void;
}

const OK = { ok: true } as const;
const NOT_SET_UP = { ok: false, reason: 'not-set-up' } as const;
const INVALID_INPUT = { ok: false, reason: 'invalid-input' } as const;

// An intent's own fields, as an action has them before the schema reads them.
interface IntentFields {
  readonly intent: GroceryIntent['intent'];
  readonly itemId: string;
  readonly [field: string]: unknown;
}

// What an intent comes to on top of what the device shows: whether it changes
// anything there, or why the reducer refuses it.
type Preview =
  | { readonly ok: true; readonly isChange: boolean }
  | { readonly ok: false; readonly reason: RejectionReason };

// What a change's transaction did: queued an entry, or answered without one.
type ChangeOutcome =
  | { readonly queued: true }
  | { readonly queued: false; readonly result: GroceryActionResult };

/** Creates the actions over the device's database. */
export function createGroceryActions(
  dependencies: GroceryActionsDependencies,
): GroceryActions {
  const { db, newId, onQueued } = dependencies;
  const change = async (fields: IntentFields): Promise<GroceryActionResult> => {
    const outcome = await db.transaction(
      'rw',
      [db.meta, db.serverItems, db.outbox, db.items],
      () => queueChange(fields, dependencies),
    );
    if (!outcome.queued) return outcome.result;
    // Only once the transaction has committed, so that whatever this starts
    // finds the entry.
    onQueued();
    return OK;
  };
  return {
    addItem: ({ name, category, quantity, notes }) =>
      change({
        intent: 'AddItem',
        itemId: newId(),
        name,
        category,
        quantity,
        notes,
      }),
    markPurchased: (itemId) => change({ intent: 'MarkPurchased', itemId }),
    needAgain: (itemId) => change({ intent: 'NeedAgain', itemId }),
    setQuantity: (itemId, quantity) =>
      change({ intent: 'SetQuantity', itemId, quantity }),
    editNotes: (itemId, notes) =>
      change({ intent: 'EditNotes', itemId, notes }),
    deleteItem: (itemId) => change({ intent: 'DeleteItem', itemId }),
    renameItem: (itemId, name) =>
      change({ intent: 'RenameItem', itemId, name }),
    setCategory: (itemId, category) =>
      change({ intent: 'SetCategory', itemId, category }),
    pinStaple: (stapleId) => change({ intent: 'PinStaple', itemId: stapleId }),
    hideStaple: (stapleId) =>
      change({ intent: 'HideStaple', itemId: stapleId }),
    rankStaple: (stapleId) =>
      change({ intent: 'RankStaple', itemId: stapleId }),
    setDeviceName: async (name) => {
      const deviceName = deviceSchema.safeParse(name);
      if (!deviceName.success) return INVALID_INPUT;
      await db.meta.put({ key: 'deviceName', value: deviceName.data });
      return OK;
    },
    dismissRejected: (seq) => db.rejected.delete(seq),
  };
}

/**
 * Inside the action's transaction: reads the intent, previews it, and when it
 * changes its item or its staple, queues it and writes the screens' row of an
 * item with it.
 */
async function queueChange(
  fields: IntentFields,
  dependencies: GroceryActionsDependencies,
): Promise<ChangeOutcome> {
  const { db } = dependencies;
  const shortName = await readMeta(db, 'shortName');
  const deviceName = await readMeta(db, 'deviceName');
  if (shortName === undefined || deviceName === undefined) {
    return { queued: false, result: NOT_SET_UP };
  }
  const intent = readIntent(fields, deviceName, dependencies);
  if (intent === undefined) return { queued: false, result: INVALID_INPUT };
  const preview = await previewChange(db, intent, shortName);
  if (!preview.ok) return { queued: false, result: preview };
  // The device already shows the change, which counts as done, as it does on
  // the server.
  if (!preview.isChange) return { queued: false, result: OK };
  await db.outbox.add({ intent });
  if (!isStapleIntent(intent)) await refreshItems(db, [intent.itemId]);
  return { queued: true };
}

/**
 * Applies the intent to its staple, or as the device's short name to its item,
 * as the device shows it. No change is the very one back, never told by
 * updatedAt, which two changes made in one millisecond share.
 */
async function previewChange(
  db: GroceryDb,
  intent: GroceryIntent,
  shortName: string,
): Promise<Preview> {
  if (isStapleIntent(intent)) {
    const staples = await currentStaples(db);
    const staple = staples.find(({ id }) => id === intent.itemId);
    const outcome = applyStapleIntent(staple, intent);
    return outcome.ok
      ? { ok: true, isChange: outcome.staple !== staple }
      : outcome;
  }
  // The outbox replayed over the server's row, a deleted item too, so that a
  // change to an item this device deleted is item-deleted, not item-not-found.
  const item = await currentItem(db, intent.itemId, shortName);
  const outcome = applyToLocalItem(item, intent, shortName);
  return outcome.ok ? { ok: true, isChange: outcome.item !== item } : outcome;
}

/**
 * The intent as groceryIntentSchema reads it, as the server will, with a new
 * mutation ID, the time now and the device's name, or undefined for input it
 * refuses. What it returns is what the action uses from then on: the schema
 * trims the name and the notes.
 */
function readIntent(
  fields: IntentFields,
  deviceName: string,
  { now, newId }: GroceryActionsDependencies,
): GroceryIntent | undefined {
  const intent = groceryIntentSchema.safeParse({
    ...fields,
    mutationId: newId(),
    // Three fraction digits always, as an instant needs (sync.md, One
    // spelling).
    occurredAt: new Date(now()).toISOString(),
    device: deviceName,
  });
  return intent.success ? intent.data : undefined;
}
