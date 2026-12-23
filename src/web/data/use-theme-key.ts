import { useLiveQuery } from 'dexie-react-hooks';
import { useAppData } from './app-data.ts';
import { readMeta } from './grocery-db.ts';

const READ_FAILED = 'theme read failed';

/**
 * The kept answer's theme key: null when no theme shows or no answer is kept
 * yet, and undefined until the database has been read.
 *
 * A read that fails is logged here and leaves it undefined, where useLiveQuery
 * alone would throw as the component renders. AppUpdates, the root route's
 * component, uses this hook, and a throw there would take the whole app off
 * the screen, with every way to take a new version.
 */
export function useThemeKey(): string | null | undefined {
  const { db } = useAppData();
  return useLiveQuery(async () => {
    try {
      const answer = await readMeta(db, 'themeAnswer');
      return answer?.theme?.key ?? null;
    } catch (error) {
      console.error(READ_FAILED, error);
      return undefined;
    }
  }, [db]);
}
