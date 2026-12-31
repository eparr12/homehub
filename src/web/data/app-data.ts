import type { DexieOptions } from 'dexie';
import { createContext, useContext } from 'react';
import type { ApiClient } from './api-client.ts';
import {
  createGroceryActions,
  type GroceryActions,
} from './grocery-actions.ts';
import { createGroceryDb, type GroceryDb } from './grocery-db.ts';
import type { Now } from './now.ts';
import {
  createPhotoActions,
  createPhotoChangeRequest,
  type PhotoActions,
} from './photo-actions.ts';
import {
  createPhotoUploadRequest,
  createPhotoUploads,
  type PhotoUploads,
} from './photo-uploads.ts';
import { createTellOfTrip, type TellOfTrip } from './shopping-session.ts';
import { createSyncApi } from './sync-api.ts';
import { runSyncCycle } from './sync-cycle.ts';
import { createSyncEvents, type EventStream } from './sync-events.ts';
import {
  createSyncManager,
  type SyncManager,
  type SyncPage,
} from './sync-manager.ts';
import type { LoadWallPhoto } from './wall-photo-loader.ts';

/** Where the data layer writes a problem it handled: a fixed message, and the error (OBS-1). */
export type Log = (message: string, error: unknown) => void;

/** What the data layer needs from main.tsx (TS-11). */
export interface AppDataDependencies {
  /**
   * window: the sync runs while it's visible and tries at once on its online
   * event, and the event stream closes while it's hidden.
   */
  readonly page: SyncPage;
  /** navigator.storage, which a page that isn't a secure context lacks. */
  readonly storage: Pick<StorageManager, 'persist'> | undefined;
  /** The typed client, on the connectivity store's tracked fetch. */
  readonly apiClient: ApiClient;
  /** Opens the server's event stream: an EventSource at EVENTS_PATH. */
  readonly openEventStream: () => EventStream;
  readonly now: Now;
  /** Makes a lowercase UUIDv7, as uuid's v7() does (TS-9). */
  readonly newId: () => string;
  /**
   * Where a sync that threw is logged, once, and a photo's change that the
   * device's database refused (OBS-3).
   */
  readonly logError: Log;
  /** Where a refusal to keep the storage is logged, which changes nothing else. */
  readonly logWarning: Log;
  /** Loads a photo ahead of its turn on the wall, for the screens alone. */
  readonly loadWallPhoto: LoadWallPhoto;
  /**
   * Asks for the photo list, which main.tsx keeps up to date: called when the
   * server says that photos have changed, and when this device has changed one.
   */
  readonly onPhotosChanged: () => void;
  /** Tests alone pass these, for an IndexedDB of their own. */
  readonly dexieOptions?: DexieOptions;
}

/** The device's data layer, as main.tsx starts it once for the page. */
export interface AppData {
  readonly db: GroceryDb;
  readonly actions: GroceryActions;
  /** Tells the server of this device's trip, at once and by no sync, which the screens reach through useTellOfTrip. */
  readonly tellOfTrip: TellOfTrip;
  readonly photoActions: PhotoActions;
  /** This page's one queue, so that the uploads go on while another view is open. */
  readonly photoUploads: PhotoUploads;
  readonly sync: SyncManager;
  /** The clock startAppData was given, which the screens read through useNow and useClockStep (TS-8). */
  readonly now: Now;
  /** The loader startAppData was given, which the wall reaches through useWallPhotoLoader. */
  readonly loadWallPhoto: LoadWallPhoto;
}

const SYNC_FAILED = 'sync failed';
const KEEP_STORAGE_FAILED = 'persistent storage request failed';

/**
 * Starts the device's data layer: opens its database, makes the actions, each
 * of which asks for a sync once its change is queued, asks the browser to keep
 * the storage without waiting for its answer, and starts the sync, which runs
 * at once. The event stream follows the sync: each sync that goes through
 * opens one when none is open, and the stream asks for a sync as it opens and
 * whenever the list changes, and for the photo list whenever photos change. The
 * photos' actions and uploads wait for no sync and ask for none, and an upload
 * asks for no list either: the server says when the photo is in it.
 */
export function startAppData({
  page,
  storage,
  apiClient,
  openEventStream,
  now,
  newId,
  logError,
  logWarning,
  loadWallPhoto,
  onPhotosChanged,
  dexieOptions,
}: AppDataDependencies): AppData {
  const db = createGroceryDb(dexieOptions);
  const api = createSyncApi(apiClient);
  const events = createSyncEvents({
    openStream: openEventStream,
    page,
    now,
    onPullNow: () => {
      sync.syncSoon();
    },
    onPhotosChanged,
  });
  const sync = createSyncManager({
    cycle: async () => {
      const outcome = await runSyncCycle({ db, api, now });
      if (outcome.kind === 'synced') events.onSynced();
      return outcome;
    },
    page,
    logError: (error) => {
      logError(SYNC_FAILED, error);
    },
  });
  const actions = createGroceryActions({
    db,
    now,
    newId,
    onQueued: sync.syncSoon,
  });
  const photoActions = createPhotoActions({
    request: createPhotoChangeRequest(apiClient),
    db,
    onChanged: onPhotosChanged,
    logError,
  });
  const photoUploads = createPhotoUploads(createPhotoUploadRequest(apiClient));
  askToKeepStorage(storage, logWarning);
  events.start();
  sync.start();
  return {
    db,
    actions,
    tellOfTrip: createTellOfTrip({ db, api }),
    photoActions,
    photoUploads,
    sync,
    now,
    loadWallPhoto,
  };
}

/**
 * Asks the browser to keep the device's storage when space runs short, where
 * unsent changes wait. The answer isn't kept: a browser that says no, as one
 * may until the app is installed, still keeps the storage until space runs
 * short, and the next start asks again.
 */
function askToKeepStorage(
  storage: AppDataDependencies['storage'],
  logWarning: Log,
): void {
  // Voided because nothing waits for the answer, which changes nothing; a
  // refusal is logged here, once (OBS-3).
  void storage?.persist().catch((error: unknown) => {
    logWarning(KEEP_STORAGE_FAILED, error);
  });
}

/** Hands the data layer from main.tsx (or a test) to data/'s hooks (TS-11). */
export const AppDataContext = createContext<AppData | null>(null);

/** Returns the data layer from the nearest AppDataContext, for data/'s hooks. */
export function useAppData(): AppData {
  const appData = useContext(AppDataContext);
  if (appData === null) {
    throw new Error('useAppData needs an AppDataContext above it');
  }
  return appData;
}
