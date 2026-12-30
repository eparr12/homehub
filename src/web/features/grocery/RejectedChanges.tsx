import { useId } from 'react';
import type { RejectedChange } from '../../data/grocery-db.ts';
import { useGroceryActions } from '../../data/use-grocery-actions.ts';
import { useItemName } from '../../data/use-item-name.ts';
import { QUIET_BUTTON } from './controls.ts';
import { describeRejected } from './describe.ts';
import { useLayoutStyles } from './layout.ts';
import type { ActionRunner } from './use-action-runner.ts';

// What run() hears from a dismissal, which can only go through or throw.
const DISMISSED = { ok: true } as const;

interface RejectedChangesProps {
  /** The changes the server refused, or undefined until they're first read. */
  readonly changes: readonly RejectedChange[] | undefined;
  /** The view's runner, so that a dismissal the device couldn't save shows in the view's alert. */
  readonly run: ActionRunner['run'];
}

/**
 * The changes the server refused, in the order they were made, each in a
 * sentence that names its item and says why, with Dismiss beside it. Nothing
 * while there are none, or until they're read. No change has a retry: every
 * reason the server gives is final (SYNC-9).
 */
export function RejectedChanges({ changes, run }: RejectedChangesProps) {
  const headingId = useId();
  const styles = useLayoutStyles();
  if (changes === undefined || changes.length === 0) return null;
  const { sectionHeading: Heading } = styles;
  return (
    <section
      aria-labelledby={headingId}
      className="mt-4 mb-2.5 flex flex-col gap-2"
    >
      <Heading id={headingId} className={styles.heading}>
        Changes that didn't go through
      </Heading>
      <ul className="flex flex-col gap-4">
        {changes.map((change) => (
          <RejectedRow key={change.seq} change={change} run={run} />
        ))}
      </ul>
    </section>
  );
}

interface RejectedRowProps {
  readonly change: RejectedChange;
  readonly run: ActionRunner['run'];
}

/**
 * One refused change: its sentence, and Dismiss, which the sentence
 * describes, so that a screen reader says which change it dismisses. The
 * sentence names the item once its name is read, from the server's row,
 * which a deleted item keeps.
 */
function RejectedRow({ change, run }: RejectedRowProps) {
  const actions = useGroceryActions();
  const itemName = useItemName(change.intent.itemId);
  const sentenceId = useId();
  const styles = useLayoutStyles();
  return (
    <li className="flex flex-col items-start gap-2">
      <p id={sentenceId} className="wrap-break-word">
        {describeRejected(change, itemName)}
      </p>
      <button
        type="button"
        aria-describedby={sentenceId}
        onClick={() => {
          // Through the runner, so that a dismissal the device couldn't save
          // is logged once and said in the view's alert. Voided because run()
          // never rejects.
          void run(async () => {
            await actions.dismissRejected(change.seq);
            return DISMISSED;
          });
        }}
        className={`${QUIET_BUTTON} px-4 ${styles.target}`}
      >
        Dismiss
      </button>
    </li>
  );
}
