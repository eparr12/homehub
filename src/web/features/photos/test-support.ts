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

/**
 * What a tap or a Tab can reach in the page, in its order: each link's and each
 * button's name, but for what's inert. jsdom takes no notice of inert, so this
 * looks for the attribute.
 */
export function readReach(): string[] {
  return [...document.querySelectorAll('a, button')]
    .filter((control) => control.closest('[inert]') === null)
    .map(
      (control) => control.getAttribute('aria-label') ?? control.textContent,
    );
}
