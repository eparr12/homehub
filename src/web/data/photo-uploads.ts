import {
  isJpeg,
  JPEG_START_BYTES,
  MAX_PHOTO_FILE_BYTES,
  type PhotoReceived,
  photoReceivedSchema,
} from '../../shared/photos.ts';
import type { ApiClient } from './api-client.ts';
import { settle, type SyncAnswer } from './sync-api.ts';

/**
 * How long an upload has, from sending it to the last byte of its answer: long
 * enough for the largest photo on a slow line. Node's server gives a request no
 * longer than that either.
 */
const UPLOAD_TIMEOUT_MS = 5 * 60_000;

/** One request that sends a photo. */
export type PhotoUploadRequest = (
  file: File,
) => Promise<SyncAnswer<PhotoReceived>>;

/** Why a file isn't sent. */
type PhotoProblem = 'too-large' | 'not-a-jpg' | 'unreadable';

/** How an upload stands: the first two are on their way, and the rest have ended. */
export type PhotoUploadStatus =
  'waiting' | 'uploading' | 'uploaded' | PhotoProblem;

/** A file that someone has added on this page. */
export interface PhotoUpload {
  /** No other's on this page, which it never leaves, so it's no UUID (TS-9). */
  readonly number: number;
  readonly name: string;
  readonly status: PhotoUploadStatus;
}

/** How the page's uploads stand. */
export interface PhotoUploadsState {
  /** In the order in which they're sent. */
  readonly uploads: readonly PhotoUpload[];
  /** Whether one didn't go through, so that none is sent for now. */
  readonly hasStopped: boolean;
}

/**
 * The page's uploads. They're in its memory alone, because they're what this
 * page is doing and no data of ours (WEB-4). So they go on while another view
 * is open, and a reload ends them.
 */
export interface PhotoUploads {
  /** The same object until something changes. */
  readonly state: () => PhotoUploadsState;
  readonly subscribe: (onChange: () => void) => () => void;
  /**
   * Adds files behind those on their way, takes what has ended off the list,
   * and goes on if the uploads have stopped. With no file, it does nothing.
   */
  readonly add: (files: readonly File[]) => void;
  /** Goes on after a stop, from the file that didn't go through. */
  readonly tryAgain: () => void;
  /** Takes what has ended off the list. */
  readonly forgetEnded: () => void;
}

/**
 * Creates the request for POST /api/photos/upload over the client from main.tsx.
 * It settles as the sync's requests do, so one that fails is an answer too.
 */
export function createPhotoUploadRequest(
  client: ApiClient,
): PhotoUploadRequest {
  return (file) =>
    settle(
      (init) =>
        client.api.photos.upload.$post({ form: { photo: file } }, { init }),
      photoReceivedSchema,
      UPLOAD_TIMEOUT_MS,
    );
}

/** A file on its way, with its upload's number. */
interface QueuedFile {
  readonly number: number;
  readonly file: File;
}

/**
 * Creates the page's queue of uploads. It sends one file at a time, and the
 * first that doesn't go through stops them all, because the next would most
 * likely fail too, and may take minutes to. Nothing here rejects and nothing is
 * logged, because how each upload stands says it (OBS-3).
 */
export function createPhotoUploads(request: PhotoUploadRequest): PhotoUploads {
  const listeners = new Set<() => void>();
  // The files on their way, the next one first. Each leaves once it has ended,
  // so that a page that's open for long holds no photos.
  const queue: QueuedFile[] = [];
  let state: PhotoUploadsState = { uploads: [], hasStopped: false };
  let lastNumber = 0;
  let isRunning = false;

  function update(change: Partial<PhotoUploadsState>): void {
    state = { ...state, ...change };
    for (const listener of listeners) listener();
  }

  /** Sends one file after the other, until none is left or one doesn't go through. */
  async function run(): Promise<void> {
    if (isRunning) return;
    isRunning = true;
    let [next] = queue;
    while (next !== undefined && !state.hasStopped) {
      await send(next);
      [next] = queue;
    }
    isRunning = false;
  }

  /** Sends the queue's first file, unless something is wrong with it. */
  async function send({ number, file }: QueuedFile): Promise<void> {
    const setStatus = (status: PhotoUploadStatus) =>
      state.uploads.map((upload) =>
        upload.number === number ? { ...upload, status } : upload,
      );
    const problem = await findProblem(file);
    if (problem === undefined) {
      update({ uploads: setStatus('uploading') });
      const { kind } = await request(file);
      if (kind !== 'ok') {
        update({ uploads: setStatus('waiting'), hasStopped: true });
        return;
      }
    }
    queue.shift();
    update({ uploads: setStatus(problem ?? 'uploaded') });
  }

  return {
    state: () => state,
    subscribe(onChange) {
      listeners.add(onChange);
      return () => {
        listeners.delete(onChange);
      };
    },
    add(files) {
      if (files.length === 0) return;
      const added = files.toSorted(byAge).map((file) => {
        lastNumber += 1;
        return { number: lastNumber, file };
      });
      queue.push(...added);
      const waiting = added.map(({ number, file: { name } }) => ({
        number,
        name,
        status: 'waiting' as const,
      }));
      update({
        uploads: [...state.uploads.filter(isOnItsWay), ...waiting],
        hasStopped: false,
      });
      // Voided because it never rejects.
      void run();
    },
    tryAgain() {
      update({ hasStopped: false });
      // Voided because it never rejects.
      void run();
    },
    forgetEnded() {
      update({ uploads: state.uploads.filter(isOnItsWay) });
    },
  };
}

/** Whether an upload hasn't ended yet. */
export function isOnItsWay({ status }: PhotoUpload): boolean {
  return status === 'waiting' || status === 'uploading';
}

/** The oldest first, because of two saves of one photo the later one stays. */
function byAge(a: File, b: File): number {
  return a.lastModified - b.lastModified;
}

/** What's wrong with a file, by its size and its first bytes, or undefined when it can be sent. */
async function findProblem(file: File): Promise<PhotoProblem | undefined> {
  if (file.size > MAX_PHOTO_FILE_BYTES) return 'too-large';
  // A folder gives a size of 0 on Windows, and a part of nothing reads as empty
  // without a look at the disk. Only reading the whole of it fails.
  const start = file.size === 0 ? file : file.slice(0, JPEG_START_BYTES);
  try {
    const bytes = new Uint8Array(await start.arrayBuffer());
    return isJpeg(bytes) ? undefined : 'not-a-jpg';
  } catch {
    // A folder, or a file that has gone since it was added.
    return 'unreadable';
  }
}
