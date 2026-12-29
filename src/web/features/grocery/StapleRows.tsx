import { useId } from 'react';
import type { GroceryActionResult } from '../../data/grocery-actions.ts';
import type { LocalStaple } from '../../data/local-staple.ts';
import { useGroceryActions } from '../../data/use-grocery-actions.ts';
import {
  CATEGORY_LABELS,
  type CategoryGroup,
  groupByCategory,
} from './categories.ts';
import { QUIET_BUTTON } from './controls.ts';
import { useLayoutStyles } from './layout.ts';
import type { ActionRunner } from './use-action-runner.ts';

interface StapleRowsProps {
  /** The staples to list, in the order to list each category's. */
  readonly staples: readonly LocalStaple[];
  /** The view's runner, so that why a change didn't go through shows in the view's alert. */
  readonly run: ActionRunner['run'];
}

/**
 * A row for each staple, by category, where someone pins it, hides it or
 * shows it again.
 */
export function StapleRows({ staples, run }: StapleRowsProps) {
  return (
    <div className="flex flex-col gap-6">
      <p>Pin a staple to keep it in the grid. Hide one to take it out.</p>
      {groupByCategory(staples).map((group) => (
        <RowGroup key={group.category} group={group} run={run} />
      ))}
    </div>
  );
}

interface RowGroupProps {
  readonly group: CategoryGroup<LocalStaple>;
  readonly run: ActionRunner['run'];
}

/**
 * A category's rows, two beside each other. In a grid, not in columns, which
 * would move rows from one to the other as a name gets a line under it.
 */
function RowGroup({ group, run }: RowGroupProps) {
  const headingId = useId();
  return (
    <div>
      <h4 id={headingId} className="font-semibold text-text-muted">
        {CATEGORY_LABELS[group.category]}
      </h4>
      <ul aria-labelledby={headingId} className="grid grid-cols-2 gap-x-12">
        {group.items.map((staple) => (
          <StapleRow key={staple.id} staple={staple} run={run} />
        ))}
      </ul>
    </div>
  );
}

interface StapleRowProps {
  readonly staple: LocalStaple;
  readonly run: ActionRunner['run'];
}

/**
 * A staple's name, with Pinned or Hidden under it where that's so, and its
 * buttons: Pin or Unpin, and Hide, or for a hidden one Show alone. A placement
 * that this version doesn't know has a ranked one's, as rankStaples ranks it.
 */
function StapleRow({ staple, run }: StapleRowProps) {
  const { id, name, placement } = staple;
  const actions = useGroceryActions();
  const { quiet } = useLayoutStyles();
  const isPinned = placement === 'pinned';
  const isHidden = placement === 'hidden';
  const change = (action: (id: string) => Promise<GroceryActionResult>) => {
    // Voided because run() never rejects: what went wrong shows in the view's
    // alert.
    void run(() => action(id));
  };
  return (
    <li className="flex items-center gap-2 border-b border-border py-2">
      <p className="min-w-0 flex-1 wrap-break-word">
        {name}
        {(isPinned || isHidden) && (
          <>
            {' '}
            <span className={`block text-text-muted ${quiet}`}>
              {isPinned ? 'Pinned' : 'Hidden'}
            </span>
          </>
        )}
      </p>
      {!isHidden && (
        <RowButton
          verb={isPinned ? 'Unpin' : 'Pin'}
          name={name}
          onTap={() => {
            change(isPinned ? actions.rankStaple : actions.pinStaple);
          }}
        />
      )}
      {/* One button with two words, so that the focus stays on it as a tap
          swaps them. */}
      <RowButton
        verb={isHidden ? 'Show' : 'Hide'}
        name={name}
        onTap={() => {
          change(isHidden ? actions.rankStaple : actions.hideStaple);
        }}
      />
    </li>
  );
}

interface RowButtonProps {
  readonly verb: string;
  /** The staple's name, which a screen reader says with the verb. */
  readonly name: string;
  readonly onTap: () => void;
}

/** A row's button, at one width whatever its verb, so that none moves as another's changes. */
function RowButton({ verb, name, onTap }: RowButtonProps) {
  const { target } = useLayoutStyles();
  return (
    <button
      type="button"
      aria-label={`${verb} ${name}`}
      onClick={onTap}
      className={`${QUIET_BUTTON} w-28 shrink-0 ${target}`}
    >
      {verb}
    </button>
  );
}
