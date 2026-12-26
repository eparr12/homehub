import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { etag } from 'hono/etag';
import { validator } from 'hono/validator';
import { z } from 'zod';
import { idSchema } from '../../../shared/grocery/fields.ts';
import {
  MAX_PHOTO_FILE_BYTES,
  MAX_PHOTO_FILE_MB,
  PHOTO_VERSIONS,
  photoChangeSchema,
  type PhotoReceived,
} from '../../../shared/photos.ts';
import { problem } from '../../middleware/errors.ts';
import type { IdentifiedEnv } from '../../middleware/identity.ts';
import { NOT_A_JPG_REASON } from './add-photo.ts';
import { isMissing } from './folders.ts';
import type { PhotosService } from './service.ts';
import type { ReceiveUpload } from './uploads.ts';

const HTTP_OK = 200;
const HTTP_BAD_REQUEST = 400;
const HTTP_NOT_FOUND = 404;
const HTTP_UNSUPPORTED_MEDIA_TYPE = 415;

// One fixed sentence each, which echoes nothing from the request.
const NOT_AN_ID =
  "The request's query gives an after that isn't one photo's ID.";
const NOT_A_CHANGE =
  "The request's body isn't JSON with isFavorite, isRemoved or both, each true or false.";
const NOT_A_PHOTO_FORM = `The request's body isn't a form with one photo, a file of at most ${String(MAX_PHOTO_FILE_MB)} MB with a name.`;

// The form around an upload's photo: its boundaries, and the file's name.
const MAX_FORM_BYTES = 10 * 1024;
const UPLOAD_BODY_LIMIT_BYTES = MAX_PHOTO_FILE_BYTES + MAX_FORM_BYTES;
// As long as a file's name can be on Windows, which counts as JavaScript does.
const MAX_FILE_NAME_LENGTH = 255;

// The browser asks each time, and gets a 304 while the page is the one it has.
const CHECK_EACH_TIME = 'private, no-cache';
// An image never changes: another edit of a photo is a photo with an ID of its
// own.
const CACHE_FOREVER = 'private, max-age=31536000, immutable';

const listQuerySchema = z.object({ after: idSchema.optional() });
const photoParamsSchema = z.object({ id: idSchema });

// Strict, so that a second file under another name is refused and never lost
// without a word.
const uploadFormSchema = z.strictObject({
  photo: z
    .file()
    .max(MAX_PHOTO_FILE_BYTES)
    .refine(({ name }) => name.length <= MAX_FILE_NAME_LENGTH),
});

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
 * The route that takes a photo from a device, for app.ts to mount at
 * /api/photos below identity, so that every upload has a user (SEC-3), and
 * above the body limit of every other route, because it has its own (SEC-5).
 * The answer says only that the photo has arrived. What it is, such as one that
 * we have already, the scan of the inbox finds out later.
 */
export function createPhotoUploadRoutes(receiveUpload: ReceiveUpload) {
  return new Hono<IdentifiedEnv>().post(
    '/upload',
    bodyLimit({ maxSize: UPLOAD_BODY_LIMIT_BYTES }),
    // As with JSON above, the validator hands over an empty object for a body
    // that's no form, and throws a 400 for a form that can't be read. Two files
    // with one name come as an array, and one without a name comes as text.
    validator('form', (form, c) => {
      const upload = uploadFormSchema.safeParse(form);
      if (upload.success) return upload.data;
      return problem(c, HTTP_BAD_REQUEST, NOT_A_PHOTO_FORM);
    }),
    async (c) => {
      const { photo } = c.req.valid('form');
      // Its size and never its name (SEC-7), and before it's stored, so that
      // one that fails shows it too (OBS-7).
      c.set('log', c.get('log').child({ bytes: photo.size }));
      const { ok } = await receiveUpload({
        bytes: await photo.bytes(),
        name: photo.name,
      });
      if (!ok) return problem(c, HTTP_UNSUPPORTED_MEDIA_TYPE, NOT_A_JPG_REASON);
      const received: PhotoReceived = { status: 'received' };
      return c.json(received, HTTP_OK);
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
    if (isMissing(error)) return undefined;
    throw error;
  }
}
