import { useLiveQuery } from 'dexie-react-hooks';
import { useAppData } from './app-data.ts';
import { readMeta } from './grocery-db.ts';
import type { WeatherAnswer } from './weather-answer.ts';

/**
 * The server's last answer about the weather, whole, as useWeatherRefresh
 * keeps it: null while none is kept, and undefined until the database has been
 * read.
 */
export function useWeatherAnswer(): WeatherAnswer | null | undefined {
  const { db } = useAppData();
  return useLiveQuery(
    async () => (await readMeta(db, 'weatherAnswer')) ?? null,
    [db],
  );
}
