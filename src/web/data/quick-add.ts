import type { LocalItem } from './local-item.ts';

/**
 * What a tap on a staple does to the list: one more of an item it needs, a
 * bought item back on it, or a new item.
 */
export type QuickAddChoice =
  | { readonly kind: 'one-more' | 'back'; readonly item: LocalItem }
  | { readonly kind: 'new' };

/** A tap's kind, as the choice names it. */
export type QuickAddKind = QuickAddChoice['kind'];

/**
 * Says what a tap on the staple with this name does, from the screens' items:
 * one more of the needed item of that name, the first of several; or else the
 * bought one goes back on the list, of several the last to be bought; or else
 * it's a new item.
 */
export function chooseQuickAdd(
  items: readonly LocalItem[],
  name: string,
): QuickAddChoice {
  const named = items.filter((item) => isSameName(item.name, name));
  const needed = named.find((item) => item.status === 'needed');
  if (needed !== undefined) return { kind: 'one-more', item: needed };
  const [first, ...others] = named;
  if (first === undefined) return { kind: 'new' };
  return { kind: 'back', item: others.reduce(laterBought, first) };
}

/** How many of that name the list asks for: the needed items' quantities, added up. */
export function countNeeded(items: readonly LocalItem[], name: string): number {
  return items
    .filter((item) => item.status === 'needed' && isSameName(item.name, name))
    .reduce((count, item) => count + item.quantity, 0);
}

// As the server's catalog takes them, but for an accented letter: it keeps
// Épinards and épinards apart, because its NOCASE folds A to Z alone, and here
// a tap on either finds the other's item, which is the same thing to buy.
function isSameName(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

// Instants compare as plain strings (CLAUDE.md). An item with no purchase
// time, which no server writes on a bought one, is never the later of two.
function laterBought(a: LocalItem, b: LocalItem): LocalItem {
  if (b.purchasedAt === null) return a;
  return a.purchasedAt === null || b.purchasedAt > a.purchasedAt ? b : a;
}
