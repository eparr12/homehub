import { useId, useState } from 'react';
import { notesSchema } from '../../../shared/grocery/fields.ts';
import { focusOnMount } from '../../components/focus-on-mount.ts';
import { FOCUS_RING } from '../../components/focus-ring.ts';
import type { LocalItem } from '../../data/local-item.ts';
import { useGroceryActions } from '../../data/use-grocery-actions.ts';
import { CATEGORY_LABELS, listedCategory } from './categories.ts';
import { BUTTON, FIELD, QUIET_BUTTON } from './controls.ts';
import { useLayoutStyles } from './layout.ts';
import { QuantityStepper } from './QuantityStepper.tsx';
import type { ActionRunner } from './use-action-runner.ts';

// Room for a few lines of notes before the field scrolls.
const NOTES_ROWS = 3;

/** How an edit ended: with the item still on the list, or with it removed. */
export type EditOutcome = 'kept' | 'removed';

interface EditItemPanelProps {
  readonly item: LocalItem;
  /** The view's runner, so that why a change didn't go through shows in the view's alert. */
  readonly run: ActionRunner['run'];
  /** Called as the sheet is done: kept after Save or Cancel, removed after a removal that went through. */
  readonly onDone: (outcome: EditOutcome) => void;
}

/**
 * Edits one item, in a sheet whose heading names it and takes focus as it
 * opens. The name and the category are fixed once the item is added
 * (ADR-0009), so the category shows as text. Until a field is touched it
 * shows the item's own value, which another device can change meanwhile.
 * Save sends only what differs from the item, the quantity first, then the
 * notes, trimmed as the schema would trim them: so a value this version
 * can't send back, such as a newer server's quantity of 150, never stops the
 * other, and a value left alone is never sent over another device's change.
 * It stops at the first change that's turned down, and the sheet stays open
 * with what was typed, while the view's alert says why. Cancel sends nothing.
 * Remove from the list removes the item.
 */
export function EditItemPanel({ item, run, onDone }: EditItemPanelProps) {
  const actions = useGroceryActions();
  const styles = useLayoutStyles();
  // Each undefined until its field is touched.
  const [steppedQuantity, setSteppedQuantity] = useState<number>();
  const [typedNotes, setTypedNotes] = useState<string>();
  const quantity = steppedQuantity ?? item.quantity;
  const notes = typedNotes ?? item.notes;
  const headingId = useId();
  const { sectionHeading: Heading } = styles;

  const save = async (): Promise<void> => {
    if (quantity !== item.quantity) {
      const isSet = await run(() => actions.setQuantity(item.id, quantity));
      if (!isSet) return;
    }
    const trimmedNotes = notes.trim();
    if (trimmedNotes !== item.notes) {
      const isEdited = await run(() =>
        actions.editNotes(item.id, trimmedNotes),
      );
      if (!isEdited) return;
    }
    onDone('kept');
  };

  const remove = async (): Promise<void> => {
    if (await run(() => actions.deleteItem(item.id))) onDone('removed');
  };

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-4">
      <Heading
        id={headingId}
        ref={focusOnMount}
        tabIndex={-1}
        className={`${styles.heading} wrap-break-word ${FOCUS_RING} focus-visible:outline-offset-2`}
      >
        Edit {item.name}
      </Heading>
      <dl className="flex flex-col gap-1">
        <dt className="font-semibold">Category</dt>
        <dd>{CATEGORY_LABELS[listedCategory(item.category)]}</dd>
      </dl>
      <QuantityStepper value={quantity} onChange={setSteppedQuantity} />
      <NotesField value={notes} onChange={setTypedNotes} />
      <div className="flex flex-wrap gap-4">
        <button
          type="button"
          onClick={() => {
            // Voided because run() never rejects: what went wrong shows in
            // the view's alert.
            void save();
          }}
          className={`${BUTTON} ${styles.target}`}
        >
          Save
        </button>
        <button
          type="button"
          onClick={() => {
            onDone('kept');
          }}
          className={`${QUIET_BUTTON} px-4 ${styles.target}`}
        >
          Cancel
        </button>
      </div>
      <button
        type="button"
        onClick={() => {
          // Voided because run() never rejects, as above.
          void remove();
        }}
        className={`${QUIET_BUTTON} self-start px-4 ${styles.target}`}
      >
        Remove from the list
      </button>
    </section>
  );
}

interface NotesFieldProps {
  readonly value: string;
  readonly onChange: (notes: string) => void;
}

/** The notes, on as many lines as they need, limited as notesSchema limits them. */
function NotesField({ value, onChange }: NotesFieldProps) {
  const styles = useLayoutStyles();
  const fieldId = useId();
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={fieldId} className="font-semibold">
        Notes
      </label>
      <textarea
        id={fieldId}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        rows={NOTES_ROWS}
        maxLength={notesSchema.maxLength ?? undefined}
        autoComplete="off"
        className={`${FIELD} py-2 ${styles.target}`}
      />
    </div>
  );
}
