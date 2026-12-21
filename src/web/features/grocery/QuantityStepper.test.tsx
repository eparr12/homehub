import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { GroceryLayoutContext } from './layout.ts';
import { QuantityStepper } from './QuantityStepper.tsx';

type StepperButton = 'One fewer' | 'One more';

/** Renders the stepper on the phone at value, keeping each value it hands onChange. */
function renderStepper(value: number): readonly number[] {
  const changes: number[] = [];
  render(
    <GroceryLayoutContext value="phone">
      <QuantityStepper
        value={value}
        onChange={(quantity) => {
          changes.push(quantity);
        }}
      />
    </GroceryLayoutContext>,
  );
  return changes;
}

function stepperButton(name: StepperButton): HTMLButtonElement {
  return screen.getByRole<HTMLButtonElement>('button', { name });
}

/**
 * Taps One fewer, then One more, as a finger would whether or not either is
 * disabled: React runs no click handler of a disabled button.
 */
function tapBoth(): void {
  fireEvent.click(stepperButton('One fewer'));
  fireEvent.click(stepperButton('One more'));
}

/** Whether each button is disabled. */
function readDisabled() {
  return {
    fewer: stepperButton('One fewer').disabled,
    more: stepperButton('One more').disabled,
  };
}

describe('QuantityStepper', () => {
  it('shows the number between One fewer and One more, whose signs are − and +, in a group named Quantity', () => {
    renderStepper(5);

    const group = screen.getByRole('group', { name: 'Quantity' });

    expect({
      text: group.textContent,
      fewer: within(group).getByRole('button', { name: 'One fewer' })
        .textContent,
      more: within(group).getByRole('button', { name: 'One more' }).textContent,
    }).toEqual({ text: 'Quantity−5+', fewer: '−', more: '+' });
  });

  it('says a new number in a polite live region, which is no status', () => {
    renderStepper(5);

    const number = screen.getByText('5');

    expect({
      live: number.getAttribute('aria-live'),
      statuses: screen.queryAllByRole('status'),
    }).toEqual({ live: 'polite', statuses: [] });
  });

  it('steps one down and one up from 5', () => {
    const changes = renderStepper(5);

    tapBoth();

    expect({ changes, disabled: readDisabled() }).toEqual({
      changes: [4, 6],
      disabled: { fewer: false, more: false },
    });
  });

  it.each([
    {
      value: 1,
      only: 'up',
      changes: [2],
      disabled: { fewer: true, more: false },
    },
    {
      value: 99,
      only: 'down',
      changes: [98],
      disabled: { fewer: false, more: true },
    },
  ])(
    'steps only $only from $value, an end of what quantitySchema takes',
    ({ value, changes, disabled }) => {
      const given = renderStepper(value);

      tapBoth();

      expect({ changes: given, disabled: readDisabled() }).toEqual({
        changes,
        disabled,
      });
    },
  );

  it("steps 150, which a newer server's row can hold, down to 99 and never up", () => {
    const changes = renderStepper(150);

    tapBoth();

    expect({ changes, disabled: readDisabled() }).toEqual({
      changes: [99],
      disabled: { fewer: false, more: true },
    });
  });
});
