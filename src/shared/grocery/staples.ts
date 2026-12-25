import type { GroceryIntent, StapleIntent } from './intents.ts';
import type { GroceryItem } from './item.ts';
import type { RejectionReason } from './reducer.ts';

/**
 * How a staple is offered: ranked by its purchases, pinned ahead of every
 * ranked one, or hidden.
 */
export type StaplePlacement = 'ranked' | 'pinned' | 'hidden';

/**
 * A name that we've bought, with how often and when last, as the server
 * counts it and its pull sends it.
 */
export interface Staple {
  readonly id: string;
  /** As it was last bought. One name in any letter case is one staple. */
  readonly name: string;
  readonly category: GroceryItem['category'];
  readonly purchaseCount: number;
  /** An instant, or null while the count is 0. */
  readonly lastPurchasedAt: string | null;
  readonly placement: StaplePlacement;
}

/**
 * A staple as the functions below read it: this version's, or a device's copy
 * of one that a newer server sent, whose category and placement may be off
 * this version's lists (local-staple.ts).
 */
interface AnyStaple extends Omit<Staple, 'category' | 'placement'> {
  readonly placement: string;
}

/** The staple as an intent leaves it, or why the intent is refused (TS-7). */
export type ApplyStapleIntentResult<S extends AnyStaple> =
  | { readonly ok: true; readonly staple: S }
  | { readonly ok: false; readonly reason: RejectionReason };

// Where each intent puts its staple. One that StapleIntent gains fails the
// typecheck until it has a placement here.
const PLACEMENTS = {
  PinStaple: 'pinned',
  HideStaple: 'hidden',
  RankStaple: 'ranked',
} as const satisfies Record<StapleIntent['intent'], StaplePlacement>;

// How long after its last purchase a staple counts for half: 60 days.
const HALF_LIFE_MS = 60 * 24 * 60 * 60 * 1000;

/** Whether an intent is for a staple, which applyStapleIntent applies. */
export function isStapleIntent(intent: GroceryIntent): intent is StapleIntent {
  return Object.hasOwn(PLACEMENTS, intent.intent);
}

/**
 * Applies an intent to the staple it names, the one whose id is the intent's
 * itemId, or undefined when there is none: the one definition of what each
 * intent for a staple does, which the client and the server both call
 * (SYNC-3). It sets the placement and changes nothing else. No change returns
 * the staple it was given, as applyIntent does an item, so a caller can tell
 * the two apart with ===.
 */
export function applyStapleIntent<S extends AnyStaple>(
  staple: S | undefined,
  intent: StapleIntent,
): ApplyStapleIntentResult<S> {
  if (staple === undefined) return { ok: false, reason: 'staple-not-found' };
  if (staple.id !== intent.itemId) {
    // The caller looked up the wrong staple: a bug, not an outcome (TS-7).
    throw new Error(
      "applyStapleIntent's staple isn't the one the intent names",
    );
  }
  const placement = PLACEMENTS[intent.intent];
  return {
    ok: true,
    staple: staple.placement === placement ? staple : { ...staple, placement },
  };
}

/**
 * How high a staple ranks: its count, halved for every 60 days since its last
 * purchase, as a logarithm. The days up to now would take the same from every
 * staple's score, so they're left out, and the score reads no clock (TS-8): an
 * order changes only when something is bought, pinned or hidden, and no tile
 * moves by itself. Minus infinity without a purchase.
 */
export function stapleScore({
  purchaseCount,
  lastPurchasedAt,
}: AnyStaple): number {
  if (lastPurchasedAt === null) return Number.NEGATIVE_INFINITY;
  return Math.log2(purchaseCount) + Date.parse(lastPurchasedAt) / HALF_LIFE_MS;
}

/**
 * The staples to offer, in order: the pinned ones, then the others, each by
 * score with the highest first, and equal ones by ID. A hidden one is left
 * out, and so is one with a count of 0 unless it's pinned. A placement that
 * this version doesn't know ranks as an unpinned one.
 */
export function rankStaples<S extends AnyStaple>(staples: readonly S[]): S[] {
  return staples.filter(isOffered).toSorted(byRank);
}

function isOffered({ placement, purchaseCount }: AnyStaple): boolean {
  if (placement === 'hidden') return false;
  return purchaseCount > 0 || placement === 'pinned';
}

function byRank(a: AnyStaple, b: AnyStaple): number {
  const isPinned = a.placement === 'pinned';
  if (isPinned !== (b.placement === 'pinned')) return isPinned ? -1 : 1;
  const score = stapleScore(a);
  const otherScore = stapleScore(b);
  // Compared, never subtracted: two without a purchase are both at minus
  // infinity, whose difference is no number.
  if (score !== otherScore) return score > otherScore ? -1 : 1;
  return a.id < b.id ? -1 : 1;
}
