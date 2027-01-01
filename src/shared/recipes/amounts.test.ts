import { describe, expect, it } from 'vitest';
import {
  type Amount,
  formatAmount,
  normalizeMarks,
  parseAmount,
} from './amounts.ts';

/** A number as its numerator and its denominator. */
type Pair = readonly [number, number];

interface Row {
  readonly text: string;
  readonly from: Pair;
  readonly to?: Pair;
  /** The one spelling of the amount. */
  readonly spelling: string;
}

const NUMBERS: readonly Row[] = [
  { text: '2', from: [2, 1], spelling: '2' },
  { text: '2.0', from: [2, 1], spelling: '2' },
  { text: ' 2 ', from: [2, 1], spelling: '2' },
  { text: '0.5', from: [1, 2], spelling: '1/2' },
  { text: '0.125', from: [1, 8], spelling: '1/8' },
  { text: '2.25', from: [9, 4], spelling: '2 1/4' },
  // The most decimals that a number with a denominator of 1000 or less needs.
  { text: '0.001953125', from: [1, 512], spelling: '1/512' },
  { text: '3/4', from: [3, 4], spelling: '3/4' },
  { text: '2/4', from: [1, 2], spelling: '1/2' },
  { text: '3/2', from: [3, 2], spelling: '1 1/2' },
  { text: '4/2', from: [2, 1], spelling: '2' },
  { text: '1 1/2', from: [3, 2], spelling: '1 1/2' },
  { text: '1  1/2', from: [3, 2], spelling: '1 1/2' },
  // With a space that no line breaks at.
  { text: '1\u00a01/2', from: [3, 2], spelling: '1 1/2' },
  { text: '12 2/4', from: [25, 2], spelling: '12 1/2' },
  // The signs, by their code points: ¼, ½, ¾, ⅓, ⅔, ⅛, ⅜, ⅝ and ⅞.
  { text: '\u00bc', from: [1, 4], spelling: '1/4' },
  { text: '\u00bd', from: [1, 2], spelling: '1/2' },
  { text: '\u00be', from: [3, 4], spelling: '3/4' },
  { text: '\u2153', from: [1, 3], spelling: '1/3' },
  { text: '\u2154', from: [2, 3], spelling: '2/3' },
  { text: '\u215b', from: [1, 8], spelling: '1/8' },
  { text: '\u215c', from: [3, 8], spelling: '3/8' },
  { text: '\u215d', from: [5, 8], spelling: '5/8' },
  { text: '\u215e', from: [7, 8], spelling: '7/8' },
  { text: '1\u00bd', from: [3, 2], spelling: '1 1/2' },
  { text: '1 \u00bd', from: [3, 2], spelling: '1 1/2' },
  { text: '10\u2153', from: [31, 3], spelling: '10 1/3' },
  // A range never goes down, so each of these is one number.
  { text: '1-1/2', from: [3, 2], spelling: '1 1/2' },
  { text: '1\u20131/2', from: [3, 2], spelling: '1 1/2' },
  { text: '1\u20141/2', from: [3, 2], spelling: '1 1/2' },
  { text: '1 - 1/2', from: [3, 2], spelling: '1 1/2' },
  { text: '1-\u00bd', from: [3, 2], spelling: '1 1/2' },
  // The limits.
  { text: '10000', from: [10_000, 1], spelling: '10000' },
  { text: '1/1000', from: [1, 1000], spelling: '1/1000' },
  {
    text: '9999 999/1000',
    from: [9_999_999, 1000],
    spelling: '9999 999/1000',
  },
];

const RANGES: readonly Row[] = [
  { text: '2-3', from: [2, 1], to: [3, 1], spelling: '2-3' },
  { text: '2\u20133', from: [2, 1], to: [3, 1], spelling: '2-3' },
  { text: '2\u20143', from: [2, 1], to: [3, 1], spelling: '2-3' },
  { text: '2 - 3', from: [2, 1], to: [3, 1], spelling: '2-3' },
  { text: ' 2-3 ', from: [2, 1], to: [3, 1], spelling: '2-3' },
  { text: '2 to 3', from: [2, 1], to: [3, 1], spelling: '2-3' },
  // As in SERVES 4 TO 6, a heading in capitals.
  { text: '4 TO 6', from: [4, 1], to: [6, 1], spelling: '4-6' },
  { text: '1 or 2', from: [1, 1], to: [2, 1], spelling: '1-2' },
  { text: '1/2 OR 3/4', from: [1, 2], to: [3, 4], spelling: '1/2-3/4' },
  { text: '0.5-1', from: [1, 2], to: [1, 1], spelling: '1/2-1' },
  { text: '1/2-3/4', from: [1, 2], to: [3, 4], spelling: '1/2-3/4' },
  { text: '\u00bd-\u00be', from: [1, 2], to: [3, 4], spelling: '1/2-3/4' },
  { text: '1/3-1/2', from: [1, 3], to: [1, 2], spelling: '1/3-1/2' },
  { text: '1 1/2-2', from: [3, 2], to: [2, 1], spelling: '1 1/2-2' },
  { text: '1\u00bd to 2', from: [3, 2], to: [2, 1], spelling: '1 1/2-2' },
  { text: '1-1/2 to 2', from: [3, 2], to: [2, 1], spelling: '1 1/2-2' },
  { text: '1-1/2-2', from: [3, 2], to: [2, 1], spelling: '1 1/2-2' },
  { text: '1-\u00bd to 2', from: [3, 2], to: [2, 1], spelling: '1 1/2-2' },
  { text: '1-1 1/2', from: [1, 1], to: [3, 2], spelling: '1-1 1/2' },
  { text: '1-1-1/2', from: [1, 1], to: [3, 2], spelling: '1-1 1/2' },
  // It goes up, so it isn't one and three halves.
  { text: '1-3/2', from: [1, 1], to: [3, 2], spelling: '1-1 1/2' },
  {
    text: '9999-10000',
    from: [9999, 1],
    to: [10_000, 1],
    spelling: '9999-10000',
  },
];

const AMOUNTS = [...NUMBERS, ...RANGES];

const NO_AMOUNTS: readonly { readonly what: string; readonly text: string }[] =
  [
    { what: 'an empty text', text: '' },
    { what: 'a space', text: ' ' },
    { what: 'zero', text: '0' },
    { what: 'zero with a decimal', text: '0.0' },
    { what: 'no halves', text: '0/2' },
    { what: 'a fraction of zero', text: '1/0' },
    { what: 'a number below zero', text: '-1' },
    { what: 'a number with a plus', text: '+1' },
    { what: 'a range that goes down', text: '3-2' },
    { what: 'a range that goes down to a fraction', text: '1 to 1/2' },
    { what: 'a range with "or" that goes down', text: '2 or 1' },
    { what: 'a range from a number to itself', text: '2-2' },
    {
      what: 'a range from a number to itself spelled another way',
      text: '1/2-2/4',
    },
    { what: 'a range from zero', text: '0-2' },
    { what: 'a range from zero to a fraction', text: '0-1/2' },
    { what: 'a range past the most', text: '2-10001' },
    { what: 'a range of three', text: '1-2-3' },
    { what: 'a range without an end', text: '2 to' },
    { what: 'a range without a start', text: 'to 3' },
    { what: 'more than 10,000', text: '10001' },
    { what: 'a little more than 10,000', text: '10000.001' },
    { what: 'thousandths and less', text: '1/1001' },
    { what: 'a third as a decimal', text: '0.3333' },
    { what: 'an exponent', text: '1e3' },
    { what: 'a comma for the thousands', text: '1,000' },
    { what: 'a decimal without its zero', text: '.5' },
    { what: 'a decimal without its digits', text: '5.' },
    { what: 'two numbers', text: '1 2' },
    { what: 'two fractions', text: '1/2 1/2' },
    { what: 'a fraction of a fraction', text: '1/2/3' },
    { what: 'a whole number and three halves', text: '1 3/2' },
    { what: 'a whole number and two halves', text: '1 2/2' },
    { what: 'a sign before a digit', text: '\u00bd1' },
    { what: 'two signs', text: '\u00bd\u00bd' },
    { what: 'a number with its unit', text: '2 cups' },
    { what: 'a number with its unit stuck to it', text: '250g' },
    { what: 'a word', text: 'one' },
    { what: 'words', text: 'a few' },
    { what: 'digits without end', text: '9'.repeat(400) },
    { what: 'decimals without end', text: `0.${'3'.repeat(400)}` },
    { what: 'a denominator without end', text: `1/${'9'.repeat(400)}` },
  ];

function amountOf({ from, to }: Pick<Row, 'from' | 'to'>): Amount {
  return {
    from: fractionOf(from),
    to: to === undefined ? null : fractionOf(to),
  };
}

function fractionOf([numerator, denominator]: Pair): Amount['from'] {
  return { numerator, denominator };
}

describe('parseAmount', () => {
  it.each(AMOUNTS)('reads "$text" as $spelling', ({ text, from, to }) => {
    expect(parseAmount(text)).toEqual(amountOf({ from, to }));
  });

  it.each(NO_AMOUNTS)('takes $what for no amount', ({ text }) => {
    expect(parseAmount(text)).toBeUndefined();
  });

  // The text is a model's, so nothing keeps it short. A pattern that tried each
  // way to share the spaces out would take minutes, and hold up the server.
  it('takes two numbers with 200,000 spaces between them for no amount, and at once', () => {
    expect(parseAmount(`1${' '.repeat(200_000)}2`)).toBeUndefined();
  });
});

describe('formatAmount', () => {
  // One row for each spelling, because many rows have the same amount.
  it.each([...new Map(AMOUNTS.map((row) => [row.spelling, row])).values()])(
    'writes $spelling',
    ({ from, to, spelling }) => {
      expect(formatAmount(amountOf({ from, to }))).toBe(spelling);
    },
  );

  // Every pair of these numbers that goes up, and each number by itself.
  it('writes each number and each range in a way that parseAmount reads as the same amount', () => {
    const numbers = [1, 2, 3, 4, 5, 8, 16, 1000].flatMap((denominator) =>
      [1, 2, 3, 5, 7, 11, 1001, 9999]
        .map((numerator) =>
          parseAmount(`${String(numerator)}/${String(denominator)}`),
        )
        .filter((amount) => amount !== undefined)
        .map(({ from }) => from),
    );
    const valueOf = ({ numerator, denominator }: Amount['from']) =>
      numerator / denominator;
    const amounts: Amount[] = numbers.flatMap((from) => [
      { from, to: null },
      ...numbers
        .filter((to) => valueOf(to) > valueOf(from))
        .map((to) => ({ from, to })),
    ]);

    const readBack = amounts.map((amount) => parseAmount(formatAmount(amount)));

    expect(amounts.length).toBeGreaterThan(1500);
    expect(readBack).toEqual(amounts);
  });
});

describe('normalizeMarks', () => {
  const TEXTS = [
    {
      what: 'a text without one as it is',
      text: 'Stir in the milk - 2 cups (or 1/2 l).',
      normalized: 'Stir in the milk - 2 cups (or 1/2 l).',
    },
    {
      what: 'an amount in its one spelling as it is',
      text: 'Stir in {1 1/2 cup} of the milk',
      normalized: 'Stir in {1 1/2 cup} of the milk',
    },
    {
      what: 'a sign as a fraction',
      text: 'Stir in {1\u00bd cup} of the milk',
      normalized: 'Stir in {1 1/2 cup} of the milk',
    },
    {
      what: 'a decimal as a fraction',
      text: 'plus {0.5 cup} milk',
      normalized: 'plus {1/2 cup} milk',
    },
    {
      what: 'a range with a hyphen',
      text: 'plus {2 to 3 tbsp} milk',
      normalized: 'plus {2-3 tbsp} milk',
    },
    {
      what: 'a range in capitals with a hyphen too',
      text: 'PLUS {2 TO 3 TBSP} MILK',
      normalized: 'PLUS {2-3 TBSP} MILK',
    },
    {
      what: 'a range with "or" with a hyphen, and a unit that starts with "or" as it is',
      text: 'Add {1 or 2 tbsp} honey and {2 orange}',
      normalized: 'Add {1-2 tbsp} honey and {2 orange}',
    },
    {
      what: 'two in one text, each by itself',
      text: 'Mix {2.0 cup} flour and {\u00bc tsp} salt',
      normalized: 'Mix {2 cup} flour and {1/4 tsp} salt',
    },
    {
      what: 'an amount without a unit',
      text: 'Juice of {1} lemon',
      normalized: 'Juice of {1} lemon',
    },
    {
      what: 'an amount with a unit that has a number of its own',
      text: 'Add {2 14.5 oz can} tomatoes',
      normalized: 'Add {2 14.5 oz can} tomatoes',
    },
    {
      what: "a unit's size as it was written",
      text: 'Cut {3 1\u00bd-inch slice} and {2 \u00bd-inch slice}',
      normalized: 'Cut {3 1\u00bd-inch slice} and {2 \u00bd-inch slice}',
    },
    {
      what: 'an amount with its unit stuck to it',
      text: 'Add {250g} butter and {1\u00bdcup} sugar',
      normalized: 'Add {250 g} butter and {1 1/2 cup} sugar',
    },
    {
      what: 'spaces that are too many',
      text: 'Add { 2   cup } milk',
      normalized: 'Add {2 cup} milk',
    },
    {
      what: 'words without their braces',
      text: 'Stir in {the rest} of the milk',
      normalized: 'Stir in the rest of the milk',
    },
    { what: 'nothing for empty ones', text: 'Salt{}', normalized: 'Salt' },
    {
      what: 'an amount that is none without its braces',
      text: 'Add {3-2 cup} milk, {0 cup} salt and {1 3/2 cup} flour',
      normalized: 'Add 3-2 cup milk, 0 cup salt and 1 3/2 cup flour',
    },
    {
      what: 'what stays the same at any size without its braces',
      text: 'Bake a {2-pound} loaf with {2%} milk at {350\u00b0F}',
      normalized: 'Bake a 2-pound loaf with 2% milk at 350\u00b0F',
    },
    {
      what: 'an opening brace alone as nothing',
      text: 'Add {2 cup milk',
      normalized: 'Add 2 cup milk',
    },
    {
      what: 'a closing brace alone as nothing',
      text: 'Add 2 cup} milk',
      normalized: 'Add 2 cup milk',
    },
    {
      what: 'one brace too many on each side as nothing',
      text: 'Add {{2 cup}} milk',
      normalized: 'Add {2 cup} milk',
    },
    {
      what: 'the inner one of two',
      text: 'Add {2 {3 cup} milk}',
      normalized: 'Add 2 {3 cup} milk',
    },
  ];

  it.each(TEXTS)('writes $what', ({ text, normalized }) => {
    expect(normalizeMarks(text)).toBe(normalized);
  });

  it.each(TEXTS)(
    'leaves alone what it has written: $normalized',
    ({ normalized }) => {
      expect(normalizeMarks(normalized)).toBe(normalized);
    },
  );

  it('writes an amount with 200,000 spaces after it, and at once', () => {
    expect(normalizeMarks(`{1${' '.repeat(200_000)}cup}`)).toBe('{1 cup}');
  });
});
