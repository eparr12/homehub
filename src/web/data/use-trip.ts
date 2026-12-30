import { useLiveQuery } from 'dexie-react-hooks';
import { useAppData } from './app-data.ts';
import { readMeta, type Trip } from './grocery-db.ts';

/**
 * The trip that this device started, or null when it's on none, and undefined
 * until the database has been read. It's kept until Done shopping or the next
 * start, so one that's over by the clock, or whose store is gone, is still
 * here: findTripStore, in features/grocery/trip-view.ts, tells.
 */
export function useTrip(): Trip | null | undefined {
  const { db } = useAppData();
  return useLiveQuery(async () => (await readMeta(db, 'trip')) ?? null, [db]);
}
