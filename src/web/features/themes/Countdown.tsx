import { AnimatePresence, motion } from 'motion/react';
import type { Quote } from '../../data/theme-answer.ts';
import { useClockStep } from '../../data/use-clock-step.ts';
import { useThemeAnswer } from '../../data/use-theme-answer.ts';
import {
  countDown,
  type CountedHoliday,
  describeDate,
  describeDaysLeft,
  pickQuote,
} from './countdown-view.ts';

/** Where the countdown is drawn: the wall's card, that card once it's open, or the phone. */
export type CountdownPlace = 'card' | 'openCard' | 'phone';

/** The classes of one holiday and of its four parts. */
interface HolidayStyles {
  readonly holiday: string;
  readonly emoji: string;
  readonly name: string;
  readonly days: string;
  readonly date: string;
}

/** The classes that size and lay out the countdown in one place. */
interface CountdownStyles {
  /** What it says in the list's place. */
  readonly message: string;
  /** What holds the list and the quote. */
  readonly view: string;
  readonly list: string;
  /** The first holiday, the largest. */
  readonly next: HolidayStyles;
  readonly later: HolidayStyles;
  readonly quoteBox: string;
  readonly quote: string;
  readonly author: string;
}

// The emoji beside the name, the days and the date, one above the other.
const STACKED =
  'grid grid-cols-[auto_minmax(0,1fr)] content-center items-center';
// The emoji, then the name above the date, then the days at the line's end.
const IN_LINE =
  'grid grid-cols-[auto_minmax(0,1fr)_auto] content-center items-center';
const PANEL = 'rounded-3xl border border-border bg-surface-raised';

// The card can't grow, so it cuts a long name and a long quote, and the open
// card shows them whole. There the quote has a box of its own, as tall as the
// longest one, or the holidays above it would change size at every turn.
const STYLES: Readonly<Record<CountdownPlace, CountdownStyles>> = {
  card: {
    message: 'text-2xl',
    view: 'flex min-h-0 flex-1 flex-col justify-between gap-6',
    list: 'flex flex-col gap-5',
    next: {
      holiday: `${STACKED} gap-x-8 gap-y-1 pb-3`,
      emoji: 'row-span-3 text-9xl',
      name: 'line-clamp-2 text-4xl font-semibold wrap-anywhere',
      days: 'text-6xl font-bold text-accent',
      date: 'text-2xl text-text-muted',
    },
    later: {
      holiday: `${IN_LINE} gap-x-5`,
      emoji: 'row-span-2 text-5xl',
      name: 'truncate text-2xl font-semibold',
      days: 'row-span-2 text-3xl font-semibold',
      date: 'text-xl text-text-muted',
    },
    quoteBox: '',
    quote: 'line-clamp-4 text-2xl italic',
    author: 'mt-2 text-xl text-text-muted',
  },
  openCard: {
    message: 'text-3xl',
    view: 'flex min-h-0 flex-1 flex-col gap-10',
    list: 'grid min-h-0 flex-1 grid-cols-[minmax(0,3fr)_minmax(0,2fr)] grid-rows-2 gap-8',
    next: {
      holiday: `${STACKED} ${PANEL} row-span-2 gap-x-16 gap-y-4 p-12`,
      emoji: 'row-span-3 text-[16rem]',
      name: 'text-7xl font-semibold wrap-anywhere',
      days: 'text-8xl font-bold text-accent',
      date: 'text-4xl text-text-muted',
    },
    later: {
      holiday: `${STACKED} ${PANEL} gap-x-12 gap-y-2 p-10`,
      emoji: 'row-span-3 text-9xl',
      name: 'text-4xl font-semibold wrap-anywhere',
      days: 'text-6xl font-semibold',
      date: 'text-3xl text-text-muted',
    },
    quoteBox: 'h-52',
    quote: 'text-4xl leading-snug italic',
    author: 'mt-4 text-3xl text-text-muted',
  },
  phone: {
    message: 'text-text-muted',
    view: 'flex flex-col gap-6',
    list: 'flex flex-col gap-3',
    next: {
      holiday: `${STACKED} ${PANEL} gap-x-5 p-5`,
      emoji: 'row-span-3 text-6xl',
      name: 'text-2xl font-semibold wrap-anywhere',
      days: 'text-4xl font-bold text-accent',
      date: 'text-text-muted',
    },
    later: {
      holiday: `${IN_LINE} ${PANEL} gap-x-4 px-5 py-3`,
      emoji: 'row-span-2 text-4xl',
      name: 'text-lg font-semibold wrap-anywhere',
      days: 'row-span-2 font-semibold',
      date: 'text-sm text-text-muted',
    },
    quoteBox: '',
    quote: 'text-lg italic',
    author: 'mt-1 text-text-muted',
  },
};

/** How long each quote has the screen. Local midnight begins a turn, so the days move on with one too. */
const TURN_MS = 20_000;

// Opacity only (WEB-8).
const HIDDEN = { opacity: 0 };
const SHOWN = { opacity: 1 };
const FADE = { duration: 0.8 };

interface CountdownProps {
  readonly place: CountdownPlace;
}

/**
 * The next holidays, the soonest first and largest, each with its days left on
 * the device's own date, above one quote at a time. The kept answer holds all
 * of it, so it counts on with no server, until every holiday it names is past.
 */
export function Countdown({ place }: CountdownProps) {
  const styles = STYLES[place];
  const answer = useThemeAnswer();
  const nowMs = useClockStep(TURN_MS);
  if (answer === undefined) {
    return (
      <p role="status" className={styles.message}>
        Loading the holidays…
      </p>
    );
  }
  const holidays = answer === null ? [] : countDown(answer, nowMs);
  const [next] = holidays;
  if (answer === null || next === undefined) {
    return (
      <p className={styles.message}>
        The next holidays appear once this device reaches the server.
      </p>
    );
  }
  return (
    <div className={styles.view}>
      <ol className={styles.list}>
        {holidays.map((holiday) => (
          <HolidayItem
            // The date alone won't do: two birthdays can share one.
            key={`${holiday.date} ${holiday.name}`}
            holiday={holiday}
            styles={holiday === next ? styles.next : styles.later}
          />
        ))}
      </ol>
      <QuoteInTurn
        quote={pickQuote(answer, next, nowMs, TURN_MS)}
        styles={styles}
      />
    </div>
  );
}

interface HolidayItemProps {
  readonly holiday: CountedHoliday;
  readonly styles: HolidayStyles;
}

function HolidayItem({ holiday, styles }: HolidayItemProps) {
  return (
    <li className={styles.holiday}>
      {/* Here without an emoji too, or the name would take its column. */}
      <p aria-hidden="true" className={styles.emoji}>
        {holiday.emoji}
      </p>
      <p className={styles.name}>{holiday.name}</p>
      <p className={styles.days}>{describeDaysLeft(holiday.daysLeft)}</p>
      <p className={styles.date}>{describeDate(holiday.date)}</p>
    </li>
  );
}

interface QuoteInTurnProps {
  /** The quote whose turn it is, or undefined when there's none to show. */
  readonly quote: Quote | undefined;
  readonly styles: CountdownStyles;
}

/**
 * The quote and its author. When its turn is over it fades out, and only then
 * does the next one fade in. It's no live region, which would read each one
 * out.
 */
function QuoteInTurn({ quote, styles }: QuoteInTurnProps) {
  return (
    <div className={styles.quoteBox}>
      <AnimatePresence mode="wait" initial={false}>
        {quote !== undefined && (
          <motion.figure
            // Not the author, who can have two quotes.
            key={quote.text}
            initial={HIDDEN}
            animate={SHOWN}
            exit={HIDDEN}
            transition={FADE}
          >
            <blockquote className={styles.quote}>{quote.text}</blockquote>
            <figcaption className={styles.author}>{quote.author}</figcaption>
          </motion.figure>
        )}
      </AnimatePresence>
    </div>
  );
}
