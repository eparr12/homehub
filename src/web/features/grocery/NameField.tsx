import { type Ref, useId } from 'react';
import { nameSchema, storeNameSchema } from '../../../shared/grocery/fields.ts';
import { FIELD } from './controls.ts';
import { useLayoutStyles } from './layout.ts';

// What each kind of name is limited by, and how the field asks for one.
const NAMES = {
  item: { schema: nameSchema, missing: 'Give the item a name.' },
  store: { schema: storeNameSchema, missing: 'Give the store a name.' },
} as const;

interface NameFieldProps {
  /** What the name is of. */
  readonly of: keyof typeof NAMES;
  readonly value: string;
  readonly onChange: (name: string) => void;
  /** Whether the last try was turned down for want of a name. */
  readonly isMissing: boolean;
  /** The field itself, which the form focuses. */
  readonly ref: Ref<HTMLInputElement>;
}

/**
 * An item's name or a store's, limited as its schema limits it, with an alert
 * under it that asks for one while it's missing, as the add form's, the edit
 * sheet's and a store's sheet's: shared, so that the limit and the question
 * can't drift apart. The alert is in the page from the start, empty until it
 * asks, because a screen reader reads out what fills a live region that's
 * already there.
 */
export function NameField({
  of,
  value,
  onChange,
  isMissing,
  ref,
}: NameFieldProps) {
  const { schema, missing } = NAMES[of];
  const styles = useLayoutStyles();
  const fieldId = useId();
  const problemId = useId();
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={fieldId} className="font-semibold">
        Name
      </label>
      <input
        id={fieldId}
        ref={ref}
        type="text"
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        maxLength={schema.maxLength ?? undefined}
        aria-invalid={isMissing}
        aria-describedby={problemId}
        autoComplete="off"
        className={`${FIELD} ${styles.target}`}
      />
      <p id={problemId} role="alert">
        {isMissing ? missing : ''}
      </p>
    </div>
  );
}
