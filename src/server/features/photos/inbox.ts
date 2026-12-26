import { readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join, parse } from 'node:path';
import type { Logger } from 'pino';
import type { PhotoScan } from '../../../shared/health.ts';
import { toWireInstant } from '../../wire-instant.ts';
import {
  type AddPhoto,
  type AddPhotoResult,
  type NewFile,
  NOT_A_JPG_REASON,
} from './add-photo.ts';
import { isMissing, makeFolders, type PhotoFolders } from './folders.ts';
import { forgetOwnName, isUpload, readOwnName } from './uploads.ts';

/** How long the server rests between two scans of the inbox. */
export const SCAN_INTERVAL_MS = 60_000;

/**
 * How many scans in a row have to find a file unchanged before it counts as no
 * JPG, or as a download that never ended: an hour of them.
 */
export const UNFINISHED_SCANS = 60;

// How many for a JPG with something in it. One that's still being written has
// another size or another time by the next scan.
const FINISHED_SCANS = 1;

const JPG_NAME = /\.jpe?g$/i;

// What Windows puts in a folder by itself, in lowercase.
const SYSTEM_FILES: ReadonlySet<string> = new Set(['desktop.ini', 'thumbs.db']);

// What a reason's file adds to the name of the file that it's about.
const REASON_SUFFIX = ' - why.txt';

const NOT_A_JPG: AddPhotoResult = {
  status: 'refused',
  reason: NOT_A_JPG_REASON,
};

/** What createPhotoInbox needs from its caller (TS-11). */
export interface PhotoInboxDependencies {
  /** Folders on one file system, because a file moves between them. */
  readonly folders: PhotoFolders;
  readonly addPhoto: AddPhoto;
  /** Told once at the end of a scan that put photos into the rotation. */
  readonly onChanged: () => void;
  readonly clock: () => Temporal.Instant;
  readonly log: Logger;
}

/** The folder where new photos land, and the scans that empty it. */
export interface PhotoInbox {
  /**
   * Looks into the inbox once, and makes a photo of each file there that has
   * stopped changing. Once the signal aborts, it ends after the photo under
   * way. It rejects when the folders can't be made, read or written.
   */
  readonly scan: (signal: AbortSignal) => Promise<void>;
  /** The last scan that went through, or undefined before the first. */
  readonly lastScan: () => PhotoScan | undefined;
}

// A file in the inbox, as a scan found it.
interface SeenFile {
  readonly name: string;
  readonly size: number;
  readonly mtimeMs: number;
  /** How many scans in a row, up to this one, found it as the one before did. */
  readonly unchangedScans: number;
}

// A file that a scan has taken out of the inbox. Its name is its photo's own,
// which for an upload isn't the one that it had there.
interface TakenFile extends NewFile {
  readonly inboxName: string;
}

/**
 * Creates the photo inbox. It finds new files by looking, scan after scan,
 * because the file system's own events can't be counted on where the folder is
 * (ADR-0011).
 */
export function createPhotoInbox(
  dependencies: PhotoInboxDependencies,
): PhotoInbox {
  const { folders, onChanged, clock } = dependencies;
  let seen: ReadonlyMap<string, SeenFile> = new Map();
  let lastScan: PhotoScan | undefined;
  return {
    scan: async (signal) => {
      // At each scan, not as the server starts: where they can't be made, the
      // scan fails and says so in the log, and the grocery list works.
      await makeFolders(folders);
      seen = await lookIntoInbox(seen, dependencies);
      const counter = countPhotos(dependencies.addPhoto);
      try {
        for (const { name } of listReady(seen)) {
          if (signal.aborted) return;
          await takeFile(name, { ...dependencies, addPhoto: counter.addPhoto });
        }
      } finally {
        // Once, because a device asks for the whole list each time. Also when
        // the scan fails, because its photos are in the rotation by then.
        if (counter.count() > 0) onChanged();
      }
      lastScan = {
        finishedAt: toWireInstant(clock()),
        failedFiles: await countFailedFiles(folders.failed),
      };
    },
    lastScan: () => lastScan,
  };
}

/** addPhoto, and how many photos it has put into the rotation. */
function countPhotos(addPhoto: AddPhoto): {
  readonly addPhoto: AddPhoto;
  readonly count: () => number;
} {
  let count = 0;
  return {
    addPhoto: async (file) => {
      const result = await addPhoto(file);
      if (result.status === 'added' || result.status === 'returned') count += 1;
      return result;
    },
    count: () => count,
  };
}

/** The files in the inbox now, each compared with what the scan before found. */
async function lookIntoInbox(
  before: ReadonlyMap<string, SeenFile>,
  { folders, log }: PhotoInboxDependencies,
): Promise<ReadonlyMap<string, SeenFile>> {
  const files = new Map<string, SeenFile>();
  for (const name of await listFiles(folders.inbox)) {
    try {
      const { size, mtimeMs } = await stat(join(folders.inbox, name));
      const last = before.get(name);
      const isUnchanged = last?.size === size && last.mtimeMs === mtimeMs;
      const unchangedScans = isUnchanged ? last.unchangedScans + 1 : 0;
      files.set(name, { name, size, mtimeMs, unchangedScans });
    } catch (error) {
      logLeftBehind(name, error, log);
    }
  }
  return files;
}

/**
 * The files that can be taken, the oldest first, so that of two saves of one
 * photo the later one stays.
 */
function listReady(files: ReadonlyMap<string, SeenFile>): readonly SeenFile[] {
  return Array.from(files.values())
    .filter(isReady)
    .toSorted((a, b) => a.mtimeMs - b.mtimeMs);
}

/**
 * Whether a file has stayed as it is for long enough. One that isn't a JPG
 * with something in it may still become one: a browser keeps an unfinished
 * download under another name, such as .crdownload or .part, and Firefox holds
 * the final name with an empty file meanwhile. An upload never has to wait,
 * because it gets its name only once it's whole.
 */
function isReady({ name, size, unchangedScans }: SeenFile): boolean {
  if (isUpload(name)) return true;
  const isFinished = JPG_NAME.test(name) && size > 0;
  return unchangedScans >= (isFinished ? FINISHED_SCANS : UNFINISHED_SCANS);
}

/**
 * Makes a photo of a file in the inbox. The file moves into the failed folder
 * before anything reads it, and is deleted from there once it's a photo. One
 * that brings the whole server down would otherwise do so again at every start,
 * because it would still be in the inbox.
 */
async function takeFile(
  inboxName: string,
  dependencies: PhotoInboxDependencies,
): Promise<void> {
  const file = await moveToFailed(inboxName, dependencies);
  if (file === undefined) return;
  const reason = await makePhoto(file, dependencies);
  if (reason === undefined) {
    await rm(file.path);
    await forgetOwnName(dependencies.folders.inbox, inboxName);
  } else {
    // An upload's own name stays in the inbox, for whoever moves the file back.
    await writeFile(`${file.path}${REASON_SUFFIX}`, explain(file, reason));
  }
}

/**
 * Moves a file from the inbox into the failed folder. One that can't be moved
 * stays for the next scan, with a line in the log, and is undefined here.
 */
async function moveToFailed(
  inboxName: string,
  { folders, log }: PhotoInboxDependencies,
): Promise<TakenFile | undefined> {
  const freeName = await findFreeName(inboxName, folders.failed);
  const path = join(folders.failed, freeName);
  let name = inboxName;
  try {
    // Before the move, so that an upload whose own name can't be read stays too.
    name = (await readOwnName(folders.inbox, inboxName)) ?? inboxName;
    await rename(join(folders.inbox, inboxName), path);
  } catch (error) {
    logLeftBehind(name, error, log);
    return undefined;
  }
  return { path, name, inboxName };
}

/**
 * The text of a reason's file, which begins with an upload's own name, because
 * its name in the folder says nothing to a person.
 */
function explain({ name, inboxName }: TakenFile, reason: string): string {
  return name === inboxName ? reason : `It was uploaded as ${name}. ${reason}`;
}

/**
 * The name that a file gets in a folder: its own, or with a number when the
 * folder has that name in any letter case, such as IMG_0042 (2).JPG. Windows
 * takes two names that differ in letter case alone for one, and a rename
 * replaces what it finds under the new name.
 */
async function findFreeName(name: string, folder: string): Promise<string> {
  const names = await readdir(folder);
  const taken = new Set(names.map((other) => other.toLowerCase()));
  const { name: stem, ext } = parse(name);
  let freeName = name;
  for (let number = 2; taken.has(freeName.toLowerCase()); number += 1) {
    freeName = `${stem} (${String(number)})${ext}`;
  }
  return freeName;
}

/**
 * Makes a photo of a file, and logs what came of it. Returns why the file
 * can't be used, or undefined when nobody needs it any more.
 */
async function makePhoto(
  { path, name, inboxName }: TakenFile,
  { addPhoto, log }: PhotoInboxDependencies,
): Promise<string | undefined> {
  // A duration needs a monotonic timer, and TS-8 is about the wall clock.
  const start = performance.now();
  try {
    // By the name in the inbox, because the own name of an upload's photo can
    // be anything, such as image or IMG_0042.jfif.
    const result = JPG_NAME.test(inboxName)
      ? await addPhoto({ path, name })
      : NOT_A_JPG;
    logResult(name, result, performance.now() - start, log);
    return result.status === 'refused' ? result.reason : undefined;
  } catch (error) {
    log.error({ err: error, file: name }, 'photo failed');
    const message = error instanceof Error ? error.message : String(error);
    return `HomeHub couldn't process it: ${message}`;
  }
}

/** Logs a file's end by its photo's own name, which is how a person knows it. */
function logResult(
  file: string,
  result: AddPhotoResult,
  durationMs: number,
  log: Logger,
): void {
  if (result.status === 'refused') {
    log.warn({ file, reason: result.reason }, 'photo refused');
    return;
  }
  if (result.status === 'duplicate') {
    log.info({ file, photoId: result.photoId }, 'photo already added');
    return;
  }
  if (result.status === 'returned') {
    const { photoId, replaced } = result;
    log.info({ file, photoId, replaced }, 'photo put back');
    return;
  }
  const { photo, replaced } = result;
  log.info(
    {
      file,
      photoId: photo.id,
      takenLocal: photo.takenLocal,
      camera: photo.camera,
      keywords: photo.keywords.length,
      replaced,
      durationMs,
    },
    'photo added',
  );
}

/**
 * Logs why a file is still in the inbox, where the next scan looks at it
 * again. One that's gone isn't: whoever saved it may delete it at any time.
 */
function logLeftBehind(file: string, error: unknown, log: Logger): void {
  if (isMissing(error)) return;
  log.error({ err: error, file }, 'photo left in the inbox');
}

/** How many files in the failed folder need a look: all but the reasons. */
async function countFailedFiles(folder: string): Promise<number> {
  const names = await listFiles(folder);
  return names.filter((name) => !name.endsWith(REASON_SUFFIX)).length;
}

/**
 * The names of the files right inside a folder, without those that Windows and
 * macOS put there.
 */
async function listFiles(folder: string): Promise<readonly string[]> {
  const entries = await readdir(folder, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map(({ name }) => name)
    .filter(
      (name) => !name.startsWith('.') && !SYSTEM_FILES.has(name.toLowerCase()),
    );
}
