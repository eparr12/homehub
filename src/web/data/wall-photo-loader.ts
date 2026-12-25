import { photoImagePath } from '../../shared/photos.ts';
import { PHOTO_CACHE_NAME } from './photo-cache.ts';
import { SYNC_REQUEST_TIMEOUT_MS, withTimeout } from './sync-api.ts';

/** The part of an img element that the loader uses. */
type ImageElement = Pick<HTMLImageElement, 'src' | 'decode'>;

/** What the loader needs from its caller (TS-11). */
export interface WallPhotoLoaderDependencies {
  /** window.caches, which a page that isn't a secure context lacks. */
  readonly caches:
    { open(name: string): Promise<Pick<Cache, 'match'>> } | undefined;
  /** Whether the server can't be reached now, as the offline badge has it. */
  readonly isOffline: () => boolean;
  /** Makes an img element that's in no page, as new Image() does. */
  readonly createImage: () => ImageElement;
}

/**
 * Loads a photo's wall version, by the photo's ID, and answers whether it can
 * be shown now. It never rejects.
 */
export type LoadWallPhoto = (id: string) => Promise<boolean>;

/**
 * Creates what loads the wall's photos ahead of their turn, each with the
 * sync requests' 15 s to come and be decoded.
 *
 * While the server can't be reached, it asks for no photo that the device
 * doesn't have: with the host off, each request would hang for its 15 s, and
 * the wall would stand still.
 */
export function createWallPhotoLoader({
  caches,
  isOffline,
  createImage,
}: WallPhotoLoaderDependencies): LoadWallPhoto {
  /** Whether the image is in the cache, which a cache that fails can't say. */
  async function isKept(path: string): Promise<boolean> {
    try {
      const cache = await caches?.open(PHOTO_CACHE_NAME);
      return (await cache?.match(path)) !== undefined;
    } catch {
      return false;
    }
  }

  return async (id) => {
    const path = photoImagePath(id, 'wall');
    if (isOffline() && !(await isKept(path))) return false;
    return withTimeout(
      (signal) => decode(createImage(), path, signal),
      SYNC_REQUEST_TIMEOUT_MS,
    );
  };
}

/**
 * Loads the image and decodes it, and answers whether it did. When the signal
 * aborts, it lets go of the download and answers that it didn't.
 */
function decode(
  image: ImageElement,
  path: string,
  signal: AbortSignal,
): Promise<boolean> {
  return new Promise((resolve) => {
    signal.addEventListener('abort', () => {
      // This ends the download in Chromium, which the wall runs in. WebKit
      // lets it run on.
      image.src = '';
      resolve(false);
    });
    image.src = path;
    image.decode().then(
      () => {
        resolve(true);
      },
      // It's a photo for another turn, so there's nothing to log (OBS-3).
      () => {
        resolve(false);
      },
    );
  });
}
