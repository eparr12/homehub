import { z } from 'zod';

/**
 * One page of the server's photo list, GET /api/photos, as this device reads
 * it (TS-5).
 *
 * Read loosely and kept whole, as theme-answer.ts reads the theme's answer: a
 * phone keeps its version of the app until Reload is tapped, so after a deploy
 * it meets a newer server's list. So only what this version acts on has a
 * rule, a photo's id, which names its images, and next, and every other field
 * is kept as it came, for the screens that will show it.
 */
export const photoPageSchema = z.looseObject({
  /** In the order they were added, the newest last. */
  photos: z.array(z.looseObject({ id: z.string().min(1) })),
  /** The ID that the next page comes after, or null when this is the last. */
  next: z.string().nullable(),
});

export type PhotoPage = z.infer<typeof photoPageSchema>;

/** A photo as the device keeps it. */
export type KeptPhoto = PhotoPage['photos'][number];
