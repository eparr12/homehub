import { describe, expect, it } from 'vitest';
import {
  isJpeg,
  JPEG_START_BYTES,
  photoChangeSchema,
  photoFlagsSchema,
  photoImagePath,
  photoReceivedSchema,
} from './photos.ts';

const PHOTO_ID = '01a30b52-7c1e-7d3a-9b4f-2e6a8c0d5f17';

describe('photoImagePath', () => {
  // Literals, because every device keeps images under these paths: after a
  // change to one, each would delete what it has and download it all again.
  it.each([
    {
      version: 'wall',
      path: '/media/photos/01a30b52-7c1e-7d3a-9b4f-2e6a8c0d5f17/wall.webp',
    },
    {
      version: 'thumb',
      path: '/media/photos/01a30b52-7c1e-7d3a-9b4f-2e6a8c0d5f17/thumb.webp',
    },
  ] as const)(
    "names a photo's $version version $path, where devices keep it",
    ({ version, path }) => {
      expect(photoImagePath(PHOTO_ID, version)).toBe(path);
    },
  );
});

describe('isJpeg', () => {
  it.each([
    {
      what: 'the three bytes that every JPEG starts with',
      bytes: [255, 216, 255],
    },
    { what: 'a file that goes on after them', bytes: [255, 216, 255, 224, 0] },
  ])('takes $what for a JPEG', ({ bytes }) => {
    expect(isJpeg(Uint8Array.from(bytes))).toBe(true);
  });

  it.each([
    { what: 'an empty file', bytes: [] },
    { what: 'only the first two of the three', bytes: [255, 216] },
    { what: 'the three behind another byte', bytes: [0, 255, 216, 255] },
    { what: 'a file with another first byte', bytes: [254, 216, 255] },
    { what: 'a file with another second byte', bytes: [255, 217, 255] },
    { what: 'a file with another third byte', bytes: [255, 216, 254] },
  ])('takes $what for no JPEG', ({ bytes }) => {
    expect(isJpeg(Uint8Array.from(bytes))).toBe(false);
  });

  it('needs JPEG_START_BYTES of a JPEG, and not one fewer', () => {
    const jpeg = Uint8Array.from([255, 216, 255, 224, 0]);

    const enough = isJpeg(jpeg.slice(0, JPEG_START_BYTES));
    const oneFewer = isJpeg(jpeg.slice(0, JPEG_START_BYTES - 1));

    expect({ enough, oneFewer }).toEqual({ enough: true, oneFewer: false });
  });
});

describe('photoReceivedSchema', () => {
  it("reads the answer to an upload, and drops a field that it doesn't know", () => {
    const answer = { status: 'received', waiting: 3 };

    expect(photoReceivedSchema.parse(answer)).toStrictEqual({
      status: 'received',
    });
  });

  it.each([{}, { status: 'refused' }])(
    "refuses %j, which doesn't say that the photo has arrived",
    (answer) => {
      expect(photoReceivedSchema.safeParse(answer).success).toBe(false);
    },
  );
});

// The route's tests refuse each kind of body that isn't one (routes.test.ts).
describe('photoChangeSchema', () => {
  it.each([
    { isFavorite: true },
    { isFavorite: false },
    { isRemoved: true },
    { isRemoved: false },
    { isFavorite: false, isRemoved: true },
  ])('reads %j as it is', (change) => {
    expect(photoChangeSchema.parse(change)).toStrictEqual(change);
  });
});

describe('photoFlagsSchema', () => {
  // A phone keeps its version of the app until Reload is tapped, so it meets a
  // newer server after a deploy.
  it("reads both flags, and drops a field that it doesn't know", () => {
    const answer = { isFavorite: true, isRemoved: false, removedBy: 'sam' };

    expect(photoFlagsSchema.parse(answer)).toStrictEqual({
      isFavorite: true,
      isRemoved: false,
    });
  });

  it.each([
    { isFavorite: true },
    { isRemoved: true },
    { isFavorite: 1, isRemoved: 0 },
  ])('refuses %j, which lacks a flag that is true or false', (answer) => {
    expect(photoFlagsSchema.safeParse(answer).success).toBe(false);
  });
});
