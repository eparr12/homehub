import { useLiveQuery } from 'dexie-react-hooks';
import { useAppData } from './app-data.ts';

/**
 * The name on the item's row as the server last sent it, for a refused
 * change to name its item. It reads serverItems, which keeps a deleted item's
 * row, where the screens' rows don't. Undefined until it's first read, and
 * while the device has no such row, as for an item the server never took.
 */
export function useItemName(itemId: string): string | undefined {
  const { db } = useAppData();
  return useLiveQuery(
    async () => (await db.serverItems.get(itemId))?.name,
    [db, itemId],
  );
}
