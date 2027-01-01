import { crc32 } from 'node:zlib';
import sharp, { type Sharp } from 'sharp';
import { assert, describe, expect, it, onTestFinished } from 'vitest';
import { preparePictures } from './pictures.ts';

const WHITE = 255;
// Where a PNG's header has its width, with its height next and, after five
// bytes more, the checksum of all that from the header's name on.
const PNG_HEADER_AT = 12;
const PNG_WIDTH_AT = 16;
const PNG_CHECKSUM_AT = 29;
// How far a JPEG's color may be off. Thin diagonal lines are off by 30 at a
// quality of 90, by 40 at 88, and by 155 at 90 with the colors halved.
const COLOR_TOLERANCE = 35;

/**
 * A picture that's black in its first row and white in its last, and goes
 * evenly from one to the other, so that a piece's gray says where it's from.
 */
function makePicture(width: number, height: number): Sharp {
  const column = Array.from({ length: height }, (_, row) =>
    Math.round((WHITE * row) / (height - 1)),
  );
  return sharp(Buffer.from(column), {
    raw: { width: 1, height, channels: 1 },
  }).resize({ width, height, fit: 'fill', kernel: 'nearest' });
}

/** A picture's file: a PNG, as a phone's screenshot is. */
function makeFile(width: number, height: number): Promise<Buffer> {
  return makePicture(width, height).png().toBuffer();
}

/**
 * The file of a picture that lies on its side in it, whose EXIF says how to
 * stand it up, as a phone's camera writes one that it takes upright.
 */
async function makeFileOnItsSide(
  width: number,
  height: number,
): Promise<Buffer> {
  const upright = await makeFile(width, height);
  return sharp(upright)
    .rotate(-90)
    .withMetadata({ orientation: 6 })
    .jpeg()
    .toBuffer();
}

/** What's made of these files. Files that are refused fail the test. */
async function prepare(...files: readonly Uint8Array[]): Promise<Buffer[]> {
  const result = await preparePictures(files);
  assert(result.ok, 'the files were refused');
  return [...result.value];
}

/** A picture's type and its size. */
async function measure(picture: Buffer) {
  const { format, width, height } = await sharp(picture).metadata();
  return { format, width, height };
}

/**
 * A piece's size, and the row that it starts at in the whole picture, which was
 * this size.
 */
async function locate(piece: Buffer, width: number, height: number) {
  const size = await measure(piece);
  const [gray] = (await sharp(piece).stats()).channels;
  assert(gray !== undefined, 'the piece has no color');
  // The gray goes up evenly, so a piece's mean is that of its middle row.
  const middle = (gray.mean / WHITE) * (height - 1);
  const rows = size.height * (width / size.width);
  // With 0 added, because toEqual tells -0 from 0.
  const top = Math.round(middle - (rows - 1) / 2) + 0;
  return { width: size.width, height: size.height, top };
}

/** A small PNG whose header claims this size. */
async function claimSize(width: number, height: number): Promise<Buffer> {
  const png = await makeFile(30, 20);
  png.writeUInt32BE(width, PNG_WIDTH_AT);
  png.writeUInt32BE(height, PNG_WIDTH_AT + 4);
  const checksum = crc32(png.subarray(PNG_HEADER_AT, PNG_CHECKSUM_AT));
  png.writeUInt32BE(checksum, PNG_CHECKSUM_AT);
  return png;
}

describe('preparePictures', () => {
  it.each([
    {
      what: 'a small picture, no larger than it is',
      width: 300,
      height: 200,
      made: { width: 300, height: 200 },
    },
    {
      what: 'a small one that is tall, uncut',
      width: 300,
      height: 1200,
      made: { width: 300, height: 1200 },
    },
    {
      what: 'the tallest that is never cut',
      width: 200,
      height: 2576,
      made: { width: 200, height: 2576 },
    },
    {
      what: 'a photo',
      width: 3024,
      height: 4032,
      made: { width: 1932, height: 2576 },
    },
    {
      what: 'a photo on its side',
      width: 4032,
      height: 3024,
      made: { width: 2576, height: 1932 },
    },
    {
      what: 'a screenshot of one screen',
      width: 1440,
      height: 3120,
      made: { width: 1189, height: 2576 },
    },
    {
      what: 'one that is 2.5 times as tall as it is wide, uncut',
      width: 1200,
      height: 3000,
      made: { width: 1030, height: 2576 },
    },
  ])('makes one JPEG of $what', async ({ width, height, made }) => {
    const file = await makeFile(width, height);

    const pictures = await prepare(file);

    expect(await Promise.all(pictures.map(measure))).toEqual([
      { format: 'jpeg', ...made },
    ]);
  });

  it.each([
    {
      what: 'a page of 1080 by 5000',
      width: 1080,
      height: 5000,
      pieces: [
        { width: 1080, height: 2160, top: 0 },
        { width: 1080, height: 2160, top: 1944 },
        { width: 1080, height: 2160, top: 2840 },
      ],
    },
    {
      what: 'a page so wide that its pieces are shrunk',
      width: 1400,
      height: 7200,
      pieces: [
        { width: 1288, height: 2576, top: 0 },
        { width: 1288, height: 2576, top: 2520 },
        { width: 1288, height: 2576, top: 4400 },
      ],
    },
    {
      what: 'a page of a row more than 2576',
      width: 500,
      height: 2577,
      pieces: [
        { width: 500, height: 1000, top: 0 },
        { width: 500, height: 1000, top: 900 },
        { width: 500, height: 1000, top: 1577 },
      ],
    },
    {
      what: 'a page of a row more than 2.5 times its width',
      width: 1200,
      height: 3001,
      pieces: [
        { width: 1200, height: 2400, top: 0 },
        { width: 1200, height: 2400, top: 601 },
      ],
    },
  ])(
    'cuts $what into pieces that overlap, from its first row to its last',
    async ({ width, height, pieces }) => {
      const file = await makeFile(width, height);

      const pictures = await prepare(file);

      const located = pictures.map((piece) => locate(piece, width, height));
      expect(await Promise.all(located)).toEqual(pieces);
    },
  );

  it('stands a page up by its EXIF before it cuts it', async () => {
    const file = await makeFileOnItsSide(1080, 5000);
    expect(await measure(file)).toMatchObject({ width: 5000, height: 1080 });

    const pictures = await prepare(file);

    const located = pictures.map((piece) => locate(piece, 1080, 5000));
    expect(await Promise.all(located)).toEqual([
      { width: 1080, height: 2160, top: 0 },
      { width: 1080, height: 2160, top: 1944 },
      { width: 1080, height: 2160, top: 2840 },
    ]);
  });

  it('keeps the files in their order, with the pieces of one in its place', async () => {
    const files = [
      await makeFile(300, 200),
      await makeFile(500, 2577),
      await makeFileOnItsSide(300, 400),
    ];

    const pictures = await prepare(...files);

    expect(await Promise.all(pictures.map(measure))).toEqual([
      { format: 'jpeg', width: 300, height: 200 },
      { format: 'jpeg', width: 500, height: 1000 },
      { format: 'jpeg', width: 500, height: 1000 },
      { format: 'jpeg', width: 500, height: 1000 },
      { format: 'jpeg', width: 300, height: 400 },
    ]);
  });

  // Claude reads a fraction by its thinnest line.
  it('keeps thin red lines as red, and the white between them as white', async () => {
    const width = 200;
    const pixels = Buffer.alloc(width * width * 3, WHITE);
    for (let at = 0; at < width * width; at += 1) {
      const isLine = ((at % width) + Math.floor(at / width)) % 11 === 0;
      if (isLine) pixels.fill(0, at * 3 + 1, at * 3 + 3);
    }
    const file = await sharp(pixels, {
      raw: { width, height: width, channels: 3 },
    })
      .png()
      .toBuffer();

    const [picture] = await prepare(file);

    const made = await sharp(picture).raw().toBuffer();
    const off = made.map((color, at) => Math.abs(color - (pixels[at] ?? 0)));
    expect(made).toHaveLength(pixels.length);
    expect(Math.max(...off)).toBeLessThanOrEqual(COLOR_TOLERANCE);
  });

  it('puts a see-through picture on white', async () => {
    const file = await sharp({
      create: {
        width: 30,
        height: 20,
        channels: 4,
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      },
    })
      .png()
      .toBuffer();

    const [picture] = await prepare(file);

    const { channels } = await sharp(picture).stats();
    expect(channels.map(({ min }) => min)).toEqual([WHITE, WHITE, WHITE]);
  });

  it('keeps nothing of a photo but its pixels, and so not where it was taken', async () => {
    const photo = await makePicture(300, 200)
      .withExif({ IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '10/1 0/1 0/1' } })
      .withXmp('<x:xmpmeta xmlns:x="adobe:ns:meta/">Made-up City</x:xmpmeta>')
      .withIccProfile('p3')
      .jpeg()
      .toBuffer();
    const blocksOf = async (picture: Buffer | undefined) => {
      const { exif, xmp, icc, iptc } = await sharp(picture).metadata();
      return { exif, xmp, icc, iptc };
    };
    expect(await blocksOf(photo)).toMatchObject({
      exif: expect.any(Buffer) as unknown,
      xmp: expect.any(Buffer) as unknown,
      icc: expect.any(Buffer) as unknown,
    });

    const [picture] = await prepare(photo);

    expect(await blocksOf(picture)).toEqual({});
  });

  // A page that's 100 px wide has pieces of 200 rows, each 180 after the one
  // before: 20 of them reach row 3620.
  it.each([
    { what: '20 pieces of one file', heights: [3620], count: 20 },
    { what: '20 over two files', heights: [3440, 100], count: 20 },
  ])('makes $what', async ({ heights, count }) => {
    const files = heights.map((height) => makeFile(100, height));

    const pictures = await prepare(...(await Promise.all(files)));

    expect(pictures).toHaveLength(count);
  });

  it.each([
    { what: 'a file of 21 pieces', heights: [3621] },
    { what: 'two files of 21 together', heights: [3620, 100] },
    { what: 'two files of 21, the short one first', heights: [100, 3620] },
  ])('refuses $what as too long', async ({ heights }) => {
    const files = heights.map((height) => makeFile(100, height));

    const result = await preparePictures(await Promise.all(files));

    expect(result).toEqual({ ok: false, error: 'too-long' });
  });

  // Without an error of sharp's for its cause, because none gets to sharp,
  // which would read each of the first three.
  it.each([
    {
      what: 'an SVG',
      make: () =>
        Buffer.from(
          '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>',
        ),
    },
    { what: 'a WebP', make: () => makePicture(30, 20).webp().toBuffer() },
    { what: 'a GIF', make: () => makePicture(30, 20).gif().toBuffer() },
    { what: 'a text', make: () => Buffer.from('Lantern Soup') },
    {
      what: 'a PNG without its first byte',
      make: async () => (await makeFile(30, 20)).subarray(1),
    },
    {
      what: 'a PNG with another eighth byte',
      make: async () => {
        const png = await makeFile(30, 20);
        png[7] = 0;
        return png;
      },
    },
    { what: 'an empty file', make: () => Buffer.alloc(0) },
  ])('refuses $what before sharp reads it', async ({ make }) => {
    const result = await preparePictures([await make()]);

    expect(result).toEqual({ ok: false, error: 'not-a-picture' });
  });

  it('refuses them all when one is no picture', async () => {
    const picture = await makeFile(30, 20);

    const result = await preparePictures([picture, Buffer.from('Soup')]);

    expect(result).toEqual({ ok: false, error: 'not-a-picture' });
  });

  it.each([
    {
      what: 'a JPEG that ends early',
      make: async () => {
        const jpeg = await makePicture(300, 200).jpeg().toBuffer();
        return jpeg.subarray(0, jpeg.length / 2);
      },
      cause: 'VipsJpeg: premature end of JPEG image',
    },
    {
      what: 'a PNG that ends early',
      make: async () => {
        const png = await makeFile(300, 200);
        return png.subarray(0, png.length / 2);
      },
      cause: 'vipspng: libpng read error',
    },
    {
      what: 'the start of a JPEG and no more',
      make: () => Buffer.from([0xff, 0xd8, 0xff]),
      cause: 'Input buffer has corrupt header',
    },
    {
      what: 'a picture of 100 million pixels for the data that it lacks',
      make: () => claimSize(10_000, 10_000),
      cause: 'vipspng: libpng read error',
    },
    {
      what: 'a picture of a column more for its size alone',
      make: () => claimSize(10_001, 10_000),
      cause: 'Input image exceeds pixel limit',
    },
  ])('refuses $what, and says what sharp said', async ({ make, cause }) => {
    const result = await preparePictures([await make()]);

    expect(result).toEqual({
      ok: false,
      error: 'not-a-picture',
      cause: expect.objectContaining({
        message: expect.stringContaining(cause) as unknown,
      }) as unknown,
    });
  });

  it('makes one picture at a time, so that six photos need the memory of one', async () => {
    const file = await makeFile(500, 2577);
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

    await prepare(file, file);

    const afterEach = running.filter((_, index) => index % 2 === 1);
    expect(afterEach).toEqual([0, 0, 0, 0, 0, 0]);
  });
});
