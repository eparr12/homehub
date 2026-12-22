import { useEffect, useId, useRef, useState } from 'react';
import {
  GROCERY_CATEGORIES,
  nameSchema,
  notesSchema,
} from '../../../shared/grocery/fields.ts';
import { useGroceryActions } from '../../data/use-grocery-actions.ts';
import { CATEGORY_LABELS } from './categories.ts';
import { BUTTON, FIELD } from './controls.ts';
import { useGroceryLayout, useLayoutStyles } from './layout.ts';
import { QuantityStepper } from './QuantityStepper.tsx';
import type { ActionRunner } from './use-action-runner.ts';

const FIRST_CATEGORY = GROCERY_CATEGORIES[0];
// One of each, unless the stepper says more.
const FIRST_QUANTITY = 1;
const NAME_MISSING = 'Give the item a name.';

interface AddItemFormProps {
  /** The view's runner, so that why an add didn't go through shows in the view's alert. */
  readonly run: ActionRunner['run'];
}

/**
 * Adds an item: its name, its category, of which the list's first comes
 * first, how many, and notes, each limited as the shared schemas limit it.
 * Submitting focuses the name. A name that nameSchema refuses, empty or
 * spaces alone, adds nothing and asks for one; any other runs addItem with
 * the name as the schema trimmed it. While that add is out, a submit does
 * nothing more, so a second tap or a held Enter adds the item once. After an
 * add that went through, the form says what it added and starts again, but
 * keeps the category, since the next item is often from the same aisle; after
 * one that didn't, everything typed stays. On the phone it's a sheet that a
 * tap opens, so the name takes focus as it mounts; on the wall it's there
 * from the start, and takes none.
 */
export function AddItemForm({ run }: AddItemFormProps) {
  const actions = useGroceryActions();
  const layout = useGroceryLayout();
  const styles = useLayoutStyles();
  const [name, setName] = useState('');
  const [category, setCategory] = useState<string>(FIRST_CATEGORY);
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
  const nameId = useId();
  const problemId = useId();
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
      actions.addItem({ name: itemName.data, category, quantity, notes }),
    );
    // In one batch with the reset below after an add that went through; after
    // one that didn't, alone, so that a tap can try again.
    setIsAdding(false);
    if (!isAdded) return;
    setAdded(itemName.data);
    setName('');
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
      className="flex flex-col gap-4"
    >
      <Heading id={headingId} className={styles.heading}>
        Add an item
      </Heading>
      <div className="flex flex-col gap-1">
        <label htmlFor={nameId} className="font-semibold">
          Name
        </label>
        <input
          id={nameId}
          ref={nameRef}
          type="text"
          value={name}
          onChange={(event) => {
            setName(event.target.value);
          }}
          maxLength={nameSchema.maxLength ?? undefined}
          aria-invalid={isNameMissing}
          aria-describedby={problemId}
          autoComplete="off"
          className={`${FIELD} ${styles.target}`}
        />
        <p id={problemId} role="alert">
          {isNameMissing ? NAME_MISSING : ''}
        </p>
      </div>
      <CategoryField value={category} onChange={setCategory} />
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
      <button type="submit" className={`${BUTTON} ${styles.target}`}>
        Add
      </button>
      {/* In the page from the start, as the view's alert is, because a screen
          reader reads out what fills a live region that's already there. */}
      <p role="status" className="wrap-break-word">
        {added === undefined ? '' : `Added ${added}.`}
      </p>
    </form>
  );
}

interface CategoryFieldProps {
  /** A key of GROCERY_CATEGORIES. */
  readonly value: string;
  readonly onChange: (category: string) => void;
}

/** Every category, by its label, in the list's order. */
function CategoryField({ value, onChange }: CategoryFieldProps) {
  const styles = useLayoutStyles();
  const fieldId = useId();
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={fieldId} className="font-semibold">
        Category
      </label>
      <select
        id={fieldId}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        className={`${FIELD} ${styles.target}`}
      >
        {GROCERY_CATEGORIES.map((key) => (
          <option key={key} value={key}>
            {CATEGORY_LABELS[key]}
          </option>
        ))}
      </select>
    </div>
  );
}
