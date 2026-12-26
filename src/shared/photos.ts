import { z } from 'zod';

/** Where a photo's images are, as <id>/<version>.webp below this path. */
export const PHOTO_IMAGES_PATH = '/media/photos';

/** A photo's two images: one for the wall's whole screen, and a thumbnail. */
export const PHOTO_VERSIONS = ['wall', 'thumb'] as const;

export type PhotoVersion = (typeof PHOTO_VERSIONS)[number];

/** The path of one of a photo's images, such as /media/photos/<id>/thumb.webp. */
export function photoImagePath(id: string, version: PhotoVersion): string {
  return `${PHOTO_IMAGES_PATH}/${id}/${version}.webp`;
}

/**
 * How a photo stands: the answer of PATCH /api/photos/:id. A field that it
 * doesn't know is dropped, because a phone meets a newer server's answers until
 * Reload is tapped.
 */
export const photoFlagsSchema = z.object({
  /** Whether it has a heart. */
  isFavorite: z.boolean(),
  /** Whether it's out of the rotation. */
  isRemoved: z.boolean(),
});

export type PhotoFlags = z.infer<typeof photoFlagsSchema>;

/**
 * The body of PATCH /api/photos/:id: the flags to change, one or both. A field
 * more is refused, not dropped, so that no request seems to have changed what it
 * didn't.
 */
export const photoChangeSchema = photoFlagsSchema
  .partial()
  .strict()
  .refine(
    ({ isFavorite, isRemoved }) =>
      isFavorite !== undefined || isRemoved !== undefined,
  );

export type PhotoChange = z.infer<typeof photoChangeSchema>;
