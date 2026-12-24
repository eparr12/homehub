import { z } from 'zod';
import type { ThemeRule } from './engine.ts';

// The limits that may grow, which the table leaves to this schema (DATA-12).
const MAX_KEY_LENGTH = 32;
const MAX_NAME_LENGTH = 40;
const MAX_LEAD_OR_TRAIL_DAYS = 365;
// One emoji can take several characters, as a flag or a family does.
const MAX_EMOJI_LENGTH = 16;
const MAX_QUOTES = 20;
const MAX_QUOTE_LENGTH = 280;
const MAX_AUTHOR_LENGTH = 80;

const MONTHS_IN_A_YEAR = 12;
// Temporal's dayOfWeek counts from 1 for Monday.
const SUNDAY = 7;
// Every month has a fourth of each weekday, and not every one a fifth.
const MAX_NTH_WEEKDAY = 4;
const LOWERCASE_LETTERS_DIGITS_AND_HYPHENS = /^[a-z0-9-]+$/;

const monthSchema = z.int().min(1).max(MONTHS_IN_A_YEAR);
const weekdaySchema = z.int().min(1).max(SUNDAY);

// The engine's YearlyDate. The engine trusts these numbers and Temporal takes
// month 13 for December, so they're checked here, where they come in (TS-5).
const yearlyDateSchema = z
  .discriminatedUnion('type', [
    z
      .object({ type: z.literal('fixed'), month: monthSchema, day: z.int() })
      .refine(isInMonth, { error: 'Not a day of the month', path: ['day'] }),
    z.object({
      type: z.literal('nthWeekday'),
      month: monthSchema,
      weekday: weekdaySchema,
      n: z.int().min(1).max(MAX_NTH_WEEKDAY),
    }),
    z.object({
      type: z.literal('lastWeekday'),
      month: monthSchema,
      weekday: weekdaySchema,
    }),
    z.object({ type: z.literal('easter') }),
  ])
  .readonly();

const artworkSchema = z
  .object({
    type: z.literal('emoji'),
    emoji: z.string().min(1).max(MAX_EMOJI_LENGTH),
  })
  .readonly();

const quoteSchema = z
  .object({
    text: z.string().min(1).max(MAX_QUOTE_LENGTH),
    author: z.string().min(1).max(MAX_AUTHOR_LENGTH),
  })
  .readonly();

const quotesSchema = z.array(quoteSchema).max(MAX_QUOTES).readonly();

/** What a theme draws: an emoji for now. */
export type Artwork = z.infer<typeof artworkSchema>;

export type Quote = z.infer<typeof quoteSchema>;

/** What the screens show of a theme. */
export interface ShownTheme {
  readonly key: string;
  readonly name: string;
  readonly artwork: Artwork;
  readonly quotes: readonly Quote[];
}

const leadOrTrailDaysSchema = z.int().min(0).max(MAX_LEAD_OR_TRAIL_DAYS);

// The columns that a season and a holiday share.
const sharedColumns = {
  key: z
    .string()
    .max(MAX_KEY_LENGTH)
    .regex(LOWERCASE_LETTERS_DIGITS_AND_HYPHENS),
  name: z.string().min(1).max(MAX_NAME_LENGTH),
  yearly_date: jsonText(yearlyDateSchema),
  priority: z.int(),
  artwork: jsonText(artworkSchema),
  quotes: jsonText(quotesSchema),
};

const themeRowSchema = z.discriminatedUnion('kind', [
  z.object({
    ...sharedColumns,
    kind: z.literal('season'),
    lead_days: z.null(),
    trail_days: z.null(),
  }),
  z.object({
    ...sharedColumns,
    kind: z.literal('holiday'),
    lead_days: leadOrTrailDaysSchema,
    trail_days: leadOrTrailDaysSchema,
  }),
]);

type ThemeRow = z.infer<typeof themeRowSchema>;

// Reads a refused row's key, whatever else is wrong with the row.
const keyedRowSchema = z.object({ key: z.string() });

/** A stored rule as the engine takes it, and what the screens show of it. */
export interface StoredTheme {
  readonly rule: ThemeRule;
  readonly name: string;
  readonly artwork: Artwork;
  readonly quotes: readonly Quote[];
}

/**
 * Checks a theme_rules row and parses its JSON (TS-5). A field it doesn't
 * know is dropped, in the row and in the JSON. Only a migration writes the
 * table, so a row it refuses is a bug, and it throws (TS-7): an Error that
 * names the rule by its key, with what's wrong as its cause.
 */
export function parseStoredTheme(row: unknown): StoredTheme {
  const parsed = themeRowSchema.safeParse(row);
  if (!parsed.success) {
    throw new Error(`${describeRow(row)} is invalid`, { cause: parsed.error });
  }
  const { name, artwork, quotes } = parsed.data;
  return { rule: toRule(parsed.data), name, artwork, quotes };
}

function toRule(row: ThemeRow): ThemeRule {
  const { key, yearly_date: date, priority } = row;
  // A season's rule has no lead or trail days at all, not even null.
  if (row.kind === 'season') return { key, kind: row.kind, date, priority };
  return {
    key,
    kind: row.kind,
    date,
    leadDays: row.lead_days,
    trailDays: row.trail_days,
    priority,
  };
}

function describeRow(row: unknown): string {
  const keyed = keyedRowSchema.safeParse(row);
  return keyed.success
    ? `theme rule "${keyed.data.key}"`
    : 'a theme rule without a text key';
}

/** Whether a month has a day, Feb 29 included. */
function isInMonth({ month, day }: { month: number; day: number }): boolean {
  // A month and a day with no year, for which Temporal takes Feb 29.
  try {
    Temporal.PlainMonthDay.from({ month, day }, { overflow: 'reject' });
    return true;
  } catch {
    return false;
  }
}

/** A column that holds JSON, as its text, for `schema` to check once parsed. */
function jsonText<Schema extends z.ZodType>(schema: Schema) {
  return z
    .string()
    .transform((text, ctx): unknown => {
      try {
        return JSON.parse(text);
      } catch {
        // Never the parser's message, which quotes the text, because the
        // server logs what's wrong with a rule.
        ctx.addIssue('Not JSON');
        return z.NEVER;
      }
    })
    .pipe(schema);
}
