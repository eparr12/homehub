import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type Database from 'better-sqlite3';
import type { PhotoFolders } from './folders.ts';
import type { PhotoMetadata } from './metadata.ts';
import type { Photo, PhotosRepo, ShownPhoto } from './repo.ts';
import { makeWebVersions, type WebVersions } from './web-versions.ts';

// Several times what our camera writes (SEC-5).
const MAX_FILE_MB = 50;
const MAX_FILE_BYTES = MAX_FILE_MB * 1024 * 1024;

// How every JPEG starts. sharp would read a PNG or an SVG under any name, and
// an SVG can name other files, so nothing else gets that far (SEC-5).
const JPEG_START = Buffer.from([0xff, 0xd8, 0xff]);

/** Why a file that's no JPEG is refused. */
export const NOT_A_JPG_REASON =
  "It isn't a JPG. In Lightroom, pick JPG (Full Size) under Download.";

// What a name can end in that says nothing of the photo: the number that a
// browser or Windows adds to a name that's taken, as in IMG_0042 (1).jpg and
// Firefox's IMG_0042(1).jpg, and the extension.
const NUMBER_AND_EXTENSION = /(?: ?\(\d+\))?(?:\.jpe?g)?$/;

/** What createAddPhoto needs from its caller (TS-11). */
export interface AddPhotoDependencies {
  readonly db: Database.Database;
  readonly repo: PhotosRepo;
  /** Folders that are there, as makeFolders leaves them. */
  readonly folders: PhotoFolders;
  /** Reads what the file at this path says of the shot. */
  readonly readMetadata: (path: string) => Promise<PhotoMetadata>;
  readonly clock: () => Temporal.Instant;
  /** Gives a UUIDv7 that no photo has (TS-9). */
  readonly newId: () => string;
}

/** A file to make a photo of. */
export interface NewFile {
  /** Where the file is now. */
  readonly path: string;
  /** The name it had in the inbox: text for a person, never a path (SEC-5). */
  readonly name: string;
}

/** A photo that's new in the rotation. */
export interface AddedPhoto {
  readonly status: 'added';
  readonly photo: Photo;
  /** The IDs of the earlier saves whose place it took. */
  readonly replaced: readonly string[];
}

/** What became of a file. */
export type AddPhotoResult =
  | AddedPhoto
  /** It's the file that this photo was made from, removed or not. */
  | { readonly status: 'duplicate'; readonly photoId: string }
  /**
   * It can't be used, for this reason: a sentence for whoever finds the file
   * in the failed folder.
   */
  | { readonly status: 'refused'; readonly reason: string };

/** Makes a photo of a file, or answers why it didn't. */
export type AddPhoto = (file: NewFile) => Promise<AddPhotoResult>;

// A file that can be used, before it's a photo.
interface CheckedFile {
  readonly bytes: Buffer;
  readonly sha256: string;
  readonly name: string;
  readonly versions: WebVersions;
}

/**
 * Creates addPhoto, the rules that make a photo of a file (ARCH-5). It leaves
 * the file where it is, and answers with the photo, or that it has it already,
 * or why the file can't be used (TS-7). It rejects only for what's wrong with
 * the server, such as a full disk, and then none of the photo's files stay.
 */
export function createAddPhoto(dependencies: AddPhotoDependencies): AddPhoto {
  const { repo } = dependencies;
  return async ({ path, name }) => {
    // Before it's read, so that a huge file never fills the memory (SEC-5).
    const { size } = await stat(path);
    if (size > MAX_FILE_BYTES) {
      return refuse(`It's larger than ${String(MAX_FILE_MB)} MB.`);
    }
    const bytes = await readFile(path);
    if (!bytes.subarray(0, JPEG_START.length).equals(JPEG_START)) {
      return refuse(NOT_A_JPG_REASON);
    }
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    // Removed or not: whoever removed it meant it.
    const photoId = repo.findIdBySha256(sha256);
    if (photoId !== undefined) return { status: 'duplicate', photoId };
    const versions = await makeWebVersions(bytes);
    if (!versions.ok) {
      return refuse(`It can't be read as a photo: ${versions.error}.`);
    }
    return storePhoto(
      { bytes, sha256, name, versions: versions.value },
      dependencies,
    );
  };
}

function refuse(reason: string): AddPhotoResult {
  return { status: 'refused', reason };
}

/**
 * Gives a photo its ID, its files and then its row. When one of them fails, it
 * deletes the files and throws the error on.
 */
async function storePhoto(
  { bytes, sha256, name, versions }: CheckedFile,
  { db, repo, folders, readMetadata, clock, newId }: AddPhotoDependencies,
): Promise<AddedPhoto> {
  const id = newId();
  const original = join(folders.originals, `${id}.jpg`);
  const webFolder = join(folders.web, id);
  // First, because it throws when the folder is there already: so no file
  // that's written over or deleted below can be another photo's.
  await mkdir(webFolder);
  try {
    await writeToDisk(original, bytes);
    // From the server's copy, so that ExifTool never gets a name from outside
    // (SEC-5).
    const metadata = await readMetadata(original);
    await writeToDisk(join(webFolder, 'wall.webp'), versions.wall);
    await writeToDisk(join(webFolder, 'thumb.webp'), versions.thumb);
    const { width, height } = versions;
    const createdAt = clock();
    const photo = { ...metadata, id, sha256, fileName: name, width, height };
    // Only now, so that no row ever names a file that isn't there.
    return db.transaction(() => addRow({ ...photo, createdAt }, repo))();
  } catch (error) {
    const failures = await deleteFiles(original, webFolder);
    if (failures.length === 0) throw error;
    throw new AggregateError(
      failures,
      "a photo couldn't be stored, and some of its files couldn't be deleted",
      { cause: error },
    );
  }
}

/**
 * Writes a file, and resolves only once it's on the disk, not just in the
 * system's cache. Without the flush, a power cut could leave the photo's row
 * with files that are empty or missing, and the same file again would only be
 * a duplicate.
 */
function writeToDisk(path: string, bytes: Buffer): Promise<void> {
  return writeFile(path, bytes, { flush: true });
}

/**
 * Adds a photo's row, in the place of its earlier saves that are still shown:
 * they leave the rotation, and it's a favorite if one of them was. Its caller
 * runs it in a transaction (DATA-7).
 */
function addRow(
  newPhoto: Omit<Photo, 'isFavorite'>,
  repo: PhotosRepo,
): AddedPhoto {
  const earlier = findEarlierSaves(newPhoto, repo);
  for (const { id } of earlier) repo.removePhoto(id);
  const isFavorite = earlier.some((save) => save.isFavorite);
  const photo = { ...newPhoto, isFavorite };
  repo.insertPhoto(photo);
  return { status: 'added', photo, replaced: earlier.map(({ id }) => id) };
}

/**
 * The photos in the rotation that are this one, saved before another edit:
 * taken at the same second, under the same name. The second alone would join
 * the shots of a burst, and the name alone two photos that the camera's
 * counter gave one number.
 */
function findEarlierSaves(
  { takenLocal, fileName }: Pick<Photo, 'takenLocal' | 'fileName'>,
  repo: PhotosRepo,
): readonly ShownPhoto[] {
  // With no date, there's no telling.
  if (takenLocal === null) return [];
  const name = nameToCompare(fileName);
  return repo
    .listShownTakenAt(takenLocal)
    .filter((photo) => nameToCompare(photo.fileName) === name);
}

function nameToCompare(fileName: string): string {
  return fileName.toLowerCase().replace(NUMBER_AND_EXTENSION, '');
}

/**
 * Deletes a photo's files, as far as they're there, and returns the errors of
 * those that it couldn't delete.
 */
async function deleteFiles(
  original: string,
  webFolder: string,
): Promise<readonly unknown[]> {
  const deletions = await Promise.allSettled([
    rm(original, { force: true }),
    rm(webFolder, { recursive: true, force: true }),
  ]);
  return deletions
    .filter((deletion) => deletion.status === 'rejected')
    .map(({ reason }): unknown => reason);
}
