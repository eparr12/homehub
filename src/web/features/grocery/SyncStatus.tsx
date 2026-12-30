import { useIsOffline } from '../../data/connectivity.ts';
import type { SyncStopReason } from '../../data/sync-manager.ts';
import { useNow } from '../../data/use-now.ts';
import type { SyncStatus as SyncStanding } from '../../data/use-sync-status.ts';
import { useTryAgain } from '../../data/use-try-again.ts';
import { BUTTON } from './controls.ts';
import { describeStop, describeSync } from './describe.ts';
import { useLayoutStyles } from './layout.ts';

// How often the line reads the clock again, so that its ages move on: they're
// counted in whole minutes.
const STATUS_REFRESH_MS = 60_000;

interface SyncStatusProps {
  /** Where the sync stands, or undefined until it's first read. */
  readonly status: SyncStanding | undefined;
}

/**
 * Where the sync stands: an alert that says why the sync has stopped, with
 * Try again, while it has, and under it the quiet line. The alert is in the
 * page from the start, empty while the sync runs, because a screen reader
 * reads out what fills a live region that's already there.
 */
export function SyncStatus({ status }: SyncStatusProps) {
  return (
    <div>
      <div role="alert">
        {status?.stopped !== undefined && <SyncStop stop={status.stopped} />}
      </div>
      <SyncLine status={status} />
    </div>
  );
}

interface SyncStopProps {
  readonly stop: SyncStopReason;
}

/**
 * Why the sync has stopped; the request's ID, when the server gave one, which
 * finds its line in the server's log; and Try again.
 */
function SyncStop({ stop }: SyncStopProps) {
  const tryAgain = useTryAgain();
  const styles = useLayoutStyles();
  return (
    <div className="mb-4 flex flex-col items-start gap-2">
      <p className="font-semibold">{describeStop(stop)}</p>
      {stop.kind === 'refused' && stop.requestId !== undefined && (
        <p className={`text-text-muted ${styles.quiet} wrap-break-word`}>
          Request {stop.requestId}
        </p>
      )}
      <button
        type="button"
        onClick={() => {
          tryAgain();
        }}
        className={`${BUTTON} ${styles.target}`}
      >
        Try again
      </button>
    </div>
  );
}

interface SyncLineProps {
  /** Where the sync stands, or undefined until it's first read. */
  readonly status: SyncStanding | undefined;
}

/**
 * When the sync last went through, offline or not, and how many changes wait
 * to go out and since when, from the status it's given, which the view and
 * the wall's tile each read. Empty until the status is read. Not a live
 * region, which would read the line out again each time its age moved on.
 */
export function SyncLine({ status }: SyncLineProps) {
  const isOffline = useIsOffline();
  const nowMs = useNow(STATUS_REFRESH_MS);
  const { quiet, syncLine } = useLayoutStyles();
  return (
    <p className={`text-text-muted ${quiet} ${syncLine}`}>
      {status === undefined ? '' : describeSync(status, isOffline, nowMs)}
    </p>
  );
}
