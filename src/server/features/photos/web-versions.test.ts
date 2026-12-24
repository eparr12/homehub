import { readFile } from 'node:fs/promises';
import sharp from 'sharp';
import { assert, describe, expect, it, onTestFinished } from 'vitest';
import {
  EXIFTOOL_TIMEOUT_MS,
  LOCATION_TAGS,
  makeJpeg,
  makePhotoFile,
  PHOTO_COLOR,
  shareExifTool,
} from './test-support.ts';
import { makeWebVersions, type WebVersions } from './web-versions.ts';

const exiftool = shareExifTool();

const METADATA_BLOCKS = ['exif', 'icc', 'iptc', 'xmp'] as const;
// The start of the header that holds a JPEG's size: its marker, its length
// with three colors, and 8 bits to a color. The height comes next.
const SIZE_HEADER = Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08]);
// JPEG and WebP each round a color a little. One whose profile is ignored is
// 14 too low in red.
const COLOR_TOLERANCE = 4;

/** A photo's versions. A photo that's refused fails the test. */
async function versionsOf(jpeg: Buffer): Promise<WebVersions> {
  const result = await makeWebVersions(jpeg);
  assert(result.ok, 'the photo was refused');
  return result.value;
}

/** The photo's size, and each version's size and type as the image has them. */
async function measure({ width, height, wall, thumb }: WebVersions) {
  return {
    size: { width, height },
    wall: await measureImage(wall),
    thumb: await measureImage(thumb),
  };
}

async function measureImage(image: Buffer) {
  const { format, width, height } = await sharp(image).metadata();
  return { format, width, height };
}

/** Which kinds of metadata an image has. */
async function metadataBlocksOf(image: Buffer) {
  const metadata = await sharp(image).metadata();
  return METADATA_BLOCKS.filter((block) => metadata[block] !== undefined);
}

/** A tiny photo whose header claims this size. */
async function claimSize(width: number, height: number): Promise<Buffer> {
  const jpeg = await makeJpeg();
  const header = jpeg.indexOf(SIZE_HEADER);
  assert(header !== -1, 'the JPEG has no such header');
  const heightAt = header + SIZE_HEADER.length;
  jpeg.writeUInt16BE(height, heightAt);
  jpeg.writeUInt16BE(width, heightAt + 2);
  return jpeg;
}

describe('makeWebVersions', { timeout: EXIFTOOL_TIMEOUT_MS }, () => {
  it.each([
    {
      what: 'a landscape',
      size: { width: 3000, height: 2000 },
      wall: { width: 1620, height: 1080 },
      thumb: { width: 400, height: 267 },
    },
    {
      what: 'a portrait',
      size: { width: 2000, height: 3000 },
      wall: { width: 720, height: 1080 },
      thumb: { width: 267, height: 400 },
    },
    {
      what: 'a panorama, uncropped',
      size: { width: 4000, height: 1000 },
      wall: { width: 1920, height: 480 },
      thumb: { width: 400, height: 100 },
    },
    {
      what: 'a small photo, no larger than it is',
      size: { width: 300, height: 200 },
      wall: { width: 300, height: 200 },
      thumb: { width: 300, height: 200 },
    },
  ])('makes both versions of $what', async ({ size, wall, thumb }) => {
    const versions = await versionsOf(await makeJpeg(size));

    expect(await measure(versions)).toEqual({
      size,
      wall: { format: 'webp', ...wall },
      thumb: { format: 'webp', ...thumb },
    });
  });

  it('stands a photo up that lies on its side in the file', async () => {
    const path = await makePhotoFile(
      exiftool,
      { 'EXIF:Orientation#': 8 },
      await makeJpeg({ width: 3000, height: 2000 }),
    );

    const versions = await versionsOf(await readFile(path));

    expect(await measure(versions)).toEqual({
      size: { width: 2000, height: 3000 },
      wall: { format: 'webp', width: 720, height: 1080 },
      thumb: { format: 'webp', width: 267, height: 400 },
    });
  });

  it("turns a photo's colors into sRGB by its profile", async () => {
    const photo = await makeJpeg({ profile: 'p3' });
    expect(await metadataBlocksOf(photo)).toEqual(['icc']);

    const { wall } = await versionsOf(photo);

    const [red = 0, green = 0, blue = 0] = await sharp(wall).raw().toBuffer();
    const off = [
      red - PHOTO_COLOR.r,
      green - PHOTO_COLOR.g,
      blue - PHOTO_COLOR.b,
    ].map(Math.abs);
    expect(Math.max(...off)).toBeLessThanOrEqual(COLOR_TOLERANCE);
  });

  it('keeps nothing but the pixels of a photo that says where it was taken', async () => {
    const path = await makePhotoFile(
      exiftool,
      LOCATION_TAGS,
      await makeJpeg({ profile: 'p3' }),
    );
    const photo = await readFile(path);
    expect(await metadataBlocksOf(photo)).toEqual(METADATA_BLOCKS);

    const { wall, thumb } = await versionsOf(photo);

    expect(await metadataBlocksOf(wall)).toEqual([]);
    expect(await metadataBlocksOf(thumb)).toEqual([]);
  });

  it('makes the second version only once the first is done, because two at once mix up their errors', async () => {
    const jpeg = await makeJpeg();
    // sharp tells of a task as it's queued and again as it's done. Only the
    // second count is exact, because a queued task can start during the first.
    const running: number[] = [];
    const count = () => {
      const { queue, process } = sharp.counters();
      running.push(queue + process);
    };
    sharp.queue.on('change', count);
    onTestFinished(() => {
      sharp.queue.off('change', count);
    });

    await versionsOf(jpeg);

    const [, afterFirst, , afterSecond] = running;
    expect([afterFirst, afterSecond]).toEqual([0, 0]);
  });

  it('refuses a photo that ends halfway', async () => {
    const jpeg = await makeJpeg({ width: 3000, height: 2000 });

    const result = await makeWebVersions(jpeg.subarray(0, jpeg.length / 2));

    expect(result).toEqual({
      ok: false,
      error: 'VipsJpeg: premature end of JPEG image',
    });
  });

  it('refuses a file of 4 bytes in one line, where sharp writes five', async () => {
    const result = await makeWebVersions(Buffer.from([0xff, 0xd8, 0xff, 0xe0]));

    expect(result).toEqual({
      ok: false,
      error:
        'Input buffer has corrupt header: VipsJpeg: premature end of JPEG image',
    });
  });

  it('refuses an empty file', async () => {
    const result = await makeWebVersions(Buffer.alloc(0));

    expect(result).toEqual({ ok: false, error: 'Input Buffer is empty' });
  });

  it('lets a photo of 100 megapixels past the limit, to fail for the data it lacks', async () => {
    const result = await makeWebVersions(await claimSize(10_000, 10_000));

    expect(result).toEqual({
      ok: false,
      error: 'VipsJpeg: Corrupt JPEG data: premature end of data segment',
    });
  });

  it('refuses a photo of more than 100 megapixels', async () => {
    const result = await makeWebVersions(await claimSize(10_001, 10_000));

    expect(result).toEqual({
      ok: false,
      error: 'Input image exceeds pixel limit',
    });
  });
});
