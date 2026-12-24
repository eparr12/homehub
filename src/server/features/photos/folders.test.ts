import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { makeTempDir } from '../../test-support.ts';
import { makeFolders, photoFolders } from './folders.ts';

describe('makeFolders', () => {
  it("makes the four folders that photoFolders names, and the photos folder around them, which isn't there before", async () => {
    const dataDir = makeTempDir();
    const photosDir = join(dataDir, 'photos');

    const folders = photoFolders(photosDir);
    await makeFolders(folders);

    expect(folders).toEqual({
      inbox: join(photosDir, 'inbox'),
      originals: join(photosDir, 'originals'),
      failed: join(photosDir, 'failed'),
      web: join(photosDir, 'web'),
    });
    const made = await readdir(dataDir, { recursive: true });
    expect(made.toSorted()).toEqual([
      'photos',
      join('photos', 'failed'),
      join('photos', 'inbox'),
      join('photos', 'originals'),
      join('photos', 'web'),
    ]);
  });

  it('leaves a file in the inbox alone when it runs again', async () => {
    const folders = photoFolders(join(makeTempDir(), 'photos'));
    await makeFolders(folders);
    const file = join(folders.inbox, 'IMG_0042.jpg');
    await writeFile(file, 'a photo');

    await makeFolders(folders);

    expect(await readFile(file, 'utf8')).toBe('a photo');
  });
});
