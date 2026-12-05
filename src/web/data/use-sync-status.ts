import { useLiveQuery } from 'dexie-react-hooks';
import { useSyncExternalStore } from 'react';
import { useAppData } from './app-data.ts';
import { readMeta } from './grocery-db.ts';
import type { SyncStopReason } from './sync-manager.ts';

/** Where the sync stands, as the screens tell it. */
export interface SyncStatus {
  /** How many changes wait to go out. */
  readonly waiting: number;
  /** When the oldest of them was made, or undefined when none waits. */
  readonly waitingSince: string | undefined;
  /** When the last sync went through, or undefined before the first. */
  readonly lastSyncedAt: string | undefined;
  /** Why the sync has stopped until Try again, or undefined while it runs. */
  readonly stopped: SyncStopReason | undefined;
}

/** Where the sync stands, or undefined until the database is first read. */
export function useSyncStatus(): SyncStatus | undefined {
  const { db, sync } = useAppData();
  const stopped = useSyncExternalStore(sync.subscribe, sync.getStopped);
  const stored = useLiveQuery(async () => {
    // One read gives the count and the oldest, so they always agree.
    const entries = await db.outbox.toArray();
    return {
      waiting: entries.length,
      waitingSince: entries[0]?.intent.occurredAt,
      lastSyncedAt: await readMeta(db, 'lastSyncedAt'),
    };
  }, [db]);
  return stored === undefined ? undefined : { ...stored, stopped };
}
