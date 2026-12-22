import { type Ref, useId } from 'react';
import { nameSchema } from '../../../shared/grocery/fields.ts';
import { FIELD } from './controls.ts';
import { useLayoutStyles } from './layout.ts';

const NAME_MISSING = 'Give the item a name.';

interface NameFieldProps {
  readonly value: string;
  readonly onChange: (name: string) => void;
  /** Whether the last try was turned down for want of a name. */
  readonly isMissing: boolean;
  /** The field itself, which the form focuses. */
  readonly ref: Ref<HTMLInputElement>;
}

/**
 * An item's name, limited as nameSchema limits it, with an alert under it
 * that asks for one while it's missing, as the add form's and the edit
 * sheet's: shared, so that the limit and the question can't drift apart. The
 * alert is in the page from the start, empty until it asks, because a screen
 * reader reads out what fills a live region that's already there.
 */
export function NameField({ value, onChange, isMissing, ref }: NameFieldProps) {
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
        maxLength={nameSchema.maxLength ?? undefined}
        aria-invalid={isMissing}
        aria-describedby={problemId}
        autoComplete="off"
        className={`${FIELD} ${styles.target}`}
      />
      <p id={problemId} role="alert">
        {isMissing ? NAME_MISSING : ''}
      </p>
    </div>
  );
}
