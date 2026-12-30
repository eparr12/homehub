import { useLiveQuery } from 'dexie-react-hooks';
import { useAppData } from './app-data.ts';
import type { LocalStore } from './local-store.ts';
import { currentStores } from './replay.ts';

/**
 * The stores as this device has them, with its unsent additions and changes
 * applied, by name and without the removed ones, or undefined until they're
 * first read.
 */
export function useStores(): LocalStore[] | undefined {
  const { db } = useAppData();
  return useLiveQuery(async () => {
    const stores = await currentStores(db);
    return stores
      .filter(({ isDeleted }) => !isDeleted)
      .toSorted((a, b) => a.name.localeCompare(b.name));
  }, [db]);
}
