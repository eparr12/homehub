import {
  groceryIntentSchema,
  type ItemIntent,
} from '../../shared/grocery/intents.ts';
import type { GroceryItem } from '../../shared/grocery/item.ts';
import {
  applyIntent,
  type RejectionReason,
} from '../../shared/grocery/reducer.ts';
import {
  applyStapleIntent,
  isStapleIntent,
} from '../../shared/grocery/staples.ts';
import {
  applyStoreIntent,
  isStoreIntent,
} from '../../shared/grocery/stores.ts';
import { type GroceryDb, type OutboxEntry, readMeta } from './grocery-db.ts';
import type { LocalItem } from './local-item.ts';
import type { LocalStaple } from './local-staple.ts';
import type { LocalStore } from './local-store.ts';

/**
 * The item as this device shows it: the server's row, or none, with each
 * entry's intent applied in turn by the shared reducer (SYNC-3, SYNC-8). The
 * entries come oldest first. One that applyIntent refuses is skipped, and so
 * is one whose intent groceryIntentSchema can't read, such as a newer app's
 * left by a rollback, and the entries after it still apply. Neither leaves
 * the outbox: a refusal on a device is a preview, and only the server's answer
 * settles an entry (SYNC-9). An intent for a staple is skipped too, because it
 * can carry this item's ID: the migration that made the catalog gave staples
 * the IDs of items. So is one for a store: no store has an item's ID, but only
 * the intent's name tells whose it is. When nothing changes, it returns the very
 * object it was given.
 */
export function replayOutbox(
  serverItem: LocalItem | undefined,
  entries: readonly OutboxEntry[],
  actor: string,
): LocalItem | undefined {
  return entries.reduce((item, entry) => {
    const intent = groceryIntentSchema.safeParse(entry.intent);
    if (
      !intent.success ||
      isStapleIntent(intent.data) ||
      isStoreIntent(intent.data)
    ) {
      return item;
    }
    return applyOrSkip(item, intent.data, actor);
  }, serverItem);
}

/**
 * The item as this device shows it, from its server row and its own entries,
 * replayed as actor: a deleted item too, which the reducer refuses a change
 * to.
 */
export function currentItem(
  db: GroceryDb,
  itemId: string,
  actor: string,
): Promise<LocalItem | undefined> {
  // One transaction, so both reads see the same moment. Inside a caller's
  // transaction, Dexie runs it as part of that one.
  return db.transaction('r', [db.serverItems, db.outbox], async () => {
    const serverItem = await db.serverItems.get(itemId);
    return replayOutbox(serverItem, await entriesFor(db, [itemId]), actor);
  });
}

/**
 * Every staple as this device has it, the hidden ones too: the server's, as
 * the last pull left them, with the outbox's unsent intents for a staple
 * applied in turn (SYNC-3, SYNC-8). They're applied at each read and kept
 * nowhere, so there's nothing to refresh, as items has to be.
 */
export function currentStaples(db: GroceryDb): Promise<LocalStaple[]> {
  // One transaction, for currentItem's reason.
  return db.transaction('r', [db.meta, db.outbox], async () => {
    const catalog = await readMeta(db, 'catalog');
    const entries = await db.outbox.orderBy('seq').toArray();
    return replayStaples(catalog?.staples ?? [], entries);
  });
}

/**
 * The staples with each entry's intent for one of them applied. An entry for
 * an item, for a staple the device doesn't have, or that this version can't
 * read is skipped, and stays in the outbox, as replayOutbox says.
 */
function replayStaples(
  staples: readonly LocalStaple[],
  entries: readonly OutboxEntry[],
): LocalStaple[] {
  const current = new Map(staples.map((staple) => [staple.id, staple]));
  for (const entry of entries) {
    const intent = groceryIntentSchema.safeParse(entry.intent);
    if (!intent.success || !isStapleIntent(intent.data)) continue;
    const staple = current.get(intent.data.itemId);
    const outcome = applyStapleIntent(staple, intent.data);
    if (outcome.ok) current.set(outcome.staple.id, outcome.staple);
  }
  return [...current.values()];
}

/**
 * Every store as this device has it, the removed ones too: the server's, as the
 * last pull left them, with the outbox's unsent intents for a store applied in
 * turn (SYNC-3, SYNC-8), at each read, as currentStaples does the staples'.
 */
export function currentStores(db: GroceryDb): Promise<LocalStore[]> {
  // One transaction, for currentItem's reason.
  return db.transaction('r', [db.meta, db.outbox], async () => {
    const kept = await readMeta(db, 'stores');
    const entries = await db.outbox.orderBy('seq').toArray();
    return replayStores(kept?.stores ?? [], entries);
  });
}

/**
 * The stores with each entry's intent for one applied, and after them each
 * store that an entry adds. An entry for an item or a staple, one that's
 * refused, such as a change to a removed store, or one that this version can't
 * read is skipped, and stays in the outbox, as replayOutbox says.
 */
function replayStores(
  stores: readonly LocalStore[],
  entries: readonly OutboxEntry[],
): LocalStore[] {
  const current = new Map(stores.map((store) => [store.id, store]));
  for (const entry of entries) {
    const intent = groceryIntentSchema.safeParse(entry.intent);
    if (!intent.success || !isStoreIntent(intent.data)) continue;
    const store = current.get(intent.data.itemId);
    const outcome = applyStoreIntent(store, intent.data);
    if (outcome.ok) current.set(outcome.store.id, outcome.store);
  }
  return [...current.values()];
}

/**
 * Writes what the screens show for each ID into items: its server row with
 * its own entries replayed on top, as the device's short name, or nothing when
 * there is no item or it's deleted. The only code that writes items, so they
 * stay the server's rows with the outbox replayed on top: whatever changes
 * serverItems or the outbox refreshes the IDs it touched, in its own
 * transaction, which this one then joins. Throws when one of the IDs has an
 * entry and the device has no short name, which a change can't be made
 * without.
 */
export async function refreshItems(
  db: GroceryDb,
  ids: readonly string[],
): Promise<void> {
  await db.transaction(
    'rw',
    [db.meta, db.serverItems, db.outbox, db.items],
    async () => {
      const actor = await readMeta(db, 'shortName');
      const serverItems = await db.serverItems.bulkGet([...ids]);
      const entries = await entriesFor(db, ids);
      const shown = ids.map((id, index) =>
        shownItem(
          serverItems[index],
          entries.filter((entry) => entry.intent.itemId === id),
          actor,
        ),
      );
      await db.items.bulkDelete(
        ids.filter((_, index) => shown[index] === undefined),
      );
      await db.items.bulkPut(shown.filter((item) => item !== undefined));
    },
  );
}

/** The item the screens show, or undefined when there's none or it's deleted. */
function shownItem(
  serverItem: LocalItem | undefined,
  entries: readonly OutboxEntry[],
  actor: string | undefined,
): LocalItem | undefined {
  if (entries.length === 0) return withoutTombstone(serverItem);
  if (actor === undefined) {
    throw new Error(
      'refreshItems has unsent changes to replay and no short name to replay them as',
    );
  }
  return withoutTombstone(replayOutbox(serverItem, entries, actor));
}

/** The item, or undefined for a deleted one: no screen shows a tombstone. */
function withoutTombstone(item: LocalItem | undefined): LocalItem | undefined {
  return item?.isDeleted === true ? undefined : item;
}

// An index hands back the entries for one key in seq order by itself, because
// IndexedDB orders equal index keys by primary key, so no test can tell the
// sort is there. It stays because the replay's order is the outbox's, and the
// sort says so where the index would only imply it.
function entriesFor(
  db: GroceryDb,
  itemIds: readonly string[],
): Promise<OutboxEntry[]> {
  return db.outbox.where('intent.itemId').anyOf(itemIds).sortBy('seq');
}

/** What applyIntent answers for a LocalItem. */
export type LocalItemOutcome =
  | { readonly ok: true; readonly item: LocalItem }
  | { readonly ok: false; readonly reason: RejectionReason };

/**
 * Applies the intent with applyIntent (SYNC-3), which hands back the very
 * item for no change. The reducer is typed for the shared item, and a
 * LocalItem may hold what only a newer server sends: a category off this
 * version's list, a longer name, a field it doesn't know (local-item.ts).
 * The cast holds because applyIntent reads only an item's id, status and
 * isDeleted, whose types the two share, and its quantity, notes, name,
 * category and storeId, each only to compare with an intent's value, which a
 * value this version's schemas refuse never equals; and it copies every other
 * field as it is. It never parses the item.
 */
export function applyToLocalItem(
  item: LocalItem | undefined,
  intent: ItemIntent,
  actor: string,
): LocalItemOutcome {
  return applyIntent(item as GroceryItem | undefined, intent, actor);
}

/** The item once the intent applies, or as it was when the reducer refuses it. */
function applyOrSkip(
  item: LocalItem | undefined,
  intent: ItemIntent,
  actor: string,
): LocalItem | undefined {
  const outcome = applyToLocalItem(item, intent, actor);
  return outcome.ok ? outcome.item : item;
}
