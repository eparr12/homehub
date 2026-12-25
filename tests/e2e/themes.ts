import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { CurrentThemes } from '../../src/server/features/themes/service.ts';
import { SHORT_QUOTE } from './countdown.ts';

// What the specs that check every theme share: the themes, and the answer that
// a page wears each one with.

const THEMES_FILE = fileURLToPath(
  new URL('../../src/web/styles/themes.css', import.meta.url),
);
const CSS_COMMENT = /\/\*[\s\S]*?\*\//g;
const THEME_BLOCK = /\[data-theme='([\w-]+)'\]\s*\{([^}]*)\}/g;
const ACCENT = /--accent\s*:\s*#([\da-f]{2})([\da-f]{2})([\da-f]{2})\s*;/i;
const HEX = 16;
// The theme that a page wears when the server answers that none shows.
const DEFAULT_KEY = 'default';
// The season of the day below, which is active too, whichever theme shows.
const SEASON_KEY = 'winter';

/** A theme, as themes.css has it. */
export interface Theme {
  /** What data-theme calls it. */
  readonly key: string;
  /** Its accent, as a computed style writes a color, such as rgb(15, 118, 110). */
  readonly accent: string;
}

/**
 * Every theme that has a palette, read from themes.css itself, so that a new
 * one is tested from the day it's there.
 */
export const THEMES: readonly Theme[] = readThemes();

/** Noon at home on Christmas Eve, a whole minute, as openWithAnswer asks for. */
export const CHRISTMAS_EVE = '2026-12-24T12:00:00.000-05:00';

/** What the first holiday's days left say on that day. */
export const FIRST_DAYS_LEFT = 'Tomorrow';

const CHRISTMAS = holiday('christmas', 'Christmas', '2026-12-25', '🎄');
const NEW_YEARS = holiday('newyear', "New Year's", '2027-01-01', '🎉');
const VALENTINES = holiday('valentines', "Valentine's Day", '2027-02-14', '💝');

/** The theme with that key. Throws when themes.css has none. */
export function findTheme(key: string): Theme {
  const found = THEMES.find((theme) => theme.key === key);
  if (found === undefined) throw new Error(`themes.css has no ${key} theme`);
  return found;
}

/**
 * What the server answers at that instant, with this theme in Christmas's
 * place, and no theme for the default. Its one quote is Christmas's own too,
 * which shows when there's no theme, so two themes' pages differ in their
 * colors and in nothing else.
 */
export function answerWith({ key }: Theme): CurrentThemes {
  const { name, artwork, quotes } = CHRISTMAS;
  const isShown = key !== DEFAULT_KEY;
  return {
    theme: isShown ? { key, name, artwork, quotes } : null,
    active: isShown ? [...new Set([key, SEASON_KEY])].toSorted() : [],
    upcoming: [CHRISTMAS, NEW_YEARS, VALENTINES],
    nextChangeAt: '2026-12-25T05:00:00.000Z',
  };
}

/** A holiday as the server lists it, with the short quote. */
function holiday(key: string, name: string, date: string, emoji: string) {
  const artwork = { type: 'emoji', emoji } as const;
  return { key, name, artwork, quotes: [SHORT_QUOTE], date };
}

/**
 * Throws when it finds no theme, or one without an accent: a run with no test
 * in it would pass.
 */
function readThemes(): Theme[] {
  const css = readFileSync(THEMES_FILE, 'utf8').replaceAll(CSS_COMMENT, '');
  const themes = [...css.matchAll(THEME_BLOCK)].map(
    ([, key = '', block = '']) => {
      const channels = ACCENT.exec(block)?.slice(1);
      if (channels === undefined) {
        throw new Error(`The ${key} theme in themes.css has no --accent`);
      }
      const decimals = channels.map((hex) => Number.parseInt(hex, HEX));
      return { key, accent: `rgb(${decimals.join(', ')})` };
    },
  );
  if (themes.length === 0) throw new Error('themes.css has no [data-theme]');
  return themes;
}
