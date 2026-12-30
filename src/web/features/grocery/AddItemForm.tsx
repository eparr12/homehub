import { useEffect, useId, useRef, useState } from 'react';
import {
  GROCERY_CATEGORIES,
  nameSchema,
  notesSchema,
} from '../../../shared/grocery/fields.ts';
import type { LocalStore } from '../../data/local-store.ts';
import { useGroceryActions } from '../../data/use-grocery-actions.ts';
import { CategoryField } from './CategoryField.tsx';
import { BUTTON, FIELD } from './controls.ts';
import { useGroceryLayout, useLayoutStyles } from './layout.ts';
import { NameField } from './NameField.tsx';
import { QuantityStepper } from './QuantityStepper.tsx';
import { StoreField } from './StoreField.tsx';
import { findStore } from './trip-view.ts';
import type { ActionRunner } from './use-action-runner.ts';

const FIRST_CATEGORY = GROCERY_CATEGORIES[0];
// One of each, unless the stepper says more.
const FIRST_QUANTITY = 1;

interface AddItemFormProps {
  /** The stores that an item can be for. */
  readonly stores: readonly LocalStore[];
  /** The view's runner, so that why an add didn't go through shows in the view's alert. */
  readonly run: ActionRunner['run'];
  /** The name as typed so far. The view's, because on the wall it's the staples' search too. */
  readonly name: string;
  readonly onNameChange: (name: string) => void;
}

/**
 * Adds an item: its name, its category, of which the list's first comes
 * first, its store once there's one to pick, how many, and notes, each limited
 * as the shared schemas limit it. Submitting focuses the name. A name that
 * nameSchema refuses, empty or spaces alone, adds nothing and asks for one;
 * any other runs addItem with the name as the schema trimmed it. While that
 * add is out, a submit does nothing more, so a second tap or a held Enter adds
 * the item once. After an add that went through, the form says what it added
 * and starts again, but keeps the category, since the next item is often from
 * the same aisle. It doesn't keep the store: the wall's form stays open for
 * weeks, and with the last store still in it, the next item would be missing
 * from every trip to another. After an add that didn't go through, everything
 * typed stays. On the phone it's a sheet that a tap opens, so the name takes
 * focus as it mounts; on the wall it's there from the start, its controls on
 * one row, and takes none.
 */
export function AddItemForm({
  stores,
  run,
  name,
  onNameChange,
}: AddItemFormProps) {
  const actions = useGroceryActions();
  const layout = useGroceryLayout();
  const styles = useLayoutStyles();
  const [category, setCategory] = useState<string>(FIRST_CATEGORY);
  // The picked store's ID, or undefined for any.
  const [storeId, setStoreId] = useState<string>();
  const [quantity, setQuantity] = useState(FIRST_QUANTITY);
  const [notes, setNotes] = useState('');
  const [isNameMissing, setIsNameMissing] = useState(false);
  // The name of the item last added, while the form says so.
  const [added, setAdded] = useState<string>();
  // Whether an add is out. A state, not a ref, so that it's let go in the
  // render that empties the form: a ref let go as the add ends leaves the old
  // name in the field until that render, and a key-down in between adds the
  // item again.
  const [isAdding, setIsAdding] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const headingId = useId();
  const notesId = useId();
  const { sectionHeading: Heading } = styles;

  useEffect(() => {
    if (layout === 'phone') nameRef.current?.focus();
  }, [layout]);

  const add = async (): Promise<void> => {
    // Before the guard, so that a tap made while an add is out moves the focus
    // to the name, as every submit does.
    nameRef.current?.focus();
    if (isAdding) return;
    const itemName = nameSchema.safeParse(name);
    setIsNameMissing(!itemName.success);
    setAdded(undefined);
    if (!itemName.success) return;
    setIsAdding(true);
    const isAdded = await run(() =>
      actions.addItem({
        name: itemName.data,
        category,
        quantity,
        notes,
        // As the field shows it: one that was removed since it was picked is
        // any store there.
        storeId: findStore(stores, storeId)?.id,
      }),
    );
    // In one batch with the reset below after an add that went through; after
    // one that didn't, alone, so that a tap can try again.
    setIsAdding(false);
    if (!isAdded) return;
    setAdded(itemName.data);
    onNameChange('');
    setStoreId(undefined);
    setQuantity(FIRST_QUANTITY);
    setNotes('');
  };

  return (
    <form
      aria-labelledby={headingId}
      onSubmit={(event) => {
        event.preventDefault();
        // Voided because run() never rejects: what went wrong shows in the
        // view's alert.
        void add();
      }}
      className={stores.length > 0 ? styles.addFormWithStore : styles.addForm}
    >
      <Heading id={headingId} className={styles.heading}>
        Add an item
      </Heading>
      <NameField
        of="item"
        ref={nameRef}
        value={name}
        onChange={onNameChange}
        isMissing={isNameMissing}
      />
      {/* There without a store too, so that Category stays the same element,
          with its list open, as the first store comes. */}
      <div className={styles.categoryAndStore}>
        <CategoryField value={category} onChange={setCategory} />
        <StoreField value={storeId} stores={stores} onChange={setStoreId} />
      </div>
      <QuantityStepper value={quantity} onChange={setQuantity} />
      <div className="flex flex-col gap-1">
        <label htmlFor={notesId} className="font-semibold">
          Notes
        </label>
        <input
          id={notesId}
          type="text"
          value={notes}
          onChange={(event) => {
            setNotes(event.target.value);
          }}
          maxLength={notesSchema.maxLength ?? undefined}
          autoComplete="off"
          className={`${FIELD} ${styles.target}`}
        />
      </div>
      <button
        type="submit"
        className={`${BUTTON} ${styles.target} ${styles.besideFields}`}
      >
        Add
      </button>
      {/* In the page from the start, as the view's alert is, because a screen
          reader reads out what fills a live region that's already there. */}
      <p role="status" className={`wrap-break-word ${styles.addFormStatus}`}>
        {added === undefined ? '' : `Added ${added}.`}
      </p>
    </form>
  );
}
