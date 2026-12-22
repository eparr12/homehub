import { useId } from 'react';
import { GROCERY_CATEGORIES } from '../../../shared/grocery/fields.ts';
import { CATEGORY_LABELS } from './categories.ts';
import { FIELD } from './controls.ts';
import { useLayoutStyles } from './layout.ts';

interface CategoryFieldProps {
  /** A key of GROCERY_CATEGORIES. */
  readonly value: string;
  readonly onChange: (category: string) => void;
}

/** Every category, by its label, in the list's order: the add form's and the edit sheet's. */
export function CategoryField({ value, onChange }: CategoryFieldProps) {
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
