import type { ListedPhoto } from '../../data/photo-list.ts';
import { testId } from '../../data/test-support.ts';

/**
 * The nth photo of a test, a landscape that says nothing of itself but these
 * fields. A higher n is a newer photo, as its ID has it.
 */
export function photo(
  n: number,
  fields: Partial<ListedPhoto> = {},
): ListedPhoto {
  return {
    id: testId(n),
    orientation: 'landscape',
    isFavorite: false,
    themes: [],
    camera: null,
    focalLength: null,
    aperture: null,
    shutter: null,
    iso: null,
    keywords: [],
    ...fields,
  };
}

/** The nth photo of a test, a portrait that says nothing of itself but these fields. */
export function portrait(
  n: number,
  fields: Partial<ListedPhoto> = {},
): ListedPhoto {
  return photo(n, { ...fields, orientation: 'portrait' });
}
