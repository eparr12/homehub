/** Where a photo's images are, as <id>/<version>.webp below this path. */
export const PHOTO_IMAGES_PATH = '/media/photos';

/** A photo's two images: one for the wall's whole screen, and a thumbnail. */
export const PHOTO_VERSIONS = ['wall', 'thumb'] as const;

export type PhotoVersion = (typeof PHOTO_VERSIONS)[number];

/** The path of one of a photo's images, such as /media/photos/<id>/thumb.webp. */
export function photoImagePath(id: string, version: PhotoVersion): string {
  return `${PHOTO_IMAGES_PATH}/${id}/${version}.webp`;
}
