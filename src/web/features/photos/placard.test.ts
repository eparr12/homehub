import { describe, expect, it } from 'vitest';
import { describePhoto } from './placard.ts';
import { photo } from './test-support.ts';

describe('describePhoto', () => {
  it("says the camera's name, how it was set and the keywords, a line each", () => {
    const lines = describePhoto(
      photo(1, {
        camera: 'Made-up Camera',
        focalLength: 50,
        aperture: 1.8,
        shutter: '1/250',
        iso: 100,
        keywords: ['Christmas', 'Lake'],
      }),
    );

    expect(lines).toEqual([
      'Made-up Camera',
      '50 mm · f/1.8 · 1/250 s · ISO 100',
      'Christmas, Lake',
    ]);
  });

  it.each([
    { fields: { camera: 'Made-up Camera' }, line: 'Made-up Camera' },
    { fields: { focalLength: 45.5 }, line: '45.5 mm' },
    { fields: { aperture: 2.8 }, line: 'f/2.8' },
    { fields: { shutter: '0.5' }, line: '0.5 s' },
    { fields: { iso: 6400 }, line: 'ISO 6400' },
    { fields: { keywords: ['Lake'] }, line: 'Lake' },
    // The parts on either side of one that's missing.
    { fields: { focalLength: 35, iso: 200 }, line: '35 mm · ISO 200' },
  ])('says $line and no more of a photo with $fields', ({ fields, line }) => {
    expect(describePhoto(photo(1, fields))).toEqual([line]);
  });

  // A phone's lens, as its file has it.
  it.each([
    { aperture: 1.779999971, focalLength: 6.764999865, line: '6.8 mm · f/1.8' },
    { aperture: 7.96, focalLength: 49.98, line: '50 mm · f/8' },
  ])(
    'says $line of a lens at $focalLength mm and f/$aperture',
    ({ line, ...fields }) => {
      expect(describePhoto(photo(1, fields))).toEqual([line]);
    },
  );

  it('says nothing of a photo that says nothing of itself', () => {
    expect(describePhoto(photo(1))).toBeUndefined();
  });
});
