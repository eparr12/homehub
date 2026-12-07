import { useId, useState } from 'react';
import { deviceSchema } from '../../../shared/grocery/fields.ts';
import { FOCUS_RING } from '../../components/focus-ring.ts';
import {
  type GroceryLayout,
  useGroceryLayout,
  useLayoutStyles,
} from './layout.ts';

const WALL_NAME = 'wall';
const PHONE_NAME = 'phone';
const NAME_RULE = 'Use lowercase letters, digits and hyphens, 32 at the most.';
const SPACES = /\s+/g;
const HYPHEN = '-';

/**
 * The name the form offers: wall on the wall, and on a phone the short name
 * and -phone, such as alex-phone, or phone while there's no short name.
 */
export function suggestDeviceName(
  layout: GroceryLayout,
  shortName: string | undefined,
): string {
  if (layout === 'wall') return WALL_NAME;
  return shortName === undefined ? PHONE_NAME : `${shortName}-${PHONE_NAME}`;
}

/** A name as typed, trimmed and lowercased, with one hyphen for each run of spaces. */
function tidyName(typed: string): string {
  return typed.trim().toLowerCase().replaceAll(SPACES, HYPHEN);
}

interface DeviceNameFormProps {
  /** Who uses the device, which its first sync brings, or undefined until then. */
  readonly shortName: string | undefined;
  /** Keeps the name, once deviceSchema has read it. */
  readonly onSave: (deviceName: string) => void;
}

/**
 * Asks for the name that the device's changes carry. The field holds the
 * suggestion until something is typed, so it follows the short name that the
 * first sync brings. Save tidies what's in the field and keeps it only if
 * deviceSchema reads it, as setDeviceName will.
 */
export function DeviceNameForm({ shortName, onSave }: DeviceNameFormProps) {
  const layout = useGroceryLayout();
  const styles = useLayoutStyles();
  const [typed, setTyped] = useState<string>();
  const [isRefused, setIsRefused] = useState(false);
  const headingId = useId();
  const hintId = useId();
  const fieldId = useId();
  const ruleId = useId();
  const name = typed ?? suggestDeviceName(layout, shortName);
  const { sectionHeading: Heading } = styles;

  return (
    <form
      aria-labelledby={headingId}
      onSubmit={(event) => {
        event.preventDefault();
        const deviceName = deviceSchema.safeParse(tidyName(name));
        setIsRefused(!deviceName.success);
        if (deviceName.success) onSave(deviceName.data);
      }}
      className="flex flex-col items-start gap-2"
    >
      <Heading id={headingId} className={styles.heading}>
        Name this device
      </Heading>
      <p id={hintId}>
        Each change says which device made it. Keep the name, or type another.
      </p>
      <label htmlFor={fieldId} className="mt-2 font-semibold">
        Device name
      </label>
      <input
        id={fieldId}
        type="text"
        value={name}
        onChange={(event) => {
          setTyped(event.target.value);
        }}
        maxLength={deviceSchema.maxLength ?? undefined}
        aria-invalid={isRefused}
        aria-describedby={`${hintId} ${ruleId}`}
        // The name is lowercased on save; a phone's keyboard would start it
        // with a capital letter and correct it as it's typed.
        autoCapitalize="none"
        autoCorrect="off"
        autoComplete="off"
        spellCheck={false}
        className={`w-full rounded-lg border-2 border-text-muted bg-surface-raised px-3 ${styles.target} ${FOCUS_RING} focus-visible:outline-offset-2`}
      />
      <p id={ruleId} role="alert">
        {isRefused ? NAME_RULE : ''}
      </p>
      <button
        type="submit"
        className={`rounded-lg bg-text px-4 font-semibold text-surface ${styles.target} ${FOCUS_RING} focus-visible:outline-offset-2`}
      >
        Save the name
      </button>
    </form>
  );
}
