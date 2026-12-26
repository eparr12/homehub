import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { AppType } from '../../app.ts';
import {
  ALEX_HEADERS,
  ANY_NUMBER,
  captureLogs,
  countIds,
  createTestApp,
  makeTempDir,
  openMigratedDatabase,
  readProblem,
  TEST_INSTANT,
  testId,
} from '../../test-support.ts';
import { createChangeNotifier } from '../events/notifier.ts';
import { createAddPhoto } from './add-photo.ts';
import { photoFolders } from './folders.ts';
import { createPhotoInbox } from './inbox.ts';
import { readPhotoMetadata } from './metadata.ts';
import { createPhotosRepo, type Photo, type PhotosRepo } from './repo.ts';
import {
  EXIFTOOL_TIMEOUT_MS,
  makeJpeg,
  makePhotoFile,
  shareExifTool,
} from './test-support.ts';

const exiftool = shareExifTool();

const LIST_PATH = '/api/photos';
const UPLOAD_PATH = '/api/photos/upload';
const IMAGES_PATH = '/media/photos';
const EVENTS_PATH = '/api/events';

// Each 400's one fixed sentence, which echoes nothing from the request.
const NOT_AN_ID =
  "The request's query gives an after that isn't one photo's ID.";
const NOT_A_CHANGE =
  "The request's body isn't JSON with isFavorite, isRemoved or both, each true or false.";
const NOT_A_PHOTO_FORM =
  "The request's body isn't a form with one photo, a file of at most 50 MB with a name.";
const NOT_A_JPG =
  "It isn't a JPG. In Lightroom, pick JPG (Full Size) under Download.";

const FIFTY_MB = 52_428_800;
// That and 10 KiB for the form around the photo.
const LARGEST_BODY = 52_439_040;

const FULL_ID = photoId(1);
const BARE_ID = photoId(2);

// Made up: with everything that a photo can have, taken in Thanksgiving's week
// and on a birthday.
const FULL_PHOTO: Photo = {
  id: FULL_ID,
  sha256: 'a1b2c3d4'.repeat(8),
  fileName: 'IMG_0042.JPG',
  takenLocal: '2026-11-22T16:17:14',
  width: 6000,
  height: 4000,
  camera: 'Made-up Camera',
  lens: 'Made-up 24-70mm',
  focalLength: 45.5,
  aperture: 2.8,
  shutter: '1/250',
  iso: 400,
  keywords: ['Christmas', 'Lake'],
  isFavorite: true,
  createdAt: Temporal.Instant.from('2026-12-24T15:30:12.345Z'),
};
const SAM = { name: 'Sam', month: 11, day: 22 };

// From a file that says nothing of the shot.
const BARE_PHOTO: Photo = {
  id: BARE_ID,
  sha256: 'e5f60718'.repeat(8),
  fileName: 'DSC_0007.jpg',
  takenLocal: null,
  width: 20,
  height: 30,
  camera: null,
  lens: null,
  focalLength: null,
  aperture: null,
  shutter: null,
  iso: null,
  keywords: [],
  isFavorite: false,
  createdAt: Temporal.Instant.from('2026-12-24T15:31:00.000Z'),
};

// Each photo as the list has it: these fields and no other.
const FULL_ANSWER = {
  id: FULL_ID,
  orientation: 'landscape',
  isFavorite: true,
  themes: ['birthday', 'christmas', 'fall', 'thanksgiving'],
  camera: 'Made-up Camera',
  focalLength: 45.5,
  aperture: 2.8,
  shutter: '1/250',
  iso: 400,
  keywords: ['Christmas', 'Lake'],
};
const BARE_ANSWER = {
  id: BARE_ID,
  orientation: 'portrait',
  isFavorite: false,
  themes: [],
  camera: null,
  focalLength: null,
  aperture: null,
  shutter: null,
  iso: null,
  keywords: [],
};

// Made up, and no text in any encoding, as a real image's bytes aren't.
const WALL = Buffer.from([0xff, 0x00, 0x80, 0xfe, 0x01]);
const THUMB = Buffer.from([0xfe, 0x00, 0x81, 0xff, 0x02]);
const NEVER_SERVED = Buffer.from('never served');

// The answer, read only as far as a test needs it.
const pageSchema = z.object({
  photos: z.array(z.object({ id: z.string() })),
  next: z.string().nullable(),
});

/** A UUIDv7 that sorts by `n`, with letters, so that it has an upper case. */
function photoId(n: number): string {
  return `01a2a6ea-94de-7047-b7ff-${n.toString(16).padStart(12, '0')}`;
}

/** An app on an empty photos table, with Sam's birthday, and the table's repo. */
async function openApp(
  overrides: Parameters<typeof createTestApp>[0] = {},
): Promise<{ readonly app: AppType; readonly repo: PhotosRepo }> {
  const db = await openMigratedDatabase();
  const app = await createTestApp({ db, birthdays: [SAM], ...overrides });
  return { app, repo: createPhotosRepo(db) };
}

/** Asks as Alex, with whatever other headers the test needs. */
async function get(
  app: AppType,
  path: string,
  headers: Readonly<Record<string, string>> = {},
): Promise<Response> {
  return app.request(path, { headers: { ...ALEX_HEADERS, ...headers } });
}

/** Sends a body to a photo's path as Alex, as JSON unless a header says otherwise. */
async function patch(
  app: AppType,
  id: string,
  body: string,
  headers: Readonly<Record<string, string>> = {},
): Promise<Response> {
  return app.request(`${LIST_PATH}/${id}`, {
    method: 'PATCH',
    body,
    headers: {
      ...ALEX_HEADERS,
      'Content-Type': 'application/json',
      ...headers,
    },
  });
}

/** The photo list as a device that asks now gets it, raw. */
async function readList(app: AppType): Promise<unknown> {
  return (await get(app, LIST_PATH)).json();
}

/** A refusal's status and its Problem Details, raw, once its media type is checked. */
async function readRefusal(
  response: Response,
): Promise<{ readonly status: number; readonly problem: unknown }> {
  return { status: response.status, problem: await readProblem(response) };
}

/**
 * The refusal a test expects: a problem with no type of its own, the
 * request's ID, and a detail only when one is given, since toEqual takes an
 * undefined detail as none.
 */
function refusal(
  response: Response,
  status: number,
  title: string,
  detail?: string,
): unknown {
  return {
    status,
    problem: {
      type: 'about:blank',
      title,
      status,
      detail,
      requestId: response.headers.get('X-Request-Id'),
    },
  };
}

/** Writes a file, and the folders that it's in. */
function writeFileIn(folder: string, name: string, bytes: Buffer): void {
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, name), bytes);
}

/**
 * Makes a photos folder with one photo's web versions, a third file beside
 * them, a wall.webp under the photo's ID in upper case, and one outside the
 * web folder. Returns the web folder.
 */
function makePhotosWebDir(): string {
  const photosDir = makeTempDir();
  const webDir = join(photosDir, 'web');
  // Before the photo's own files, because Windows takes this folder for the
  // photo's, where Linux makes two.
  writeFileIn(join(webDir, FULL_ID.toUpperCase()), 'wall.webp', NEVER_SERVED);
  writeFileIn(join(webDir, FULL_ID), 'wall.webp', WALL);
  writeFileIn(join(webDir, FULL_ID), 'thumb.webp', THUMB);
  writeFileIn(join(webDir, FULL_ID), 'other.webp', NEVER_SERVED);
  writeFileIn(join(photosDir, 'outside'), 'wall.webp', NEVER_SERVED);
  return webDir;
}

/** Bytes that start as a JPEG does and go on with zeros. */
function jpegOf(size: number): Buffer<ArrayBuffer> {
  const bytes = Buffer.alloc(size);
  bytes.set([0xff, 0xd8, 0xff]);
  return bytes;
}

/** A form's part named photo: a small file, unless the test says what's in it. */
function photoPart(
  name = 'IMG_0042.JPG',
  bytes = jpegOf(1000),
): readonly [string, File] {
  return ['photo', new File([bytes], name)];
}

/** A form with these parts, in order, each a name with a file or text. */
function formOf(...parts: (readonly [string, File | string])[]): FormData {
  const form = new FormData();
  for (const [name, value] of parts) form.append(name, value);
  return form;
}

/**
 * Sends a body to the upload's path as Alex, marked same-origin as our own
 * page's requests are, because csrf checks a form (SEC-4).
 */
async function upload(
  app: AppType,
  body: FormData | Buffer<ArrayBuffer> | string,
  headers: Readonly<Record<string, string>> = {},
): Promise<Response> {
  return app.request(UPLOAD_PATH, {
    method: 'POST',
    body,
    headers: {
      ...ALEX_HEADERS,
      'Sec-Fetch-Site': 'same-origin',
      ...headers,
    },
  });
}

/**
 * An app with a photo inbox that isn't there yet, the lines that it logs, and
 * a look into that inbox: each file by its name, and none while no inbox is
 * there.
 */
async function openUploads() {
  const photosInboxDir = join(makeTempDir(), 'photos', 'inbox');
  const { log, lines } = captureLogs('debug');
  const { app } = await openApp({ photosInboxDir, log });
  const readInbox = (): Record<string, Buffer> => {
    if (!existsSync(photosInboxDir)) return {};
    return Object.fromEntries(
      readdirSync(photosInboxDir).map((name) => [
        name,
        readFileSync(join(photosInboxDir, name)),
      ]),
    );
  };
  return { app, lines, readInbox };
}

/** What a response says of the image it carries and how long to keep it. */
async function readImage(response: Response): Promise<unknown> {
  return {
    status: response.status,
    type: response.headers.get('Content-Type'),
    cacheControl: response.headers.get('Cache-Control'),
    etag: response.headers.get('ETag'),
    bytes: Buffer.from(await response.arrayBuffer()),
  };
}

function image(bytes: Buffer): unknown {
  return {
    status: 200,
    type: 'image/webp',
    cacheControl: 'private, max-age=31536000, immutable',
    // None, because a browser never asks for an image again.
    etag: null,
    bytes,
  };
}

describe('GET /api/photos', () => {
  // Compared raw, so that a field more fails, such as the lens, the time it
  // was taken or the file's name (SEC-6).
  it('answers with a photo that has everything and one that has nothing, to be asked for again each time', async () => {
    const { app, repo } = await openApp();
    repo.insertPhoto(FULL_PHOTO);
    repo.insertPhoto(BARE_PHOTO);

    const response = await get(app, LIST_PATH);

    expect({
      status: response.status,
      cacheControl: response.headers.get('Cache-Control'),
      body: await response.json(),
    }).toEqual({
      status: 200,
      cacheControl: 'private, no-cache',
      body: { photos: [FULL_ANSWER, BARE_ANSWER], next: null },
    });
  });

  it('answers the page after the ID that the page before it gave as next', async () => {
    const { app, repo } = await openApp();
    for (let n = 1; n <= 201; n += 1) {
      const sha256 = String(n).padStart(64, '0');
      repo.insertPhoto({ ...BARE_PHOTO, id: photoId(n), sha256 });
    }
    const first = pageSchema.parse(await (await get(app, LIST_PATH)).json());

    const second = await get(app, `${LIST_PATH}?after=${String(first.next)}`);

    expect([first.next, pageSchema.parse(await second.json())]).toEqual([
      photoId(200),
      { photos: [{ id: photoId(201) }], next: null },
    ]);
  });

  it('answers a 304 with no body for the ETag of the page that a browser kept', async () => {
    const { app, repo } = await openApp();
    repo.insertPhoto(FULL_PHOTO);
    const kept = await get(app, LIST_PATH);
    const etag = String(kept.headers.get('ETag'));

    const response = await get(app, LIST_PATH, { 'If-None-Match': etag });

    expect({
      status: response.status,
      etag: response.headers.get('ETag'),
      cacheControl: response.headers.get('Cache-Control'),
      body: await response.text(),
    }).toEqual({
      status: 304,
      etag,
      cacheControl: 'private, no-cache',
      body: '',
    });
  });

  it('answers a 200 for the ETag of a page that has changed since, by a photo removed', async () => {
    const { app, repo } = await openApp();
    repo.insertPhoto(FULL_PHOTO);
    repo.insertPhoto(BARE_PHOTO);
    const etag = String((await get(app, LIST_PATH)).headers.get('ETag'));
    repo.changePhoto(FULL_ID, { isRemoved: true });

    const response = await get(app, LIST_PATH, { 'If-None-Match': etag });

    expect({
      status: response.status,
      body: await response.json(),
    }).toEqual({ status: 200, body: { photos: [BARE_ANSWER], next: null } });
  });

  it.each([
    { query: '?after=', what: 'empty' },
    { query: '?after=photo-1', what: 'no ID' },
    { query: `?after=${FULL_ID.toUpperCase()}`, what: 'an ID in upper case' },
    { query: `?after=${FULL_ID}&after=${FULL_ID}`, what: 'given twice' },
  ])(
    'answers $query with the 400 problem, because its after is $what',
    async ({ query }) => {
      const { app } = await openApp();

      const response = await get(app, `${LIST_PATH}${query}`);

      expect(await readRefusal(response)).toEqual(
        refusal(response, 400, 'Bad Request', NOT_AN_ID),
      );
    },
  );

  it.each([
    { count: 2, photos: [FULL_PHOTO, BARE_PHOTO] },
    { count: 0, photos: [] },
  ])(
    'puts a count of $count photos on the request line, and logs nothing else',
    async ({ count, photos }) => {
      const { log, lines } = captureLogs('debug');
      const { app, repo } = await openApp({ log });
      for (const photo of photos) repo.insertPhoto(photo);

      const response = await get(app, LIST_PATH);

      expect(lines).toEqual([
        {
          level: 'info',
          requestId: response.headers.get('X-Request-Id'),
          user: 'alex',
          photos: count,
          method: 'GET',
          path: LIST_PATH,
          status: 200,
          durationMs: ANY_NUMBER,
          msg: 'request completed',
        },
      ]);
    },
  );
});

describe('PATCH /api/photos/:id', () => {
  // Compared raw, so that a field more of the photo fails (SEC-6).
  it.each([
    {
      what: 'gives a photo a heart',
      id: BARE_ID,
      change: { isFavorite: true },
      flags: { isFavorite: true, isRemoved: false },
      photos: [FULL_ANSWER, { ...BARE_ANSWER, isFavorite: true }],
    },
    {
      what: "takes a photo's heart away",
      id: FULL_ID,
      change: { isFavorite: false },
      flags: { isFavorite: false, isRemoved: false },
      photos: [{ ...FULL_ANSWER, isFavorite: false }, BARE_ANSWER],
    },
    {
      what: 'takes a photo out of the rotation',
      id: FULL_ID,
      change: { isRemoved: true },
      flags: { isFavorite: true, isRemoved: true },
      photos: [BARE_ANSWER],
    },
    {
      what: 'does both at once',
      id: FULL_ID,
      change: { isFavorite: false, isRemoved: true },
      flags: { isFavorite: false, isRemoved: true },
      photos: [BARE_ANSWER],
    },
  ])(
    '$what, answers with both flags, and the next list shows it',
    async ({ id, change, flags, photos }) => {
      const { app, repo } = await openApp();
      repo.insertPhoto(FULL_PHOTO);
      repo.insertPhoto(BARE_PHOTO);

      const response = await patch(app, id, JSON.stringify(change));

      expect({
        status: response.status,
        body: await response.json(),
        list: await readList(app),
      }).toEqual({ status: 200, body: flags, list: { photos, next: null } });
    },
  );

  it('puts a removed photo back where it was in the list, with its heart', async () => {
    const { app, repo } = await openApp();
    repo.insertPhoto(FULL_PHOTO);
    repo.insertPhoto(BARE_PHOTO);
    repo.changePhoto(FULL_ID, { isRemoved: true });

    const response = await patch(app, FULL_ID, '{"isRemoved":false}');

    expect({
      status: response.status,
      body: await response.json(),
      list: await readList(app),
    }).toEqual({
      status: 200,
      body: { isFavorite: true, isRemoved: false },
      list: { photos: [FULL_ANSWER, BARE_ANSWER], next: null },
    });
  });

  // The stream ends as the test closes the notifier, so its text is everything
  // it was written, after its opening comment.
  it('tells an open event stream once of a photo that changed, and nothing of an ID that no photo has', async () => {
    const notifier = createChangeNotifier();
    const { app, repo } = await openApp({ notifier });
    repo.insertPhoto(FULL_PHOTO);
    const stream = await get(app, EVENTS_PATH);

    await patch(app, BARE_ID, '{"isRemoved":true}');
    await patch(app, FULL_ID, '{"isRemoved":true}');
    notifier.close();

    expect(await stream.text()).toBe(
      ': open\n\nevent: photos-changed\ndata:\n\n',
    );
  });

  it.each([
    { id: BARE_ID, what: 'an ID that no photo has' },
    { id: 'photo-1', what: 'what is no ID' },
    { id: FULL_ID.toUpperCase(), what: "a photo's ID in upper case" },
  ])(
    'answers $what with the 404 problem, and changes nothing',
    async ({ id }) => {
      const { app, repo } = await openApp();
      repo.insertPhoto(FULL_PHOTO);

      const response = await patch(app, id, '{"isRemoved":true}');

      expect({
        refused: await readRefusal(response),
        list: await readList(app),
      }).toEqual({
        refused: refusal(response, 404, 'Not Found'),
        list: { photos: [FULL_ANSWER], next: null },
      });
    },
  );

  it.each([
    { what: 'no field', body: '{}' },
    { what: 'a field more', body: '{"isRemoved":true,"caption":"Lake"}' },
    { what: 'a heart that is text', body: '{"isFavorite":"false"}' },
    { what: 'a removal that is a number', body: '{"isRemoved":1}' },
    { what: 'null', body: 'null' },
  ])(
    'answers $what with the 400 problem, and changes nothing',
    async ({ body }) => {
      const { app, repo } = await openApp();
      repo.insertPhoto(FULL_PHOTO);

      const response = await patch(app, FULL_ID, body);

      expect({
        refused: await readRefusal(response),
        list: await readList(app),
      }).toEqual({
        refused: refusal(response, 400, 'Bad Request', NOT_A_CHANGE),
        list: { photos: [FULL_ANSWER], next: null },
      });
    },
  );

  // A page on another origin can send text/plain without a CORS preflight.
  // Marked same-origin, so that csrf passes it on to the route (SEC-4).
  it('answers JSON that is sent as text/plain with the 400 problem, and changes nothing', async () => {
    const { app, repo } = await openApp();
    repo.insertPhoto(FULL_PHOTO);

    const response = await patch(app, FULL_ID, '{"isRemoved":true}', {
      'Content-Type': 'text/plain',
      'Sec-Fetch-Site': 'same-origin',
    });

    expect({
      refused: await readRefusal(response),
      list: await readList(app),
    }).toEqual({
      refused: refusal(response, 400, 'Bad Request', NOT_A_CHANGE),
      list: { photos: [FULL_ANSWER], next: null },
    });
  });

  // Hono's validator refuses it before ours can say why, as the push's does.
  it('answers JSON that is cut short with a 400 problem, and changes nothing', async () => {
    const { app, repo } = await openApp();
    repo.insertPhoto(FULL_PHOTO);

    const response = await patch(app, FULL_ID, '{"isRemoved":tr');

    expect({
      refused: await readRefusal(response),
      list: await readList(app),
    }).toEqual({
      refused: refusal(response, 400, 'Bad Request'),
      list: { photos: [FULL_ANSWER], next: null },
    });
  });

  it('says on the request line how the photo stands now, and logs nothing else', async () => {
    const { log, lines } = captureLogs('debug');
    const { app, repo } = await openApp({ log });
    repo.insertPhoto(BARE_PHOTO);

    const response = await patch(app, BARE_ID, '{"isRemoved":true}');

    expect(lines).toEqual([
      {
        level: 'info',
        requestId: response.headers.get('X-Request-Id'),
        user: 'alex',
        isFavorite: false,
        isRemoved: true,
        method: 'PATCH',
        path: `${LIST_PATH}/${BARE_ID}`,
        status: 200,
        durationMs: ANY_NUMBER,
        msg: 'request completed',
      },
    ]);
  });
});

describe('POST /api/photos/upload', () => {
  it.each([
    { what: 'a small photo', name: 'IMG_0042.JPG', size: 1000 },
    { what: 'one of exactly 50 MB', name: 'IMG_0042.JPG', size: FIFTY_MB },
    {
      what: 'one with a name of 255 letters outside ASCII',
      name: 'é'.repeat(255),
      size: 1000,
    },
  ])(
    'answers that it has received $what, which is then in the inbox with its own name beside it',
    async ({ name, size }) => {
      const { app, readInbox } = await openUploads();
      const bytes = jpegOf(size);

      const response = await upload(app, formOf(photoPart(name, bytes)));

      expect({
        status: response.status,
        body: await response.json(),
      }).toEqual({ status: 200, body: { status: 'received' } });
      const { [`upload-${testId(1)}.jpg`]: photo, ...others } = readInbox();
      // Not with toEqual, which compares 50 MB one byte at a time.
      expect(photo?.equals(bytes)).toBe(true);
      expect(others).toEqual({
        [`.upload-${testId(1)}.jpg.txt`]: Buffer.from(name),
      });
    },
  );

  it.each([
    { what: 'with nothing in it', makeForm: () => formOf() },
    {
      what: 'with text in place of the photo',
      makeForm: () => formOf(['photo', 'IMG_0042.JPG']),
    },
    {
      what: 'with two photos',
      makeForm: () => formOf(photoPart(), photoPart('IMG_0043.JPG')),
    },
    {
      what: 'with a second file under another name',
      makeForm: () => formOf(photoPart(), ['other', photoPart()[1]]),
    },
    {
      what: 'with a photo of a byte more than 50 MB',
      makeForm: () => formOf(photoPart('IMG_0042.JPG', jpegOf(FIFTY_MB + 1))),
    },
    {
      what: 'with a photo whose name has 256 characters',
      makeForm: () => formOf(photoPart('a'.repeat(256))),
    },
    {
      what: 'with a photo whose name is empty',
      makeForm: () => formOf(photoPart('')),
    },
  ])(
    'answers a form $what with the 400 problem, and stores nothing',
    async ({ makeForm }) => {
      const { app, readInbox } = await openUploads();

      const response = await upload(app, makeForm());

      expect(await readRefusal(response)).toEqual(
        refusal(response, 400, 'Bad Request', NOT_A_PHOTO_FORM),
      );
      expect(readInbox()).toEqual({});
    },
  );

  it.each([
    {
      what: "a photo that isn't in a form",
      type: 'image/jpeg',
      body: jpegOf(1000),
    },
    {
      what: 'JSON',
      type: 'application/json',
      body: '{"photo":"IMG_0042.JPG"}',
    },
  ])(
    'answers $what with the 400 problem, and stores nothing',
    async ({ type, body }) => {
      const { app, readInbox } = await openUploads();

      const response = await upload(app, body, { 'Content-Type': type });

      expect(await readRefusal(response)).toEqual(
        refusal(response, 400, 'Bad Request', NOT_A_PHOTO_FORM),
      );
      expect(readInbox()).toEqual({});
    },
  );

  // Zeros, which are no form. Hono's validator refuses them before ours can say
  // why, as it does JSON that doesn't parse, and the limit comes before either.
  it.each([
    { size: LARGEST_BODY, status: 400, title: 'Bad Request' },
    { size: LARGEST_BODY + 1, status: 413, title: 'Payload Too Large' },
  ])(
    "answers a body of $size bytes that can't be read as a form with a $status problem, and stores nothing",
    async ({ size, status, title }) => {
      const { app, readInbox } = await openUploads();

      const response = await upload(app, Buffer.alloc(size), {
        'Content-Type': 'multipart/form-data; boundary=x',
      });

      expect(await readRefusal(response)).toEqual(
        refusal(response, status, title),
      );
      expect(readInbox()).toEqual({});
    },
  );

  it("answers a PNG that's called a JPG with the 415 problem, and stores nothing", async () => {
    const { app, readInbox } = await openUploads();
    const png = await sharp(await makeJpeg())
      .png()
      .toBuffer();

    const response = await upload(
      app,
      formOf(photoPart('IMG_0042.JPG', Buffer.from(png))),
    );

    expect(await readRefusal(response)).toEqual(
      refusal(response, 415, 'Unsupported Media Type', NOT_A_JPG),
    );
    expect(readInbox()).toEqual({});
  });

  // Tailscale Serve hands a request on as http, so a page's https origin never
  // matches the server's own, and Sec-Fetch-Site alone lets an upload through.
  it.each([
    { what: 'that says nothing of where it comes from', headers: {} },
    {
      what: "from another site's page",
      headers: {
        Origin: 'https://attacker.example',
        'Sec-Fetch-Site': 'cross-site',
      },
    },
    {
      what: 'with the https origin of our own page and no more',
      headers: { Origin: 'https://homehub.example.ts.net' },
    },
  ])(
    'answers an upload $what with the 403 problem, and stores nothing',
    async ({ headers }) => {
      const { app, readInbox } = await openUploads();

      const response = await app.request(
        `http://homehub.example.ts.net${UPLOAD_PATH}`,
        {
          method: 'POST',
          body: formOf(photoPart()),
          headers: { ...ALEX_HEADERS, ...headers },
        },
      );

      expect(await readRefusal(response)).toEqual(
        refusal(response, 403, 'Forbidden'),
      );
      expect(readInbox()).toEqual({});
    },
  );

  it("answers with the 500 problem, and logs why once, when the photo can't be stored", async () => {
    const photosDir = join(makeTempDir(), 'photos');
    writeFileSync(photosDir, "a file in the photos folder's place");
    const { log, lines } = captureLogs();
    const { app } = await openApp({
      photosInboxDir: join(photosDir, 'inbox'),
      log,
    });

    const response = await upload(app, formOf(photoPart()));

    expect(await readRefusal(response)).toEqual(
      refusal(response, 500, 'Internal Server Error'),
    );
    expect(lines).toMatchObject([
      { level: 'error', msg: 'request failed', bytes: 1000 },
      { msg: 'request completed', status: 500, bytes: 1000 },
    ]);
  });

  // Compared raw, so that the photo's own name would fail (SEC-7).
  it("puts the photo's size on the request line, and logs nothing else", async () => {
    const { app, lines } = await openUploads();

    const response = await upload(app, formOf(photoPart()));

    expect(lines).toEqual([
      {
        level: 'info',
        requestId: response.headers.get('X-Request-Id'),
        user: 'alex',
        bytes: 1000,
        method: 'POST',
        path: UPLOAD_PATH,
        status: 200,
        durationMs: ANY_NUMBER,
        msg: 'request completed',
      },
    ]);
  });

  it(
    'has a photo in the list one scan after its upload, and another edit of it in its place one scan after that, with an event for each',
    { timeout: EXIFTOOL_TIMEOUT_MS },
    async () => {
      const db = await openMigratedDatabase();
      const folders = photoFolders(join(makeTempDir(), 'photos'));
      const notifier = createChangeNotifier();
      const { log, lines } = captureLogs();
      const app = await createTestApp({
        db,
        photosInboxDir: folders.inbox,
        notifier,
        log,
      });
      const inbox = createPhotoInbox({
        folders,
        addPhoto: createAddPhoto({
          db,
          repo: createPhotosRepo(db),
          folders,
          readMetadata: (path) => readPhotoMetadata(exiftool, path),
          clock: () => TEST_INSTANT,
          newId: countIds(),
        }),
        onChanged: notifier.notifyPhotosChanged,
        clock: () => TEST_INSTANT,
        log,
      });
      const sendAndScan = async (name: string, width: number) => {
        const path = await makePhotoFile(
          exiftool,
          { 'EXIF:DateTimeOriginal': '2026:11:22 16:17:14' },
          await makeJpeg({ width }),
        );
        await upload(app, formOf(photoPart(name, await readFile(path))));
        await inbox.scan(new AbortController().signal);
        const list = await (await get(app, LIST_PATH)).json();
        return pageSchema.parse(list).photos;
      };
      const stream = await get(app, EVENTS_PATH);

      const first = await sendAndScan('IMG_0042.JPG', 31);
      const second = await sendAndScan('IMG_0042 (1).jpg', 32);
      notifier.close();

      expect([first, second]).toEqual([
        [{ id: testId(1) }],
        [{ id: testId(2) }],
      ]);
      expect(await stream.text()).toBe(
        ': open\n\nevent: photos-changed\ndata:\n\nevent: photos-changed\ndata:\n\n',
      );
      expect(
        lines.filter((line) => JSON.stringify(line).includes('photo added')),
      ).toMatchObject([
        { file: 'IMG_0042.JPG', photoId: testId(1), replaced: [] },
        { file: 'IMG_0042 (1).jpg', photoId: testId(2), replaced: [testId(1)] },
      ]);
    },
  );
});

describe('GET /media/photos/:id/:file', () => {
  it.each([
    { file: 'wall.webp', bytes: WALL },
    { file: 'thumb.webp', bytes: THUMB },
  ])(
    "answers with a photo's $file, for a browser to keep for good",
    async ({ file, bytes }) => {
      const { app } = await openApp({ photosWebDir: makePhotosWebDir() });

      const response = await get(app, `${IMAGES_PATH}/${FULL_ID}/${file}`);

      expect(await readImage(response)).toEqual(image(bytes));
    },
  );

  it("still answers with a photo's image once the photo has been removed", async () => {
    const { app, repo } = await openApp({ photosWebDir: makePhotosWebDir() });
    repo.insertPhoto(FULL_PHOTO);
    repo.changePhoto(FULL_ID, { isRemoved: true });

    const response = await get(app, `${IMAGES_PATH}/${FULL_ID}/wall.webp`);

    expect(await readImage(response)).toEqual(image(WALL));
  });

  // Each leads to something that's really there, so a check that let it
  // through would answer with a file, or a 500, and not with a 404 (SEC-5).
  it.each([
    {
      path: `${FULL_ID}/other.webp`,
      what: "another file in the photo's folder",
    },
    {
      path: `${FULL_ID.toUpperCase()}/wall.webp`,
      what: 'an ID in upper case',
    },
    { path: '..%2Foutside/wall.webp', what: 'an ID that leads outside' },
    {
      path: `${FULL_ID}%2F..%2F..%2Foutside/wall.webp`,
      what: "one that starts with a photo's",
    },
    {
      path: `..%2Fweb%2F${FULL_ID}/wall.webp`,
      what: "one that ends with a photo's",
    },
    {
      path: `${FULL_ID}/..%2F..%2Foutside%2Fwall.webp`,
      what: 'a file name that leads outside',
    },
    {
      path: `${FULL_ID}/wall.webp%2F..%2Fother.webp`,
      what: "one that starts with an image's",
    },
    { path: FULL_ID, what: 'a path that ends with the ID' },
  ])(
    'answers $path with the 404 problem, though something is there: $what',
    async ({ path }) => {
      const photosWebDir = makePhotosWebDir();
      const { app } = await openApp({ photosWebDir });

      const response = await get(app, `${IMAGES_PATH}/${path}`);

      expect({
        isThere: existsSync(join(photosWebDir, decodeURIComponent(path))),
        answer: await readRefusal(response),
      }).toEqual({
        isThere: true,
        answer: refusal(response, 404, 'Not Found'),
      });
    },
  );

  it('answers with the 404 problem for an ID that no photo has', async () => {
    const { app } = await openApp({ photosWebDir: makePhotosWebDir() });

    const response = await get(app, `${IMAGES_PATH}/${BARE_ID}/wall.webp`);

    expect(await readRefusal(response)).toEqual(
      refusal(response, 404, 'Not Found'),
    );
  });

  it('answers with the 404 problem before the first scan has made the web folder', async () => {
    const photosWebDir = join(makeTempDir(), 'photos', 'web');
    const { app } = await openApp({ photosWebDir });

    const response = await get(app, `${IMAGES_PATH}/${FULL_ID}/wall.webp`);

    expect(await readRefusal(response)).toEqual(
      refusal(response, 404, 'Not Found'),
    );
  });

  it("answers with the 500 problem, and logs why once, for an image that's there and can't be read", async () => {
    const photosWebDir = makeTempDir();
    // A folder, which can't be read as a file on any system.
    mkdirSync(join(photosWebDir, FULL_ID, 'wall.webp'), { recursive: true });
    const { log, lines } = captureLogs();
    const { app } = await openApp({ photosWebDir, log });

    const response = await get(app, `${IMAGES_PATH}/${FULL_ID}/wall.webp`);

    expect(await readRefusal(response)).toEqual(
      refusal(response, 500, 'Internal Server Error'),
    );
    expect(lines).toMatchObject([
      { level: 'error', msg: 'request failed', err: { code: 'EISDIR' } },
      { msg: 'request completed', status: 500 },
    ]);
  });
});
