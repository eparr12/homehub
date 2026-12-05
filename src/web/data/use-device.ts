import { useLiveQuery } from 'dexie-react-hooks';
import { useAppData } from './app-data.ts';
import { readMeta } from './grocery-db.ts';

/** Who uses the device and what it's called, each undefined until it's known. */
export interface Device {
  /** As the server names its user, which the first sync learns. */
  readonly shortName: string | undefined;
  /** Such as alex-phone, which its user gives once, before the first change. */
  readonly deviceName: string | undefined;
}

/** Who uses the device and what it's called, or undefined until they're first read. */
export function useDevice(): Device | undefined {
  const { db } = useAppData();
  return useLiveQuery(
    async () => ({
      shortName: await readMeta(db, 'shortName'),
      deviceName: await readMeta(db, 'deviceName'),
    }),
    [db],
  );
}
