import type { StapleIntent } from '../../../shared/grocery/intents.ts';
import type { GroceryItem } from '../../../shared/grocery/item.ts';
import type { RejectionReason } from '../../../shared/grocery/reducer.ts';
import {
  applyStapleIntent,
  type Staple,
} from '../../../shared/grocery/staples.ts';
import type { CatalogRepo } from './catalog-repo.ts';
import { toEpochMilliseconds, toInstant } from './instants.ts';

// One trip is one purchase of a name: two of us can each check off a carton,
// and a check-off can be taken back and made again. Migration 0006 counted
// what we'd bought before it by the same 12 hours.
const TRIP_MS = 12 * 60 * 60 * 1000;

// The letters that the table's NOCASE folds. toLowerCase() on a whole name
// would fold É too, and take two names for one that the table keeps apart.
const CAPITALS = /[A-Z]/g;

/** What the catalog needs from its caller (TS-11). */
export interface CatalogDependencies {
  readonly repo: CatalogRepo;
  /** Gives a UUIDv7 that no staple has (TS-9). */
  readonly newId: () => string;
}

/** What a push stamps on all that it changes. */
export interface PushStamp {
  readonly syncVersion: number;
  readonly processedAt: Temporal.Instant;
}

/**
 * What a push made of an intent: whether it changed the row that the intent
 * names, which is stored then, or why it's refused (TS-7).
 */
export type ChangeOutcome =
  | { readonly ok: true; readonly isChange: boolean }
  | { readonly ok: false; readonly reason: RejectionReason };

/** The staples catalog's rules (ARCH-5). */
export interface Catalog {
  /**
   * Counts what a push changed on an item, from the item as it was, or
   * undefined for a new one, and as it is now. The push calls it for each item
   * that it stores, in its own transaction (SYNC-5), and for nothing else.
   */
  readonly followItem: (
    before: GroceryItem | undefined,
    after: GroceryItem,
    push: PushStamp,
  ) => void;
  /**
   * Pins a staple, hides it, or gives it back to the ranking, as the intent
   * says, and stores it when that changed it. The push calls it for each
   * intent for a staple, in its own transaction (SYNC-5).
   */
  readonly place: (intent: StapleIntent, syncVersion: number) => ChangeOutcome;
}

// What each rule below works with.
interface CatalogContext extends CatalogDependencies {
  readonly syncVersion: number;
}

// A check-off, or the one that a renamed item takes along.
interface Purchase {
  readonly name: string;
  readonly category: GroceryItem['category'];
  /** An instant, never later than the push's own. */
  readonly at: string;
}

/**
 * Creates the catalog: what counts as a purchase, and under which name, and
 * where a staple is placed.
 */
export function createCatalog({ repo, newId }: CatalogDependencies): Catalog {
  return {
    followItem: (before, after, { syncVersion, processedAt }) => {
      // Not bought yet, or put back on the list, which takes nothing back.
      if (after.purchasedAt === null) return;
      const context = { repo, newId, syncVersion };
      const pushedAt = toInstant(processedAt.epochMilliseconds);
      const purchase = {
        name: after.name,
        category: after.category,
        // A device's clock can run ahead, and a purchase in the future would
        // rank its staple too high until its day came.
        at: earlierOf(after.purchasedAt, pushedAt),
      };
      if (before === undefined || before.purchasedAt === null) {
        addPurchase(purchase, context);
      } else if (isOneName(before.name, after.name)) {
        relabelStaple(before, after, context);
      } else {
        takePurchase(before.name, context);
        addPurchase(purchase, context);
      }
    },
    place: (intent, syncVersion) => {
      const staple = repo.get(intent.itemId);
      const outcome = applyStapleIntent(staple, intent);
      if (!outcome.ok) return outcome;
      // By identity, as the push tells an item's change.
      const isChange = outcome.staple !== staple;
      if (isChange) repo.upsert(outcome.staple, syncVersion);
      return { ok: true, isChange };
    },
  };
}

/**
 * Counts a purchase under its name, unless it's of the same trip as the
 * staple's last one. Either way, the staple takes its spelling and category.
 */
function addPurchase(
  { name, category, at }: Purchase,
  { repo, newId, syncVersion }: CatalogContext,
): void {
  const staple: Staple = repo.findByName(name) ?? {
    id: newId(),
    name,
    category,
    purchaseCount: 0,
    lastPurchasedAt: null,
    placement: 'ranked',
  };
  const { purchaseCount, lastPurchasedAt: last } = staple;
  const isNewTrip = last === null || gapInMs(last, at) >= TRIP_MS;
  repo.upsert(
    {
      ...staple,
      name,
      category,
      purchaseCount: isNewTrip ? purchaseCount + 1 : purchaseCount,
      lastPurchasedAt: last === null ? at : laterOf(last, at),
    },
    syncVersion,
  );
}

/** Takes a purchase from the staple under this name, if it has one. */
function takePurchase(
  name: string,
  { repo, syncVersion }: CatalogContext,
): void {
  const staple = repo.findByName(name);
  // An item that was bought while an older image ran can have no staple, and
  // the second of two items that were bought on one trip finds no purchase
  // left. A count below 0 would fail its CHECK, and with it this push and
  // every retry.
  if (staple === undefined || staple.purchaseCount === 0) return;
  const purchaseCount = staple.purchaseCount - 1;
  // While it has others, its time stays, even if it was this one's: the table
  // doesn't hold the time of each.
  const lastPurchasedAt = purchaseCount === 0 ? null : staple.lastPurchasedAt;
  repo.upsert({ ...staple, purchaseCount, lastPurchasedAt }, syncVersion);
}

/**
 * Gives a bought item's staple the item's new letter case or its new category,
 * and counts nothing. What didn't change on the item stays as it is on the
 * staple, which may have been bought since under another one.
 */
function relabelStaple(
  before: GroceryItem,
  after: GroceryItem,
  { repo, syncVersion }: CatalogContext,
): void {
  const isRespelled = before.name !== after.name;
  const isMoved = before.category !== after.category;
  if (!isRespelled && !isMoved) return;
  const staple = repo.findByName(after.name);
  if (staple === undefined) return;
  repo.upsert(
    {
      ...staple,
      name: isRespelled ? after.name : staple.name,
      category: isMoved ? after.category : staple.category,
    },
    syncVersion,
  );
}

/** Whether the table takes two names for one. */
function isOneName(a: string, b: string): boolean {
  return foldCapitals(a) === foldCapitals(b);
}

function foldCapitals(name: string): string {
  return name.replace(CAPITALS, (letter) => letter.toLowerCase());
}

function gapInMs(a: string, b: string): number {
  return Math.abs(toEpochMilliseconds(a) - toEpochMilliseconds(b));
}

// As plain strings, by code unit: at their one width, the order of two
// instants as text is their order in time.
function earlierOf(a: string, b: string): string {
  return a < b ? a : b;
}

function laterOf(a: string, b: string): string {
  return a > b ? a : b;
}
