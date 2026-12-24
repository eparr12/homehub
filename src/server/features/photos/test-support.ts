import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ExifTool } from 'exiftool-vendored';
import sharp from 'sharp';
import { afterAll, expect } from 'vitest';
import { makeTempDir } from '../../test-support.ts';
import { createExifTool } from './metadata.ts';

/**
 * How long a test that uses ExifTool may take, because any of them can be the
 * one that starts it. On Windows, a copy that had never run took 1.4 s to
 * start with nothing else going on, where later starts take 0.2 s, and a busy
 * machine takes longer.
 */
export const EXIFTOOL_TIMEOUT_MS = 30_000;

/** The one color of a test's photo, in sRGB. */
export const PHOTO_COLOR = { r: 200, g: 100, b: 100 } as const;

/**
 * Tags to write, by group and name, such as EXIF:Model. A # after the name
 * has ExifTool write the value unchecked, such as a date with no time.
 */
export type PhotoTags = Readonly<
  Record<string, string | number | readonly string[]>
>;

/**
 * Where a test's photo was taken, in EXIF, XMP and IPTC: in the middle of an
 * ocean, and in a city that isn't there.
 */
export const LOCATION_TAGS: PhotoTags = {
  'EXIF:GPSLatitude': 10,
  'EXIF:GPSLatitudeRef': 'N',
  'EXIF:GPSLongitude': 30,
  'EXIF:GPSLongitudeRef': 'W',
  'XMP:GPSLatitude': 10,
  'XMP:GPSLongitude': -30,
  'IPTC:City': 'Made-up City',
};

/** One ExifTool for a whole test file, which ends once its tests are done. */
export function shareExifTool(): ExifTool {
  const exiftool = createExifTool();
  afterAll(() => exiftool.end());
  return exiftool;
}

/**
 * A photo of one color as a JPEG's bytes, with no metadata, small unless the
 * test gives it a size, and in sRGB unless it asks for Display P3's profile.
 */
export function makeJpeg({
  width = 30,
  height = 20,
  profile,
}: {
  readonly width?: number;
  readonly height?: number;
  readonly profile?: 'p3';
} = {}): Promise<Buffer> {
  const photo = sharp({
    create: { width, height, channels: 3, background: PHOTO_COLOR },
  });
  if (profile !== undefined) photo.withIccProfile(profile);
  return photo.jpeg().toBuffer();
}

/** Has ExifTool write these tags into a photo, and returns its file's path. */
export async function makePhotoFile(
  exiftool: ExifTool,
  tags: PhotoTags,
  jpeg?: Buffer,
): Promise<string> {
  const path = join(makeTempDir(), 'photo.jpg');
  await writeFile(path, jpeg ?? (await makeJpeg()));
  const { updated, warnings = [] } = await exiftool.write(path, tags, {
    writeArgs: ['-overwrite_original'],
  });
  // ExifTool only warns of a tag that it won't write, and a test that expects
  // no value would then pass without having tried one.
  expect({ updated, warnings }).toEqual({ updated: 1, warnings: [] });
  return path;
}
