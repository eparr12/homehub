import { PHOTO_VERSIONS, photoImagePath } from '../../shared/photos.ts';
import { PHOTO_CACHE_NAME, READY_THUMBNAILS } from './photo-cache.ts';
import { SYNC_REQUEST_TIMEOUT_MS, withTimeout } from './sync-api.ts';

const HTTP_OK = 200;
const HTTP_NOT_FOUND = 404;

/** The part of a browser's Cache that the thumbnails use. */
type ImageCache = Pick<Cache, 'keys' | 'put' | 'delete'>;

/** What the thumbnails need from main.tsx (TS-11). */
export interface PhotoThumbnailsDependencies {
  /** window.caches, which a page that isn't a secure context lacks. */
  readonly caches: { open(name: string): Promise<ImageCache> } | undefined;
  /**
   * The browser's fetch itself, not the tracked one: a thumbnail that doesn't
   * come says nothing about the server that the sync won't.
   */
  readonly fetch: (
    path: string,
    init: { readonly signal: AbortSignal },
  ) => Promise<Response>;
}

/** The thumbnails that a device has before any screen shows them. */
export interface PhotoThumbnails {
  /**
   * Deletes every image whose photo isn't among these IDs, the whole list's
   * with the newest last, then downloads the thumbnails that are missing among
   * its newest READY_THUMBNAILS, until isAskedAgain() says that a newer list is
   * asked for. Answers whether it got through, and rejects when the cache fails.
   */
  readonly keepReady: (
    ids: readonly string[],
    isAskedAgain: () => boolean,
  ) => Promise<boolean>;
}

/**
 * Creates what keeps the thumbnails ready. The page puts them into the cache
 * itself, because no worker controls a device's first page, and one visit has
 * to be enough. The worker answers from the same cache.
 */
export function createPhotoThumbnails({
  caches,
  fetch,
}: PhotoThumbnailsDependencies): PhotoThumbnails {
  /** Downloads one thumbnail into the cache, and answers whether to go on to the next. */
  async function download(cache: ImageCache, path: string): Promise<boolean> {
    const image = await withTimeout(
      (signal) => receive(() => fetch(path, { signal })),
      SYNC_REQUEST_TIMEOUT_MS,
    );
    // The server doesn't have this one, which says nothing about the others.
    if (image?.status === HTTP_NOT_FOUND) return true;
    if (image?.status !== HTTP_OK) return false;
    await cache.put(path, image);
    return true;
  }

  return {
    keepReady: async (ids, isAskedAgain) => {
      if (caches === undefined) return true;
      const cache = await caches.open(PHOTO_CACHE_NAME);
      const images = await cache.keys();
      await deleteUnlisted(cache, images, ids);
      const kept = new Set(images.map(pathOf));
      const missing = ids
        .slice(-READY_THUMBNAILS)
        .toReversed()
        .map((id) => photoImagePath(id, 'thumb'))
        .filter((path) => !kept.has(path));
      // One at a time, so that a phone's sync never waits behind them.
      for (const path of missing) {
        // The next list waits for this to end, and has the rest downloaded.
        if (isAskedAgain() || !(await download(cache, path))) return false;
      }
      return true;
    },
  };
}

/** Deletes both images of every photo that isn't in the list. */
async function deleteUnlisted(
  cache: ImageCache,
  images: readonly Request[],
  ids: readonly string[],
): Promise<void> {
  const listed = new Set(
    ids.flatMap((id) =>
      PHOTO_VERSIONS.map((version) => photoImagePath(id, version)),
    ),
  );
  const unlisted = images.filter((image) => !listed.has(pathOf(image)));
  await Promise.all(unlisted.map((image) => cache.delete(image)));
}

/** An image's path, whose whole address the cache has. */
function pathOf({ url }: Request): string {
  return new URL(url).pathname;
}

/**
 * Makes the request and reads the image's whole body, or answers undefined
 * when no whole answer came. The body is read here and not by the cache, so
 * that one cut short is told from a cache that fails. The next refresh tries
 * again, so there's nothing to log (OBS-3).
 */
async function receive(
  request: () => Promise<Response>,
): Promise<Response | undefined> {
  try {
    const response = await request();
    return new Response(await response.arrayBuffer(), response);
  } catch {
    return undefined;
  }
}
