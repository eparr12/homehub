import { listRulesOn, type ThemeRule } from './engine.ts';
import type { ShownTheme } from './rules.ts';

/** A rule for the engine that carries the key its theme is shown under. */
type ShownRule = ThemeRule & { readonly shown: Pick<ShownTheme, 'key'> };

/**
 * Finds the themes that a photo belongs to: their keys, each once, sorted. It
 * takes the time that the photo was taken, by the camera's clock, such as
 * 2026-11-22T16:17:14, or null when there's none, and the photo's keywords.
 */
export type FindPhotoThemes = (
  takenLocal: string | null,
  keywords: readonly string[],
) => readonly string[];

/**
 * Creates the function that finds a photo's themes: those of the rules whose
 * dates hold the day it was taken, whichever of them showed that day, and
 * those that one of its keywords names, in any letter case.
 */
export function createFindPhotoThemes(
  rules: readonly ShownRule[],
): FindPhotoThemes {
  const shownKeys = new Set(rules.map(({ shown }) => shown.key));
  // Kept, because a day takes Temporal about a third of a millisecond, and a
  // page of photos can have 200 of them (SRV-7).
  const keysByDay = new Map<string, readonly string[]>();

  function listKeysOn(day: Temporal.PlainDate): readonly string[] {
    const date = day.toString();
    const kept = keysByDay.get(date);
    if (kept !== undefined) return kept;
    const keys = listRulesOn(rules, day).map(({ rule }) => rule.shown.key);
    keysByDay.set(date, keys);
    return keys;
  }

  return (takenLocal, keywords) => {
    const byDay =
      takenLocal === null
        ? []
        : // Only its date counts, as the camera wrote it.
          listKeysOn(Temporal.PlainDate.from(takenLocal));
    const byKeyword = keywords
      .map((keyword) => keyword.toLowerCase())
      .filter((keyword) => shownKeys.has(keyword));
    return Array.from(new Set([...byDay, ...byKeyword])).toSorted();
  };
}
