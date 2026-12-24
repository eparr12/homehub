import type { GroceryItem } from './item.ts';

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
