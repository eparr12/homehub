import { rankStaples } from '../../../shared/grocery/staples.ts';
import type { LocalStaple } from '../../data/local-staple.ts';

/** The most staples that the grid shows: what fits at 1920 by 1080, 64 px each, with every category among them. */
export const TOP_STAPLES = 30;

/**
 * The staples that the grid shows: the first TOP_STAPLES to offer, in
 * rankStaples' order, or with something typed, the first of those that have
 * it in their name, however far down the ranking they are.
 */
export function listTopStaples(
  staples: readonly LocalStaple[],
  typed: string,
): LocalStaple[] {
  return findByName(rankStaples(staples), typed).slice(0, TOP_STAPLES);
}

/**
 * The staples that someone can pin, hide or show again: what rankStaples
 * offers and the hidden ones together, narrowed by what's typed as the grid's
 * are. By name, so that none moves as it's pinned or hidden.
 */
export function listEveryStaple(
  staples: readonly LocalStaple[],
  typed: string,
): LocalStaple[] {
  const hidden = staples.filter(({ placement }) => placement === 'hidden');
  return findByName([...rankStaples(staples), ...hidden], typed).toSorted(
    (a, b) => a.name.localeCompare(b.name),
  );
}

/** The staples with what's typed in their name, in any letter case and without the spaces around it: all of them for nothing. */
function findByName(
  staples: readonly LocalStaple[],
  typed: string,
): LocalStaple[] {
  const part = typed.trim().toLowerCase();
  return staples.filter(({ name }) => name.toLowerCase().includes(part));
}
