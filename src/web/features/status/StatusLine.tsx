import type { PhotoScan } from '../../../shared/health.ts';
import { BADGE } from '../../components/badge.ts';
import { OfflineBadge } from '../../components/OfflineBadge.tsx';
import {
  type ServerHealth,
  useServerHealth,
} from '../../data/use-server-health.ts';

// As GitHub shortens a commit, and as the image's sha- tag names it.
const SHORT_VERSION_LENGTH = 7;

/**
 * The wall's status line: whether the server and its database answer and, once
 * the server has answered, its version and how its photos stand (OBS-6), then
 * the offline badge. Whatever is wrong has the badge's look.
 */
export function StatusLine() {
  const health = useServerHealth();
  return (
    <div className="flex items-center gap-6 text-xl text-text-muted">
      <p role="status" className={hasFailed(health) ? BADGE : ''}>
        {describeHealth(health)}
      </p>
      {health.state === 'answered' && (
        <>
          <p>Version {health.report.version.slice(0, SHORT_VERSION_LENGTH)}</p>
          <PhotoTexts photoScan={health.report.photoScan} />
        </>
      )}
      <OfflineBadge />
    </div>
  );
}

/** When the server last looked for photos, and how many it couldn't use. */
function PhotoTexts({
  photoScan,
}: {
  readonly photoScan: PhotoScan | undefined;
}) {
  if (photoScan === undefined) return <p>Photos not checked yet</p>;
  const { finishedAt, failedFiles } = photoScan;
  return (
    <>
      <p>Photos checked {describeTime(finishedAt)}</p>
      {failedFiles > 0 && (
        <p className={BADGE}>{describeFailedFiles(failedFiles)}</p>
      )}
    </>
  );
}

/** Whether the server can't be reached, or its database check failed. */
function hasFailed(health: ServerHealth): boolean {
  switch (health.state) {
    case 'checking':
      return false;
    case 'answered':
      return health.report.database !== 'ok';
    case 'unreachable':
      return true;
  }
}

function describeHealth(health: ServerHealth): string {
  switch (health.state) {
    case 'checking':
      return 'Checking the server…';
    case 'answered':
      return health.report.database === 'ok'
        ? 'Server and database OK'
        : 'Server is up, but its database check failed';
    case 'unreachable':
      return "Can't reach the server";
  }
}

/** An instant's day and time in this device's time zone, as Wed 7:45 PM. */
function describeTime(instant: string): string {
  return new Date(instant).toLocaleTimeString('en-US', {
    weekday: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function describeFailedFiles(count: number): string {
  return count === 1
    ? "1 photo couldn't be used"
    : `${String(count)} photos couldn't be used`;
}
