import type Database from 'better-sqlite3';
import type {
  GroceryIntent,
  ItemIntent,
  StoreIntent,
} from '../../../shared/grocery/intents.ts';
import type { GroceryItem } from '../../../shared/grocery/item.ts';
import { applyIntent } from '../../../shared/grocery/reducer.ts';
import {
  isStapleIntent,
  type Staple,
} from '../../../shared/grocery/staples.ts';
import {
  applyStoreIntent,
  isStoreIntent,
  type Store,
} from '../../../shared/grocery/stores.ts';
import {
  INVALID_MUTATION_REASON,
  type PushRequest,
} from '../../../shared/grocery/sync.ts';
import type { ShoppingSession } from '../../../shared/shopping.ts';
import { type Catalog, type ChangeOutcome, createCatalog } from './catalog.ts';
import type { CatalogRepo } from './catalog-repo.ts';
import type { GroceryRepo, MutationResult } from './repo.ts';
import type { StoresRepo } from './stores-repo.ts';

/**
 * How many items a pull asks the repo for, and how many staples. A page holds
 * whole versions, so it holds at least this many when that many are waiting,
 * and goes past it by fewer rows than its last version holds.
 */
export const PULL_PAGE_SIZE = 500;

/** A pull's staples, for an app that asks for them. */
export interface CatalogPage {
  /**
   * The staples changed after `catalogSince`, oldest change first and then by
   * ID, each as the repo stored it.
   */
  readonly staples: readonly Staple[];
  /**
   * Where the next pull of them starts: the version of the page's last staple,
   * or `catalogSince` when the page is empty.
   */
  readonly cursor: number;
}

/** A pull's stores, for an app that asks for them. */
export interface StoresPage {
  /**
   * Every store changed after `storesSince`, oldest change first and then by
   * ID, tombstones included (SYNC-6), each as the repo stored it.
   */
  readonly stores: readonly Store[];
  /**
   * Where the next pull of them starts: the version of the last of them, or
   * `storesSince` when there are none.
   */
  readonly cursor: number;
}

/** A pull's answer. */
export interface PullPage {
  /**
   * The items changed after `since`, oldest change first and then by ID,
   * tombstones included (SYNC-6), each as the repo stored it.
   */
  readonly items: readonly GroceryItem[];
  /**
   * Where the next pull starts: the version of the page's last item, or
   * `since` when the page is empty.
   */
  readonly cursor: number;
  /**
   * Whether any item changed after the cursor, or any staple after the
   * catalog's, so the client pulls again.
   */
  readonly hasMore: boolean;
  /**
   * Only in the answer to a pull that asked. The staples have a cursor of
   * their own, because an app that can't read them would move a shared one
   * past them, and nothing would ask for them again.
   */
  readonly catalog?: CatalogPage;
  /**
   * Only in the answer to a pull that asked, with a cursor of their own for
   * the same reason. They never make hasMore true, because they all come at
   * once.
   */
  readonly stores?: StoresPage;
  /**
   * The shopping session that's on, in the answer to every pull, or undefined
   * while nobody is shopping. It has no cursor, because there's one at the
   * most: each pull brings it whole, and a pull without it says that it's over.
   */
  readonly shoppingSession?: ShoppingSession | undefined;
}

/**
 * A push's answer to one mutation: applied, rejected with a reason, or
 * duplicate for a mutation ID that was applied before (SYNC-4). A reason is a
 * string, as the repo records it, because a retry answers with the reason it
 * was recorded with, which a newer image may have written.
 */
export type PushResult = MutationResult | { readonly status: 'duplicate' };

/** A push's answer. */
export interface PushOutcome {
  /**
   * The version the push took, as every push does, even one that changes
   * nothing.
   */
  readonly syncVersion: number;
  /** One result for each mutation, in the batch's order. */
  readonly results: readonly PushResult[];
  /**
   * How many of the mutations changed an item, a staple or a store: for the
   * server's log and its "pull now" notice, not for the client.
   */
  readonly changes: number;
}

/** What the grocery service needs from its caller (TS-11). */
export interface GroceryServiceDependencies {
  readonly db: Database.Database;
  readonly repo: GroceryRepo;
  readonly catalogRepo: CatalogRepo;
  readonly storesRepo: StoresRepo;
  readonly clock: () => Temporal.Instant;
  /** Gives a UUIDv7 that no staple has (TS-9). */
  readonly newId: () => string;
  /** The shopping session that's on, or undefined: the shopping feature's. */
  readonly currentSession: () => ShoppingSession | undefined;
  /**
   * Told of each push once, inside its transaction, because a push of the phone
   * that started the session gives it more time: the shopping feature's. The
   * devices are those that the push's readable mutations name.
   */
  readonly renewSession: (push: {
    readonly actor: string;
    readonly devices: readonly string[];
    readonly at: Temporal.Instant;
  }) => void;
  /**
   * Told the version of each push that changed an item, a staple or a store,
   * once the push has committed, so that every device pulls (SYNC-7).
   */
  readonly onChanged: (syncVersion: number) => void;
}

/** The grocery sync's rules (ARCH-5). */
export interface GroceryService {
  /**
   * A page of the items changed after version `since`, with the next cursor
   * and whether more is waiting, a page of the staples changed after version
   * `catalogSince` when it's given, every store changed after version
   * `storesSince` when that is, and the shopping session that's on.
   */
  readonly pull: (
    since: number,
    catalogSince?: number,
    storesSince?: number,
  ) => PullPage;
  /**
   * Applies a batch in order, in one transaction at one new version, counts
   * what it bought, renews the shopping session if it's the pusher's, and
   * answers each mutation, then tells onChanged the version if any item, staple
   * or store changed. The actor is the short name of whoever sent the batch, and
   * null is an entry the intent schema couldn't read.
   */
  readonly push: (
    mutations: PushRequest['mutations'],
    actor: string,
  ) => PushOutcome;
}

// What every mutation of one push shares.
interface PushContext {
  readonly repo: GroceryRepo;
  readonly catalog: Catalog;
  readonly storesRepo: StoresRepo;
  readonly actor: string;
  readonly syncVersion: number;
  readonly processedAt: Temporal.Instant;
}

// A mutation's answer, and whether it changed an item, a staple or a store.
interface ProcessedMutation {
  readonly result: PushResult;
  readonly isChange: boolean;
}

const APPLIED = { status: 'applied' } as const;
const DUPLICATE = { status: 'duplicate' } as const;
const UNREADABLE = {
  status: 'rejected',
  reason: INVALID_MUTATION_REASON,
} as const;

/** Creates the grocery service: the sync's rules, over the repo's SQL. */
export function createGroceryService({
  db,
  repo,
  catalogRepo,
  storesRepo,
  clock,
  newId,
  currentSession,
  renewSession,
  onChanged,
}: GroceryServiceDependencies): GroceryService {
  const catalog = createCatalog({ repo: catalogRepo, newId });
  return {
    pull: (since, catalogSince, storesSince) => {
      // No transaction: better-sqlite3 is synchronous and the server has one
      // connection, so no write can land between these queries.
      const itemsPage = pullItems(since, repo);
      const page =
        catalogSince === undefined
          ? itemsPage
          : addStaples(itemsPage, catalogSince, catalogRepo);
      const withStores =
        storesSince === undefined
          ? page
          : { ...page, stores: pullStores(storesSince, storesRepo) };
      return { ...withStores, shoppingSession: currentSession() };
    },
    push: (mutations, actor) => {
      // Once for the push, before its transaction, so every mutation it
      // records carries the same instant (TS-8).
      const processedAt = clock();
      // Synchronous, as better-sqlite3 requires (DATA-7). Nothing is caught:
      // a throw rolls back the bump with every write and reaches the caller,
      // because a database error is never turned into a rejection (OBS-3).
      // The client retries the whole batch.
      const outcome = db.transaction((): PushOutcome => {
        // First, and in every push, even one that changes nothing, so every
        // row the batch stores carries the version that commits with it
        // (SYNC-5).
        const syncVersion = repo.bumpSyncVersion();
        const context = {
          repo,
          catalog,
          storesRepo,
          actor,
          syncVersion,
          processedAt,
        };
        // In order, so each mutation applies on what the one before left.
        const processed = mutations.map((mutation) =>
          processMutation(mutation, context),
        );
        // Whatever became of them: a phone that sends again what it got no
        // answer to is still out there.
        renewSession({
          actor,
          devices: mutations.flatMap((mutation) => mutation?.device ?? []),
          at: processedAt,
        });
        return {
          syncVersion,
          results: processed.map(({ result }) => result),
          changes: processed.filter(({ isChange }) => isChange).length,
        };
      })();
      // Once the push has committed, so that a device that pulls at once
      // finds its rows; once for the push, however many rows it changed; and
      // never for a push that changed none, such as a replay or a rejection,
      // which leaves nothing to pull.
      if (outcome.changes > 0) onChanged(outcome.syncVersion);
      return outcome;
    },
  };
}

/** The items' part of a pull, which is the whole of one that asks for no more. */
function pullItems(since: number, repo: GroceryRepo): PullPage {
  const page = repo.listItemsChangedSince(since, PULL_PAGE_SIZE);
  // A row's version, never sync_state's: a push takes a version even when it
  // changes no item, so the counter can sit above the newest row for good.
  const cursor = page.at(-1)?.syncVersion ?? since;
  return {
    // As stored, unparsed: after a rollback, an older image's schema would
    // refuse the rows a newer one wrote (repo.ts).
    items: page.map(({ item }) => item),
    cursor,
    // Asked of the rows, not guessed from the page's length, which can be past
    // PULL_PAGE_SIZE: so it's false after a full page when nothing else is
    // waiting, and a client never needs an empty pull to find out.
    hasMore: repo.hasItemsChangedSince(cursor),
  };
}

/** Adds the staples' part, with a cursor made as the items' is. */
function addStaples(
  itemsPage: PullPage,
  catalogSince: number,
  repo: CatalogRepo,
): PullPage {
  const page = repo.listChangedSince(catalogSince, PULL_PAGE_SIZE);
  const cursor = page.at(-1)?.syncVersion ?? catalogSince;
  return {
    ...itemsPage,
    hasMore: itemsPage.hasMore || repo.hasChangedSince(cursor),
    catalog: { staples: page.map(({ staple }) => staple), cursor },
  };
}

/** The stores' part, with a cursor made as the staples' is. */
function pullStores(storesSince: number, repo: StoresRepo): StoresPage {
  const changes = repo.listChangedSince(storesSince);
  return {
    stores: changes.map(({ store }) => store),
    cursor: changes.at(-1)?.syncVersion ?? storesSince,
  };
}

/**
 * Answers one mutation of a push from its record when its mutation ID is
 * known, and otherwise applies it.
 */
function processMutation(
  mutation: GroceryIntent | null,
  context: PushContext,
): ProcessedMutation {
  if (mutation === null) {
    // Never recorded: the entry may carry no mutation ID to record it under,
    // the same schema gives its retry the same answer, and once a newer
    // image can read it, a retry applies it.
    return { result: UNREADABLE, isChange: false };
  }
  // The mutation ID alone decides what's a retry, whatever change it carries.
  // Looked up here, one mutation at a time, so an ID that comes twice in a
  // batch finds the record its first one wrote (SYNC-4).
  const recorded = context.repo.findMutation(mutation.mutationId);
  if (recorded === undefined) {
    return applyMutation(mutation, context);
  }
  // A rejection is answered again with its reason, never as a duplicate: its
  // first answer may never have arrived, and the client has to show it
  // (SYNC-9). It stays rejected even if it would apply now, because a client
  // that tries the change again sends a new mutation ID.
  return {
    result: recorded.status === 'applied' ? DUPLICATE : recorded,
    isChange: false,
  };
}

/**
 * Applies a mutation the server hasn't seen to the item, the staple or the
 * store that it names, and records the result.
 */
function applyMutation(
  mutation: GroceryIntent,
  context: PushContext,
): ProcessedMutation {
  const { repo, processedAt } = context;
  const outcome = changeWhatItNames(mutation, context);
  if (!outcome.ok) {
    const rejected = { status: 'rejected', reason: outcome.reason } as const;
    repo.recordMutation(mutation.mutationId, rejected, processedAt);
    return { result: rejected, isChange: false };
  }
  repo.recordMutation(mutation.mutationId, APPLIED, processedAt);
  return { result: APPLIED, isChange: outcome.isChange };
}

/**
 * Hands an intent on by its name, which alone says what its itemId names: one
 * ID can be both an item's and a staple's, because migration 0006 gave staples
 * items' IDs, and nothing checks a new store's against either.
 */
function changeWhatItNames(
  intent: GroceryIntent,
  context: PushContext,
): ChangeOutcome {
  if (isStapleIntent(intent)) {
    return context.catalog.place(intent, context.syncVersion);
  }
  if (isStoreIntent(intent)) return changeStore(intent, context);
  return changeItem(intent, context);
}

/**
 * Applies an intent to its store through the shared applyStoreIntent (SYNC-3),
 * and stores the store when it changed.
 */
function changeStore(
  intent: StoreIntent,
  { storesRepo, syncVersion }: PushContext,
): ChangeOutcome {
  const store = storesRepo.get(intent.itemId);
  const outcome = applyStoreIntent(store, intent);
  if (!outcome.ok) return outcome;
  // By identity, as changeItem tells an item's change.
  const isChange = outcome.store !== store;
  if (isChange) storesRepo.upsert(outcome.store, syncVersion);
  return { ok: true, isChange };
}

/**
 * Applies an intent to its item through the shared reducer (SYNC-3), and
 * stores the item when it changed, with what that makes of its staple.
 */
function changeItem(
  intent: ItemIntent,
  { repo, catalog, actor, syncVersion, processedAt }: PushContext,
): ChangeOutcome {
  // As the repo stored it, unparsed: after a rollback, this image changes
  // rows that a newer one wrote.
  const item = repo.getItem(intent.itemId);
  const outcome = applyIntent(item, intent, actor);
  if (!outcome.ok) return outcome;
  // applyIntent hands back the item it was given when the list already shows
  // what was asked. That's no change, so the row keeps its version, and a
  // push of repeats sends nobody the list again. Never told by the times:
  // two taps can carry the same millisecond.
  const isChange = outcome.item !== item;
  if (isChange) {
    repo.upsertItem(outcome.item, syncVersion);
    catalog.followItem(item, outcome.item, { syncVersion, processedAt });
  }
  return { ok: true, isChange };
}
