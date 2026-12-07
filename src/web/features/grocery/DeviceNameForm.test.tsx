import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { DeviceNameForm, suggestDeviceName } from './DeviceNameForm.tsx';
import { GroceryLayoutContext } from './layout.ts';

const HINT =
  'Each change says which device made it. Keep the name, or type another.';
const NAME_RULE = 'Use lowercase letters, digits and hyphens, 32 at the most.';
// deviceSchema's longest name, and one character more.
const LONGEST_NAME = 'a'.repeat(32);
const ONE_TOO_LONG = 'a'.repeat(33);

/**
 * Renders the form on the phone for shortName, keeping each name it saves in
 * saved, with a way to give it the short name that a first sync brings.
 */
function renderForm(shortName: string | undefined) {
  const saved: string[] = [];
  const form = (name: string | undefined) => (
    <GroceryLayoutContext value="phone">
      <DeviceNameForm
        shortName={name}
        onSave={(deviceName) => {
          saved.push(deviceName);
        }}
      />
    </GroceryLayoutContext>
  );
  const { rerender } = render(form(shortName));
  return {
    saved,
    learnShortName: (name: string) => {
      rerender(form(name));
    },
  };
}

function field(): HTMLInputElement {
  return screen.getByRole<HTMLInputElement>('textbox', {
    name: 'Device name',
  });
}

function type(value: string): void {
  fireEvent.change(field(), { target: { value } });
}

function save(): void {
  fireEvent.click(screen.getByRole('button', { name: 'Save the name' }));
}

/** The field's value, whether it's marked invalid, and the alert's text. */
function readForm() {
  return {
    value: field().value,
    isInvalid: field().getAttribute('aria-invalid'),
    alert: screen.getByRole('alert').textContent,
  };
}

describe('suggestDeviceName', () => {
  it.each([
    {
      case: 'alex on a phone',
      layout: 'phone',
      shortName: 'alex',
      name: 'alex-phone',
    },
    {
      case: 'sam on a phone',
      layout: 'phone',
      shortName: 'sam',
      name: 'sam-phone',
    },
    {
      case: 'a phone before its first sync',
      layout: 'phone',
      shortName: undefined,
      name: 'phone',
    },
    {
      case: 'alex on the wall',
      layout: 'wall',
      shortName: 'alex',
      name: 'wall',
    },
    {
      case: 'the wall before its first sync',
      layout: 'wall',
      shortName: undefined,
      name: 'wall',
    },
  ] as const)('suggests $name for $case', ({ layout, shortName, name }) => {
    expect(suggestDeviceName(layout, shortName)).toBe(name);
  });
});

describe('DeviceNameForm', () => {
  it('offers the suggestion in a form named by its heading, with the hint and nothing wrong yet', () => {
    renderForm('alex');

    const form = screen.getByRole('form', { name: 'Name this device' });

    expect({
      heading: within(form).getByRole('heading', { level: 2 }).textContent,
      hasHint: within(form).queryByText(HINT) !== null,
      maxLength: field().maxLength,
      ...readForm(),
    }).toEqual({
      heading: 'Name this device',
      hasHint: true,
      maxLength: 32,
      value: 'alex-phone',
      isInvalid: 'false',
      alert: '',
    });
  });

  it('saves the suggestion when nothing was typed', () => {
    const { saved } = renderForm('alex');

    save();

    expect(saved).toEqual(['alex-phone']);
  });

  it('keeps the browser from sending the form, which would load a new page', () => {
    renderForm('alex');
    const form = screen.getByRole('form', { name: 'Name this device' });

    // dispatchEvent answers false once a handler has called preventDefault().
    const isSent = fireEvent.submit(form);

    expect(isSent).toBe(false);
  });

  it('saves what was typed in place of the suggestion', () => {
    const { saved } = renderForm('alex');
    type('kitchen-tablet');

    save();

    expect(saved).toEqual(['kitchen-tablet']);
  });

  it('trims what was typed, lowercases it and puts one hyphen for each run of spaces, and clears the alert of a refused try', () => {
    const { saved } = renderForm('alex');
    type('alex_phone');
    save();
    const refused = readForm();
    type('  Sams  Old   Phone ');

    save();

    expect({ refused, saved, form: readForm() }).toEqual({
      refused: { value: 'alex_phone', isInvalid: 'true', alert: NAME_RULE },
      saved: ['sams-old-phone'],
      form: { value: '  Sams  Old   Phone ', isInvalid: 'false', alert: '' },
    });
  });

  it.each([
    { case: 'an empty field', typed: '' },
    { case: 'spaces alone', typed: '   ' },
    { case: 'an accented letter', typed: 'zoë-phone' },
    { case: 'an underscore', typed: 'alex_phone' },
    { case: '33 characters', typed: ONE_TOO_LONG },
  ])(
    'refuses $case, saying what a name may hold, and saves nothing',
    ({ typed }) => {
      const { saved } = renderForm('alex');
      type(typed);

      save();

      expect({ saved, form: readForm() }).toEqual({
        saved: [],
        form: { value: typed, isInvalid: 'true', alert: NAME_RULE },
      });
    },
  );

  it('takes a name of 32 characters', () => {
    const { saved } = renderForm('alex');
    type(LONGEST_NAME);

    save();

    expect({ saved, form: readForm() }).toEqual({
      saved: [LONGEST_NAME],
      form: { value: LONGEST_NAME, isInvalid: 'false', alert: '' },
    });
  });

  it('offers the short name the first sync brings while nothing was typed', () => {
    const { learnShortName } = renderForm(undefined);
    const before = field().value;

    learnShortName('alex');

    expect({ before, after: field().value }).toEqual({
      before: 'phone',
      after: 'alex-phone',
    });
  });

  it('keeps what was typed when the first sync brings the short name', () => {
    const { learnShortName } = renderForm(undefined);
    type('kitchen-tablet');

    learnShortName('alex');

    expect(field().value).toBe('kitchen-tablet');
  });
});
