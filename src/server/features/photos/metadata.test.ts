import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { makeTempDir } from '../../test-support.ts';
import { type PhotoMetadata, readPhotoMetadata } from './metadata.ts';
import {
  EXIFTOOL_TIMEOUT_MS,
  LOCATION_TAGS,
  makeJpeg,
  makePhotoFile,
  type PhotoTags,
  shareExifTool,
} from './test-support.ts';

const exiftool = shareExifTool();

const NO_METADATA: PhotoMetadata = {
  takenLocal: null,
  camera: null,
  lens: null,
  focalLength: null,
  aperture: null,
  shutter: null,
  iso: null,
  keywords: [],
};

// Made up. EXIF and XMP have no value alike, so that one read from the other
// shows.
const EXIF_TAGS: PhotoTags = {
  'EXIF:DateTimeOriginal': '2026:11:22 16:17:14',
  'EXIF:Model': 'Made-up Camera',
  'EXIF:LensModel': 'Made-up 24-70mm',
  'EXIF:FocalLength': 45,
  'EXIF:FNumber': 2.8,
  'EXIF:ExposureTime': '1/250',
  'EXIF:ISO': 400,
};
const EXIF_METADATA: PhotoMetadata = {
  takenLocal: '2026-11-22T16:17:14',
  camera: 'Made-up Camera',
  lens: 'Made-up 24-70mm',
  focalLength: 45,
  aperture: 2.8,
  shutter: '1/250',
  iso: 400,
  keywords: [],
};
const XMP_TAGS: PhotoTags = {
  'XMP:DateTimeOriginal': '2025:03:04 05:06:07',
  'XMP:Model': 'Another Camera',
  'XMP:LensModel': 'Another 85mm',
  'XMP:FocalLength': 85,
  'XMP:FNumber': 1.4,
  'XMP:ExposureTime': 0.5,
  'XMP:ISO': 1600,
};
const XMP_METADATA: PhotoMetadata = {
  takenLocal: '2025-03-04T05:06:07',
  camera: 'Another Camera',
  lens: 'Another 85mm',
  focalLength: 85,
  aperture: 1.4,
  shutter: '0.5',
  iso: 1600,
  keywords: [],
};

/** XMP as another program may write it, which ExifTool copies as it is. */
function xmpBlock(elements: string): PhotoTags {
  return {
    XMP: `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:exif="http://ns.adobe.com/exif/1.0/">${elements}</rdf:Description></rdf:RDF></x:xmpmeta>`,
  };
}

/** Different keywords, from "keyword 1" on. */
function numberedKeywords(count: number): readonly string[] {
  return Array.from(
    { length: count },
    (_, index) => `keyword ${String(index + 1)}`,
  );
}

/** What's read of a photo that has these tags. */
async function read(tags: PhotoTags): Promise<PhotoMetadata> {
  return readPhotoMetadata(exiftool, await makePhotoFile(exiftool, tags));
}

/** What's read of a file with these bytes. */
async function readBytes(bytes: Buffer): Promise<PhotoMetadata> {
  const path = join(makeTempDir(), 'photo.jpg');
  await writeFile(path, bytes);
  return readPhotoMetadata(exiftool, path);
}

describe('readPhotoMetadata', { timeout: EXIFTOOL_TIMEOUT_MS }, () => {
  it('reads everything that a camera writes, and the keywords', async () => {
    const metadata = await read({
      ...EXIF_TAGS,
      'IPTC:Keywords': ['fall', 'park'],
    });

    expect(metadata).toEqual({ ...EXIF_METADATA, keywords: ['fall', 'park'] });
  });

  it('reads every value from XMP when the file has nothing else', async () => {
    const metadata = await read({ ...XMP_TAGS, 'XMP:Subject': ['lake'] });

    expect(metadata).toEqual({ ...XMP_METADATA, keywords: ['lake'] });
  });

  it("takes the camera's own EXIF over a different XMP, for every value", async () => {
    const metadata = await read({ ...XMP_TAGS, ...EXIF_TAGS });

    expect(metadata).toEqual(EXIF_METADATA);
  });

  it('reads the date, and nothing else, of a photo downloaded from Lightroom on the web', async () => {
    const metadata = await read({
      'EXIF:DateTimeOriginal': '2026:11:22 16:17:14',
      // These two are the download's own.
      'EXIF:ModifyDate': '2026:11:28 09:10:11',
      'EXIF:OffsetTime': '+00:00',
      'XMP:DateCreated': '2026:11:22 16:17:14',
    });

    expect(metadata).toEqual({
      ...NO_METADATA,
      takenLocal: '2026-11-22T16:17:14',
    });
  });

  it('gets no tag from ExifTool but the ones it names, so never a location', async () => {
    const path = await makePhotoFile(exiftool, {
      'EXIF:Model': 'Made-up Camera',
      ...LOCATION_TAGS,
    });
    const readRaw = vi.spyOn(exiftool, 'readRaw');
    onTestFinished(() => {
      readRaw.mockRestore();
    });

    await readPhotoMetadata(exiftool, path);

    expect(readRaw.mock.settledResults).toEqual([
      {
        type: 'fulfilled',
        value: {
          'EXIF:Model': 'Made-up Camera',
          // No tags of the photo's: ExifTool says which file it read, and the
          // package adds the two lists.
          SourceFile: path.replaceAll('\\', '/'),
          errors: [],
          warnings: [],
        },
      },
    ]);
  });

  it('has nothing to say of a photo with no metadata', async () => {
    const metadata = await readBytes(await makeJpeg());

    expect(metadata).toEqual(NO_METADATA);
  });

  it('has nothing to say of a file that only starts like a JPEG', async () => {
    const metadata = await readBytes(
      Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00]),
    );

    expect(metadata).toEqual(NO_METADATA);
  });

  it("rejects for a file that isn't there", async () => {
    const path = join(makeTempDir(), 'missing.jpg');

    await expect(readPhotoMetadata(exiftool, path)).rejects.toThrow(
      'File not found',
    );
  });

  it.each<{ what: string; tags: PhotoTags; takenLocal: string }>([
    {
      what: 'whatever offset from UTC the camera wrote beside it',
      tags: {
        'EXIF:DateTimeOriginal': '2026:11:22 16:17:14',
        'EXIF:OffsetTimeOriginal': '-10:00',
      },
      takenLocal: '2026-11-22T16:17:14',
    },
    {
      what: 'without the fraction and the offset that XMP has after it',
      tags: { 'XMP:DateTimeOriginal': '2026:11:22 16:17:14.50-05:00' },
      takenLocal: '2026-11-22T16:17:14',
    },
    {
      what: 'without the Z that XMP has after it',
      tags: { 'XMP:DateTimeOriginal': '2026:11:22 16:17:14Z' },
      takenLocal: '2026-11-22T16:17:14',
    },
    {
      what: 'at midnight',
      tags: { 'EXIF:DateTimeOriginal': '2026:11:22 00:00:00' },
      takenLocal: '2026-11-22T00:00:00',
    },
    {
      what: 'on Feb 29 of a leap year',
      tags: { 'EXIF:DateTimeOriginal': '2028:02:29 16:17:14' },
      takenLocal: '2028-02-29T16:17:14',
    },
    {
      what: "from XMP's DateCreated when that's alone",
      tags: { 'XMP:DateCreated': '2026:11:22 16:17:14' },
      takenLocal: '2026-11-22T16:17:14',
    },
    {
      what: "from XMP's DateTimeOriginal over a different DateCreated",
      tags: {
        'XMP:DateTimeOriginal': '2026:11:22 16:17:14',
        'XMP:DateCreated': '2025:03:04 05:06:07',
      },
      takenLocal: '2026-11-22T16:17:14',
    },
    {
      what: "from XMP when EXIF's is on Feb 30",
      tags: {
        'EXIF:DateTimeOriginal': '2026:02:30 16:17:14',
        'XMP:DateTimeOriginal': '2026:11:22 16:17:14',
      },
      takenLocal: '2026-11-22T16:17:14',
    },
  ])(
    "takes the time on the camera's clock, $what",
    async ({ tags, takenLocal }) => {
      const metadata = await read(tags);

      expect(metadata).toEqual({ ...NO_METADATA, takenLocal });
    },
  );

  it.each<{ what: string; tags: PhotoTags }>([
    {
      what: 'Feb 30',
      tags: { 'EXIF:DateTimeOriginal': '2026:02:30 16:17:14' },
    },
    {
      what: 'the zeros of a clock that was never set',
      tags: { 'EXIF:DateTimeOriginal#': '0000:00:00 00:00:00' },
    },
    {
      what: 'a date with no time',
      tags: { 'EXIF:DateTimeOriginal#': '2026:11:22' },
    },
    {
      what: 'a time with no seconds',
      tags: { 'XMP:DateTimeOriginal': '2026:11:22 16:17' },
    },
    {
      what: 'a time with PM after it',
      tags: { 'EXIF:DateTimeOriginal#': '2026:11:22 04:17:14 PM' },
    },
    {
      what: 'the time the file was made',
      tags: {
        'EXIF:CreateDate': '2026:11:22 16:17:14',
        'XMP:CreateDate': '2026:11:22 16:17:14',
      },
    },
    {
      what: 'the time the file was changed',
      tags: {
        'EXIF:ModifyDate': '2026:11:22 16:17:14',
        'XMP:ModifyDate': '2026:11:22 16:17:14',
      },
    },
  ])('has no date from $what', async ({ tags }) => {
    const metadata = await read(tags);

    expect(metadata).toEqual(NO_METADATA);
  });

  it.each([
    {
      what: 'without the spaces around it',
      written: '   Made-up 6   ',
      name: 'Made-up 6',
    },
    {
      what: 'of 5,000 characters, cut at 100 and before a space',
      written: 'Made-up 6 '.repeat(500),
      name: 'Made-up 6 '.repeat(10).trimEnd(),
    },
    {
      what: 'cut after an emoji, and never inside one',
      written: `${'x'.repeat(99)}\u{1F4F7}\u{1F4F7}`,
      name: `${'x'.repeat(99)}\u{1F4F7}`,
    },
    { what: 'that is a number', written: '6', name: '6' },
    { what: 'of spaces alone, which is none', written: '   ', name: null },
  ])(
    'reads the name of a camera and of a lens $what',
    async ({ written, name }) => {
      const metadata = await read({
        'XMP:Model': written,
        'XMP:Lens': written,
      });

      expect(metadata).toEqual({ ...NO_METADATA, camera: name, lens: name });
    },
  );

  it("takes the lens from XMP's LensModel over a different Lens", async () => {
    const metadata = await read({
      'XMP:LensModel': 'Made-up 24-70mm',
      'XMP:Lens': 'Another 85mm',
    });

    expect(metadata).toEqual({ ...NO_METADATA, lens: 'Made-up 24-70mm' });
  });

  it.each<{ what: string; tags: PhotoTags }>([
    {
      // As a lens with no electronics leaves.
      what: 'zeros',
      tags: {
        'EXIF:FocalLength': 0,
        'EXIF:FNumber': 0,
        'EXIF:ExposureTime': 0,
        'EXIF:ISO': 0,
      },
    },
    {
      what: 'fractions over zero',
      tags: {
        'EXIF:FocalLength': 'inf',
        'EXIF:FNumber': 'undef',
        'EXIF:ExposureTime': 'inf',
      },
    },
    {
      what: 'below zero',
      tags: xmpBlock(
        '<exif:FocalLength>-45</exif:FocalLength><exif:FNumber>-2.8</exif:FNumber><exif:ExposureTime>-0.5</exif:ExposureTime><exif:ISOSpeedRatings>-400</exif:ISOSpeedRatings>',
      ),
    },
    {
      what: 'words',
      tags: xmpBlock(
        '<exif:FocalLength>45 mm</exif:FocalLength><exif:FNumber>f/2.8</exif:FNumber><exif:ExposureTime>fast</exif:ExposureTime><exif:ISOSpeedRatings>auto</exif:ISOSpeedRatings>',
      ),
    },
    {
      what: 'an ISO that is no whole number',
      tags: xmpBlock('<exif:ISOSpeedRatings>400.5</exif:ISOSpeedRatings>'),
    },
    { what: 'two ISOs', tags: { 'EXIF:ISO': '100 200' } },
  ])(
    "reads the camera alone when the shot's numbers are $what",
    async ({ tags }) => {
      const metadata = await read({ 'EXIF:Model': 'Made-up Camera', ...tags });

      expect(metadata).toEqual({ ...NO_METADATA, camera: 'Made-up Camera' });
    },
  );

  it.each([
    { seconds: 0.004, shutter: '1/250' },
    { seconds: 0.5, shutter: '0.5' },
    { seconds: 1, shutter: '1' },
    { seconds: 2.5, shutter: '2.5' },
    { seconds: 30, shutter: '30' },
  ])(
    'spells an exposure time of $seconds s as $shutter',
    async ({ seconds, shutter }) => {
      const metadata = await read({ 'EXIF:ExposureTime': seconds });

      expect(metadata).toEqual({ ...NO_METADATA, shutter });
    },
  );

  it.each(['EXIF', 'XMP'])(
    "keeps a phone's 4.38 mm and f/1.78 as they are in %s",
    async (group) => {
      const metadata = await read({
        [`${group}:FocalLength`]: 4.38,
        [`${group}:FNumber`]: 1.78,
      });

      expect(metadata).toEqual({
        ...NO_METADATA,
        focalLength: 4.38,
        aperture: 1.78,
      });
    },
  );

  it.each<{ what: string; tags: PhotoTags; keywords: readonly string[] }>([
    {
      what: 'of IPTC and XMP together, with fall and Fall as one',
      tags: {
        'IPTC:Keywords': ['fall', 'park'],
        'XMP:Subject': ['lake', 'Fall', 'PARK'],
      },
      keywords: ['fall', 'park', 'lake'],
    },
    {
      what: "when there's only one",
      tags: { 'IPTC:Keywords': ['fall'] },
      keywords: ['fall'],
    },
    {
      what: 'as they are spelled when they look like numbers or a boolean',
      tags: { 'XMP:Subject': ['2026', 'True', '2026.10'] },
      keywords: ['2026', 'True', '2026.10'],
    },
    {
      what: 'without the spaces around one, and without one of spaces alone',
      tags: { 'XMP:Subject': ['   fall   ', '   '] },
      keywords: ['fall'],
    },
    {
      what: 'of up to 64 characters, and leaves out one of 65',
      tags: { 'XMP:Subject': ['a'.repeat(65), 'b'.repeat(64)] },
      keywords: ['b'.repeat(64)],
    },
    {
      what: 'up to the 50th that it takes',
      tags: { 'XMP:Subject': ['a'.repeat(65), ...numberedKeywords(51)] },
      keywords: numberedKeywords(50),
    },
  ])('reads the keywords $what', async ({ tags, keywords }) => {
    const metadata = await read(tags);

    expect(metadata).toEqual({ ...NO_METADATA, keywords });
  });
});
