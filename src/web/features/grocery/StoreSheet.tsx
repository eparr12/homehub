import { useId, useRef, useState } from 'react';
import { GROCERY_CATEGORIES } from '../../../shared/grocery/fields.ts';
import { FOCUS_RING } from '../../components/focus-ring.ts';
import type { GroceryActionResult } from '../../data/grocery-actions.ts';
import type { LocalStore } from '../../data/local-store.ts';
import { useGroceryActions } from '../../data/use-grocery-actions.ts';
import {
  CATEGORY_LABELS,
  type GroceryCategory,
  isCategory,
} from './categories.ts';
import { BUTTON, QUIET_BUTTON } from './controls.ts';
import { useLayoutStyles } from './layout.ts';
import { NameField } from './NameField.tsx';
import { SheetHeading } from './SheetHeading.tsx';
import type { ActionRunner } from './use-action-runner.ts';

// An aisle's button, and the same one once it has a number, which looks like
// BUTTON. Both have a border and a padding of one size, so that the name stays
// where it is as one look takes the other's place. The padding is half of
// BUTTON's, so that the longest name has one line beside its number on a phone
// that's 360 px wide.
const AISLE = `${QUIET_BUTTON} px-2`;
const NUMBERED_AISLE = `rounded-lg border-2 border-text bg-text px-2 font-semibold text-surface ${FOCUS_RING} focus-visible:outline-offset-2`;

interface StoreSheetProps {
  /** The store to edit, or undefined to add one. */
  readonly store: LocalStore | undefined;
  /** The view's runner, so that why a change didn't go through shows in the view's alert. */
  readonly run: ActionRunner['run'];
  /** Called as the sheet is done: after Cancel, and after a Save or a removal that went through. */
  readonly onDone: () => void;
}

/**
 * Adds a store, or edits one: its name, and its aisles in the order that we
 * pass them. As in an item's edit sheet, a field shows the store's own value
 * until it's touched, which another device can change meanwhile, and Save sends
 * only what was touched and differs, the name first, up to the first change
 * that's turned down, with the sheet still open. So a value that this version
 * can't send back, such as a newer server's name of 41 characters, never stops
 * the other. An aisle that this version doesn't know isn't shown, and only a
 * change to the order drops it. While a Save or a removal is out, a tap on
 * either does nothing more, so two quick ones add one store.
 */
export function StoreSheet({ store, run, onDone }: StoreSheetProps) {
  const actions = useGroceryActions();
  const styles = useLayoutStyles();
  // Each undefined until its field is touched.
  const [typedName, setTypedName] = useState<string>();
  const [tappedAisles, setTappedAisles] =
    useState<readonly GroceryCategory[]>();
  const [isNameMissing, setIsNameMissing] = useState(false);
  // A state, not a ref, as AddItemForm's isAdding is.
  const [isBusy, setIsBusy] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const headingId = useId();
  const name = typedName ?? store?.name ?? '';
  const knownAisles = (store?.aisleOrder ?? []).filter(isCategory);
  const aisles = tappedAisles ?? knownAisles;

  /** Runs the changes in order, up to the first that's turned down, and closes the sheet once they've all gone through. */
  const runAll = async (
    changes: readonly (() => Promise<GroceryActionResult>)[],
  ): Promise<void> => {
    if (isBusy) return;
    setIsBusy(true);
    for (const change of changes) {
      if (!(await run(change))) {
        // So that a tap can try again.
        setIsBusy(false);
        return;
      }
    }
    onDone();
  };

  const save = async (): Promise<void> => {
    const trimmedName = name.trim();
    setIsNameMissing(trimmedName === '');
    if (trimmedName === '') {
      nameRef.current?.focus();
      return;
    }
    if (store === undefined) {
      await runAll([
        () => actions.addStore({ name: trimmedName, aisleOrder: aisles }),
      ]);
      return;
    }
    await runAll([
      ...(trimmedName === store.name
        ? []
        : [() => actions.renameStore(store.id, trimmedName)]),
      ...(aisles.join() === knownAisles.join()
        ? []
        : [() => actions.setAisleOrder(store.id, aisles)]),
    ]);
  };

  return (
    <section
      aria-labelledby={headingId}
      className="flex animate-settle flex-col gap-4"
    >
      <SheetHeading id={headingId}>
        {store === undefined ? 'Add a store' : `Edit ${store.name}`}
      </SheetHeading>
      {/* Not a form, as an item's edit sheet isn't: Save is a tap. */}
      <NameField
        of="store"
        ref={nameRef}
        value={name}
        onChange={setTypedName}
        isMissing={isNameMissing}
      />
      <AislesField value={aisles} onChange={setTappedAisles} />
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
          onClick={onDone}
          className={`${QUIET_BUTTON} px-4 ${styles.target}`}
        >
          Cancel
        </button>
      </div>
      {store !== undefined && (
        <button
          type="button"
          onClick={() => {
            // Voided because run() never rejects, as above.
            void runAll([() => actions.deleteStore(store.id)]);
          }}
          className={`${QUIET_BUTTON} self-start px-4 ${styles.target}`}
        >
          Remove this store
        </button>
      )}
    </section>
  );
}

interface AislesFieldProps {
  /** The aisles that have a number, in the numbers' order. */
  readonly value: readonly GroceryCategory[];
  readonly onChange: (aisles: readonly GroceryCategory[]) => void;
}

/**
 * The store's aisles, put in order by tapping them. Every category has its
 * button in the categories' own order, whatever the numbers say, so that none
 * moves under the finger.
 */
function AislesField({ value, onChange }: AislesFieldProps) {
  const hintId = useId();
  return (
    <fieldset aria-describedby={hintId}>
      <legend className="font-semibold">Aisles</legend>
      <p id={hintId} className="mt-1 mb-2 text-text-muted">
        Tap them in the order you pass them. Tap a number to start over from
        there. The ones without a number come last.
      </p>
      <div className="grid grid-cols-2 gap-2">
        {GROCERY_CATEGORIES.map((aisle) => (
          <AisleButton
            key={aisle}
            name={CATEGORY_LABELS[aisle]}
            number={value.indexOf(aisle) + 1}
            onTap={() => {
              onChange(tapAisle(value, aisle));
            }}
          />
        ))}
      </div>
    </fieldset>
  );
}

/** The order once an aisle is tapped: with the aisle at its end, or, when it's in the order already, without it and all after it. */
function tapAisle(
  order: readonly GroceryCategory[],
  aisle: GroceryCategory,
): readonly GroceryCategory[] {
  const place = order.indexOf(aisle);
  return place === -1 ? [...order, aisle] : order.slice(0, place);
}

interface AisleButtonProps {
  readonly name: string;
  /** Its place in the order, from 1, or 0 for none. */
  readonly number: number;
  readonly onTap: () => void;
}

/**
 * An aisle's name after its number, whose place is kept while it has none. The
 * space between them is text of its own, so that a screen reader hears "2
 * Bakery".
 */
function AisleButton({ name, number, onTap }: AisleButtonProps) {
  const { target } = useLayoutStyles();
  const isNumbered = number > 0;
  return (
    <button
      type="button"
      aria-pressed={isNumbered}
      onClick={onTap}
      className={`flex items-center gap-1 text-left ${target} ${isNumbered ? NUMBERED_AISLE : AISLE}`}
    >
      <span className="w-6 shrink-0 text-center tabular-nums">
        {isNumbered && number}
      </span>{' '}
      <span className="min-w-0 wrap-break-word">{name}</span>
    </button>
  );
}
