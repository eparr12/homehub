import { quantitySchema } from '../../../shared/grocery/fields.ts';
import { QUIET_BUTTON } from './controls.ts';
import { useLayoutStyles } from './layout.ts';

// U+2212, the minus sign, which is as wide as the plus sign and sits at its
// height, as a hyphen doesn't.
const MINUS = '−';
const PLUS = '+';

interface QuantityStepperProps {
  readonly value: number;
  /** Called with the value a tap gives, which quantitySchema takes. */
  readonly onChange: (quantity: number) => void;
}

/**
 * How many to buy, stepped and never typed: a phone needs no keyboard for it,
 * and no step gives a value an action would turn down. A button whose step
 * quantitySchema refuses says it's disabled with aria-disabled and ignores a
 * tap, so the stepper stops at the schema's ends. It's never disabled: a
 * focused button that becomes disabled drops the focus to the page's body, as
 * One fewer would as it reaches 1. A value above the largest, which a newer
 * server's row can hold, steps down to the largest and never up. The number is
 * a polite live region in a span, because an <output> has the role status,
 * which the view's status has.
 */
export function QuantityStepper({ value, onChange }: QuantityStepperProps) {
  // With no largest in the schema, one fewer is simply one less.
  const largest = quantitySchema.maxValue ?? Number.POSITIVE_INFINITY;
  return (
    <fieldset>
      <legend className="font-semibold">Quantity</legend>
      <div className="mt-1 flex items-center gap-4">
        <StepButton
          name="One fewer"
          sign={MINUS}
          next={Math.min(value - 1, largest)}
          onChange={onChange}
        />
        <span
          aria-live="polite"
          className="min-w-8 text-center font-semibold tabular-nums"
        >
          {value}
        </span>
        <StepButton
          name="One more"
          sign={PLUS}
          next={value + 1}
          onChange={onChange}
        />
      </div>
    </fieldset>
  );
}

interface StepButtonProps {
  /** What a screen reader calls the button. */
  readonly name: string;
  /** What it shows in place of its name. */
  readonly sign: string;
  /** The value a tap gives. */
  readonly next: number;
  readonly onChange: (quantity: number) => void;
}

function StepButton({ name, sign, next, onChange }: StepButtonProps) {
  const styles = useLayoutStyles();
  const canStep = quantitySchema.safeParse(next).success;
  return (
    <button
      type="button"
      aria-label={name}
      aria-disabled={!canStep}
      onClick={() => {
        if (canStep) onChange(next);
      }}
      // An inactive control needs no contrast (WCAG 1.4.11), so it fades.
      className={`${QUIET_BUTTON} ${styles.squareTarget} text-[1.5em] aria-disabled:opacity-40`}
    >
      {sign}
    </button>
  );
}
