/**
 * Where the wall layout lives: the wall's browser opens it, and the web
 * manifest's "Wall display" shortcut in vite.config.ts points to it.
 */
export const WALL_PATH = '/wall';

/** Where the phone's gallery lives. */
export const PHOTOS_PATH = '/photos';

/** Where a photo is open over the gallery, by its ID. */
export const OPEN_PHOTO_PATH = `${PHOTOS_PATH}/:id`;
