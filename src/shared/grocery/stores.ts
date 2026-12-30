import type { GroceryIntent, StoreIntent } from './intents.ts';
import type { RejectionReason } from './reducer.ts';

/**
 * A store that we shop at, as the server's pull sends it. Its order is text,
 * and not this version's categories, so that a device's copy of a store that a
 * newer server sent is one too (local-store.ts). It's an alias because a store
 * that a device adds goes among those copies, whose type allows any further
 * field, and TypeScript takes no interface for such a type.
 */
export type Store = Readonly<{
  id: string;
  name: string;
  /** The keys of the categories in the order in which we pass them there. */
  aisleOrder: readonly string[];
  /** Pulls return removed stores too, as tombstones (SYNC-6). */
  isDeleted: boolean;
}>;

/**
 * The store as an intent leaves it, or why the intent is refused (TS-7). An
 * added one is this version's own, whatever kind of store the caller holds.
 */
export type ApplyStoreIntentResult<S extends Store> =
  | { readonly ok: true; readonly store: S | Store }
  | { readonly ok: false; readonly reason: RejectionReason };

type AddStore = Extract<StoreIntent, { intent: 'AddStore' }>;
// The intents that change a store that's already there.
type StoreChange = Exclude<StoreIntent, { intent: 'AddStore' }>;

// Every intent for a store, by name. One that StoreIntent gains fails the
// typecheck until it's here.
const STORE_INTENTS = {
  AddStore: true,
  RenameStore: true,
  SetAisleOrder: true,
  DeleteStore: true,
} as const satisfies Record<StoreIntent['intent'], true>;

/** Whether an intent is for a store, which applyStoreIntent applies. */
export function isStoreIntent(intent: GroceryIntent): intent is StoreIntent {
  return Object.hasOwn(STORE_INTENTS, intent.intent);
}

/**
 * Applies an intent to the store it names, the one whose id is the intent's
 * itemId, or undefined when there is none: the one definition of what each
 * intent for a store does, which the client and the server both call (SYNC-3).
 * No change returns the store it was given, as applyIntent does an item, so a
 * caller can tell the two apart with ===. The table it follows is in
 * docs/project-overview.md, under What each intent does.
 */
export function applyStoreIntent<S extends Store>(
  store: S | undefined,
  intent: StoreIntent,
): ApplyStoreIntentResult<S> {
  if (store !== undefined && store.id !== intent.itemId) {
    // The caller looked up the wrong store: a bug, not an outcome (TS-7).
    throw new Error("applyStoreIntent's store isn't the one the intent names");
  }
  if (intent.intent === 'AddStore') {
    // An ID is never used twice, so a removed store's ID is taken too.
    return store === undefined
      ? { ok: true, store: addedStore(intent) }
      : { ok: false, reason: 'store-exists' };
  }
  if (store === undefined) return { ok: false, reason: 'store-not-found' };
  if (store.isDeleted) {
    return intent.intent === 'DeleteStore'
      ? { ok: true, store }
      : { ok: false, reason: 'store-deleted' };
  }
  return { ok: true, store: changedStore(store, intent) };
}

/** The new store an AddStore describes. */
function addedStore(intent: AddStore): Store {
  return {
    id: intent.itemId,
    name: intent.name,
    aisleOrder: intent.aisleOrder,
    isDeleted: false,
  };
}

// No default branch, for the reason that applyIntent's switch has none.
function changedStore<S extends Store>(store: S, intent: StoreChange): S {
  switch (intent.intent) {
    case 'RenameStore':
      return store.name === intent.name
        ? store
        : { ...store, name: intent.name };
    case 'SetAisleOrder':
      return isSameOrder(store.aisleOrder, intent.aisleOrder)
        ? store
        : { ...store, aisleOrder: intent.aisleOrder };
    case 'DeleteStore':
      // A tombstone keeps every other field (SYNC-6).
      return { ...store, isDeleted: true };
  }
}

function isSameOrder(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((aisle, index) => aisle === b[index]);
}
