import { createHash } from 'node:crypto';
import {
  mkdir,
  readdir,
  readFile,
  rm,
  truncate,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import type Database from 'better-sqlite3';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { makeTempDir, openMigratedDatabase } from '../../test-support.ts';
import {
  type AddPhoto,
  type AddPhotoDependencies,
  type AddPhotoResult,
  createAddPhoto,
} from './add-photo.ts';
import { makeFolders, photoFolders } from './folders.ts';
import { readPhotoMetadata } from './metadata.ts';
import { createPhotosRepo } from './repo.ts';
import {
  EXIFTOOL_TIMEOUT_MS,
  makeJpeg,
  makePhotoFile,
  type PhotoTags,
  shareExifTool,
} from './test-support.ts';

const exiftool = shareExifTool();

const ADDED_AT = Temporal.Instant.from('2026-12-24T15:30:12.345Z');

// Made up.
const TAKEN_AT = '2026:11:22 16:17:14';
const A_SECOND_LATER = '2026:11:22 16:17:15';
const EVERY_TAG: PhotoTags = {
  'EXIF:DateTimeOriginal': TAKEN_AT,
  'EXIF:Model': 'Made-up Camera',
  'EXIF:LensModel': 'Made-up 24-70mm',
  'EXIF:FocalLength': 45,
  'EXIF:FNumber': 2.8,
  'EXIF:ExposureTime': '1/250',
  'EXIF:ISO': 400,
  'IPTC:Keywords': ['fall', 'Lake'],
};

const FIFTY_MB = 52_428_800;
const NOT_A_JPG =
  "It isn't a JPG. In Lightroom, pick JPG (Full Size) under Download.";
const REFUSAL = 'refused by the test';

interface Setup {
  readonly db: Database.Database;
  readonly photosDir: string;
  readonly addPhoto: AddPhoto;
  /** Saves a file into the inbox, as a browser does, and adds it. */
  readonly save: (name: string, bytes: Buffer) => Promise<AddPhotoResult>;
}

/**
 * An addPhoto with a database and folders of its own, whose photos get the IDs
 * photo-1, photo-2 and so on.
 */
async function setUp(
  overrides: Partial<AddPhotoDependencies> = {},
): Promise<Setup> {
  const db = await openMigratedDatabase();
  const photosDir = join(makeTempDir(), 'photos');
  const folders = photoFolders(photosDir);
  await makeFolders(folders);
  let count = 0;
  const addPhoto = createAddPhoto({
    db,
    repo: createPhotosRepo(db),
    folders,
    readMetadata: (path) => readPhotoMetadata(exiftool, path),
    clock: () => ADDED_AT,
    newId: () => {
      count += 1;
      return `photo-${String(count)}`;
    },
    ...overrides,
  });
  const save = async (name: string, bytes: Buffer) => {
    const path = join(folders.inbox, name);
    await writeFile(path, bytes);
    return addPhoto({ path, name });
  };
  return { db, photosDir, addPhoto, save };
}

/** The bytes of a photo of 600 by 400 with these tags. */
async function makeTaggedPhoto(tags: PhotoTags): Promise<Buffer> {
  const jpeg = await makeJpeg({ width: 600, height: 400 });
  return readFile(await makePhotoFile(exiftool, tags, jpeg));
}

/**
 * One photo as its nth edit left it: each edit has other bytes, because it's
 * 1 px wider than the last.
 */
async function makeEdit(n: number, takenAt = TAKEN_AT): Promise<Buffer> {
  const tags = { 'EXIF:DateTimeOriginal': takenAt };
  const jpeg = await makeJpeg({ width: 30 + n });
  return readFile(await makePhotoFile(exiftool, tags, jpeg));
}

/**
 * An image's width. sharp gets its bytes, never its path, because on Windows
 * it holds a file that it opened, and the test's folder couldn't be deleted.
 */
async function widthOf(path: string): Promise<number> {
  const { width } = await sharp(await readFile(path)).metadata();
  return width;
}

function sha256Of(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function photoRows(db: Database.Database): unknown[] {
  return db.prepare('SELECT * FROM photos ORDER BY id').all();
}

/** Each photo's name, and whether it's a favorite and has been removed. */
function photoFlags(db: Database.Database): unknown[] {
  return db
    .prepare(
      'SELECT id, file_name, is_favorite, is_removed FROM photos ORDER BY id',
    )
    .all();
}

/** Marks a photo as a favorite, as its heart in the gallery will (step 5.4). */
function giveHeart(db: Database.Database, id: string): void {
  db.prepare('UPDATE photos SET is_favorite = 1 WHERE id = ?').run(id);
}

/** Takes a photo out of the rotation, as Remove in the gallery will. */
function removeByHand(db: Database.Database, id: string): void {
  db.prepare('UPDATE photos SET is_removed = 1 WHERE id = ?').run(id);
}

/** All that's in the four folders, files and folders, sorted. */
async function contentsOf(photosDir: string): Promise<readonly string[]> {
  const paths = await readdir(photosDir, { recursive: true });
  return paths
    .map((path) => path.replaceAll('\\', '/'))
    .filter((path) => path.includes('/'))
    .toSorted();
}

/**
 * Makes SQLite refuse every INSERT or every UPDATE of a photo, as a full disk
 * would, with a temporary trigger, so that the real repo stays in the test
 * (TEST-6).
 */
function refuseEvery(write: 'INSERT' | 'UPDATE', db: Database.Database): void {
  db.exec(`
    CREATE TEMP TRIGGER refuse_write BEFORE ${write} ON photos
    BEGIN
      SELECT RAISE(ABORT, '${REFUSAL}');
    END;`);
}

/** Makes SQLite refuse every UPDATE of one photo alone, as refuseEvery does. */
function refuseUpdateOf(id: string, db: Database.Database): void {
  db.exec(`
    CREATE TEMP TRIGGER refuse_one_photo BEFORE UPDATE ON photos
    WHEN OLD.id = '${id}'
    BEGIN
      SELECT RAISE(ABORT, '${REFUSAL}');
    END;`);
}

describe('addPhoto', { timeout: EXIFTOOL_TIMEOUT_MS }, () => {
  it('stores all that a file says of its photo, with its name in the letter case it came in', async () => {
    const { db, save } = await setUp();
    const bytes = await makeTaggedPhoto(EVERY_TAG);

    const result = await save('IMG_0042.JPG', bytes);

    expect(result).toEqual({
      status: 'added',
      photo: {
        id: 'photo-1',
        sha256: sha256Of(bytes),
        fileName: 'IMG_0042.JPG',
        takenLocal: '2026-11-22T16:17:14',
        width: 600,
        height: 400,
        camera: 'Made-up Camera',
        lens: 'Made-up 24-70mm',
        focalLength: 45,
        aperture: 2.8,
        shutter: '1/250',
        iso: 400,
        keywords: ['fall', 'Lake'],
        isFavorite: false,
        createdAt: ADDED_AT,
      },
      replaced: [],
    });
    expect(photoRows(db)).toEqual([
      {
        id: 'photo-1',
        sha256: sha256Of(bytes),
        file_name: 'IMG_0042.JPG',
        taken_local: '2026-11-22T16:17:14',
        width: 600,
        height: 400,
        camera: 'Made-up Camera',
        lens: 'Made-up 24-70mm',
        focal_length: 45,
        aperture: 2.8,
        shutter: '1/250',
        iso: 400,
        keywords: '["fall","Lake"]',
        is_favorite: 0,
        is_removed: 0,
        created_at: ADDED_AT.epochMilliseconds,
      },
    ]);
  });

  it('stores a photo whose file says nothing of it', async () => {
    const { db, save } = await setUp();
    const bytes = await makeJpeg({ width: 30, height: 20 });

    await save('scan.jpg', bytes);

    expect(photoRows(db)).toEqual([
      {
        id: 'photo-1',
        sha256: sha256Of(bytes),
        file_name: 'scan.jpg',
        taken_local: null,
        width: 30,
        height: 20,
        camera: null,
        lens: null,
        focal_length: null,
        aperture: null,
        shutter: null,
        iso: null,
        keywords: '[]',
        is_favorite: 0,
        is_removed: 0,
        created_at: ADDED_AT.epochMilliseconds,
      },
    ]);
  });

  it('stores the name that the file had in the inbox, whatever its path is now', async () => {
    const { db, photosDir, addPhoto } = await setUp();
    const path = join(photosDir, 'inbox/renamed.tmp');
    await writeFile(path, await makeJpeg());

    await addPhoto({ path, name: 'IMG_0042.jpg' });

    expect(photoFlags(db)).toMatchObject([{ file_name: 'IMG_0042.jpg' }]);
  });

  it('keeps the file as the original, byte for byte, beside the two web versions, and leaves it in the inbox', async () => {
    const { photosDir, save } = await setUp();
    const bytes = await makeTaggedPhoto(EVERY_TAG);

    await save('IMG_0042.jpg', bytes);

    expect(await contentsOf(photosDir)).toEqual([
      'inbox/IMG_0042.jpg',
      'originals/photo-1.jpg',
      'web/photo-1',
      'web/photo-1/thumb.webp',
      'web/photo-1/wall.webp',
    ]);
    const original = await readFile(join(photosDir, 'originals/photo-1.jpg'));
    expect(original.equals(bytes)).toBe(true);
    expect({
      wall: await widthOf(join(photosDir, 'web/photo-1/wall.webp')),
      thumb: await widthOf(join(photosDir, 'web/photo-1/thumb.webp')),
    }).toEqual({ wall: 600, thumb: 400 });
  });

  it('answers with the photo it has when the same file comes under another name, and adds nothing', async () => {
    const { db, photosDir, save } = await setUp();
    const bytes = await makeEdit(1);
    await save('IMG_0042.jpg', bytes);
    const rows = photoRows(db);

    const result = await save('IMG_0099.jpg', bytes);

    expect(result).toEqual({ status: 'duplicate', photoId: 'photo-1' });
    expect(photoRows(db)).toEqual(rows);
    expect(await contentsOf(photosDir)).toEqual([
      'inbox/IMG_0042.jpg',
      'inbox/IMG_0099.jpg',
      'originals/photo-1.jpg',
      'web/photo-1',
      'web/photo-1/thumb.webp',
      'web/photo-1/wall.webp',
    ]);
  });

  // Whoever saves a photo asks for it.
  it.each([
    { what: 'with its heart', heart: 1 },
    { what: 'without a heart, as it had none', heart: 0 },
  ])(
    'puts a removed photo back when the same file comes again, $what, and adds no row and no file',
    async ({ heart }) => {
      const { db, photosDir, save } = await setUp();
      const bytes = await makeEdit(1);
      await save('IMG_0042.jpg', bytes);
      if (heart === 1) giveHeart(db, 'photo-1');
      removeByHand(db, 'photo-1');
      const contents = await contentsOf(photosDir);

      const result = await save('IMG_0042.jpg', bytes);

      expect(result).toEqual({
        status: 'returned',
        photoId: 'photo-1',
        replaced: [],
      });
      expect(photoFlags(db)).toEqual([
        {
          id: 'photo-1',
          file_name: 'IMG_0042.jpg',
          is_favorite: heart,
          is_removed: 0,
        },
      ]);
      expect(await contentsOf(photosDir)).toEqual(contents);
    },
  );

  // The file comes under another name, because its photo's own name and time
  // say which its other saves are.
  it('puts an older edit back in the place of the newer one, with its heart, when the same file comes again', async () => {
    const { db, save } = await setUp();
    const older = await makeEdit(1);
    await save('IMG_0042.jpg', older);
    await save('IMG_0042.jpg', await makeEdit(2));
    giveHeart(db, 'photo-2');

    const result = await save('IMG_0099.jpg', older);

    expect(result).toEqual({
      status: 'returned',
      photoId: 'photo-1',
      replaced: ['photo-2'],
    });
    expect(photoFlags(db)).toEqual([
      {
        id: 'photo-1',
        file_name: 'IMG_0042.jpg',
        is_favorite: 1,
        is_removed: 0,
      },
      {
        id: 'photo-2',
        file_name: 'IMG_0042.jpg',
        is_favorite: 1,
        is_removed: 1,
      },
    ]);
  });

  // The newer edit leaves first, and without a transaction it would stay out.
  it('leaves the newer edit shown when SQLite refuses to put the older one back', async () => {
    const { db, save } = await setUp();
    const older = await makeEdit(1);
    await save('IMG_0042.jpg', older);
    await save('IMG_0042.jpg', await makeEdit(2));
    refuseUpdateOf('photo-1', db);

    const saving = save('IMG_0042.jpg', older);

    await expect(saving).rejects.toThrow(REFUSAL);
    expect(photoFlags(db)).toMatchObject([
      { id: 'photo-1', is_removed: 1 },
      { id: 'photo-2', is_removed: 0 },
    ]);
  });

  it.each([
    {
      what: 'under the same name',
      earlier: 'IMG_0042.jpg',
      newer: 'IMG_0042.jpg',
    },
    {
      what: 'in lower case, as .jpeg',
      earlier: 'IMG_0042.JPG',
      newer: 'img_0042.jpeg',
    },
    {
      what: "with a browser's number",
      earlier: 'IMG_0042.jpg',
      newer: 'IMG_0042 (1).jpg',
    },
    {
      what: "with Firefox's number, of two digits",
      earlier: 'IMG_0042.jpg',
      newer: 'IMG_0042(12).jpg',
    },
    {
      what: 'without the number that its earlier save got',
      earlier: 'IMG_0042 (2).jpg',
      newer: 'IMG_0042.jpg',
    },
  ])(
    "gives another edit of a photo, saved $what, its earlier save's place and heart",
    async ({ earlier, newer }) => {
      const { db, save } = await setUp();
      await save(earlier, await makeEdit(1));
      giveHeart(db, 'photo-1');

      const result = await save(newer, await makeEdit(2));

      expect(result).toMatchObject({
        status: 'added',
        photo: { id: 'photo-2', isFavorite: true },
        replaced: ['photo-1'],
      });
      expect(photoFlags(db)).toEqual([
        { id: 'photo-1', file_name: earlier, is_favorite: 1, is_removed: 1 },
        { id: 'photo-2', file_name: newer, is_favorite: 1, is_removed: 0 },
      ]);
    },
  );

  it('gives another edit no heart when its earlier save had none', async () => {
    const { db, save } = await setUp();
    await save('IMG_0042.jpg', await makeEdit(1));

    const result = await save('IMG_0042.jpg', await makeEdit(2));

    expect(result).toMatchObject({ replaced: ['photo-1'] });
    expect(photoFlags(db)).toMatchObject([
      { id: 'photo-1', is_favorite: 0, is_removed: 1 },
      { id: 'photo-2', is_favorite: 0, is_removed: 0 },
    ]);
  });

  it.each(['photo-1', 'photo-2'])(
    'takes the place of both when two earlier saves are still shown, with the heart of %s',
    async (favorite) => {
      const { db, save } = await setUp();
      await save('IMG_0042.jpg', await makeEdit(1));
      await save('IMG_0042.jpg', await makeEdit(2));
      db.exec('UPDATE photos SET is_removed = 0');
      giveHeart(db, favorite);

      const result = await save('IMG_0042.jpg', await makeEdit(3));

      expect(result).toMatchObject({ replaced: ['photo-1', 'photo-2'] });
      expect(photoFlags(db)).toMatchObject([
        { id: 'photo-1', is_removed: 1 },
        { id: 'photo-2', is_removed: 1 },
        { id: 'photo-3', is_favorite: 1, is_removed: 0 },
      ]);
    },
  );

  it.each([
    {
      what: 'the next name in the same second, as in a burst',
      name: 'IMG_0043.jpg',
      takenAt: TAKEN_AT,
    },
    {
      what: 'the same name a second later',
      name: 'IMG_0042.jpg',
      takenAt: A_SECOND_LATER,
    },
    {
      what: 'a longer name that starts the same',
      name: 'IMG_0042-2.jpg',
      takenAt: TAKEN_AT,
    },
    {
      what: 'a longer name that ends the same',
      name: 'NEW_IMG_0042.jpg',
      takenAt: TAKEN_AT,
    },
  ])(
    'leaves a photo and its heart alone when another comes with $what',
    async ({ name, takenAt }) => {
      const { db, save } = await setUp();
      await save('IMG_0042.jpg', await makeEdit(1));
      giveHeart(db, 'photo-1');

      const result = await save(name, await makeEdit(2, takenAt));

      expect(result).toMatchObject({ status: 'added', replaced: [] });
      expect(photoFlags(db)).toMatchObject([
        { id: 'photo-1', is_favorite: 1, is_removed: 0 },
        { id: 'photo-2', is_favorite: 0, is_removed: 0 },
      ]);
    },
  );

  it('shows two photos with one name side by side when neither has a date', async () => {
    const { db, save } = await setUp();
    await save('scan.jpg', await makeJpeg({ width: 31 }));

    const result = await save('scan.jpg', await makeJpeg({ width: 32 }));

    expect(result).toMatchObject({ status: 'added', replaced: [] });
    expect(photoFlags(db)).toMatchObject([
      { id: 'photo-1', is_removed: 0 },
      { id: 'photo-2', is_removed: 0 },
    ]);
  });

  it('shows a removed photo again after another edit, without its old heart', async () => {
    const { db, save } = await setUp();
    await save('IMG_0042.jpg', await makeEdit(1));
    giveHeart(db, 'photo-1');
    removeByHand(db, 'photo-1');

    const result = await save('IMG_0042.jpg', await makeEdit(2));

    expect(result).toMatchObject({ status: 'added', replaced: [] });
    expect(photoFlags(db)).toMatchObject([
      { id: 'photo-1', is_favorite: 1, is_removed: 1 },
      { id: 'photo-2', is_favorite: 0, is_removed: 0 },
    ]);
  });

  it.each([
    {
      what: 'a PNG',
      makeBytes: async () =>
        sharp(await makeJpeg())
          .png()
          .toBuffer(),
      reason: NOT_A_JPG,
    },
    {
      what: 'an SVG',
      makeBytes: () =>
        Buffer.from(
          '<svg xmlns="http://www.w3.org/2000/svg" width="30" height="20"/>',
        ),
      reason: NOT_A_JPG,
    },
    {
      what: 'an empty file',
      makeBytes: () => Buffer.alloc(0),
      reason: NOT_A_JPG,
    },
    {
      what: 'a JPEG that starts a byte late',
      makeBytes: async () => Buffer.concat([Buffer.alloc(1), await makeJpeg()]),
      reason: NOT_A_JPG,
    },
    {
      what: 'a JPEG cut in half',
      makeBytes: async () => {
        const jpeg = await makeJpeg({ width: 3000, height: 2000 });
        return jpeg.subarray(0, jpeg.length / 2);
      },
      reason:
        "It can't be read as a photo: VipsJpeg: premature end of JPEG image.",
    },
  ])(
    'refuses $what, named .jpg, and leaves no row and no file but the one in the inbox',
    async ({ makeBytes, reason }) => {
      const { db, photosDir, save } = await setUp();

      const result = await save('IMG_0042.jpg', await makeBytes());

      expect(result).toEqual({ status: 'refused', reason });
      expect(photoRows(db)).toEqual([]);
      expect(await contentsOf(photosDir)).toEqual(['inbox/IMG_0042.jpg']);
    },
  );

  it.each([
    { what: '50 MB for its first bytes', size: FIFTY_MB, reason: NOT_A_JPG },
    {
      what: 'one byte more for its size',
      size: FIFTY_MB + 1,
      reason: "It's larger than 50 MB.",
    },
    {
      what: '2 GB, more than Node reads at once, for its size',
      size: 2 ** 31,
      reason: "It's larger than 50 MB.",
    },
  ])('refuses a file of zeros of $what', async ({ size, reason }) => {
    const { photosDir, addPhoto } = await setUp();
    const path = join(photosDir, 'inbox/zeros.jpg');
    await writeFile(path, '');
    await truncate(path, size);

    const result = await addPhoto({ path, name: 'zeros.jpg' });

    expect(result).toEqual({ status: 'refused', reason });
  });

  // ExifTool would take a name that starts with a hyphen for an option.
  it("has the metadata read from the server's own copy, never by the name from the inbox", async () => {
    const paths: string[] = [];
    const { photosDir, save } = await setUp({
      readMetadata: (path) => {
        paths.push(path);
        return readPhotoMetadata(exiftool, path);
      },
    });

    await save('-ver.jpg', await makeJpeg());

    expect(paths).toEqual([join(photosDir, 'originals', 'photo-1.jpg')]);
  });

  it('throws the error of a metadata reader that fails, and leaves no row and no file', async () => {
    const { db, photosDir, save } = await setUp({
      readMetadata: () => Promise.reject(new Error('ExifTool is gone')),
    });

    const saving = save('IMG_0042.jpg', await makeJpeg());

    await expect(saving).rejects.toThrow('ExifTool is gone');
    expect(photoRows(db)).toEqual([]);
    expect(await contentsOf(photosDir)).toEqual(['inbox/IMG_0042.jpg']);
  });

  it("throws when the original can't be written, and leaves no row and no file", async () => {
    const { db, photosDir, save } = await setUp();
    await rm(join(photosDir, 'originals'), { recursive: true });

    const saving = save('IMG_0042.jpg', await makeJpeg());

    await expect(saving).rejects.toMatchObject({ code: 'ENOENT' });
    expect(photoRows(db)).toEqual([]);
    expect(await contentsOf(photosDir)).toEqual(['inbox/IMG_0042.jpg']);
  });

  it("throws when a web version can't be written, and leaves no row and no file", async () => {
    const { db, photosDir, save } = await setUp({
      // A folder in the thumbnail's place stops it from being written.
      readMetadata: async (path) => {
        const thumb = join(path, '../../web/photo-1/thumb.webp');
        await mkdir(thumb, { recursive: true });
        return readPhotoMetadata(exiftool, path);
      },
    });

    const saving = save('IMG_0042.jpg', await makeJpeg());

    await expect(saving).rejects.toMatchObject({ code: 'EISDIR' });
    expect(photoRows(db)).toEqual([]);
    expect(await contentsOf(photosDir)).toEqual(['inbox/IMG_0042.jpg']);
  });

  it('throws when the web folder of its ID is there already, and leaves no row, no file of its own and that folder as it was', async () => {
    const { db, photosDir, save } = await setUp();
    await mkdir(join(photosDir, 'web/photo-1'));
    await writeFile(join(photosDir, 'web/photo-1/wall.webp'), 'not ours');

    const saving = save('IMG_0042.jpg', await makeJpeg());

    await expect(saving).rejects.toMatchObject({ code: 'EEXIST' });
    expect(photoRows(db)).toEqual([]);
    expect(await contentsOf(photosDir)).toEqual([
      'inbox/IMG_0042.jpg',
      'web/photo-1',
      'web/photo-1/wall.webp',
    ]);
  });

  it("throws the first error with the second when a file can't be deleted either, and deletes the others", async () => {
    const failure = new Error('ExifTool is gone');
    const { photosDir, save } = await setUp({
      // Deleting a file fails for a folder in its place, as it does on Windows
      // for a file that another program holds open.
      readMetadata: async (path) => {
        await rm(path);
        await mkdir(path);
        throw failure;
      },
    });

    const saving = save('IMG_0042.jpg', await makeJpeg());

    await expect(saving).rejects.toMatchObject({
      cause: failure,
      errors: [{ code: 'ERR_FS_EISDIR' }],
    });
    expect(await contentsOf(photosDir)).toEqual([
      'inbox/IMG_0042.jpg',
      'originals/photo-1.jpg',
    ]);
  });

  // The earlier save is removed and the new one added, whichever comes first:
  // refused either one, the other must not stand.
  it.each(['INSERT', 'UPDATE'] as const)(
    'leaves the earlier save shown and the files as they were when SQLite refuses the %s of another edit',
    async (write) => {
      const { db, photosDir, save } = await setUp();
      await save('IMG_0042.jpg', await makeEdit(1));
      const rows = photoRows(db);
      const contents = await contentsOf(photosDir);
      refuseEvery(write, db);

      const saving = save('IMG_0042.jpg', await makeEdit(2));

      await expect(saving).rejects.toThrow(REFUSAL);
      expect(photoRows(db)).toEqual(rows);
      expect(await contentsOf(photosDir)).toEqual(contents);
    },
  );
});
