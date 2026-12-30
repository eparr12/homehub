import { useRef } from 'react';
import type { LocalItem } from '../../data/local-item.ts';
import { useExpiring } from './use-expiring.ts';

// How long another tap on a row is the same tap, come twice.
const SAME_TAP_MS = 500;
// How long the rows stay in their places after a tap: longer than that, so that
// whoever sees the wrong item struck through finds its row where it was.
const HELD_FOR_MS = 1_000;
const NONE_HELD: ReadonlyMap<string, LocalItem> = new Map();

/** The rows of a list that stay put under a quick second tap. */
interface SteadyRows {
  /** The items as their rows are placed: a row that was just tapped, by its item as it was before. */
  readonly placed: readonly LocalItem[];
  /** Takes a tap on the item's row, and answers whether it counts. */
  readonly takeTap: (item: LocalItem) => boolean;
}

/**
 * Keeps the rows that were tapped in their places until HELD_FOR_MS after the
 * last tap that counted, on whichever row, and then lets go of them together:
 * each on a timer of its own would shift the list under the next tap. Only a
 * tap here holds a row, so another device's change moves its own at once.
 */
export function useSteadyRows(items: readonly LocalItem[]): SteadyRows {
  const [held = NONE_HELD, hold] =
    useExpiring<ReadonlyMap<string, LocalItem>>(HELD_FOR_MS);
  // The rows, by their items' IDs, on which another tap is still the same one.
  const justTapped = useRef(new Set<string>());
  const takeTap = (item: LocalItem): boolean => {
    const rows = justTapped.current;
    if (rows.has(item.id)) return false;
    rows.add(item.id);
    // Left to run out once the list is gone: it changes nothing but the set.
    setTimeout(() => {
      rows.delete(item.id);
    }, SAME_TAP_MS);
    // A row that's held already stays where it was before its first tap.
    hold(new Map([[item.id, item], ...held]));
    return true;
  };
  return { placed: items.map((item) => held.get(item.id) ?? item), takeTap };
}
