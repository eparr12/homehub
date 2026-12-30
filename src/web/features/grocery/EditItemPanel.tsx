import { useId, useRef, useState } from 'react';
import { notesSchema } from '../../../shared/grocery/fields.ts';
import type { LocalItem } from '../../data/local-item.ts';
import type { LocalStore } from '../../data/local-store.ts';
import { useGroceryActions } from '../../data/use-grocery-actions.ts';
import { listedCategory } from './categories.ts';
import { CategoryField } from './CategoryField.tsx';
import { BUTTON, FIELD, FIELDS_ON_A_LINE, QUIET_BUTTON } from './controls.ts';
import { useLayoutStyles } from './layout.ts';
import { NameField } from './NameField.tsx';
import { QuantityStepper } from './QuantityStepper.tsx';
import { SheetHeading } from './SheetHeading.tsx';
import { StoreField } from './StoreField.tsx';
import { findStore } from './trip-view.ts';
import type { ActionRunner } from './use-action-runner.ts';

// Room for a few lines of notes before the field scrolls.
const NOTES_ROWS = 3;

/** How an edit ended: with the item still on the list, or with it removed. */
export type EditOutcome = 'kept' | 'removed';

interface EditItemPanelProps {
  readonly item: LocalItem;
  /** The stores that the item can be for. */
  readonly stores: readonly LocalStore[];
  /** The view's runner, so that why a change didn't go through shows in the view's alert. */
  readonly run: ActionRunner['run'];
  /** Called with true as Remove from the list is tapped, and with false once that removal hasn't gone through. */
  readonly onRemoving: (isRemoving: boolean) => void;
  /** Called as the sheet is done: kept after Save or Cancel, removed after a removal that went through. */
  readonly onDone: (outcome: EditOutcome) => void;
}

/**
 * Edits one item, in a sheet whose heading names the item as it is and takes
 * focus as it opens. Until a field is touched it shows the item's own value,
 * which another device can change meanwhile, a category this version doesn't
 * know as Other, and a store this device doesn't have as Any store.
 * While the name is empty or spaces alone, Save sends nothing, and asks for a
 * name under it. Otherwise it sends only what differs from the item, in the
 * fields' order, the name and the notes trimmed as the schemas would trim
 * them, and the category and the store only once one is picked: so a value
 * this version can't send back, such as a newer server's quantity of 150 or
 * its category, never stops another, and a value left alone is never sent over
 * another device's change. It stops at the first change that's turned down,
 * and the sheet stays open with what was typed, while the view's alert says
 * why. Cancel sends nothing. Remove from the list removes the item.
 */
export function EditItemPanel({
  item,
  stores,
  run,
  onRemoving,
  onDone,
}: EditItemPanelProps) {
  const actions = useGroceryActions();
  const styles = useLayoutStyles();
  // Each undefined until its field is touched.
  const [typedName, setTypedName] = useState<string>();
  const [pickedCategory, setPickedCategory] = useState<string>();
  // In an object, because any store, which is undefined, can be picked too.
  const [pickedStore, setPickedStore] = useState<{
    readonly id: string | undefined;
  }>();
  const [steppedQuantity, setSteppedQuantity] = useState<number>();
  const [typedNotes, setTypedNotes] = useState<string>();
  const [isNameMissing, setIsNameMissing] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const name = typedName ?? item.name;
  const storeId = pickedStore === undefined ? item.storeId : pickedStore.id;
  const quantity = steppedQuantity ?? item.quantity;
  const notes = typedNotes ?? item.notes;
  const headingId = useId();

  const save = async (): Promise<void> => {
    const trimmedName = name.trim();
    setIsNameMissing(trimmedName === '');
    if (trimmedName === '') {
      nameRef.current?.focus();
      return;
    }
    // As the field shows it: one that was removed since it was picked is any
    // store there.
    const shownStoreId = findStore(stores, storeId)?.id;
    const trimmedNotes = notes.trim();
    // In the fields' order, each only when it differs from the item.
    const changes = [
      trimmedName === item.name
        ? undefined
        : () => actions.renameItem(item.id, trimmedName),
      pickedCategory === undefined || pickedCategory === item.category
        ? undefined
        : () => actions.setCategory(item.id, pickedCategory),
      pickedStore === undefined || shownStoreId === item.storeId
        ? undefined
        : () => actions.setStore(item.id, shownStoreId),
      quantity === item.quantity
        ? undefined
        : () => actions.setQuantity(item.id, quantity),
      trimmedNotes === item.notes
        ? undefined
        : () => actions.editNotes(item.id, trimmedNotes),
    ];
    for (const change of changes) {
      if (change !== undefined && !(await run(change))) return;
    }
    onDone('kept');
  };

  const remove = async (): Promise<void> => {
    onRemoving(true);
    if (await run(() => actions.deleteItem(item.id))) onDone('removed');
    else onRemoving(false);
  };

  return (
    <section
      aria-labelledby={headingId}
      className={`flex animate-settle flex-col gap-4 ${styles.sheet}`}
    >
      <SheetHeading id={headingId}>Edit {item.name}</SheetHeading>
      {/* Not a form, so that Enter in the name saves nothing: Save is a tap. */}
      <NameField
        of="item"
        ref={nameRef}
        value={name}
        onChange={setTypedName}
        isMissing={isNameMissing}
      />
      {/* There without a store too, for the reason that the add form's is. */}
      <div className={FIELDS_ON_A_LINE}>
        <CategoryField
          value={pickedCategory ?? listedCategory(item.category)}
          onChange={setPickedCategory}
        />
        <StoreField
          value={storeId}
          stores={stores}
          onChange={(id) => {
            setPickedStore({ id });
          }}
        />
      </div>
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
