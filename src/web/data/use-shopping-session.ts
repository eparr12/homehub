import { useLiveQuery } from 'dexie-react-hooks';
import { useAppData } from './app-data.ts';
import { currentStores } from './replay.ts';
import { readSession } from './shopping-session.ts';
import { useNow } from './use-now.ts';

/** The shopping session that's on, as a screen tells of it. */
export interface OpenSession {
  readonly id: string;
  /** Undefined for a store that this device doesn't have, such as one whose addition is still on its way. */
  readonly storeName: string | undefined;
}

// How often a screen asks whether the session has run out, which nothing else
// tells a device that can't reach the server.
const CHECK_MS = 60_000;

/**
 * The shopping session that's on, whoever's it is, or undefined while nobody is
 * shopping and until the database has been read. It's over as soon as this
 * device ends it, before the server has heard, and once its time has run out.
 */
export function useShoppingSession(): OpenSession | undefined {
  const { db } = useAppData();
  const nowMs = useNow(CHECK_MS);
  const session = useLiveQuery(async () => {
    const kept = await readSession(db);
    if (kept === undefined) return undefined;
    // The removed ones too: whoever is out is still at that store.
    const stores = await currentStores(db);
    const store = stores.find(({ id }) => id === kept.storeId);
    return { ...kept, storeName: store?.name };
  }, [db]);
  const isOn = session !== undefined && nowMs < Date.parse(session.expiresAt);
  return isOn ? { id: session.id, storeName: session.storeName } : undefined;
}
