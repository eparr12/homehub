import { useLiveQuery } from 'dexie-react-hooks';
import { useAppData } from './app-data.ts';
import type { RejectedChange } from './grocery-db.ts';

/**
 * The changes the server refused and nobody has dismissed yet, in the order
 * they were made, or undefined until they're first read (SYNC-9).
 */
export function useRejectedChanges(): RejectedChange[] | undefined {
  const { db } = useAppData();
  return useLiveQuery(() => db.rejected.toArray(), [db]);
}
