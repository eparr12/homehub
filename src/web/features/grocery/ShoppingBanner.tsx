import { useGroceryActions } from '../../data/use-grocery-actions.ts';
import {
  type OpenSession,
  useShoppingSession,
} from '../../data/use-shopping-session.ts';
import { describeShopping } from './describe.ts';
import { useActionRunner } from './use-action-runner.ts';
import { useExpiring } from './use-expiring.ts';

// How long the banner keeps its place after the tap on We're home: longer than
// a quick second tap takes to come, which would open the card under it.
const KEEPS_ITS_PLACE_FOR_MS = 500;

// 64 px tall, the wall's touch target (WEB-7), in the colors of BUTTON. The
// focus ring is the banner's text, not the accent, which is under 3:1 on the
// banner in one theme (WEB-6).
const WERE_HOME =
  'h-16 shrink-0 rounded-xl bg-text px-6 text-2xl font-semibold text-surface focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-text';

/**
 * That one of us is shopping, for as long as a session is on: at which store,
 * and that we call before we add anything urgent. We're home ends the session
 * for every device. It names nobody, because we both know who's out. WallGrid
 * lays it over the Groceries card, whose own button lies under it, so it keeps
 * its place for a moment once it's over, unseen: a quick second tap on We're
 * home would open the card.
 */
export function ShoppingBanner() {
  const session = useShoppingSession();
  const [ended, keepPlaceOf] = useExpiring<OpenSession>(KEEPS_ITS_PLACE_FOR_MS);
  const shown = session ?? ended;
  if (shown === undefined) return null;
  return (
    <Banner
      // The next session's comes anew, so that it settles, and says nothing of
      // the last one's end.
      key={shown.id}
      session={shown}
      isOver={session === undefined}
      onWereHome={() => {
        keepPlaceOf(shown);
      }}
    />
  );
}

interface BannerProps {
  readonly session: OpenSession;
  /** Whether the session is over, which leaves the banner's place alone. */
  readonly isOver: boolean;
  /** Called at the tap, before the end is saved. */
  readonly onWereHome: () => void;
}

/** One session's banner, 72 px tall. Why its end couldn't be saved takes its second line's place. */
function Banner({ session, isOver, onWereHome }: BannerProps) {
  const actions = useGroceryActions();
  const { problem, run } = useActionRunner();
  return (
    <section
      aria-label="Shopping"
      aria-hidden={isOver}
      // Seen through and not taken out, because only what's there takes a tap.
      className={`flex h-18 animate-settle items-center gap-6 rounded-2xl bg-banner pr-1 pl-6 text-2xl text-text ${isOver ? 'opacity-0' : ''}`}
    >
      <div className="min-w-0">
        {/* A line of 40 px in the place of one of 36, whose cut would take the
            tail of a g too. */}
        <p className="-my-0.5 truncate text-3xl/10 font-semibold">
          {describeShopping(session.storeName)}
        </p>
        {/* In the page from the start, as the view's alert is, because a screen
            reader reads out what fills a live region that's already there. */}
        <p role="alert" className="truncate">
          {problem}
        </p>
        {problem === undefined && (
          <p className="truncate">Call before adding urgent items.</p>
        )}
      </div>
      <button
        type="button"
        disabled={isOver}
        onClick={() => {
          onWereHome();
          // Voided because run() never rejects: what went wrong shows in the
          // banner.
          void run(() => actions.endSession(session.id));
        }}
        className={WERE_HOME}
      >
        We're home
      </button>
    </section>
  );
}
