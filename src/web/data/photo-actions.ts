import {
  type PhotoChange,
  type PhotoFlags,
  photoFlagsSchema,
} from '../../shared/photos.ts';
import type { ApiClient } from './api-client.ts';
import type { Log } from './app-data.ts';
import { type GroceryDb, readMeta } from './grocery-db.ts';
import {
  settle,
  SYNC_REQUEST_TIMEOUT_MS,
  type SyncAnswer,
} from './sync-api.ts';

const KEEP_FAILED = 'photo change not kept';

/** One request for a change to the photo with this ID. */
export type PhotoChangeRequest = (
  id: string,
  change: PhotoChange,
) => Promise<SyncAnswer<PhotoFlags>>;

/** What the photos' actions need from startAppData (TS-11). */
export interface PhotoActionsDependencies {
  readonly request: PhotoChangeRequest;
  /** Where the list is kept, under meta's photos. */
  readonly db: GroceryDb;
  /** Asks for the whole list, after each change that went through. */
  readonly onChanged: () => void;
  /** Where a list that can't be written is logged, once (OBS-3). */
  readonly logError: Log;
}

/**
 * What a screen can change of a photo, for every device. Each answers whether
 * the change went through, and none rejects.
 */
export interface PhotoActions {
  /** Gives a photo its heart, or takes it away. */
  readonly setFavorite: (id: string, isFavorite: boolean) => Promise<boolean>;
  /** Takes a photo out of the rotation. */
  readonly remove: (id: string) => Promise<boolean>;
  /** Puts a removed photo back into the rotation, with its heart if it had one. */
  readonly putBack: (id: string) => Promise<boolean>;
}

/**
 * Creates the request for PATCH /api/photos/:id over the client from main.tsx.
 * It settles as the sync's requests do, so a request that fails is an answer
 * too, and has their timeout.
 */
export function createPhotoChangeRequest(
  client: ApiClient,
): PhotoChangeRequest {
  return (id, change) =>
    settle(
      (init) =>
        client.api.photos[':id'].$patch(
          { param: { id }, json: change },
          { init },
        ),
      photoFlagsSchema,
      SYNC_REQUEST_TIMEOUT_MS,
    );
}

/**
 * Creates the photos' actions. Each asks the server first, and changes the
 * device's list only once the server has made the change. No outbox keeps one
 * that didn't go through: a removal that waited for a signal could undo what
 * someone has done since.
 */
export function createPhotoActions({
  request,
  db,
  onChanged,
  logError,
}: PhotoActionsDependencies): PhotoActions {
  async function changePhoto(
    id: string,
    change: PhotoChange,
  ): Promise<boolean> {
    const answer = await request(id, change);
    if (answer.kind !== 'ok') return false;
    try {
      await keepFlags(db, id, answer.body);
    } catch (error) {
      // It went through all the same: the server has it, and the whole list,
      // asked for below, brings it to this device.
      logError(KEEP_FAILED, error);
    }
    onChanged();
    return true;
  }

  return {
    setFavorite: (id, isFavorite) => changePhoto(id, { isFavorite }),
    remove: (id) => changePhoto(id, { isRemoved: true }),
    putBack: (id) => changePhoto(id, { isRemoved: false }),
  };
}

/**
 * Writes how a photo stands now into the device's list, so that its screens
 * needn't wait for the whole one. A photo that's back in the rotation isn't in
 * the list yet, and comes with the whole one.
 */
async function keepFlags(
  db: GroceryDb,
  id: string,
  { isFavorite, isRemoved }: PhotoFlags,
): Promise<void> {
  // The read and the write in one transaction, so that of two taps at once
  // neither undoes the other's.
  await db.transaction('rw', db.meta, async () => {
    const kept = await readMeta(db, 'photos');
    // None yet, and an empty one would say that there are no photos.
    if (kept === undefined) return;
    const photos = isRemoved
      ? kept.filter((photo) => photo.id !== id)
      : kept.map((photo) =>
          photo.id === id ? { ...photo, isFavorite } : photo,
        );
    await db.meta.put({ key: 'photos', value: photos });
  });
}
