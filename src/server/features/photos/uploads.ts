import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { idSchema } from '../../../shared/grocery/fields.ts';
import { isJpeg } from '../../../shared/photos.ts';
import { isMissing, type PhotoFolders } from './folders.ts';

const UPLOAD_NAME = /^upload-(.+)\.jpg$/;

/** What createReceiveUpload needs from its caller (TS-11). */
export interface ReceiveUploadDependencies {
  /** The inbox, which may not be there yet. */
  readonly folders: Pick<PhotoFolders, 'inbox'>;
  /** Gives a UUIDv7 that no upload has (TS-9). */
  readonly newId: () => string;
}

/** A photo that a device sends. */
export interface Upload {
  readonly bytes: Uint8Array;
  /** Its file's name on the device: text for a person, never a path (SEC-5). */
  readonly name: string;
}

export type ReceiveUploadResult =
  { readonly ok: true } | { readonly ok: false; readonly error: 'not-a-jpg' };

/** Puts a photo that a device sends into the inbox, or answers why it didn't. */
export type ReceiveUpload = (upload: Upload) => Promise<ReceiveUploadResult>;

/**
 * Creates receiveUpload, which puts a photo into the inbox for the next scan
 * to make a photo of, so that there's one way in (ADR-0011). The file gets a
 * name of the server's own, and the photo's own name goes into a text file
 * beside it, because another save of the photo is told by that name. It
 * rejects only for what's wrong with the server, such as a full disk, and then
 * neither file stays.
 */
export function createReceiveUpload({
  folders: { inbox },
  newId,
}: ReceiveUploadDependencies): ReceiveUpload {
  return async ({ bytes, name }) => {
    if (!isJpeg(bytes)) return { ok: false, error: 'not-a-jpg' };
    // The scan makes it too, but the first upload can come before the first
    // scan has.
    await mkdir(inbox, { recursive: true });
    const uploadName = `upload-${newId()}.jpg`;
    const ownNamePath = pathOfOwnName(inbox, uploadName);
    // A scan leaves a name that starts with a dot alone.
    const unfinished = join(inbox, `.${uploadName}`);
    try {
      // On the disk, not just in the system's cache, before the device hears
      // that it's received, because it won't send the photo again.
      await writeFile(ownNamePath, name, { flush: true });
      await writeFile(unfinished, bytes, { flush: true });
      // Last, because a scan takes the photo as soon as it has this name.
      await rename(unfinished, join(inbox, uploadName));
    } catch (error) {
      const failures = await deleteFiles([ownNamePath, unfinished]);
      if (failures.length === 0) throw error;
      throw new AggregateError(
        failures,
        "an upload couldn't be stored, and some of its files couldn't be deleted",
        { cause: error },
      );
    }
    return { ok: true };
  };
}

/**
 * Whether a file in the inbox is an upload: by the whole name that the server
 * gives one, because a person can save a photo under a name that starts so.
 */
export function isUpload(name: string): boolean {
  return idSchema.safeParse(UPLOAD_NAME.exec(name)?.[1]).success;
}

/**
 * The own name of an upload's photo, by the upload's name in the inbox. It's
 * undefined for any other file, and for an upload whose text file is gone. It
 * rejects when the text file is there and can't be read.
 */
export async function readOwnName(
  inbox: string,
  name: string,
): Promise<string | undefined> {
  if (!isUpload(name)) return undefined;
  try {
    return await readFile(pathOfOwnName(inbox, name), 'utf8');
  } catch (error) {
    if (isMissing(error)) return undefined;
    throw error;
  }
}

/**
 * Deletes the text file with the own name of an upload's photo, once nobody
 * needs it any more. It does nothing for any other file.
 */
export async function forgetOwnName(
  inbox: string,
  name: string,
): Promise<void> {
  if (isUpload(name)) await rm(pathOfOwnName(inbox, name), { force: true });
}

/** Where an upload's text file is, which starts with a dot for the scan. */
function pathOfOwnName(inbox: string, uploadName: string): string {
  return join(inbox, `.${uploadName}.txt`);
}

/**
 * Deletes files, as far as they're there, and returns the errors of those that
 * it couldn't delete.
 */
async function deleteFiles(
  paths: readonly string[],
): Promise<readonly unknown[]> {
  const deletions = await Promise.allSettled(
    paths.map((path) => rm(path, { force: true })),
  );
  return deletions
    .filter((deletion) => deletion.status === 'rejected')
    .map(({ reason }): unknown => reason);
}
