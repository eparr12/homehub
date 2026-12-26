import { useIsOffline } from '../data/connectivity.ts';
import { BADGE } from './badge.ts';

/**
 * "Offline" while the browser has no network or the last API request got no
 * answer, sized by its parent's font. The live region stays in the page, so a
 * screen reader announces the change.
 */
export function OfflineBadge() {
  const isOffline = useIsOffline();
  return (
    <div role="status">
      {isOffline && <span className={BADGE}>Offline</span>}
    </div>
  );
}
