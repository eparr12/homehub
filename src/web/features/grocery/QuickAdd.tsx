import { useEffect, useId, useRef, useState } from 'react';
import { FOCUS_RING } from '../../components/focus-ring.ts';
import type {
  AddStapleResult,
  StapleToAdd,
} from '../../data/grocery-actions.ts';
import type { LocalItem } from '../../data/local-item.ts';
import type { LocalStaple } from '../../data/local-staple.ts';
import { countNeeded } from '../../data/quick-add.ts';
import { useGroceryActions } from '../../data/use-grocery-actions.ts';
import { useStaples } from '../../data/use-staples.ts';
import {
  CATEGORY_LABELS,
  type CategoryGroup,
  groupByCategory,
} from './categories.ts';
import { BUTTON, QUIET_BUTTON } from './controls.ts';
import { describeNoStaples, describeStapleAdded } from './describe.ts';
import { useLayoutStyles } from './layout.ts';
import { StapleRows } from './StapleRows.tsx';
import { listEveryStaple, listTopStaples } from './staples-view.ts';
import type { ActionRunner } from './use-action-runner.ts';

// How long the status line says what a tap did.
const SAID_FOR_MS = 4_000;
// How long what a search found stays in the grid after a tap on it: longer
// than a quick second tap takes to come.
const FOUND_FOR_MS = 1_000;
const LOADING = 'Loading the staples…';
const NO_TEXT = { text: '' };

// A staple's button, and the same one once the list asks for any of it. Both
// have a border and a padding of one size, so that the name stays where it is
// as one look takes the other's place.
const STAPLE = `${QUIET_BUTTON} px-4`;
const NEEDED_STAPLE = `${BUTTON} border-2 border-text`;

interface QuickAddProps {
  /** The screens' items, which say how many of a staple the list asks for. */
  readonly items: readonly LocalItem[];
  /** The view's runner, so that why a tap didn't go through shows in the view's alert. */
  readonly run: ActionRunner['run'];
  /** The add form's name: only the staples that have it in theirs show. */
  readonly typed: string;
  /** Called once a tap has added a staple that what's typed had found. */
  readonly onSearchDone: () => void;
}

/**
 * The wall's staples, beside the list: a grid of the ones to offer, one tap
 * each. A tap adds the staple as addStaple says, and the line beside the title
 * says for a moment what that did. Edit staples puts a row for every staple in
 * the grid's place, where someone pins, hides and shows them, until Done. Once
 * a tap has added a staple that a search found, the search is emptied and the
 * title takes the focus, because the tapped button can go with the search. What
 * was found stays in the grid for FOUND_FOR_MS after the last such tap, though,
 * or a quick second one would add whatever came back under the finger.
 * Something typed meanwhile narrows the grid at once.
 */
export function QuickAdd({ items, run, typed, onSearchDone }: QuickAddProps) {
  const staples = useStaples();
  const actions = useGroceryActions();
  const styles = useLayoutStyles();
  const [said, say] = useExpiringText(SAID_FOR_MS);
  const [lastSearch, keepSearch] = useExpiringText(FOUND_FOR_MS);
  const [isEditing, setIsEditing] = useState(false);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  const { sectionHeading: Title } = styles;
  // What narrows the grid. Spaces alone narrow nothing.
  const search = typed.trim() === '' ? lastSearch : typed;

  const add = async (staple: StapleToAdd): Promise<AddStapleResult> => {
    const result = await actions.addStaple(staple);
    if (!result.ok) return result;
    say(describeStapleAdded(staple.name, result));
    // Without a search the button stays, and the focus with it.
    if (search !== '') {
      keepSearch(search);
      onSearchDone();
      titleRef.current?.focus();
    }
    return result;
  };

  return (
    <section
      aria-labelledby={titleId}
      className="flex min-w-0 flex-1 flex-col gap-2"
    >
      <div className="flex items-center gap-6">
        <Title
          id={titleId}
          ref={titleRef}
          tabIndex={-1}
          className={`${styles.heading} ${FOCUS_RING} focus-visible:outline-offset-2`}
        >
          Staples
        </Title>
        {/* In the page from the start, as the view's alert is, because a screen
            reader reads out what fills a live region that's already there. */}
        <p
          role="status"
          className="line-clamp-2 min-w-0 flex-1 wrap-break-word"
        >
          {staples === undefined ? LOADING : said}
        </p>
        <button
          type="button"
          onClick={() => {
            setIsEditing(!isEditing);
          }}
          className={`${QUIET_BUTTON} shrink-0 px-4 ${styles.target}`}
        >
          {isEditing ? 'Done' : 'Edit staples'}
        </button>
      </div>
      {/* The padding, taken back by the margin, is room for the focus rings,
          which the frame would clip at its edges. */}
      <div className="-m-1.5 min-h-0 flex-1 overflow-y-auto p-1.5">
        {staples !== undefined && (
          <ShownStaples
            staples={staples}
            // The last search isn't kept for the rows: they'd open on what it
            // found, and move once it's gone.
            typed={isEditing ? typed : search}
            isEditing={isEditing}
            items={items}
            run={run}
            onTap={(staple) => {
              // Voided because run() never rejects: what went wrong shows in
              // the view's alert.
              void run(() => add(staple));
            }}
          />
        )}
      </div>
    </section>
  );
}

/**
 * A text that goes by itself after forMs, and a way to set another. Each one
 * is an object of its own, so that the same text set again stays for the whole
 * time too.
 */
function useExpiringText(
  forMs: number,
): readonly [string, (text: string) => void] {
  const [current, setCurrent] = useState(NO_TEXT);
  useEffect(() => {
    if (current === NO_TEXT) return;
    const end = setTimeout(() => {
      setCurrent(NO_TEXT);
    }, forMs);
    return () => {
      clearTimeout(end);
    };
  }, [current, forMs]);
  const set = (text: string) => {
    setCurrent({ text });
  };
  return [current.text, set];
}

interface GridProps {
  readonly items: readonly LocalItem[];
  /** Called with the staple that was tapped, under the category it's listed under. */
  readonly onTap: (staple: StapleToAdd) => void;
}

interface ShownStaplesProps extends GridProps {
  /** Every staple. */
  readonly staples: readonly LocalStaple[];
  readonly typed: string;
  readonly isEditing: boolean;
  readonly run: ActionRunner['run'];
}

/** The grid, or the rows in its place, or why there's nothing to show in either. */
function ShownStaples({
  staples,
  typed,
  isEditing,
  run,
  ...grid
}: ShownStaplesProps) {
  const shown = isEditing
    ? listEveryStaple(staples, typed)
    : listTopStaples(staples, typed);
  if (shown.length === 0) {
    return <p className="wrap-break-word">{describeNoStaples(typed)}</p>;
  }
  if (isEditing) return <StapleRows staples={shown} run={run} />;
  return (
    // The columns have no height of their own: columns in a box with a height
    // overflow sideways (CLAUDE.md).
    <div className="columns-5 gap-x-4">
      {groupByCategory(shown).map((group) => (
        <GridGroup key={group.category} group={group} {...grid} />
      ))}
    </div>
  );
}

interface GridGroupProps extends GridProps {
  readonly group: CategoryGroup<LocalStaple>;
}

/**
 * A category's staples, the best first. One that's too long for the rest of a
 * column goes on at the top of the next, and its heading never stands without
 * its first staple. In text-xl, so that a name's two lines fit in 64 px.
 */
function GridGroup({ group, items, onTap }: GridGroupProps) {
  const { category, items: staples } = group;
  const headingId = useId();
  return (
    <div className="mb-3 text-xl">
      <h4
        id={headingId}
        className="mb-1 break-after-avoid font-semibold text-text-muted"
      >
        {CATEGORY_LABELS[category]}
      </h4>
      <ul aria-labelledby={headingId}>
        {staples.map(({ id, name }) => (
          <li key={id} className="not-last:mb-2">
            <StapleButton
              name={name}
              count={countNeeded(items, name)}
              onTap={() => {
                onTap({ name, category });
              }}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}

interface StapleButtonProps {
  readonly name: string;
  /** How many of it the list asks for. */
  readonly count: number;
  readonly onTap: () => void;
}

/**
 * A staple's name, on two lines at most, and once the list asks for any of it,
 * how many. The spaces around the number are text of their own, so that a
 * screen reader hears "Milk 2 on the list".
 */
function StapleButton({ name, count, onTap }: StapleButtonProps) {
  const { target } = useLayoutStyles();
  return (
    <button
      type="button"
      onClick={onTap}
      // relative, so that the words for a screen reader alone, which leave the
      // flow, stay in here, where the frame clips them.
      className={`relative flex w-full items-center justify-between gap-3 text-left ${target} ${count > 0 ? NEEDED_STAPLE : STAPLE}`}
    >
      <span className="line-clamp-2 min-w-0 wrap-break-word">{name}</span>
      {count > 0 && (
        <>
          {' '}
          <span className="shrink-0">{count}</span>{' '}
          <span className="sr-only">on the list</span>
        </>
      )}
    </button>
  );
}
