import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = join(import.meta.dirname, '..', '..', '..');
const WEB_ROOT = join(REPO_ROOT, 'src', 'web');
const THEMES_FILE = join(WEB_ROOT, 'styles', 'themes.css');
// This file, whose sample lines below name colors on purpose.
const SCANNER_FILE = join(WEB_ROOT, 'styles', 'themes.test.ts');
const PUBLIC_DIR = `${join(WEB_ROOT, 'public')}${sep}`;
const IMAGE_FILE = /\.(?:avif|gif|ico|jpe?g|png|svg|webp)$/i;

// #rgb, #rgba, #rrggbb or #rrggbbaa, but not a reference such as repo#1234
// or an HTML character reference such as &#8230;.
const HEX_COLOR =
  /(?<![\w&])#(?:[\da-f]{8}|[\da-f]{6}|[\da-f]{3,4})(?![\w-])/gi;
// An issue link such as TODO(#123) (DOC-5) isn't a color.
const ISSUE_LINK = /\(#\d+\)/g;
const COLOR_FUNCTION =
  /(?<![\w-])(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/gi;
// A Tailwind arbitrary value, such as text-[tomato] or [color:red]. It holds
// no spaces or quotes, and _ stands for a space.
const ARBITRARY_VALUE = /(?:-\[|\[[a-z-]+:)([^\]\s'"`]+)\]/g;
// The quoted value of a property or attribute that takes a color, such as
// color: 'red', backgroundColor: "navy" or fill="white".
const COLOR_PROPERTY_VALUE =
  /(?:[\w-]*(?:color|Color)|\bfill|\bstroke|\bbackground)['"]?\s*[:=]\s*(['"`])((?:(?!\1)[^\n])*)\1/g;
const CSS_COMMENT = /\/\*[\s\S]*?\*\//g;
// CSS Color 4's named colors, without the keywords transparent and
// currentcolor, which name no color of their own.
const CSS_COLOR_NAMES = `
  aliceblue antiquewhite aqua aquamarine azure beige bisque black
  blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse
  chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan
  darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta
  darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen
  darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink
  deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen
  fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey
  honeydew hotpink indianred indigo ivory khaki lavender lavenderblush
  lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow
  lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen
  lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime
  limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid
  mediumpurple mediumseagreen mediumslateblue mediumspringgreen
  mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin
  navajowhite navy oldlace olive olivedrab orange orangered orchid
  palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff
  peru pink plum powderblue purple rebeccapurple red rosybrown royalblue
  saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue
  slateblue slategray slategrey snow springgreen steelblue tan teal thistle
  tomato turquoise violet wheat white whitesmoke yellow yellowgreen
`
  .trim()
  .split(/\s+/);
const NAMED_COLOR = new RegExp(
  `(?<![\\w-])(?:${CSS_COLOR_NAMES.join('|')})(?![\\w-])`,
  'gi',
);

const THEME_BLOCK = /\[data-theme='([\w-]+)'\]\s*\{([^}]*)\}/g;
// Any rule of the file: its selectors, and what it sets.
const RULE = /([^{}]+)\{([^}]*)\}/g;
const DECLARATION = /([\w-]+)\s*:\s*([^;]*);/g;
const RRGGBB = /^#[\da-f]{6}$/i;

/**
 * Every theme that has a palette, in the file's order. A palette and its rule
 * needn't arrive together: the rule comes with a migration, and the palette
 * with a version of the app. Until its palette is there, a theme shows the
 * default's colors, and until its rule is there, a palette shows only in the
 * preview (AppUpdates.tsx).
 */
const PALETTES = [
  'default',
  'spring',
  'summer',
  'fall',
  'winter',
  'halloween',
  'thanksgiving',
  'christmas',
  'newyear',
  'july4',
  'easter',
  'valentines',
  'presidentsday',
  'stpatricks',
  'mothersday',
  'memorialday',
  'fathersday',
  'laborday',
  'veteransday',
  'birthday',
];

/** What each theme's block sets, in this order. */
const BLOCK_PROPERTIES = [
  'color-scheme',
  '--surface',
  '--surface-raised',
  '--text',
  '--text-muted',
  '--accent',
  '--border',
  '--banner',
];

// WCAG AA contrast minimums (WEB-6).
const BODY_TEXT = 4.5;
const UI_PART = 3;

/**
 * The text and background pairs the shell draws: text and text-muted on
 * pages, cards and the navigation, and text-muted on cards for the edge of the
 * weather's pictures too; accent on cards for the wall's titles and its time,
 * on the navigation for the current view, on pages for an open card's title,
 * which is large text, and a checked box, and on all three for the focus
 * outlines; surface on text for the offline badge, whose look a warning and
 * whatever is wrong on the status line have too, and the wall's buttons; and
 * text on banner for the Shopping Mode banner, its words and the focus ring of
 * its button.
 */
const SHELL_PAIRS = [
  { text: 'text', background: 'surface', minimum: BODY_TEXT },
  { text: 'text-muted', background: 'surface', minimum: BODY_TEXT },
  { text: 'text', background: 'surface-raised', minimum: BODY_TEXT },
  { text: 'text-muted', background: 'surface-raised', minimum: BODY_TEXT },
  { text: 'accent', background: 'surface-raised', minimum: BODY_TEXT },
  { text: 'surface', background: 'text', minimum: BODY_TEXT },
  { text: 'accent', background: 'surface', minimum: UI_PART },
  { text: 'text', background: 'banner', minimum: BODY_TEXT },
] as const;

// An empty checkbox as Chromium draws it in a light color scheme, which
// ItemList.tsx's boxes have in every theme (CLAUDE.md).
const EMPTY_BOX = { fill: '#ffffff', edge: '#767676' };

// WCAG's relative luminance: https://www.w3.org/TR/WCAG22/#dfn-relative-luminance
const LUMINANCE_WEIGHTS = { red: 0.2126, green: 0.7152, blue: 0.0722 };

const THEMES = readThemes();

describe('themes.css', () => {
  it('holds every color in src/web and vite.config.ts (WEB-5)', () => {
    const files = [join(REPO_ROOT, 'vite.config.ts'), ...listWebFiles()];

    expect(files.flatMap(findColorsInFile)).toEqual([]);
  });

  // So a theme with no block of its own still has every token, and any other
  // block, which has the same specificity, wins over this one by coming later.
  it("gives the default theme's tokens to :root too, in the first rule of the file", () => {
    const [firstSelectors = ''] = readThemesCss().split('{');

    expect(firstSelectors.split(',').map((part) => part.trim())).toEqual([
      ':root',
      "[data-theme='default']",
    ]);
  });

  // A copy of the default's block that kept its :root would win over every
  // palette above it, the default's among them.
  it('gives :root to no other rule', () => {
    expect(readThemesCss().match(/:root/g)).toEqual([':root']);
  });

  // What they lie on is a photo, which looks the same in every theme.
  it("gives the placard's two tokens to html alone, as #rrggbb, and to no theme", () => {
    const rules = [...readThemesCss().matchAll(RULE)];

    const placard = rules.flatMap(([, selectors = '', body = '']) =>
      [...body.matchAll(DECLARATION)]
        .filter(([, property = '']) => property.startsWith('--placard'))
        .map(([, property, value = '']) => ({
          selectors: selectors.trim(),
          property,
          isRrggbb: RRGGBB.test(value.trim()),
        })),
    );

    expect(placard).toEqual([
      { selectors: 'html', property: '--placard', isRrggbb: true },
      { selectors: 'html', property: '--placard-text', isRrggbb: true },
    ]);
  });

  it('has a palette for each theme on the list, and for no other', () => {
    expect([...THEMES.keys()]).toEqual(PALETTES);
  });

  it('gives no two themes the same surface', () => {
    const surfaces = [...THEMES.keys()].map((theme) => token(theme, 'surface'));

    const shared = surfaces.filter(
      (surface, index) => surfaces.indexOf(surface) !== index,
    );

    expect(shared).toEqual([]);
  });

  describe.each([...THEMES.keys()])('the %s theme', (theme) => {
    // A token that's missing here, or misspelled, would quietly be the
    // default's, because :root has it.
    it('sets its color scheme and the seven tokens, each once, and nothing else', () => {
      const properties = THEMES.get(theme)?.map(([property]) => property);

      expect(properties).toEqual(BLOCK_PROPERTIES);
    });

    it('tells the browser that it is dark when its text is lighter than its surface, and light otherwise', () => {
      const isDark =
        relativeLuminance(token(theme, 'text')) >
        relativeLuminance(token(theme, 'surface'));

      expect(new Map(THEMES.get(theme)).get('color-scheme')).toBe(
        isDark ? 'dark' : 'light',
      );
    });

    it('shows an empty checkbox on its surface, by its fill or by its edge, at 3:1 or more (WEB-6)', () => {
      const surface = token(theme, 'surface');

      const ratio = Math.max(
        contrastRatio(EMPTY_BOX.fill, surface),
        contrastRatio(EMPTY_BOX.edge, surface),
      );

      expect(ratio).toBeGreaterThanOrEqual(UI_PART);
    });

    it.each(SHELL_PAIRS)(
      'gives $text on $background at least $minimum:1 (WEB-6)',
      ({ text, background, minimum }) => {
        const ratio = contrastRatio(
          token(theme, text),
          token(theme, background),
        );

        expect(ratio).toBeGreaterThanOrEqual(minimum);
      },
    );
  });
});

describe('the color scan', () => {
  it.each([
    "{ name: 'Green onions' }",
    "{ name: 'Lime' }",
    "const STAPLES = ['Orange juice', 'Snow peas'];",
    '<button aria-label="Olive oil">',
    '// TODO(#123): pick a shade',
  ])('lets %s through', (line) => {
    expect(findColors(line, false)).toEqual([]);
  });

  it.each([
    { line: "className='text-[tomato]'", color: 'tomato' },
    { line: "style={{ color: 'red' }}", color: 'red' },
    { line: '<path fill="navy" />', color: 'navy' },
    { line: "style={{ backgroundColor: '#ff0000' }}", color: '#ff0000' },
  ])('reports $color in $line', ({ line, color }) => {
    const found = findColors(line, false);

    expect(found.map((place) => place.color)).toEqual([color]);
  });

  it('reports a named color in a CSS rule but not in a CSS comment', () => {
    const found = findColors('a { color: red; } /* white */', true);

    expect(found.map((place) => place.color)).toEqual(['red']);
  });
});

interface FoundColor {
  readonly line: number;
  readonly color: string;
}

/** Every file under src/web but themes.css, this file and public/'s images. */
function listWebFiles(): string[] {
  return readdirSync(WEB_ROOT, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .filter(
      (file) =>
        file !== THEMES_FILE &&
        file !== SCANNER_FILE &&
        !(file.startsWith(PUBLIC_DIR) && IMAGE_FILE.test(file)),
    );
}

/** Each color the file names, as "path:line: color". */
function findColorsInFile(file: string): string[] {
  const path = relative(REPO_ROOT, file).replaceAll(sep, '/');
  const found = findColors(readFileSync(file, 'utf8'), file.endsWith('.css'));
  return found.map(({ line, color }) => `${path}:${String(line)}: ${color}`);
}

/**
 * The colors `text` names. Hex colors and color functions count anywhere. A
 * named color counts only where it can style something: in CSS outside
 * comments, and elsewhere in a Tailwind arbitrary value or as the value of a
 * color property, so a grocery called Olive oil doesn't.
 */
function findColors(text: string, isCss: boolean): FoundColor[] {
  const code = isCss
    ? text.replaceAll(CSS_COMMENT, (comment) => comment.replaceAll(/./g, ' '))
    : text;
  const codeLines = code.split('\n');
  return text.split('\n').flatMap((line, index) => {
    const codeLine = codeLines[index] ?? '';
    const namedColorPlaces = isCss ? [codeLine] : stylingValues(line);
    const colors = [
      ...(line.replaceAll(ISSUE_LINK, '').match(HEX_COLOR) ?? []),
      ...(line.match(COLOR_FUNCTION) ?? []),
      ...namedColorPlaces.flatMap((place) => place.match(NAMED_COLOR) ?? []),
    ];
    return colors.map((color) => ({ line: index + 1, color }));
  });
}

/** The arbitrary values and color property values in a line of code. */
function stylingValues(line: string): string[] {
  const arbitrary = [...line.matchAll(ARBITRARY_VALUE)].map(([, value = '']) =>
    value.replaceAll('_', ' '),
  );
  const properties = [...line.matchAll(COLOR_PROPERTY_VALUE)].map(
    ([, , value = '']) => value,
  );
  return [...arbitrary, ...properties];
}

/** themes.css without its comments, since a browser reads nothing there. */
function readThemesCss(): string {
  return readFileSync(THEMES_FILE, 'utf8').replaceAll(CSS_COMMENT, '');
}

/**
 * What each [data-theme] block sets, as pairs of a property and its value: its
 * color scheme, and its tokens, which must all be #rrggbb.
 */
function readThemes(): Map<string, [string, string][]> {
  const themes = new Map<string, [string, string][]>();
  const blocks = readThemesCss().matchAll(THEME_BLOCK);
  for (const [, theme = '', body = ''] of blocks) {
    if (themes.has(theme)) throw new Error(`The ${theme} theme has two blocks`);
    const declarations: [string, string][] = [];
    for (const [, property = '', value = ''] of body.matchAll(DECLARATION)) {
      if (property.startsWith('--') && !RRGGBB.test(value.trim())) {
        throw new Error(`${property} in the ${theme} theme isn't #rrggbb`);
      }
      declarations.push([property, value.trim()]);
    }
    themes.set(theme, declarations);
  }
  if (themes.size === 0) throw new Error('themes.css has no [data-theme]');
  return themes;
}

function token(theme: string, name: string): string {
  const value = new Map(THEMES.get(theme)).get(`--${name}`);
  if (value === undefined) {
    throw new Error(`The ${theme} theme has no --${name}`);
  }
  return value;
}

function contrastRatio(first: string, second: string): number {
  const [a, b] = [relativeLuminance(first), relativeLuminance(second)];
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

function relativeLuminance(rrggbb: string): number {
  return (
    LUMINANCE_WEIGHTS.red * linearChannel(rrggbb, 1) +
    LUMINANCE_WEIGHTS.green * linearChannel(rrggbb, 3) +
    LUMINANCE_WEIGHTS.blue * linearChannel(rrggbb, 5)
  );
}

/** One sRGB channel, from its two hex digits at `start`, made linear. */
function linearChannel(rrggbb: string, start: number): number {
  const value = Number.parseInt(rrggbb.slice(start, start + 2), 16) / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}
