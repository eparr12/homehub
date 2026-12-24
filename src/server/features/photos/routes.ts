import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Hono } from 'hono';
import { etag } from 'hono/etag';
import { validator } from 'hono/validator';
import { z } from 'zod';
import { idSchema } from '../../../shared/grocery/fields.ts';
import { PHOTO_VERSIONS } from '../../../shared/photos.ts';
import { problem } from '../../middleware/errors.ts';
import type { IdentifiedEnv } from '../../middleware/identity.ts';
import type { PhotosService } from './service.ts';

const HTTP_OK = 200;
const HTTP_BAD_REQUEST = 400;
const HTTP_NOT_FOUND = 404;

// One fixed sentence, which echoes nothing from the request.
const NOT_AN_ID =
  "The request's query gives an after that isn't one photo's ID.";

// The browser asks each time, and gets a 304 while the page is the one it has.
const CHECK_EACH_TIME = 'private, no-cache';
// An image never changes: another edit of a photo is a photo with an ID of its
// own.
const CACHE_FOREVER = 'private, max-age=31536000, immutable';

const listQuerySchema = z.object({ after: idSchema.optional() });

// All that a request can name on the disk (SEC-5).
const imageParamsSchema = z.object({
  id: idSchema,
  file: z.enum(PHOTO_VERSIONS.map((version) => `${version}.webp`)),
});

/**
 * The photo list's route, for app.ts to mount at /api/photos below identity,
 * so that every request has a user (SEC-3). A device asks for the whole list
 * each time, page after page, so nothing here tells it what has changed.
 */
export function createPhotosRoutes(service: PhotosService) {
  return new Hono<IdentifiedEnv>().get(
    '/',
    // On this route alone, because it reads a whole body before it answers,
    // and an event stream has no end.
    etag(),
    validator('query', (query, c) => {
      const request = listQuerySchema.safeParse(query);
      if (request.success) return request.data;
      return problem(c, HTTP_BAD_REQUEST, NOT_AN_ID);
    }),
    (c) => {
      const { photos, next } = service.list(c.req.valid('query').after);
      c.set('log', c.get('log').child({ photos: photos.length }));
      return c.json({ photos, next }, HTTP_OK, {
        'Cache-Control': CHECK_EACH_TIME,
      });
    },
  );
}

/**
 * The images' route, for app.ts to mount at PHOTO_IMAGES_PATH below identity,
 * so that only an allowed user sees a photo (SEC-3). `webFolder` has each
 * photo's web versions, which hold nothing but the pixels (SEC-6). A removed
 * photo's are answered too, because a device can have an older list.
 */
export function createPhotoImagesRoutes(webFolder: string) {
  return new Hono<IdentifiedEnv>().get(
    '/:id/:file',
    validator('param', (params, c) => {
      const image = imageParamsSchema.safeParse(params);
      if (image.success) return image.data;
      return problem(c, HTTP_NOT_FOUND);
    }),
    async (c) => {
      const { id, file } = c.req.valid('param');
      const image = await readIfThere(join(webFolder, id, file));
      if (image === undefined) return problem(c, HTTP_NOT_FOUND);
      return c.body(image, HTTP_OK, {
        'Content-Type': 'image/webp',
        'Cache-Control': CACHE_FOREVER,
      });
    },
  );
}

/**
 * A file's bytes, or undefined when it isn't there. It rejects for one that's
 * there and can't be read, which app.onError logs and answers with a 500.
 */
async function readIfThere(
  path: string,
): Promise<Buffer<ArrayBuffer> | undefined> {
  try {
    return await readFile(path);
  } catch (error) {
    const isMissing =
      error instanceof Error && 'code' in error && error.code === 'ENOENT';
    if (isMissing) return undefined;
    throw error;
  }
}
