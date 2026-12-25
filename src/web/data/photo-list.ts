import { z } from 'zod';

/**
 * One page of the server's photo list, GET /api/photos, as this device reads
 * it (TS-5).
 *
 * Read loosely and kept whole, as theme-answer.ts reads the theme's answer: a
 * phone keeps its version of the app until Reload is tapped, so after a deploy
 * it meets a newer server's list. So only what this version acts on has a
 * rule, a photo's id, which names its images, and next, and every other field
 * is kept as it came, for readPhotos.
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

// Each field but the id has a stand-in, for a photo without it and for one
// from a newer server, which may send it in another shape: no photo is lost for
// one. .catch() takes a missing key too.
const listedPhotoSchema = z
  .object({
    id: z.string(),
    // The server calls whatever isn't a landscape a portrait too.
    orientation: z.enum(['landscape', 'portrait']).catch('portrait'),
    isFavorite: z.boolean().catch(false),
    /** The keys of the themes that it belongs to. */
    themes: z.array(z.string()).readonly().catch([]),
    camera: z.string().nullable().catch(null),
    /** In millimeters. */
    focalLength: z.number().nullable().catch(null),
    /** The f-number. */
    aperture: z.number().nullable().catch(null),
    /** In seconds, such as 1/250 or 0.5. */
    shutter: z.string().nullable().catch(null),
    iso: z.number().nullable().catch(null),
    keywords: z.array(z.string()).readonly().catch([]),
  })
  .readonly();

/** What the screens show of a photo. */
export type ListedPhoto = z.infer<typeof listedPhotoSchema>;

/** What the screens show of the photos in a kept list, all of them, in its order. */
export function readPhotos(photos: readonly KeptPhoto[]): ListedPhoto[] {
  return photos.map((photo) => listedPhotoSchema.parse(photo));
}
