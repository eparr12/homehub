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
import {
  applyStoreIntent,
  isStoreIntent,
} from '../../shared/grocery/stores.ts';
import { type GroceryDb, readMeta } from './grocery-db.ts';
import type { LocalItem } from './local-item.ts';
import type { Now } from './now.ts';
import { chooseQuickAdd, countNeeded, type QuickAddKind } from './quick-add.ts';
import {
  applyToLocalItem,
  currentItem,
  currentStaples,
  currentStores,
  refreshItems,
} from './replay.ts';
import { queueEnd } from './shopping-session.ts';

/**
 * Why an action turned a change down, having written nothing: the reducers'
 * reasons, a device without its short name or its device name, or input the
 * intent schema refuses. And why a trip that has started is on this device
 * alone: the server wasn't told of it, so the wall doesn't say so.
 */
export type GroceryActionReason =
  RejectionReason | 'not-set-up' | 'invalid-input' | 'wall-not-told';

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
  /** The store that it's for, or undefined for any. */
  readonly storeId?: string;
}

/** A new store as its sheet gives it, before the intent schema reads it. */
export interface NewStore {
  readonly name: string;
  /** Keys of GROCERY_CATEGORIES, in the order that we pass them there. */
  readonly aisleOrder: readonly string[];
}

/** A staple as a tap adds it: its name, and the category for a new item. */
export type StapleToAdd = Pick<NewItem, 'name' | 'category'>;

/** What a tap on a staple did. */
export interface StapleAdded {
  readonly ok: true;
  readonly kind: QuickAddKind;
  /** How many of the staple the list asks for from then on. */
  readonly quantity: number;
}

/** What addStaple answers: what the tap did, or why it was turned down. */
export type AddStapleResult =
  StapleAdded | Extract<GroceryActionResult, { readonly ok: false }>;

/**
 * The screens' only way to change the list, the staples and the stores
 * (WEB-4). A change applies with the shared reducer on top of what the device
 * shows, and its outbox entry and the screens' row are written in one
 * transaction (SYNC-1, SYNC-3). A staple's has no row to write, and nor has a
 * store's: currentStaples and currentStores apply its entry. A trip is this
 * device's own, and no change to the list, so it's never in the outbox. What
 * the server hears of it is its shopping session: tellOfTrip starts that, and
 * the end of one waits in meta for the next sync (shopping-session.ts).
 */
export interface GroceryActions {
  readonly addItem: (item: NewItem) => Promise<GroceryActionResult>;
  /**
   * Puts one of the staple on the list, as chooseQuickAdd says: one more of a
   * needed item of its name, a bought one back as it was, or a new item.
   */
  readonly addStaple: (staple: StapleToAdd) => Promise<AddStapleResult>;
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
  /** Has the item bought at the store with that ID, or at any for undefined. */
  readonly setStore: (
    itemId: string,
    storeId: string | undefined,
  ) => Promise<GroceryActionResult>;
  /** Puts the staple with this ID ahead of every ranked one. */
  readonly pinStaple: (stapleId: string) => Promise<GroceryActionResult>;
  /** Takes the staple out of the ones that are offered. */
  readonly hideStaple: (stapleId: string) => Promise<GroceryActionResult>;
  /** Gives a pinned or a hidden staple back to the ranking. */
  readonly rankStaple: (stapleId: string) => Promise<GroceryActionResult>;
  readonly addStore: (store: NewStore) => Promise<GroceryActionResult>;
  readonly renameStore: (
    storeId: string,
    name: string,
  ) => Promise<GroceryActionResult>;
  /** Puts the store's aisles in this order, in place of the one it has. */
  readonly setAisleOrder: (
    storeId: string,
    aisleOrder: readonly string[],
  ) => Promise<GroceryActionResult>;
  /** Removes the store. Its items keep its ID, which stands for any store from then on. */
  readonly deleteStore: (storeId: string) => Promise<GroceryActionResult>;
  /**
   * Puts this device on a trip to the store, from now on, in place of any that
   * it's on, with a new ID for its shopping session. It tells nobody.
   */
  readonly startTrip: (storeId: string) => Promise<GroceryActionResult>;
  /** Ends the trip that this device is on, if it's on one, and its shopping session with it. */
  readonly endTrip: () => Promise<GroceryActionResult>;
  /** Ends the shopping session with this ID, whoever's it is, and leaves this device's own trip on. */
  readonly endSession: (sessionId: string) => Promise<GroceryActionResult>;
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
  /** Called after the transaction that put a change in the outbox, or an end in meta, commits. */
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

// What a tap on a staple comes to: the change that it queues, and what
// addStaple answers once that has gone through.
interface StapleTap {
  readonly fields: IntentFields;
  readonly added: StapleAdded;
}

// The item that a tap on a staple makes, when the list has none of its name.
const FIRST_QUANTITY = 1;
const NO_NOTES = '';

/** Creates the actions over the device's database. */
export function createGroceryActions(
  dependencies: GroceryActionsDependencies,
): GroceryActions {
  const { db, now, newId, onQueued } = dependencies;
  const tables = [db.meta, db.serverItems, db.outbox, db.items];
  // Called only once a change's transaction has committed, so that whatever
  // onQueued starts finds the entry.
  const answer = (outcome: ChangeOutcome): GroceryActionResult => {
    if (!outcome.queued) return outcome.result;
    onQueued();
    return OK;
  };
  const change = async (fields: IntentFields): Promise<GroceryActionResult> =>
    answer(
      await db.transaction('rw', tables, () =>
        queueChange(fields, dependencies),
      ),
    );
  const addStaple = async (staple: StapleToAdd): Promise<AddStapleResult> => {
    // The choice in the change's own transaction, so that a second tap at once
    // sees what the first one wrote.
    const { tap, outcome } = await db.transaction('rw', tables, async () => {
      // Read once, and before the change: the answer's number comes from this
      // read too, because Dexie can fail one made after queueChange (sync.md).
      const items = await db.items.toArray();
      const chosen = readTap(items, staple, newId);
      return {
        tap: chosen,
        outcome: await queueChange(chosen.fields, dependencies),
      };
    });
    const result = answer(outcome);
    return result.ok ? tap.added : result;
  };
  return {
    addStaple,
    addItem: ({ name, category, quantity, notes, storeId }) =>
      change({
        intent: 'AddItem',
        itemId: newId(),
        name,
        category,
        quantity,
        notes,
        storeId,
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
    setStore: (itemId, storeId) =>
      change({ intent: 'SetStore', itemId, storeId: storeId ?? null }),
    pinStaple: (stapleId) => change({ intent: 'PinStaple', itemId: stapleId }),
    hideStaple: (stapleId) =>
      change({ intent: 'HideStaple', itemId: stapleId }),
    rankStaple: (stapleId) =>
      change({ intent: 'RankStaple', itemId: stapleId }),
    addStore: ({ name, aisleOrder }) =>
      change({ intent: 'AddStore', itemId: newId(), name, aisleOrder }),
    renameStore: (storeId, name) =>
      change({ intent: 'RenameStore', itemId: storeId, name }),
    setAisleOrder: (storeId, aisleOrder) =>
      change({ intent: 'SetAisleOrder', itemId: storeId, aisleOrder }),
    deleteStore: (storeId) =>
      change({ intent: 'DeleteStore', itemId: storeId }),
    startTrip: async (storeId) => {
      const startedAt = instantAt(now());
      const sessionId = newId();
      await db.meta.put({
        key: 'trip',
        value: { storeId, startedAt, sessionId },
      });
      return OK;
    },
    endTrip: async () => {
      if (await deleteTrip(db)) onQueued();
      return OK;
    },
    endSession: async (sessionId) => {
      await db.transaction('rw', db.meta, async () => {
        await queueEnd(db, sessionId);
      });
      onQueued();
      return OK;
    },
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
 * Deletes the trip and queues its session's end, in one transaction: once the
 * trip is gone, nothing else knows that session's ID. Answers whether there was
 * an end to queue, which a trip that has no session leaves none of.
 */
function deleteTrip(db: GroceryDb): Promise<boolean> {
  return db.transaction('rw', db.meta, async () => {
    const trip = await readMeta(db, 'trip');
    await db.meta.delete('trip');
    if (trip?.sessionId === undefined) return false;
    await queueEnd(db, trip.sessionId);
    return true;
  });
}

/**
 * Reads a tap on a staple as a change to the screens' items, with how many of
 * it they ask for once it's made. One more is an absolute number, as the
 * stepper's is.
 */
function readTap(
  items: readonly LocalItem[],
  { name, category }: StapleToAdd,
  newId: () => string,
): StapleTap {
  const choice = chooseQuickAdd(items, name);
  switch (choice.kind) {
    case 'one-more':
      return {
        fields: {
          intent: 'SetQuantity',
          itemId: choice.item.id,
          quantity: choice.item.quantity + 1,
        },
        added: {
          ok: true,
          kind: choice.kind,
          quantity: countNeeded(items, name) + 1,
        },
      };
    case 'back':
      return {
        fields: { intent: 'NeedAgain', itemId: choice.item.id },
        added: { ok: true, kind: choice.kind, quantity: choice.item.quantity },
      };
    case 'new':
      return {
        fields: {
          intent: 'AddItem',
          itemId: newId(),
          name,
          category,
          quantity: FIRST_QUANTITY,
          notes: NO_NOTES,
        },
        added: { ok: true, kind: choice.kind, quantity: FIRST_QUANTITY },
      };
  }
}

/**
 * Inside the action's transaction: reads the intent, previews it, and when it
 * changes its item, its staple or its store, queues it and writes the screens'
 * row of an item with it.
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
  if (!isStapleIntent(intent) && !isStoreIntent(intent)) {
    await refreshItems(db, [intent.itemId]);
  }
  return { queued: true };
}

/**
 * Applies the intent to its staple or its store, or as the device's short name
 * to its item, as the device shows it. No change is the very one back, never
 * told by updatedAt, which two changes made in one millisecond share.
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
  if (isStoreIntent(intent)) {
    const stores = await currentStores(db);
    const store = stores.find(({ id }) => id === intent.itemId);
    const outcome = applyStoreIntent(store, intent);
    return outcome.ok
      ? { ok: true, isChange: outcome.store !== store }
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
    occurredAt: instantAt(now()),
    device: deviceName,
  });
  return intent.success ? intent.data : undefined;
}

/** The instant at that many milliseconds, with three fraction digits always, as one needs (sync.md, One spelling). */
function instantAt(milliseconds: number): string {
  return new Date(milliseconds).toISOString();
}
