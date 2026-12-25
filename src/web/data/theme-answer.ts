import { z } from 'zod';

/**
 * The server's answer to GET /api/themes/current, as this device reads it and
 * keeps it (TS-5).
 *
 * Read loosely and kept whole, as local-item.ts reads a pulled row: a phone
 * keeps its version of the app until Reload is tapped, so after a deploy it
 * meets a newer server's answers. So only what this version acts on has a
 * rule, the theme's key and nextChangeAt, with the shape of upcoming, and
 * every other field is kept as it came, at every level, for the screens that
 * will show it.
 */
export const themeAnswerSchema = z.looseObject({
  /** Null when no theme shows. */
  theme: z.looseObject({ key: z.string().min(1) }).nullable(),
  /** The holidays to come, the soonest first. */
  upcoming: z.array(z.looseObject({})),
  /** When to ask again: an instant, in any spelling Date.parse reads. */
  nextChangeAt: z.string().refine((text) => !Number.isNaN(Date.parse(text))),
});

export type ThemeAnswer = z.infer<typeof themeAnswerSchema>;

const activeThemesSchema = z.array(z.string());

const quoteSchema = z.object({
  text: z.string().min(1),
  author: z.string().min(1),
});

// A list of quotes that readEach reads one by one. .catch() takes anything
// else as no quotes, a missing key too, which z.unknown() would refuse.
const quotesSchema = z.array(z.unknown()).catch([]);

const holidaySchema = z.object({
  name: z.string().min(1),
  /** YYYY-MM-DD, and only a day that exists. */
  date: z.iso.date(),
  artwork: z
    .object({ type: z.literal('emoji'), emoji: z.string().min(1) })
    .nullable()
    .catch(null),
  quotes: quotesSchema,
});

/** A quote with its author, as the screens show it. */
export type Quote = z.infer<typeof quoteSchema>;

/** An upcoming holiday, as the screens show it. */
export interface Holiday {
  readonly name: string;
  /** The day it falls on, as YYYY-MM-DD. */
  readonly date: string;
  /** Undefined when its artwork isn't an emoji. */
  readonly emoji: string | undefined;
  readonly quotes: readonly Quote[];
}

/**
 * The upcoming holidays in a kept answer, the soonest first, as loosely read
 * as the answer: one that this version can't use, without a name or a date
 * that exists, is left out, and so is a quote without its text or author.
 */
export function readHolidays(answer: ThemeAnswer): Holiday[] {
  return readEach(holidaySchema, answer.upcoming).map(
    ({ name, date, artwork, quotes }) => ({
      name,
      date,
      emoji: artwork?.emoji,
      quotes: readEach(quoteSchema, quotes),
    }),
  );
}

/** The quotes of the theme that shows in a kept answer, read as a holiday's are, and none when no theme does. */
export function readThemeQuotes(answer: ThemeAnswer): Quote[] {
  return readEach(quoteSchema, quotesSchema.parse(answer.theme?.quotes));
}

/**
 * The keys of the themes that are active in a kept answer: every theme whose
 * dates hold the day, the season's too while a holiday's theme shows. An
 * answer without a list that this version can read, as an older server's is
 * after a rollback, has the theme that shows and no other.
 */
export function readActiveThemes({
  theme,
  active,
}: ThemeAnswer): readonly string[] {
  const list = activeThemesSchema.safeParse(active);
  if (list.success) return list.data;
  return theme === null ? [] : [theme.key];
}

/** What the schema reads of each entry, without the entries that it refuses. */
function readEach<Read>(
  schema: z.ZodType<Read>,
  entries: readonly unknown[],
): Read[] {
  return entries.flatMap((entry) => {
    const result = schema.safeParse(entry);
    return result.success ? [result.data] : [];
  });
}
