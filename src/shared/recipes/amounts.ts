/**
 * A number above zero, as a whole numerator over a whole denominator in its
 * lowest terms. Never a decimal, because a third that's halved and doubled has
 * to be a third.
 */
export interface Fraction {
  readonly numerator: number;
  readonly denominator: number;
}

/** An amount in a recipe: one number, or a range of two. */
export interface Amount {
  readonly from: Fraction;
  /** Where a range ends, which is above its start, or null for one number. */
  readonly to: Fraction | null;
}

const MAX_NUMBER = 10_000;
const MAX_DENOMINATOR = 1000;

// The signs that print has for a fraction, and how each is spelled here.
const FRACTION_SIGNS: Readonly<Record<string, string>> = {
  '\u00bc': '1/4',
  '\u00bd': '1/2',
  '\u00be': '3/4',
  '\u2153': '1/3',
  '\u2154': '2/3',
  '\u215b': '1/8',
  '\u215c': '3/8',
  '\u215d': '5/8',
  '\u215e': '7/8',
};

// Each part of an amount, as a pattern. Five digits are enough for MAX_NUMBER,
// and nine decimals for every denominator up to MAX_DENOMINATOR, so a number
// that matches is small enough for exact arithmetic.
const WHOLE = String.raw`\d{1,5}`;
const DECIMALS = String.raw`\d{1,9}`;
const SIGN = `[${Object.keys(FRACTION_SIGNS).join('')}]`;
// A hyphen, an en dash or an em dash.
const DASH = String.raw`[-\u2013\u2014]`;
// 1 1/2 and 1-1/2, then 1½ and ½, then 3/4, and 2 or 0.5.
const NUMBER = [
  String.raw`${WHOLE}(?:\s+|\s*${DASH}\s*)${WHOLE}/${WHOLE}`,
  String.raw`(?:${WHOLE}(?:\s*${DASH})?\s*)?${SIGN}`,
  `${WHOLE}/${WHOLE}`,
  String.raw`${WHOLE}(?:\.${DECIMALS})?`,
].join('|');
const UP_TO = String.raw`\s*(?:${DASH}|to|or)\s*`;

const SIGN_AT_THE_END = new RegExp(`${SIGN}$`);
const WHOLE_OR_DECIMAL = new RegExp(
  String.raw`^(${WHOLE})(?:\.(${DECIMALS}))?$`,
);
// A whole number in front of a fraction is never 0.
const FRACTION = new RegExp(
  String.raw`^(?:([1-9]\d{0,4})(?:\s+|\s*${DASH}\s*))?(${WHOLE})/(${WHOLE})$`,
);
const RANGE = new RegExp(`^(${NUMBER})${UP_TO}(${NUMBER})$`, 'i');
// The amount ends where a word does, or where its unit is stuck to it, as in
// 250g. Anything else makes the number a part of a word that stays the same at
// any size, such as 1/2-inch, 2% or 350°F.
const AMOUNT_AT_THE_START = new RegExp(
  String.raw`^(?:${NUMBER})(?:${UP_TO}(?:${NUMBER}))?(?=\s|[a-z]|$)`,
  'i',
);

const MARK_OR_BRACE = /\{([^{}]*)\}|[{}]/g;

/**
 * Reads an amount as a recipe has it: 2, 3/4, 1 1/2, 0.5, a sign such as U+00BD
 * alone or after a whole number, or a range such as 2-3, "2 to 3" or "2 or 3".
 * It's undefined for anything else, for more than 10,000 and for a part smaller
 * than a thousandth.
 */
export function parseAmount(text: string): Amount | undefined {
  const trimmed = text.trim();
  // One number first, because a range never goes down: 1-1/2 is one and a half.
  const number = parseNumber(trimmed);
  if (number !== undefined) return { from: number, to: null };
  const [, start = '', end = ''] = RANGE.exec(trimmed) ?? [];
  const from = parseNumber(start);
  const to = parseNumber(end);
  if (from === undefined || to === undefined || !isBelow(from, to)) {
    return undefined;
  }
  return { from, to };
}

/** Writes an amount in its one spelling, such as 1 1/2 or 2-3. */
export function formatAmount({ from, to }: Amount): string {
  if (to === null) return formatNumber(from);
  return `${formatNumber(from)}-${formatNumber(to)}`;
}

/**
 * Gives each amount that's marked in a text its one spelling. Such an amount
 * changes with the recipe's size, and stands in braces with its unit, as in
 * "Stir in {1 1/2 cup} of the milk". Braces around anything else, or alone, go,
 * and what's in them stays.
 */
export function normalizeMarks(text: string): string {
  return text.replaceAll(MARK_OR_BRACE, (_match, inside: string | undefined) =>
    inside === undefined ? '' : normalizeMark(inside),
  );
}

function normalizeMark(inside: string): string {
  const trimmed = inside.trim();
  const [start = ''] = AMOUNT_AT_THE_START.exec(trimmed) ?? [];
  const amount = parseAmount(start);
  if (amount === undefined) return inside;
  const unit = trimmed.slice(start.length).trim();
  const spelling = formatAmount(amount);
  return unit === '' ? `{${spelling}}` : `{${spelling} ${unit}}`;
}

function parseNumber(text: string): Fraction | undefined {
  // 1½ and ½ as 1 1/2 and 1/2.
  const spelled = text
    .replace(SIGN_AT_THE_END, (sign) => ` ${FRACTION_SIGNS[sign] ?? ''}`)
    .trim();
  const [, digits, decimals = ''] = WHOLE_OR_DECIMAL.exec(spelled) ?? [];
  if (digits !== undefined) {
    return toFraction(Number(digits + decimals), 10 ** decimals.length);
  }
  const fraction = FRACTION.exec(spelled);
  if (fraction === null) return undefined;
  const [, whole, top, bottom] = fraction;
  const numerator = Number(top);
  const denominator = Number(bottom);
  if (whole === undefined) return toFraction(numerator, denominator);
  // No recipe says 1 3/2, so something there was misread, and 1-3/2 is a range.
  if (numerator >= denominator) return undefined;
  return toFraction(Number(whole) * denominator + numerator, denominator);
}

/** Reduces a fraction, unless it's nothing or past what an amount can be. */
function toFraction(
  numerator: number,
  denominator: number,
): Fraction | undefined {
  if (numerator === 0 || denominator === 0) return undefined;
  const divisor = greatestCommonDivisor(numerator, denominator);
  const fraction = {
    numerator: numerator / divisor,
    denominator: denominator / divisor,
  };
  if (fraction.denominator > MAX_DENOMINATOR) return undefined;
  if (numerator > MAX_NUMBER * denominator) return undefined;
  return fraction;
}

function greatestCommonDivisor(a: number, b: number): number {
  return b === 0 ? a : greatestCommonDivisor(b, a % b);
}

function isBelow(a: Fraction, b: Fraction): boolean {
  return a.numerator * b.denominator < b.numerator * a.denominator;
}

function formatNumber({ numerator, denominator }: Fraction): string {
  const whole = Math.floor(numerator / denominator);
  const rest = numerator % denominator;
  if (rest === 0) return String(whole);
  const fraction = `${String(rest)}/${String(denominator)}`;
  return whole === 0 ? fraction : `${String(whole)} ${fraction}`;
}
