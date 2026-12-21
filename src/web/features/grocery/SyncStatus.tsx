import { useIsOffline } from '../../data/connectivity.ts';
import { useNow } from '../../data/use-now.ts';
import { useSyncStatus } from '../../data/use-sync-status.ts';
import { describeSync } from './describe.ts';
import { useLayoutStyles } from './layout.ts';

// How often the line reads the clock again, so that its ages move on: they're
// counted in whole minutes.
const STATUS_REFRESH_MS = 60_000;

/**
 * Where the sync stands, in one quiet line: when it last went through,
 * offline or not, and how many changes wait to go out and since when. Empty
 * until the status is read. Not a live region, which would read the line out
 * again each time its age moved on.
 */
export function SyncLine() {
  const status = useSyncStatus();
  const isOffline = useIsOffline();
  const nowMs = useNow(STATUS_REFRESH_MS);
  const { quiet } = useLayoutStyles();
  return (
    <p className={`text-text-muted ${quiet}`}>
      {status === undefined ? '' : describeSync(status, isOffline, nowMs)}
    </p>
  );
}
