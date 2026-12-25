import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Hono } from 'hono';
import { etag } from 'hono/etag';
import { validator } from 'hono/validator';
import { z } from 'zod';
import { idSchema } from '../../../shared/grocery/fields.ts';
import { PHOTO_VERSIONS, photoChangeSchema } from '../../../shared/photos.ts';
import { problem } from '../../middleware/errors.ts';
import type { IdentifiedEnv } from '../../middleware/identity.ts';
import type { PhotosService } from './service.ts';

const HTTP_OK = 200;
const HTTP_BAD_REQUEST = 400;
const HTTP_NOT_FOUND = 404;

// One fixed sentence each, which echoes nothing from the request.
const NOT_AN_ID =
  "The request's query gives an after that isn't one photo's ID.";
const NOT_A_CHANGE =
  "The request's body isn't JSON with isFavorite, isRemoved or both, each true or false.";

// The browser asks each time, and gets a 304 while the page is the one it has.
const CHECK_EACH_TIME = 'private, no-cache';
// An image never changes: another edit of a photo is a photo with an ID of its
// own.
const CACHE_FOREVER = 'private, max-age=31536000, immutable';

const listQuerySchema = z.object({ after: idSchema.optional() });
const photoParamsSchema = z.object({ id: idSchema });

// All that a request can name on the disk (SEC-5).
const imageParamsSchema = z.object({
  id: idSchema,
  file: z.enum(PHOTO_VERSIONS.map((version) => `${version}.webp`)),
});

/**
 * The photo list's route and the one that changes a photo, for app.ts to mount
 * at /api/photos below identity and the body limit, so that every request has a
 * user (SEC-3) and a capped body (SEC-5). A device asks for the whole list each
 * time, page after page: an event tells it that something has changed, and
 * nothing tells it what.
 */
export function createPhotosRoutes(service: PhotosService) {
  return new Hono<IdentifiedEnv>()
    .get(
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
    )
    .patch(
      '/:id',
      validator('param', (params, c) => {
        const photo = photoParamsSchema.safeParse(params);
        if (photo.success) return photo.data;
        return problem(c, HTTP_NOT_FOUND);
      }),
      // As for the push, the validator hands over an empty object for a body
      // whose Content-Type isn't JSON, which the schema refuses (SEC-4), and
      // throws a 400 for JSON that doesn't parse, which app.onError answers.
      validator('json', (body, c) => {
        const change = photoChangeSchema.safeParse(body);
        if (change.success) return change.data;
        return problem(c, HTTP_BAD_REQUEST, NOT_A_CHANGE);
      }),
      (c) => {
        const { id } = c.req.valid('param');
        const flags = service.change(id, c.req.valid('json'));
        if (flags === undefined) return problem(c, HTTP_NOT_FOUND);
        // How the photo stands now, beside its ID in the line's path (OBS-7).
        c.set('log', c.get('log').child(flags));
        return c.json(flags, HTTP_OK);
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
