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
 * The largest photo that the server takes, which is several times what our
 * camera writes (SEC-5).
 */
export const MAX_PHOTO_FILE_MB = 50;

/** MAX_PHOTO_FILE_MB in bytes. */
export const MAX_PHOTO_FILE_BYTES = MAX_PHOTO_FILE_MB * 1024 * 1024;

// How every JPEG starts. sharp would read a PNG or an SVG under any name, and
// an SVG can name other files, so nothing else gets that far (SEC-5).
const JPEG_START = [0xff, 0xd8, 0xff];

/** How many of a file's bytes isJpeg reads. */
export const JPEG_START_BYTES = JPEG_START.length;

/** Whether a file is a JPEG, by its first bytes and never by its name. */
export function isJpeg(bytes: Uint8Array): boolean {
  return JPEG_START.every((byte, index) => bytes[index] === byte);
}

/**
 * The answer of POST /api/photos/upload: HomeHub has the file. What it makes of
 * it, the next scan finds out. A field that it doesn't know is dropped, as in
 * photoFlagsSchema.
 */
export const photoReceivedSchema = z.object({ status: z.literal('received') });

export type PhotoReceived = z.infer<typeof photoReceivedSchema>;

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
