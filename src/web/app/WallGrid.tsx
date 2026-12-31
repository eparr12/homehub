import { AnimatePresence, motion } from 'motion/react';
import {
  type ComponentType,
  type ReactNode,
  useId,
  useRef,
  useState,
} from 'react';
import { ErrorBoundary } from 'react-error-boundary';
import { focusOnMount } from '../components/focus-on-mount.ts';
import { FOCUS_RING } from '../components/focus-ring.ts';
import { OfflineBadge } from '../components/OfflineBadge.tsx';

/** One card on the wall's grid. */
export interface WallCardSpec {
  readonly id: string;
  readonly title: string;
  /** Tailwind classes that place the card on the grid. */
  readonly placement: string;
  /** What the card shows; an expandable card shows it full screen too, unless it has a FullContent. */
  readonly Content: ComponentType;
  /** What the full-screen view shows, when that is more than the card does. */
  readonly FullContent?: ComponentType;
  /**
   * What comes and goes beside the title and moves nothing: over the card, in
   * its top right corner, and full screen in the header. A tap on it opens
   * nothing.
   */
  readonly Banner?: ComponentType;
  /** Whether tapping the card opens it full screen. */
  readonly isExpandable: boolean;
  /**
   * Whether what it shows covers the whole card, which leaves the title to
   * screen readers alone. Full screen, only the column that Close is in is
   * left of it.
   */
  readonly isFullBleed?: boolean;
  /**
   * Whether the grid leaves the title to screen readers alone, for a card that
   * has no room for one and shows what it is. A full-bleed card's is hidden
   * without this.
   */
  readonly isTitleHidden?: boolean;
}

const CARD_FRAME =
  'relative flex flex-col overflow-hidden rounded-3xl border border-border bg-surface-raised select-none';
const CARD_PADDING = 'gap-4 p-8';
const CARD_TITLE = 'text-4xl font-semibold text-accent';
// On no screen, and read out by a screen reader all the same.
const UNSEEN_TITLE = 'sr-only';
// 64 px tall at the least, the wall's touch target (WEB-7).
const WALL_BUTTON = `min-h-16 min-w-16 rounded-2xl bg-text px-8 text-3xl font-semibold text-surface ${FOCUS_RING} focus-visible:outline-offset-4`;

/** The classes that lay out an open card. */
interface OpenCardStyles {
  readonly view: string;
  /** What holds the title, the offline badge and Close. */
  readonly header: string;
  readonly title: string;
  readonly controls: string;
  /** What it says when its content threw. */
  readonly fallback: string;
}

// The header is a row above the content, or beside a full-bleed card's content
// a column of 300 px, so that at 1920 by 1080 a 3 by 2 photo has the screen's
// whole height. Close is in the same corner either way, and comes first in the
// page, so the column needs the row's order turned round.
const OPEN_CARD: OpenCardStyles = {
  view: 'flex-col gap-8 p-12',
  header: 'flex items-center justify-between gap-8',
  title: 'text-6xl font-semibold text-accent',
  controls: 'flex items-center gap-6 text-2xl',
  fallback: 'text-3xl text-text-muted',
};
const OPEN_FULL_BLEED_CARD: OpenCardStyles = {
  view: 'flex-row-reverse',
  header: 'w-75 p-12',
  title: UNSEEN_TITLE,
  controls: 'flex flex-col-reverse items-end gap-6 text-2xl',
  fallback: 'flex-1 p-12 text-3xl text-text-muted',
};

// Where a card's banner is: 16 px from the card's edges and at most three
// quarters of its width, or in an open card's header, after the title, with 4 px
// above and below it that the header doesn't count, so that a banner of 72 px
// leaves it at its 64.
const BANNER_ON_THE_CARD = 'absolute top-4 right-4 max-w-3/4';
const BANNER_IN_THE_HEADER = '-my-1 mr-auto min-w-0';

// Opacity and transform only (WEB-8). MotionConfig in main.tsx drops the
// scale for anyone who prefers reduced motion.
const HIDDEN = { opacity: 0, scale: 0.96 };
const SHOWN = { opacity: 1, scale: 1 };
const TRANSITION = { duration: 0.2, ease: 'easeOut' } as const;

interface WallGridProps {
  readonly cards: readonly WallCardSpec[];
  /** What the line along the bottom shows. */
  readonly status: ReactNode;
}

/**
 * The wall layout: a grid above the status line, which fill the screen together
 * without scrolling (WEB-10), with each card, and the line, in its own error
 * boundary (WEB-9). Tapping an expandable card opens it full screen.
 *
 * Its three columns are 995, 221 and 608 px wide at 1920 by 1080, and its
 * three rows 320 px high, which is what the line's 48 px leave them. So a card
 * in the first column over two rows is 993 by 662 inside its border, which is
 * 3 by 2, a landscape photo's shape. A line of another height takes other
 * columns, or every landscape gets a bar at each side.
 */
export function WallGrid({ cards, status }: WallGridProps) {
  const [openId, setOpenId] = useState<string | null>(null);
  const openerRef = useRef<HTMLButtonElement | null>(null);
  const openCard = cards.find((card) => card.id === openId);

  return (
    <>
      <main
        inert={openCard !== undefined}
        className="flex h-dvh flex-col overflow-hidden"
      >
        <h1 className="sr-only">HomeHub</h1>
        <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,995fr)_minmax(0,221fr)_minmax(0,608fr)] grid-rows-3 gap-6 px-6 pt-6">
          {cards.map((card) => (
            <WallCard
              key={card.id}
              card={card}
              onOpen={(opener) => {
                openerRef.current = opener;
                setOpenId(card.id);
              }}
            />
          ))}
        </div>
        <BottomLine status={status} />
      </main>
      <AnimatePresence
        onExitComplete={() => {
          openerRef.current?.focus();
        }}
      >
        {openCard !== undefined && (
          <FullScreenCard
            key={openCard.id}
            card={openCard}
            onClose={() => {
              setOpenId(null);
            }}
          />
        )}
      </AnimatePresence>
    </>
  );
}

/** The line along the bottom, in place of the page's padding there. The cards stay up when it throws. */
function BottomLine({ status }: Pick<WallGridProps, 'status'>) {
  return (
    <section aria-label="Status" className="flex h-12 items-center px-6">
      <ErrorBoundary
        fallback={
          <p className="text-xl text-text-muted">
            The status line stopped working.
          </p>
        }
      >
        {status}
      </ErrorBoundary>
    </section>
  );
}

interface WallCardProps {
  readonly card: WallCardSpec;
  readonly onOpen: (opener: HTMLButtonElement) => void;
}

/** A card in its own error boundary, so one that throws leaves the rest up. */
function WallCard({ card, onOpen }: WallCardProps) {
  return (
    <ErrorBoundary
      fallbackRender={({ resetErrorBoundary }) => (
        <CardFallback
          card={card}
          onRetry={() => {
            resetErrorBoundary();
          }}
        />
      )}
    >
      <CardFace card={card} onOpen={onOpen} />
    </ErrorBoundary>
  );
}

function CardFace({ card, onOpen }: WallCardProps) {
  const titleId = useId();
  const { Content, isFullBleed = false, isTitleHidden = false } = card;
  return (
    <section
      aria-labelledby={titleId}
      className={`${CARD_FRAME} ${isFullBleed ? '' : CARD_PADDING} ${card.placement}`}
    >
      <h2
        id={titleId}
        className={isFullBleed || isTitleHidden ? UNSEEN_TITLE : CARD_TITLE}
      >
        {card.title}
      </h2>
      <Content />
      {card.isExpandable && (
        // Covers the card, so a tap anywhere on it opens the card. It shows
        // focus inside the card, where overflow-hidden can't clip it, and in
        // two bands, the accent and then the card's own color, because on a
        // photo either of them alone could be lost (WEB-6).
        <button
          type="button"
          aria-labelledby={titleId}
          onClick={(event) => {
            onOpen(event.currentTarget);
          }}
          className={`absolute inset-0 rounded-3xl ${FOCUS_RING} focus-visible:border-8 focus-visible:border-surface-raised focus-visible:-outline-offset-4`}
        />
      )}
      {/* After that button in the page, so it lies over it, and a tap on it
          lands on it. */}
      <CardBanner card={card} place={BANNER_ON_THE_CARD} />
    </section>
  );
}

interface CardBannerProps {
  readonly card: WallCardSpec;
  /** Tailwind classes that place it. */
  readonly place: string;
}

/** The card's banner, if it has one, in its own error boundary, so that one that throws goes and leaves the card as it is. */
function CardBanner({ card: { Banner }, place }: CardBannerProps) {
  if (Banner === undefined) return null;
  return (
    <div className={place}>
      <ErrorBoundary fallback={null}>
        <Banner />
      </ErrorBoundary>
    </div>
  );
}

interface CardFallbackProps {
  readonly card: WallCardSpec;
  readonly onRetry: () => void;
}

/** Stands in for a card that threw while rendering, with its title, one that the grid hides too; the other cards stay up. */
function CardFallback({ card, onRetry }: CardFallbackProps) {
  const titleId = useId();
  return (
    <section
      aria-labelledby={titleId}
      className={`${CARD_FRAME} ${CARD_PADDING} ${card.placement}`}
    >
      <h2 id={titleId} className={CARD_TITLE}>
        {card.title}
      </h2>
      <p className="text-2xl text-text-muted">This card stopped working.</p>
      <button
        type="button"
        onClick={onRetry}
        className={`${WALL_BUTTON} self-start`}
      >
        Try again
      </button>
    </section>
  );
}

interface FullScreenCardProps {
  readonly card: WallCardSpec;
  readonly onClose: () => void;
}

function FullScreenCard({ card, onClose }: FullScreenCardProps) {
  const titleId = useId();
  const { Content, FullContent = Content, isFullBleed = false } = card;
  const styles = isFullBleed ? OPEN_FULL_BLEED_CARD : OPEN_CARD;
  return (
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      // Focusable, so Escape still reaches it after a click on its background.
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key === 'Escape') onClose();
      }}
      initial={HIDDEN}
      animate={SHOWN}
      exit={HIDDEN}
      transition={TRANSITION}
      className={`fixed inset-0 flex bg-surface select-none ${styles.view}`}
    >
      <div className={styles.header}>
        <h2 id={titleId} className={styles.title}>
          {card.title}
        </h2>
        <CardBanner card={card} place={BANNER_IN_THE_HEADER} />
        <div className={styles.controls}>
          <OfflineBadge />
          <button
            type="button"
            // Moves focus into the full-screen view as it opens.
            ref={focusOnMount}
            onClick={onClose}
            className={WALL_BUTTON}
          >
            Close
          </button>
        </div>
      </div>
      <ErrorBoundary
        fallback={
          <p className={styles.fallback}>
            This view stopped working. Close it and try again.
          </p>
        }
      >
        <FullContent />
      </ErrorBoundary>
    </motion.div>
  );
}
