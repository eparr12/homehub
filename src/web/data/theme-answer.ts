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
