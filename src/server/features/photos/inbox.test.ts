import {
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import {
  ANY_NUMBER,
  captureLogs,
  makeTempDir,
  openMigratedDatabase,
  testId,
} from '../../test-support.ts';
import {
  type AddPhoto,
  type AddPhotoResult,
  createAddPhoto,
} from './add-photo.ts';
import { makeFolders, type PhotoFolders, photoFolders } from './folders.ts';
import {
  createPhotoInbox,
  type PhotoInboxDependencies,
  SCAN_INTERVAL_MS,
  UNFINISHED_SCANS,
} from './inbox.ts';
import { readPhotoMetadata } from './metadata.ts';
import { createPhotosRepo, type Photo } from './repo.ts';
import {
  EXIFTOOL_TIMEOUT_MS,
  makeJpeg,
  makePhotoFile,
  shareExifTool,
} from './test-support.ts';

// Every call is real, but a test can make one fail, as Windows does for a file
// that another program holds open. Linux has no way to hold a file so.
vi.mock(import('node:fs/promises'), { spy: true });

const exiftool = shareExifTool();

const SAVED_AT = new Date('2026-12-24T15:00:00.000Z');
const A_MINUTE_LATER = new Date('2026-12-24T15:01:00.000Z');
const TWO_MINUTES_LATER = new Date('2026-12-24T15:02:00.000Z');
const SCANNED_AT = Temporal.Instant.from('2026-12-24T15:30:12.345Z');

const NOT_A_JPG =
  "It isn't a JPG. In Lightroom, pick JPG (Full Size) under Download.";
const REFUSAL = 'Refused by the test.';

// What the server calls an upload in the inbox, and the file beside it that has
// the photo's own name.
const UPLOAD = `upload-${testId(1)}.jpg`;
const OWN_NAME_FILE = `.upload-${testId(1)}.jpg.txt`;

// Made up.
const PHOTO: Photo = {
  id: 'photo-2',
  sha256: 'a hash',
  fileName: 'IMG_0042.JPG',
  takenLocal: '2026-11-22T16:17:14',
  width: 6000,
  height: 4000,
  camera: 'Made-up Camera',
  lens: 'Made-up 24-70mm',
  focalLength: 45,
  aperture: 2.8,
  shutter: '1/250',
  iso: 400,
  keywords: ['fall', 'Lake', 'boat'],
  isFavorite: false,
  createdAt: SCANNED_AT,
};
const ADDED: AddPhotoResult = {
  status: 'added',
  photo: PHOTO,
  replaced: ['photo-1'],
};
const RETURNED: AddPhotoResult = {
  status: 'returned',
  photoId: 'photo-1',
  replaced: ['photo-3'],
};
const DUPLICATE: AddPhotoResult = { status: 'duplicate', photoId: 'photo-1' };
const REFUSED: AddPhotoResult = { status: 'refused', reason: REFUSAL };

/** An addPhoto that answers the same for every file. */
function answer(result: AddPhotoResult): AddPhoto {
  return () => Promise.resolve(result);
}

/** A signal that never aborts. */
function neverAborts(): AbortSignal {
  return new AbortController().signal;
}

/** A clock that stands still until the test moves it on. */
function createClock(start: string) {
  let now = Temporal.Instant.from(start);
  return {
    read: () => now,
    moveOn: (time: Temporal.DurationLike) => {
      now = now.add(time);
    },
  };
}

/** Makes the next call of one of Node's file functions fail with this code. */
function failOnce(
  call: typeof readFile | typeof rename | typeof rm | typeof stat,
  code: string,
): void {
  const error = Object.assign(new Error(`${code}, by the test`), { code });
  vi.mocked(call).mockRejectedValueOnce(error);
  onTestFinished(() => {
    vi.mocked(call).mockReset();
  });
}

/** The names in the inbox, and each file in the failed folder with its text. */
async function contentsOf({ inbox, failed }: PhotoFolders) {
  const texts: Record<string, string> = {};
  for (const name of await readdir(failed)) {
    texts[name] = await readFile(join(failed, name), 'utf8');
  }
  return { inbox: (await readdir(inbox)).toSorted(), failed: texts };
}

/** An inbox over these folders, whether they're there or not. */
function createInboxOver(folders: PhotoFolders, addPhoto = answer(ADDED)) {
  return createPhotoInbox({
    folders,
    addPhoto,
    onChanged: () => undefined,
    clock: () => SCANNED_AT,
    log: captureLogs().log,
  });
}

/**
 * An inbox over folders of its own, which are there, and an addPhoto that
 * makes a photo of any file unless the test brings another.
 */
async function setUp({
  addPhoto = answer(ADDED),
  clock = () => SCANNED_AT,
}: Partial<Pick<PhotoInboxDependencies, 'addPhoto' | 'clock'>> = {}) {
  const folders = photoFolders(join(makeTempDir(), 'photos'));
  await makeFolders(folders);
  const addPhotoSpy = vi.fn(addPhoto);
  const told: number[] = [];
  // From debug up, so that a line at any level shows.
  const { log, lines } = captureLogs('debug');
  const inbox = createPhotoInbox({
    folders,
    addPhoto: addPhotoSpy,
    onChanged: () => {
      told.push(addPhotoSpy.mock.calls.length);
    },
    clock,
    log,
  });
  const save = async (
    name: string,
    { text = 'a photo', at = SAVED_AT } = {},
  ) => {
    const path = join(folders.inbox, name);
    await writeFile(path, text);
    await utimes(path, at, at);
  };
  return {
    folders,
    inbox,
    lines,
    /** How many files addPhoto had been given each time onChanged was told. */
    told,
    /** Saves a file into the inbox, as if at that time. */
    save,
    /** Has an upload in the inbox, as the server leaves it there. */
    upload: async (ownName: string, { name = UPLOAD, at = SAVED_AT } = {}) => {
      await writeFile(join(folders.inbox, `.${name}.txt`), ownName);
      await save(name, { at });
    },
    scan: async (times = 1) => {
      for (let scans = 0; scans < times; scans += 1) {
        await inbox.scan(neverAborts());
      }
    },
    /** The names that addPhoto has been given, in order. */
    given: () => addPhotoSpy.mock.calls.map(([{ name }]) => name),
  };
}

// More than half of these tests scan 60 times or more. That's hundreds of file
// calls, one after the other. Alone they take under a tenth of a second, and on
// a busy Windows machine they have run past Vitest's 5 s (#77).
describe('when a file is taken', { timeout: 30_000 }, () => {
  it('leaves a minute between two scans, and an unfinished file 60 more of them', () => {
    expect({ SCAN_INTERVAL_MS, UNFINISHED_SCANS }).toEqual({
      SCAN_INTERVAL_MS: 60_000,
      UNFINISHED_SCANS: 60,
    });
  });

  it.each(['IMG_0042.jpg', 'IMG_0042.JPG', 'IMG_0042.jpeg', 'IMG_0042.JpEg'])(
    'leaves a new %s at the first scan and takes it at the second, which leaves no file behind',
    async (name) => {
      const { folders, save, scan, given } = await setUp();
      await save(name);

      await scan();
      const first = { given: given(), ...(await contentsOf(folders)) };
      await scan();

      expect(first).toEqual({ given: [], inbox: [name], failed: {} });
      expect({ given: given(), ...(await contentsOf(folders)) }).toEqual({
        given: [name],
        inbox: [],
        failed: {},
      });
    },
  );

  it.each([
    { what: 'has grown at the same time', change: { text: 'a whole photo' } },
    {
      what: 'has another time at the same size',
      change: { at: A_MINUTE_LATER },
    },
  ])('waits one more scan for a JPG that $what', async ({ change }) => {
    const { save, scan, given } = await setUp();
    await save('IMG_0042.jpg');
    await scan();
    await save('IMG_0042.jpg', change);

    await scan();
    const afterTheChange = given();
    await scan();

    expect([afterTheChange, given()]).toEqual([[], ['IMG_0042.jpg']]);
  });

  it('leaves an unfinished download, and takes it once it has its own name', async () => {
    const { folders, save, scan, given } = await setUp();
    await save('IMG_0042.jpg.crdownload');
    await scan(3);
    const unfinished = given();
    await rename(
      join(folders.inbox, 'IMG_0042.jpg.crdownload'),
      join(folders.inbox, 'IMG_0042.jpg'),
    );

    await scan(2);

    expect([unfinished, given()]).toEqual([[], ['IMG_0042.jpg']]);
  });

  it('leaves an empty JPG until it has something in it', async () => {
    const { save, scan, given } = await setUp();
    await save('IMG_0042.jpg', { text: '' });
    await scan(3);
    const empty = given();
    await save('IMG_0042.jpg');

    await scan(2);

    expect([empty, given()]).toEqual([[], ['IMG_0042.jpg']]);
  });

  // The first scan finds a file, and each one after it finds it unchanged.
  it.each([
    {
      what: 'a raw photo, which addPhoto never gets',
      name: 'IMG_0042.CR3',
      text: 'raw',
      given: [],
      reason: NOT_A_JPG,
    },
    {
      what: 'a download that never ended, which addPhoto never gets',
      name: 'IMG_0042.jpg.crdownload',
      text: 'half a photo',
      given: [],
      reason: NOT_A_JPG,
    },
    {
      what: 'an empty JPG, which addPhoto refuses',
      name: 'IMG_0042.jpg',
      text: '',
      given: ['IMG_0042.jpg'],
      reason: REFUSAL,
    },
  ])(
    'gives up after 60 unchanged scans, and not after 59, on $what',
    async ({ name, text, reason, ...expected }) => {
      const { folders, save, scan, given } = await setUp({
        addPhoto: answer(REFUSED),
      });
      await save(name, { text });

      await scan(1 + 59);
      const after59 = await contentsOf(folders);
      await scan();

      expect(after59).toEqual({ inbox: [name], failed: {} });
      expect({ given: given(), ...(await contentsOf(folders)) }).toEqual({
        given: expected.given,
        inbox: [],
        failed: { [name]: text, [`${name} - why.txt`]: reason },
      });
    },
  );

  it('counts the 60 scans from the start again when a download goes on', async () => {
    const { folders, save, scan } = await setUp();
    await save('IMG_0042.jpg.part', { text: 'half a photo' });
    await scan(1 + 59);
    await save('IMG_0042.jpg.part', { text: 'more than half a photo' });

    await scan(1 + 59);

    expect(await contentsOf(folders)).toEqual({
      inbox: ['IMG_0042.jpg.part'],
      failed: {},
    });
  });

  it.each([
    '.DS_Store',
    '._IMG_0042.jpg',
    // An upload that isn't whole yet, and the name that waits for it.
    `.${UPLOAD}`,
    OWN_NAME_FILE,
    'Thumbs.db',
    'THUMBS.DB',
    'desktop.ini',
    'Desktop.ini',
  ])('never touches %s, and says nothing of it', async (name) => {
    const { folders, lines, save, scan } = await setUp();
    await save(name);

    await scan(1 + 60);

    expect(await contentsOf(folders)).toEqual({ inbox: [name], failed: {} });
    expect(lines).toEqual([]);
  });

  it('never touches a folder, whatever its name, or a photo inside it', async () => {
    const { folders, lines, scan } = await setUp();
    const folder = join(folders.inbox, 'folder.jpg');
    await mkdir(folder);
    await writeFile(join(folder, 'IMG_0042.jpg'), 'a photo');

    await scan(1 + 60);

    expect(await contentsOf(folders)).toEqual({
      inbox: ['folder.jpg'],
      failed: {},
    });
    expect(await readdir(folder)).toEqual(['IMG_0042.jpg']);
    expect(lines).toEqual([]);
  });

  it('takes the oldest first, whatever the names', async () => {
    const { save, scan, given } = await setUp();
    await save('b.jpg', { at: TWO_MINUTES_LATER });
    await save('a.jpg', { at: A_MINUTE_LATER });
    await save('c.jpg', { at: SAVED_AT });

    await scan(2);

    expect(given()).toEqual(['c.jpg', 'a.jpg', 'b.jpg']);
  });
});

describe('taking a file', () => {
  it('has the file in the failed folder, and no more in the inbox, while addPhoto runs', async () => {
    const during: unknown[] = [];
    const { folders, save, scan } = await setUp({
      addPhoto: async (file) => {
        during.push({ file, ...(await contentsOf(folders)) });
        return ADDED;
      },
    });
    await save('IMG_0042.jpg');

    await scan(2);

    expect(during).toEqual([
      {
        file: {
          path: join(folders.failed, 'IMG_0042.jpg'),
          name: 'IMG_0042.jpg',
        },
        inbox: [],
        failed: { 'IMG_0042.jpg': 'a photo' },
      },
    ]);
  });

  it.each([
    { what: 'whose photo the server has already', result: DUPLICATE },
    { what: 'that put its photo back', result: RETURNED },
  ])('deletes a file $what', async ({ result }) => {
    const { folders, save, scan } = await setUp({ addPhoto: answer(result) });
    await save('IMG_0042.jpg');

    await scan(2);

    expect(await contentsOf(folders)).toEqual({ inbox: [], failed: {} });
  });

  it('keeps a refused file in the failed folder, with the reason beside it', async () => {
    const { folders, save, scan } = await setUp({ addPhoto: answer(REFUSED) });
    await save('IMG_0042.jpg');

    await scan(2);

    expect(await contentsOf(folders)).toEqual({
      inbox: [],
      failed: { 'IMG_0042.jpg': 'a photo', 'IMG_0042.jpg - why.txt': REFUSAL },
    });
  });

  it('keeps a file that addPhoto fails on, with the error beside it and in the log, and takes the next one', async () => {
    const { folders, lines, save, scan } = await setUp({
      addPhoto: ({ name }) =>
        name === 'IMG_0042.jpg'
          ? Promise.reject(new Error('the disk is full'))
          : Promise.resolve(ADDED),
    });
    await save('IMG_0042.jpg');
    await save('IMG_0043.jpg', { at: A_MINUTE_LATER });

    await scan(2);

    expect(await contentsOf(folders)).toEqual({
      inbox: [],
      failed: {
        'IMG_0042.jpg': 'a photo',
        'IMG_0042.jpg - why.txt':
          "HomeHub couldn't process it: the disk is full",
      },
    });
    expect(lines).toMatchObject([
      {
        level: 'error',
        msg: 'photo failed',
        file: 'IMG_0042.jpg',
        err: { message: 'the disk is full' },
      },
      { msg: 'photo added', file: 'IMG_0043.jpg' },
    ]);
  });

  it('numbers a name that the failed folder has in any letter case, and gives addPhoto the name from the inbox', async () => {
    const { folders, save, scan, given } = await setUp({
      addPhoto: answer(REFUSED),
    });

    await save('IMG_0042.JPG', { text: 'the first' });
    await scan(2);
    await save('img_0042.jpg', { text: 'the second' });
    await scan(2);
    await save('IMG_0042.JPG', { text: 'the third' });
    await scan(2);

    expect(await contentsOf(folders)).toEqual({
      inbox: [],
      failed: {
        'IMG_0042.JPG': 'the first',
        'IMG_0042.JPG - why.txt': REFUSAL,
        'img_0042 (2).jpg': 'the second',
        'img_0042 (2).jpg - why.txt': REFUSAL,
        'IMG_0042 (3).JPG': 'the third',
        'IMG_0042 (3).JPG - why.txt': REFUSAL,
      },
    });
    expect(given()).toEqual(['IMG_0042.JPG', 'img_0042.jpg', 'IMG_0042.JPG']);
  });

  it("goes on to the next file when one is gone by its turn, which isn't an error", async () => {
    const { folders, lines, save, scan, given } = await setUp({
      addPhoto: async () => {
        await rm(join(folders.inbox, 'IMG_0043.jpg'), { force: true });
        return ADDED;
      },
    });
    await save('IMG_0042.jpg');
    await save('IMG_0043.jpg', { at: A_MINUTE_LATER });
    await save('IMG_0044.jpg', { at: TWO_MINUTES_LATER });

    await scan(2);

    expect(given()).toEqual(['IMG_0042.jpg', 'IMG_0044.jpg']);
    expect(lines).toMatchObject([
      { msg: 'photo added', file: 'IMG_0042.jpg' },
      { msg: 'photo added', file: 'IMG_0044.jpg' },
    ]);
  });

  it("leaves a file that can't be moved in the inbox, with an error line, takes the next one, and tries again at the next scan", async () => {
    const { folders, lines, save, scan, given } = await setUp();
    await save('IMG_0042.jpg');
    await save('IMG_0043.jpg', { at: A_MINUTE_LATER });
    await scan();
    failOnce(rename, 'EBUSY');

    await scan();
    const held = await contentsOf(folders);
    await scan();

    expect(held).toEqual({ inbox: ['IMG_0042.jpg'], failed: {} });
    expect(given()).toEqual(['IMG_0043.jpg', 'IMG_0042.jpg']);
    expect(lines).toMatchObject([
      {
        level: 'error',
        msg: 'photo left in the inbox',
        file: 'IMG_0042.jpg',
        err: { code: 'EBUSY' },
      },
      { msg: 'photo added', file: 'IMG_0043.jpg' },
      { msg: 'photo added', file: 'IMG_0042.jpg' },
    ]);
  });
});

describe('an upload', () => {
  it('is taken at the first scan, where a JPG that was saved before it waits for the second', async () => {
    const { save, upload, scan, given } = await setUp();
    await save('IMG_0041.JPG');
    await upload('IMG_0042.JPG', { at: A_MINUTE_LATER });

    await scan();
    const first = given();
    await scan();

    expect([first, given()]).toEqual([
      ['IMG_0042.JPG'],
      ['IMG_0042.JPG', 'IMG_0041.JPG'],
    ]);
  });

  // The last three would each be no JPG by its own name.
  it.each(['IMG_0042.JPG', 'IMG_0042.jfif', 'image', '../IMG_0042.png'])(
    'reaches addPhoto by its own name, %s, from the failed folder',
    async (ownName) => {
      const during: unknown[] = [];
      const { folders, upload, scan } = await setUp({
        addPhoto: async (file) => {
          during.push({ file, ...(await contentsOf(folders)) });
          return ADDED;
        },
      });
      await upload(ownName);

      await scan();

      expect(during).toEqual([
        {
          file: { path: join(folders.failed, UPLOAD), name: ownName },
          inbox: [OWN_NAME_FILE],
          failed: { [UPLOAD]: 'a photo' },
        },
      ]);
    },
  );

  it.each([
    { what: "it's a photo", result: ADDED },
    { what: 'the server has its photo already', result: DUPLICATE },
    { what: 'it has put its photo back', result: RETURNED },
  ])('leaves nothing behind once $what', async ({ result }) => {
    const { folders, upload, scan } = await setUp({ addPhoto: answer(result) });
    await upload('IMG_0042.JPG');

    await scan();

    expect(await contentsOf(folders)).toEqual({ inbox: [], failed: {} });
  });

  it.each([
    { what: 'is refused', addPhoto: answer(REFUSED), reason: REFUSAL },
    {
      what: 'fails',
      addPhoto: () => Promise.reject(new Error('the disk is full')),
      reason: "HomeHub couldn't process it: the disk is full",
    },
  ])(
    'has its own name in the reason when it $what, and keeps the file with that name in the inbox',
    async ({ addPhoto, reason }) => {
      const { folders, upload, scan } = await setUp({ addPhoto });
      await upload('IMG_0042.JPG');

      await scan();

      expect(await contentsOf(folders)).toEqual({
        inbox: [OWN_NAME_FILE],
        failed: {
          [UPLOAD]: 'a photo',
          [`${UPLOAD} - why.txt`]: `It was uploaded as IMG_0042.JPG. ${reason}`,
        },
      });
    },
  );

  it('has its own name again when someone moves it back into the inbox', async () => {
    const { folders, upload, scan, given } = await setUp({
      addPhoto: answer(REFUSED),
    });
    await upload('IMG_0042.JPG');
    await scan();
    await rename(join(folders.failed, UPLOAD), join(folders.inbox, UPLOAD));

    await scan();

    expect(given()).toEqual(['IMG_0042.JPG', 'IMG_0042.JPG']);
  });

  it('goes by its name in the inbox when the file with its own name is gone', async () => {
    const { folders, save, scan, given } = await setUp({
      addPhoto: answer(REFUSED),
    });
    await save(UPLOAD);

    await scan();

    expect({ given: given(), ...(await contentsOf(folders)) }).toEqual({
      given: [UPLOAD],
      inbox: [],
      failed: { [UPLOAD]: 'a photo', [`${UPLOAD} - why.txt`]: REFUSAL },
    });
  });

  it("stays in the inbox, with an error line, when its own name can't be read, while the next file is taken, and goes at the next scan", async () => {
    const { folders, lines, upload, scan, given } = await setUp();
    await upload('IMG_0042.JPG');
    await upload('IMG_0043.JPG', {
      name: `upload-${testId(2)}.jpg`,
      at: A_MINUTE_LATER,
    });
    failOnce(readFile, 'EBUSY');

    await scan();
    const held = await contentsOf(folders);
    await scan();

    expect(held).toEqual({ inbox: [OWN_NAME_FILE, UPLOAD], failed: {} });
    expect(given()).toEqual(['IMG_0043.JPG', 'IMG_0042.JPG']);
    expect(lines).toMatchObject([
      {
        level: 'error',
        msg: 'photo left in the inbox',
        file: UPLOAD,
        err: { code: 'EBUSY' },
      },
      { msg: 'photo added', file: 'IMG_0043.JPG' },
      { msg: 'photo added', file: 'IMG_0042.JPG' },
    ]);
  });

  it.each([
    { msg: 'photo added', addPhoto: answer(ADDED) },
    { msg: 'photo already added', addPhoto: answer(DUPLICATE) },
    { msg: 'photo put back', addPhoto: answer(RETURNED) },
    { msg: 'photo refused', addPhoto: answer(REFUSED) },
    {
      msg: 'photo failed',
      addPhoto: () => Promise.reject(new Error('the disk is full')),
    },
  ])('is in the log by its own name: $msg', async ({ msg, addPhoto }) => {
    const { lines, upload, scan } = await setUp({ addPhoto });
    await upload('IMG_0042.JPG');

    await scan();

    expect(lines).toMatchObject([{ msg, file: 'IMG_0042.JPG' }]);
  });

  it("is in the log by its own name too while it can't be moved", async () => {
    const { lines, upload, scan } = await setUp();
    await upload('IMG_0042.JPG');
    failOnce(rename, 'EBUSY');

    await scan();

    expect(lines).toMatchObject([
      { msg: 'photo left in the inbox', file: 'IMG_0042.JPG' },
    ]);
  });
});

describe('a whole scan', () => {
  it("makes the photo folders that aren't there", async () => {
    const photosDir = join(makeTempDir(), 'photos');
    const inbox = createInboxOver(photoFolders(photosDir));

    await inbox.scan(neverAborts());

    const made = await readdir(photosDir);
    expect(made.toSorted()).toEqual(['failed', 'inbox', 'originals', 'web']);
  });

  it("fails where the folders can't be made, and has no last scan then", async () => {
    const photosDir = join(makeTempDir(), 'photos');
    await mkdir(photosDir);
    await writeFile(join(photosDir, 'inbox'), 'a file in its place');
    const inbox = createInboxOver(photoFolders(photosDir));

    const scanning = inbox.scan(neverAborts());

    await expect(scanning).rejects.toMatchObject({ code: 'EEXIST' });
    expect(inbox.lastScan()).toBeUndefined();
  });

  it('goes through, and says nothing, when a file is gone between the listing and the look at it', async () => {
    const { inbox, lines, save, scan } = await setUp();
    await save('IMG_0042.jpg');
    failOnce(stat, 'ENOENT');

    await scan();

    expect(inbox.lastScan()).toBeDefined();
    expect(lines).toEqual([]);
  });

  it("goes through, with an error line, when a file can't be looked at, and takes it later", async () => {
    const { inbox, lines, save, scan, given } = await setUp();
    await save('IMG_0042.jpg');
    failOnce(stat, 'EPERM');

    await scan();
    const lastScan = inbox.lastScan();
    const said = [...lines];
    await scan(2);

    expect(lastScan).toBeDefined();
    expect(said).toMatchObject([
      {
        level: 'error',
        msg: 'photo left in the inbox',
        file: 'IMG_0042.jpg',
        err: { code: 'EPERM' },
      },
    ]);
    expect(given()).toEqual(['IMG_0042.jpg']);
  });

  it('finishes the photo under way once the signal aborts, leaves the next one in the inbox, and keeps the last scan as it was', async () => {
    const controller = new AbortController();
    const clock = createClock('2026-12-24T15:02:07.250Z');
    const { folders, inbox, save, given } = await setUp({
      clock: clock.read,
      addPhoto: () => {
        controller.abort();
        return Promise.resolve(ADDED);
      },
    });
    await save('IMG_0042.jpg');
    await save('IMG_0043.jpg', { at: A_MINUTE_LATER });
    await inbox.scan(controller.signal);
    clock.moveOn({ minutes: 1 });

    await inbox.scan(controller.signal);

    expect(given()).toEqual(['IMG_0042.jpg']);
    expect(await contentsOf(folders)).toEqual({
      inbox: ['IMG_0043.jpg'],
      failed: {},
    });
    expect(inbox.lastScan()).toEqual({
      finishedAt: '2026-12-24T15:02:07.250Z',
      failedFiles: 0,
    });
  });
});

describe('telling onChanged', () => {
  // The third scan finds nothing new.
  it.each([
    { what: 'two new photos', first: ADDED, second: ADDED },
    { what: 'two put back', first: RETURNED, second: RETURNED },
    { what: 'a new one, then one it has', first: ADDED, second: DUPLICATE },
    { what: 'a refused one, then a new one', first: REFUSED, second: ADDED },
  ])(
    'tells once, after the last of two files: $what',
    async ({ first, second }) => {
      const { save, scan, told } = await setUp({
        addPhoto: ({ name }) =>
          Promise.resolve(name === 'IMG_0042.jpg' ? first : second),
      });
      await save('IMG_0042.jpg');
      await save('IMG_0043.jpg', { at: A_MINUTE_LATER });

      await scan(3);

      expect(told).toEqual([2]);
    },
  );

  it.each([
    { what: 'a photo that it has already', addPhoto: answer(DUPLICATE) },
    { what: 'a refused file', addPhoto: answer(REFUSED) },
    {
      what: 'a file that addPhoto fails on',
      addPhoto: () => Promise.reject(new Error('the disk is full')),
    },
  ])('tells nobody of $what', async ({ addPhoto }) => {
    const { save, scan, told, given } = await setUp({ addPhoto });
    await save('IMG_0042.jpg');

    await scan(3);

    expect({ given: given(), told }).toEqual({
      given: ['IMG_0042.jpg'],
      told: [],
    });
  });

  // The photo is in the rotation by then, whatever becomes of its file.
  it("tells of a new photo also when the scan fails, because its file can't be deleted", async () => {
    const { save, scan, told } = await setUp();
    await save('IMG_0042.jpg');
    await scan();
    failOnce(rm, 'EBUSY');

    const scanning = scan();

    await expect(scanning).rejects.toMatchObject({ code: 'EBUSY' });
    expect(told).toEqual([1]);
  });
});

describe('lastScan', () => {
  // Temporal's own spelling drops the last digit of each of these times.
  it('answers nothing before the first scan, and then when each one ended, with three fraction digits', async () => {
    const clock = createClock('2026-12-24T15:02:07.250Z');
    const { inbox, save, scan } = await setUp({
      clock: clock.read,
      addPhoto: () => {
        clock.moveOn({ milliseconds: 630 });
        return Promise.resolve(ADDED);
      },
    });
    await save('IMG_0042.jpg');
    const before = inbox.lastScan();
    await scan();
    const first = inbox.lastScan();
    clock.moveOn({ minutes: 1 });

    await scan();

    expect([before, first, inbox.lastScan()]).toEqual([
      undefined,
      { finishedAt: '2026-12-24T15:02:07.250Z', failedFiles: 0 },
      { finishedAt: '2026-12-24T15:03:07.880Z', failedFiles: 0 },
    ]);
  });

  it("counts the files that couldn't be used, without their reasons, until a person deletes one", async () => {
    const { folders, inbox, save, scan } = await setUp({
      addPhoto: answer(REFUSED),
    });
    await save('IMG_0042.jpg');
    await save('IMG_0043.jpg');
    await scan(2);
    const both = inbox.lastScan()?.failedFiles;
    await rm(join(folders.failed, 'IMG_0042.jpg'));

    await scan();

    expect([both, inbox.lastScan()?.failedFiles]).toEqual([2, 1]);
  });

  it('counts no folder in the failed folder, and no file that Windows puts there', async () => {
    const { folders, inbox, scan } = await setUp();
    await mkdir(join(folders.failed, 'Looked at'));
    await writeFile(join(folders.failed, 'Thumbs.db'), '');

    await scan();

    expect(inbox.lastScan()?.failedFiles).toBe(0);
  });
});

describe('the log', () => {
  it.each([
    {
      what: 'a photo',
      addPhoto: answer(ADDED),
      line: {
        level: 'info',
        file: 'IMG_0042 (1).JPG',
        photoId: 'photo-2',
        takenLocal: '2026-11-22T16:17:14',
        camera: 'Made-up Camera',
        keywords: 3,
        replaced: ['photo-1'],
        durationMs: ANY_NUMBER,
        msg: 'photo added',
      },
    },
    {
      what: 'a duplicate',
      addPhoto: answer(DUPLICATE),
      line: {
        level: 'info',
        file: 'IMG_0042 (1).JPG',
        photoId: 'photo-1',
        msg: 'photo already added',
      },
    },
    {
      what: 'a photo that comes back',
      addPhoto: answer(RETURNED),
      line: {
        level: 'info',
        file: 'IMG_0042 (1).JPG',
        photoId: 'photo-1',
        replaced: ['photo-3'],
        msg: 'photo put back',
      },
    },
    {
      what: 'a refused file',
      addPhoto: answer(REFUSED),
      line: {
        level: 'warn',
        file: 'IMG_0042 (1).JPG',
        reason: REFUSAL,
        msg: 'photo refused',
      },
    },
    {
      what: 'a file that addPhoto fails on',
      addPhoto: () => Promise.reject(new Error('the disk is full')),
      line: {
        level: 'error',
        file: 'IMG_0042 (1).JPG',
        err: expect.objectContaining({
          message: 'the disk is full',
        }) as unknown,
        msg: 'photo failed',
      },
    },
  ])(
    'has one line for $what, by its name in the inbox',
    async ({ addPhoto, line }) => {
      const { folders, lines, save, scan } = await setUp({ addPhoto });
      // So the file has a number, and another name, in the failed folder.
      await writeFile(join(folders.failed, 'IMG_0042 (1).JPG'), 'another one');
      await save('IMG_0042 (1).JPG');

      await scan(3);

      expect(lines).toEqual([line]);
    },
  );

  it('has none for an unfinished download over five scans', async () => {
    const { lines, save, scan } = await setUp();
    await save('IMG_0042.jpg.crdownload');

    await scan(5);

    expect(lines).toEqual([]);
  });
});

describe('with the real addPhoto', { timeout: EXIFTOOL_TIMEOUT_MS }, () => {
  it('makes a photo of a JPG in the inbox, and keeps one cut in half in the failed folder, with the reason', async () => {
    const db = await openMigratedDatabase();
    const photosDir = join(makeTempDir(), 'photos');
    const folders = photoFolders(photosDir);
    await makeFolders(folders);
    const addPhoto = createAddPhoto({
      db,
      repo: createPhotosRepo(db),
      folders,
      readMetadata: (path) => readPhotoMetadata(exiftool, path),
      clock: () => SCANNED_AT,
      newId: () => 'photo-1',
    });
    const inbox = createInboxOver(folders, addPhoto);
    const whole = await makePhotoFile(exiftool, {
      'EXIF:DateTimeOriginal': '2026:11:22 16:17:14',
    });
    const large = await makeJpeg({ width: 3000, height: 2000 });
    const half = large.subarray(0, large.length / 2);
    await writeFile(join(folders.inbox, 'IMG_0042.JPG'), await readFile(whole));
    await writeFile(join(folders.inbox, 'IMG_0043.JPG'), half);

    await inbox.scan(neverAborts());
    await inbox.scan(neverAborts());

    const rows = db
      .prepare('SELECT id, file_name, taken_local FROM photos')
      .all();
    expect(rows).toEqual([
      {
        id: 'photo-1',
        file_name: 'IMG_0042.JPG',
        taken_local: '2026-11-22T16:17:14',
      },
    ]);
    const paths = await readdir(photosDir, { recursive: true });
    expect(paths.map((path) => path.replaceAll('\\', '/')).toSorted()).toEqual([
      'failed',
      'failed/IMG_0043.JPG',
      'failed/IMG_0043.JPG - why.txt',
      'inbox',
      'originals',
      'originals/photo-1.jpg',
      'web',
      'web/photo-1',
      'web/photo-1/thumb.webp',
      'web/photo-1/wall.webp',
    ]);
    const why = join(folders.failed, 'IMG_0043.JPG - why.txt');
    expect(await readFile(why, 'utf8')).toBe(
      "It can't be read as a photo: VipsJpeg: premature end of JPEG image.",
    );
  });
});
