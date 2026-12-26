import {
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { dirname, join } from 'node:path';
import sharp from 'sharp';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { countIds, makeTempDir } from '../../test-support.ts';
import { makeJpeg } from './test-support.ts';
import {
  createReceiveUpload,
  forgetOwnName,
  isUpload,
  readOwnName,
} from './uploads.ts';

// Every call is real, but a test can make one fail, or look around just before
// one.
vi.mock(import('node:fs/promises'), { spy: true });

const real =
  await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises');

// The first upload's names. Literals, because an upload that waits in the
// inbox or in the failed folder outlives a deploy, and the next version of the
// server has to know it.
const UPLOAD = 'upload-019ad3c2-7b00-7d1e-8f2a-000000000001.jpg';
const UNFINISHED = '.upload-019ad3c2-7b00-7d1e-8f2a-000000000001.jpg';
const OWN_NAME = '.upload-019ad3c2-7b00-7d1e-8f2a-000000000001.jpg.txt';
const SECOND_UPLOAD = 'upload-019ad3c2-7b00-7d1e-8f2a-000000000002.jpg';
const SECOND_OWN_NAME = '.upload-019ad3c2-7b00-7d1e-8f2a-000000000002.jpg.txt';

/**
 * A receiveUpload whose inbox is two folders down in a folder of its own and
 * isn't there yet, so that a name that led out of the inbox would show.
 */
function setUp() {
  const root = makeTempDir();
  const inbox = join(root, 'photos', 'inbox');
  const receiveUpload = createReceiveUpload({
    folders: { inbox },
    newId: countIds(),
  });
  return { root, inbox, receiveUpload };
}

/** Every file under a folder, however deep, by its path there, with its bytes. */
async function filesUnder(root: string): Promise<Record<string, Buffer>> {
  const files: Record<string, Buffer> = {};
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    const shortPath = path.slice(root.length + 1).replaceAll('\\', '/');
    files[shortPath] = await readFile(path);
  }
  return files;
}

/** Puts a text file into a folder that may not be there yet. */
async function writeText(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text);
}

/** Has the file functions do their own work again once the test is done. */
function resetWhenDone(): void {
  onTestFinished(() => {
    vi.mocked(rename).mockReset();
    vi.mocked(rm).mockReset();
    vi.mocked(writeFile).mockReset();
  });
}

describe('receiveUpload', () => {
  it.each([
    { what: 'an inbox that is there', isThere: true },
    {
      what: "an inbox that it has to make first, because it isn't",
      isThere: false,
    },
  ])(
    'puts a photo into $what, byte for byte, with its own name in a file beside it',
    async ({ isThere }) => {
      const { root, inbox, receiveUpload } = setUp();
      if (isThere) await mkdir(inbox, { recursive: true });
      const bytes = await makeJpeg({ width: 600, height: 400 });

      const result = await receiveUpload({ bytes, name: 'IMG_0042.JPG' });

      expect(result).toEqual({ ok: true });
      expect(await filesUnder(root)).toEqual({
        [`photos/inbox/${UPLOAD}`]: bytes,
        [`photos/inbox/${OWN_NAME}`]: Buffer.from('IMG_0042.JPG'),
      });
    },
  );

  // No scan looks at a name that starts with a dot (inbox.test.ts).
  it('has the whole photo and its own name there, both under names that start with a dot, just before the rename', async () => {
    const { root, receiveUpload } = setUp();
    const bytes = await makeJpeg({ width: 600, height: 400 });
    const before: unknown[] = [];
    resetWhenDone();
    vi.mocked(rename).mockImplementationOnce(async (from, to) => {
      before.push(await filesUnder(root));
      await real.rename(from, to);
    });

    await receiveUpload({ bytes, name: 'IMG_0042.JPG' });

    expect(before).toEqual([
      {
        [`photos/inbox/${UNFINISHED}`]: bytes,
        [`photos/inbox/${OWN_NAME}`]: Buffer.from('IMG_0042.JPG'),
      },
    ]);
  });

  // Each would write somewhere else, or nowhere, as part of a path (SEC-5).
  it.each([
    { what: 'that leads two folders up', name: '../../IMG_0042.JPG' },
    { what: 'that does so with backslashes', name: '..\\..\\IMG_0042.JPG' },
    { what: 'that starts with a slash', name: '/IMG_0042.JPG' },
    { what: 'that starts with a dot', name: '.IMG_0042.JPG' },
    { what: 'that is a folder', name: '..' },
    { what: 'with quotes', name: `"The" lake's edge.JPG` },
    { what: 'with an accent and a line break', name: 'L’été\r\nau lac.JPG' },
    { what: "that is the upload's own in the inbox", name: UPLOAD },
    { what: 'with nothing in it', name: '' },
  ])(
    'keeps a name $what as text, and writes nothing anywhere else',
    async ({ name }) => {
      const { root, inbox, receiveUpload } = setUp();
      const bytes = await makeJpeg();

      await receiveUpload({ bytes, name });

      expect(await readOwnName(inbox, UPLOAD)).toBe(name);
      expect(await filesUnder(root)).toEqual({
        [`photos/inbox/${UPLOAD}`]: bytes,
        [`photos/inbox/${OWN_NAME}`]: Buffer.from(name),
      });
    },
  );

  it('keeps two photos with one name apart', async () => {
    const { root, receiveUpload } = setUp();
    const first = await makeJpeg({ width: 31 });
    const second = await makeJpeg({ width: 32 });

    await receiveUpload({ bytes: first, name: 'IMG_0042.JPG' });
    await receiveUpload({ bytes: second, name: 'IMG_0042.JPG' });

    expect(await filesUnder(root)).toEqual({
      [`photos/inbox/${UPLOAD}`]: first,
      [`photos/inbox/${OWN_NAME}`]: Buffer.from('IMG_0042.JPG'),
      [`photos/inbox/${SECOND_UPLOAD}`]: second,
      [`photos/inbox/${SECOND_OWN_NAME}`]: Buffer.from('IMG_0042.JPG'),
    });
  });

  it.each([
    {
      what: 'a PNG',
      makeBytes: async () =>
        sharp(await makeJpeg())
          .png()
          .toBuffer(),
    },
    { what: 'a zip', makeBytes: () => Buffer.from('PK\u0003\u0004') },
    {
      what: "the first two of a JPEG's three bytes",
      makeBytes: () => Buffer.from([0xff, 0xd8]),
    },
    {
      what: 'a JPEG that starts a byte late',
      makeBytes: async () => Buffer.concat([Buffer.alloc(1), await makeJpeg()]),
    },
    { what: 'an empty file', makeBytes: () => Buffer.alloc(0) },
  ])(
    'answers that $what is no JPG, whatever its name, and writes nothing',
    async ({ makeBytes }) => {
      const { root, receiveUpload } = setUp();

      const result = await receiveUpload({
        bytes: await makeBytes(),
        name: 'IMG_0042.JPG',
      });

      expect(result).toEqual({ ok: false, error: 'not-a-jpg' });
      expect(await readdir(root)).toEqual([]);
    },
  );

  it.each([
    { what: "the photo's own name", wholeWrites: 0 },
    { what: 'the photo', wholeWrites: 1 },
  ])(
    'throws the error of a full disk when only a part of $what fits, and leaves nothing',
    async ({ wholeWrites }) => {
      const { root, receiveUpload } = setUp();
      const failure = new Error('the disk is full');
      resetWhenDone();
      for (let writes = 0; writes < wholeWrites; writes += 1) {
        vi.mocked(writeFile).mockImplementationOnce(real.writeFile);
      }
      vi.mocked(writeFile).mockImplementationOnce(async (path) => {
        await real.writeFile(path, 'a part');
        throw failure;
      });

      const receiving = receiveUpload({
        bytes: await makeJpeg(),
        name: 'IMG_0042.JPG',
      });

      await expect(receiving).rejects.toBe(failure);
      expect(await filesUnder(root)).toEqual({});
    },
  );

  it("throws when the photo can't get its name, and leaves nothing", async () => {
    const { root, receiveUpload } = setUp();
    const failure = new Error('held by the test');
    resetWhenDone();
    vi.mocked(rename).mockRejectedValueOnce(failure);

    const receiving = receiveUpload({
      bytes: await makeJpeg(),
      name: 'IMG_0042.JPG',
    });

    await expect(receiving).rejects.toBe(failure);
    expect(await filesUnder(root)).toEqual({});
  });

  it.each([
    { what: "the photo's own name", held: OWN_NAME },
    { what: 'the photo', held: UNFINISHED },
  ])(
    "throws the first error with the second when $what can't be deleted either, and deletes the other file",
    async ({ held }) => {
      const { root, inbox, receiveUpload } = setUp();
      const failure = new Error('held by the test');
      const secondFailure = new Error('still held by the test');
      resetWhenDone();
      vi.mocked(rename).mockRejectedValueOnce(failure);
      vi.mocked(rm).mockImplementation(async (path, options) => {
        if (path === join(inbox, held)) throw secondFailure;
        await real.rm(path, options);
      });

      const receiving = receiveUpload({
        bytes: await makeJpeg(),
        name: 'IMG_0042.JPG',
      });

      await expect(receiving).rejects.toMatchObject({
        cause: failure,
        errors: [secondFailure],
      });
      expect(Object.keys(await filesUnder(root))).toEqual([
        `photos/inbox/${held}`,
      ]);
    },
  );
});

describe('isUpload', () => {
  it('knows the name that an upload gets in the inbox', () => {
    expect(isUpload(UPLOAD)).toBe(true);
  });

  // Any of these can be the name of a photo that a person saved.
  it.each([
    'IMG_0042.JPG',
    'upload.jpg',
    'upload-1.jpg',
    'upload-019ad3c2-7b00-7d1e-8f2a.jpg',
    'upload-019ad3c2-7b00-7d1e-8f2a-000000000001 (2).jpg',
    'upload-019ad3c2-7b00-7d1e-8f2a-000000000001.jpeg',
    'upload-019ad3c2-7b00-7d1e-8f2a-000000000001.jpg.crdownload',
    'Upload-019ad3c2-7b00-7d1e-8f2a-000000000001.jpg',
    'upload-019AD3C2-7B00-7D1E-8F2A-000000000001.jpg',
    'my upload-019ad3c2-7b00-7d1e-8f2a-000000000001.jpg',
    'upload-9b2f7c1e-3d4a-4e5f-8a6b-7c8d9e0f1a2b.jpg',
    UNFINISHED,
    OWN_NAME,
  ])('takes %s for no upload', (name) => {
    expect(isUpload(name)).toBe(false);
  });
});

describe('readOwnName', () => {
  it('reads no name for an upload whose text file is gone', async () => {
    const { inbox } = setUp();

    expect(await readOwnName(inbox, UPLOAD)).toBeUndefined();
  });

  it('reads no name for any other file, whatever is beside it', async () => {
    const { inbox } = setUp();
    await writeText(join(inbox, '.IMG_0042.JPG.txt'), 'not ours');

    expect(await readOwnName(inbox, 'IMG_0042.JPG')).toBeUndefined();
  });

  it("throws for a text file that's there and can't be read", async () => {
    const { inbox } = setUp();
    // A folder, which can't be read as a file on any system.
    await mkdir(join(inbox, OWN_NAME), { recursive: true });

    const reading = readOwnName(inbox, UPLOAD);

    await expect(reading).rejects.toMatchObject({ code: 'EISDIR' });
  });
});

describe('forgetOwnName', () => {
  it("deletes an upload's text file, and nothing else", async () => {
    const { root, inbox, receiveUpload } = setUp();
    const bytes = await makeJpeg();
    await receiveUpload({ bytes, name: 'IMG_0042.JPG' });

    await forgetOwnName(inbox, UPLOAD);

    expect(await filesUnder(root)).toEqual({
      [`photos/inbox/${UPLOAD}`]: bytes,
    });
  });

  it('does nothing for an upload whose text file is gone', async () => {
    const { inbox } = setUp();

    await expect(forgetOwnName(inbox, UPLOAD)).resolves.toBeUndefined();
  });

  it('leaves the files beside any other file alone', async () => {
    const { root, inbox } = setUp();
    await writeText(join(inbox, '.IMG_0042.JPG.txt'), 'not ours');

    await forgetOwnName(inbox, 'IMG_0042.JPG');

    expect(await filesUnder(root)).toEqual({
      'photos/inbox/.IMG_0042.JPG.txt': Buffer.from('not ours'),
    });
  });
});
