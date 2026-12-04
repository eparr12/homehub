import { useLiveQuery } from 'dexie-react-hooks';
import { useAppData } from './app-data.ts';
import type { LocalItem } from './local-item.ts';

/**
 * The list as the screens show it, the server's rows with this device's
 * unsent changes on top, in ID order, or undefined until it's first read. How
 * it's sorted, grouped and shown is the screens' to decide.
 */
export function useGroceryItems(): LocalItem[] | undefined {
  const { db } = useAppData();
  return useLiveQuery(() => db.items.toArray(), [db]);
}
