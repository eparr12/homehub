import { useId } from 'react';
import type { LocalStore } from '../../data/local-store.ts';
import { FIELD } from './controls.ts';
import { useLayoutStyles } from './layout.ts';
import { findStore } from './trip-view.ts';

// The value of the option for any store, because an option's is always text.
const ANY_STORE = '';

interface StoreFieldProps {
  /** The ID of the store that the item is for, or undefined for any. */
  readonly value: string | undefined;
  /** The stores to pick from, in the order that they're listed. */
  readonly stores: readonly LocalStore[];
  /** Called with the ID of the store that's picked, or undefined for any. */
  readonly onChange: (storeId: string | undefined) => void;
}

/**
 * The store that an item is for: Any store, and then each one by its name, the
 * add form's and the edit sheet's, beside the category. There's no field until
 * there's a store to pick. One that isn't among the stores, because it was
 * removed or this device has never heard of it, shows as Any store.
 */
export function StoreField({ value, stores, onChange }: StoreFieldProps) {
  const styles = useLayoutStyles();
  const fieldId = useId();
  if (stores.length === 0) return null;
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={fieldId} className="font-semibold">
        Store
      </label>
      <select
        id={fieldId}
        value={findStore(stores, value)?.id ?? ANY_STORE}
        onChange={(event) => {
          const picked = event.target.value;
          onChange(picked === ANY_STORE ? undefined : picked);
        }}
        className={`${FIELD} ${styles.target}`}
      >
        <option value={ANY_STORE}>Any store</option>
        {stores.map(({ id, name }) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
    </div>
  );
}
