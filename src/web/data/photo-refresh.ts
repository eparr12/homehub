import type { ApiClient } from './api-client.ts';
import type { Log } from './app-data.ts';
import { type GroceryDb, readMeta } from './grocery-db.ts';
import {
  type KeptPhoto,
  type PhotoPage,
  photoPageSchema,
} from './photo-list.ts';
import type { PhotoThumbnails } from './photo-thumbnails.ts';
import { createRefresher, type Refresher } from './refresher.ts';
import {
  settle,
  SYNC_REQUEST_TIMEOUT_MS,
  type SyncAnswer,
} from './sync-api.ts';
import type { SyncPage } from './sync-manager.ts';

/**
 * The wait after a whole list, for a change that no event told this device of,
 * and after an answer that asking again soon wouldn't change: a 4xx, or one
 * this version can't read.
 */
const PHOTOS_REFRESH_MS = 300_000;

/** The wait after a 5xx, no answer, a thumbnail that didn't come or an error. */
const PHOTOS_RETRY_MS = 60_000;

const REFRESH_FAILED = 'photo refresh failed';

/** One request for a page of the list: the one after that photo's ID, or the first. */
export type PhotosRequest = (after?: string) => Promise<SyncAnswer<PhotoPage>>;

/** What the refresher needs from main.tsx (TS-11). */
export interface PhotoRefresherDependencies {
  readonly request: PhotosRequest;
  /** Where the list is kept, under meta's photos. */
  readonly db: GroceryDb;
  readonly thumbnails: PhotoThumbnails;
  /** window: the refresher asks as it becomes visible, and never while it's hidden. */
  readonly page: Pick<SyncPage, 'document'>;
  /** Where whatever threw is logged, once (OBS-3). */
  readonly logError: Log;
}

/**
 * Creates the request for GET /api/photos over the client from main.tsx. It
 * settles as the sync's requests do, so a request that fails is an answer too,
 * and has their timeout.
 */
export function createPhotosRequest(client: ApiClient): PhotosRequest {
  return (after) =>
    settle(
      (init) => client.api.photos.$get({ query: { after } }, { init }),
      photoPageSchema,
      SYNC_REQUEST_TIMEOUT_MS,
    );
}

/**
 * Creates the refresher, which asks for the whole list as it starts, as the
 * page becomes visible, every PHOTOS_REFRESH_MS and on askNow(), which
 * main.tsx calls when photos have changed, and has the thumbnails looked at
 * after each. It runs beside the sync and never inside it, so that a photo that
 * fails holds up no grocery list. After anything but a whole list the old one
 * stays as it is, and also after one that was on its way at an askNow(). It
 * tells nobody of a refusal, because the sync already says why
 * (use-sync-status.ts).
 */
export function createPhotoRefresher({
  request,
  db,
  thumbnails,
  page,
  logError,
}: PhotoRefresherDependencies): Refresher {
  /** Asks once, keeps what came, and says how long to wait before the next time. */
  async function refresh(isAskedAgain: () => boolean): Promise<number> {
    try {
      const list = await requestList(request);
      switch (list.kind) {
        case 'ok': {
          const ids = list.body.map(({ id }) => id);
          const isReady =
            (await keepList(db, list.body, isAskedAgain)) &&
            (await thumbnails.keepReady(ids, isAskedAgain));
          // Once it's asked again no wait counts: the next refresh follows.
          return isReady ? PHOTOS_REFRESH_MS : PHOTOS_RETRY_MS;
        }
        case 'failed':
        case 'no-answer':
          return PHOTOS_RETRY_MS;
        case 'refused':
        case 'unreadable':
          return PHOTOS_REFRESH_MS;
      }
    } catch (error) {
      logError(REFRESH_FAILED, error);
      return PHOTOS_RETRY_MS;
    }
  }

  return createRefresher({ refresh, page });
}

/** Asks for page after page, and answers the whole list, or the first page that isn't ok. */
async function requestList(
  request: PhotosRequest,
): Promise<SyncAnswer<readonly KeptPhoto[]>> {
  const photos: KeptPhoto[] = [];
  let after: string | undefined;
  for (;;) {
    const answer = await request(after);
    if (answer.kind !== 'ok') return answer;
    photos.push(...answer.body.photos);
    if (answer.body.next === null) return { kind: 'ok', body: photos };
    after = answer.body.next;
  }
}

/**
 * Keeps the list, or answers false when it was asked for before an askNow(): it
 * can be from before a change that the device's list has by now, and would undo
 * that on the screen. It writes nothing when the device has this very list:
 * Dexie runs a live query again for every write to the row it read, also for
 * one of the same value. Both lists came as JSON through one schema, so the same
 * list is the same text.
 */
async function keepList(
  db: GroceryDb,
  photos: readonly KeptPhoto[],
  isAskedAgain: () => boolean,
): Promise<boolean> {
  // An action of this device writes its change first and calls askNow() after
  // that, and the server's event can be late or never come. So the read waits
  // here for a change that's being written, and by then isAskedAgain() knows of
  // it. One that comes later waits for this whole transaction, and is written
  // on top.
  return db.transaction('rw', db.meta, async () => {
    const kept = await readMeta(db, 'photos');
    if (isAskedAgain()) return false;
    if (JSON.stringify(kept) !== JSON.stringify(photos)) {
      await db.meta.put({ key: 'photos', value: photos });
    }
    return true;
  });
}
