import type { InferResponseType } from 'hono/client';
import { describe, expect, it } from 'vitest';
import type { ApiClient } from './api-client.ts';
import { type KeptPhoto, photoPageSchema, readPhotos } from './photo-list.ts';
import { testId } from './test-support.ts';

/** What the route's types say the server answers of a photo, so that the samples keep to it. */
type ServerPhoto = InferResponseType<
  ApiClient['api']['photos']['$get']
>['photos'][number];

// Made up. No field is what stands in for it, so that one that isn't read
// shows.
const FULL = {
  id: testId(2),
  orientation: 'landscape',
  isFavorite: true,
  themes: ['christmas', 'winter'],
  camera: 'Made-up Camera',
  focalLength: 45.5,
  aperture: 2.8,
  shutter: '1/250',
  iso: 400,
  keywords: ['Christmas', 'Lake'],
} satisfies ServerPhoto;
// From a file that says nothing of the shot. Its ID comes before the other's,
// so that a list sorted by ID shows.
const BARE = {
  id: testId(1),
  orientation: 'portrait',
  isFavorite: false,
  themes: [],
  camera: null,
  focalLength: null,
  aperture: null,
  shutter: null,
  iso: null,
  keywords: [],
} satisfies ServerPhoto;

/** These photos as a device keeps them: once the schema has read their page. */
function kept(photos: readonly object[]): readonly KeptPhoto[] {
  return photoPageSchema.parse({ photos, next: null }).photos;
}

/** A copy of value with one field left out. */
function without(value: object, field: string): object {
  return Object.fromEntries(
    Object.entries(value).filter(([key]) => key !== field),
  );
}

describe('readPhotos', () => {
  it("reads each photo of this version's server whole, in the list's order", () => {
    expect(readPhotos(kept([FULL, BARE]))).toEqual([FULL, BARE]);
  });

  it.each([
    { field: 'orientation', otherShape: 'panorama', standIn: 'portrait' },
    { field: 'isFavorite', otherShape: 'yes', standIn: false },
    { field: 'themes', otherShape: ['winter', 4], standIn: [] },
    { field: 'camera', otherShape: { model: 'Made-up' }, standIn: null },
    { field: 'focalLength', otherShape: '45.5 mm', standIn: null },
    { field: 'aperture', otherShape: 'f/2.8', standIn: null },
    { field: 'shutter', otherShape: 0.004, standIn: null },
    { field: 'iso', otherShape: 'auto', standIn: null },
    { field: 'keywords', otherShape: 'Christmas, Lake', standIn: [] },
  ])(
    "keeps a photo whose $field is missing, null or in another shape, with $standIn in the field's place",
    ({ field, otherShape, standIn }) => {
      const photos = readPhotos(
        kept([
          without(FULL, field),
          { ...FULL, [field]: null },
          { ...FULL, [field]: otherShape },
        ]),
      );

      const withStandIn = { ...FULL, [field]: standIn };
      expect(photos).toEqual([withStandIn, withStandIn, withStandIn]);
    },
  );

  it("leaves out a field that only a newer server's photo has", () => {
    expect(readPhotos(kept([{ ...FULL, stars: 5 }]))).toEqual([FULL]);
  });
});
