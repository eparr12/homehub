import { describe, expect, it } from 'vitest';
import {
  photoChangeSchema,
  photoFlagsSchema,
  photoImagePath,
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
