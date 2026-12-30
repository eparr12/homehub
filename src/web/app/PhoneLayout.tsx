import { Link, NavLink, Outlet, useMatch } from 'react-router';
import { FOCUS_RING } from '../components/focus-ring.ts';
import { OfflineBadge } from '../components/OfflineBadge.tsx';
import { useAppUpdate } from './AppUpdates.tsx';
import { OPEN_PHOTO_PATH, PHOTOS_PATH, WALL_PATH } from './paths.ts';
import { UpdatePrompt } from './UpdatePrompt.tsx';

const VIEWS = [
  { path: '/', label: 'Groceries' },
  { path: PHOTOS_PATH, label: 'Photos' },
  { path: '/holidays', label: 'Holidays' },
] as const;

const LINK_FOCUS_RING = `${FOCUS_RING} focus-visible:-outline-offset-4`;

/**
 * The phone layout: the current view above a bottom navigation, from 360 px
 * wide, with 48 px touch targets (WEB-7, WEB-10). NavLink marks the current
 * view with aria-current, and a new version's prompt sits below the header.
 * The prompt moves the view down as it comes in, so main then has
 * animate-settle, which plays once: no tap for half a second. An open photo
 * covers the whole screen, so while the address is one's, only the view is in
 * reach.
 */
export function PhoneLayout() {
  const isPhotoOpen = useMatch(OPEN_PHOTO_PATH) !== null;
  const { isReady } = useAppUpdate();
  return (
    <div className="flex min-h-dvh flex-col">
      <header
        inert={isPhotoOpen}
        className="flex items-center justify-between gap-2 px-4"
      >
        <p className="font-semibold">HomeHub</p>
        <div className="flex items-center gap-2 text-sm">
          <OfflineBadge />
          {/* An installed app always opens at / and has no address bar. */}
          <Link
            to={WALL_PATH}
            className={`flex min-h-12 min-w-12 items-center justify-center rounded-lg text-text-muted underline underline-offset-4 ${LINK_FOCUS_RING}`}
          >
            Wall
          </Link>
        </div>
      </header>
      <div inert={isPhotoOpen}>
        <UpdatePrompt />
      </div>
      <main className={`flex-1 px-4 py-2 ${isReady ? 'animate-settle' : ''}`}>
        <Outlet />
      </main>
      <nav
        inert={isPhotoOpen}
        aria-label="Views"
        className="sticky bottom-0 border-t border-border bg-surface-raised pb-[env(safe-area-inset-bottom)]"
      >
        <ul className="grid grid-cols-3">
          {VIEWS.map((view) => (
            <li key={view.path}>
              <NavLink
                to={view.path}
                className={`flex min-h-14 items-center justify-center border-t-4 border-transparent text-text-muted aria-[current=page]:border-accent aria-[current=page]:font-semibold aria-[current=page]:text-accent ${LINK_FOCUS_RING}`}
              >
                {view.label}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}
