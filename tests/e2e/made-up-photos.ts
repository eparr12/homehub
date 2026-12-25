import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pino } from 'pino';
import sharp from 'sharp';
import { v7 } from 'uuid';
import { openDatabase } from '../../src/server/db/connection.ts';
import { migrate, MIGRATIONS_DIR } from '../../src/server/db/migrator.ts';
import { createAddPhoto } from '../../src/server/features/photos/add-photo.ts';
import {
  makeFolders,
  photoFolders,
} from '../../src/server/features/photos/folders.ts';
import type { PhotoMetadata } from '../../src/server/features/photos/metadata.ts';
import { createPhotosRepo } from '../../src/server/features/photos/repo.ts';

// The photos that a test's server starts with, which start-server.ts adds for
// a test that asks for them. They're made here, so that no picture goes into
// the repo (GIT-7).

// Where main.ts looks for each inside DATA_DIR.
const DATABASE_FILE = 'homehub.db';
const BACKUPS_FOLDER = 'backups';
const PHOTOS_FOLDER = 'photos';
// Larger than a thumbnail, whose box is 400 by 400, so that the two versions
// differ: 267 by 400 for the thumbnail, and the picture's own size for the wall.
const PICTURE_SIZE = { width: 600, height: 900 };
const PICTURE_COLOR = '#7a8b99';
// What a reader finds in a picture that says nothing of its shot. A stand-in
// answers it, because ExifTool's start takes longer than all the rest.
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
// Fixed, so that adding a picture reads no clock (TEST-7).
const ADDED_AT = Temporal.Instant.from('2026-12-20T15:30:00Z');

/**
 * Migrates the new data folder's database, adds that many made-up pictures with
 * the server's own addPhoto, and closes the database again, before the server
 * opens it (DATA-5).
 */
export async function addMadeUpPhotos(
  dataDir: string,
  count: number,
): Promise<void> {
  const clock = () => ADDED_AT;
  const db = openDatabase(join(dataDir, DATABASE_FILE));
  try {
    await migrate(db, {
      migrationsDir: MIGRATIONS_DIR,
      backupsDir: join(dataDir, BACKUPS_FOLDER),
      clock,
      log: pino({ enabled: false }),
    });
    const folders = photoFolders(join(dataDir, PHOTOS_FOLDER));
    await makeFolders(folders);
    const addPhoto = createAddPhoto({
      db,
      repo: createPhotosRepo(db),
      folders,
      readMetadata: () => Promise.resolve(NO_METADATA),
      clock,
      newId: v7,
    });
    for (let n = 1; n <= count; n += 1) {
      const name = `made-up-${String(n)}.jpg`;
      // Beside the photos folder, not in its inbox, which the server scans.
      const path = join(dataDir, name);
      await writeFile(path, await makePicture(name));
      const { status } = await addPhoto({ path, name });
      if (status !== 'added') throw new Error(`${name} was ${status}`);
    }
  } finally {
    db.close();
  }
}

/**
 * A picture of one color as a JPEG's bytes, with its name in its EXIF: the
 * server knows a copy by its bytes, so no two may be alike.
 */
function makePicture(name: string): Promise<Buffer> {
  return sharp({
    create: { ...PICTURE_SIZE, channels: 3, background: PICTURE_COLOR },
  })
    .withExif({ IFD0: { ImageDescription: name } })
    .jpeg()
    .toBuffer();
}
