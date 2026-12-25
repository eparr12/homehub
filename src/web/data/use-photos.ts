import { useLiveQuery } from 'dexie-react-hooks';
import { useAppData } from './app-data.ts';
import { readMeta } from './grocery-db.ts';
import { type ListedPhoto, readPhotos } from './photo-list.ts';

/**
 * What the screens show of the photos in the server's last list, the newest
 * last: null while the device has never had a list, and undefined until the
 * database has been read.
 */
export function usePhotos(): readonly ListedPhoto[] | null | undefined {
  const { db } = useAppData();
  return useLiveQuery(async () => {
    const photos = await readMeta(db, 'photos');
    return photos === undefined ? null : readPhotos(photos);
  }, [db]);
}
