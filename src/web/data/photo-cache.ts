// What the page and the service worker share of the photos' image cache.
// vite.config.ts, which writes the worker's route, runs in Node, so nothing
// here imports anything of the browser's.

/**
 * The name of the cache, in Cache Storage. It's never homehub, the name of the
 * device's database: as Workbox first counts a cache's images, it deletes the
 * IndexedDB database that has the cache's name, where its old versions counted.
 */
export const PHOTO_CACHE_NAME = 'photos';

/**
 * How many images the worker keeps, of those that it stored or answered with.
 * Past that, it drops the one that was shown longest ago.
 */
export const SHOWN_IMAGES_LIMIT = 500;

/** How many photos, the newest, the page keeps a thumbnail of on every device. */
export const READY_THUMBNAILS = 200;
