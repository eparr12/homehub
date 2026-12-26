// What the screens say of the photos. The first three are the same on the wall's
// card and in the phone's gallery.

/** While the device's list of photos is being read. */
export const LOADING_PHOTOS = 'Loading the photos…';

/** While the list is empty. */
export const NO_PHOTOS =
  'No photos yet. One saved from Lightroom into the HomeHub inbox shows here within minutes.';

/** While the device has never had a list, or the wall could load none of its photos. */
export const PHOTOS_OUT_OF_REACH =
  'The photos appear once this device reaches the server.';

/** When a change that someone made to a photo on the phone didn't go through. */
export const NOT_CHANGED =
  "That didn't go through, so nothing has changed. Try again once this phone reaches HomeHub.";

/**
 * What a screen reader calls the photo at that index of the list: its place in
 * the grid, where the newest, the list's last, comes first.
 */
export function namePhoto(photos: readonly unknown[], index: number): string {
  return `Photo ${String(photos.length - index)} of ${String(photos.length)}`;
}
