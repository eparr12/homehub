import { describe, expect, it } from 'vitest';
import { photoImagePath } from './photos.ts';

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
