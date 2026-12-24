import { useLiveQuery } from 'dexie-react-hooks';
import { useAppData } from './app-data.ts';
import { readMeta } from './grocery-db.ts';
import type { ThemeAnswer } from './theme-answer.ts';

/**
 * The server's last answer about the theme, whole, as the device keeps it:
 * null while none is kept, and undefined until the database has been read.
 * readHolidays and readThemeQuotes, in theme-answer.ts, read what the screens
 * show of it.
 */
export function useThemeAnswer(): ThemeAnswer | null | undefined {
  const { db } = useAppData();
  return useLiveQuery(
    async () => (await readMeta(db, 'themeAnswer')) ?? null,
    [db],
  );
}
