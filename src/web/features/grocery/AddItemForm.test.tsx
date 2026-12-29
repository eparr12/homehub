import { fireEvent, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { createTestAppData } from '../../data/test-app-data.ts';
import { TEST_DEVICE_NAME, testId } from '../../data/test-support.ts';
import { AddItemForm } from './AddItemForm.tsx';
import { GroceryLayoutContext } from './layout.ts';
import { createSyncedTestApp, renderInApp } from './test-support.tsx';
import { useActionRunner } from './use-action-runner.ts';

// createTestClock's start, when createSyncedTestApp's sync settles and when
// an add that doesn't move the clock is made.
const CLOCK_START = '2026-11-28T16:10:00.000Z';
const NAME_MISSING = 'Give the item a name.';
const NOT_SET_UP =
  "This device can't change the list until it has a name and has synced once.";
// Every category's label, in GROCERY_CATEGORIES' order.
const CATEGORY_LABELS = [
  'Produce',
  'Bakery',
  'Deli',
  'Meat',
  'Dairy',
  'Frozen',
  'Pantry',
  'Snacks',
  'Beverages',
  'Household',
  'Personal care',
  'Other',
];

/**
 * The form on the phone, run as the view runs it, which holds its name, with
 * what the runner keeps to say beside it, in a paragraph that's no alert, so
 * that the form's is the only one.
 */
function FormInView() {
  const runner = useActionRunner();
  const [name, setName] = useState('');
  return (
    <GroceryLayoutContext value="phone">
      <AddItemForm run={runner.run} name={name} onNameChange={setName} />
      <p>{runner.problem}</p>
    </GroceryLayoutContext>
  );
}

function nameField(): HTMLInputElement {
  return screen.getByRole<HTMLInputElement>('textbox', { name: 'Name' });
}

function notesField(): HTMLInputElement {
  return screen.getByRole<HTMLInputElement>('textbox', { name: 'Notes' });
}

function categoryField(): HTMLSelectElement {
  return screen.getByRole<HTMLSelectElement>('combobox', { name: 'Category' });
}

function type(field: HTMLInputElement, value: string): void {
  fireEvent.change(field, { target: { value } });
}

/** Picks a category by its label, as a finger picks it from the list. */
function chooseCategory(label: string): void {
  const option = within(categoryField()).getByRole<HTMLOptionElement>(
    'option',
    { name: label },
  );
  option.selected = true;
  fireEvent.change(categoryField());
}

function stepUp(): void {
  fireEvent.click(screen.getByRole('button', { name: 'One more' }));
}

/** Taps Add, which a tap in Chromium focuses before it clicks. */
function tapAdd(): void {
  const add = screen.getByRole('button', { name: 'Add' });
  add.focus();
  fireEvent.click(add);
}

/** What the form shows: each field, as the category's label, and what it says. */
function readForm() {
  const quantity = screen.getByRole('group', { name: 'Quantity' });
  return {
    name: nameField().value,
    category: categoryField().selectedOptions[0]?.textContent,
    quantity: quantity.querySelector('[aria-live]')?.textContent,
    notes: notesField().value,
    isNameInvalid: nameField().getAttribute('aria-invalid'),
    alert: screen.getByRole('alert').textContent,
    status: screen.getByRole('status').textContent,
  };
}

/** Bread under Bakery, 3 of them, with the notes Sourdough, typed in. */
function fillInBread(): void {
  type(nameField(), 'Bread');
  chooseCategory('Bakery');
  stepUp();
  stepUp();
  type(notesField(), 'Sourdough');
}

describe('AddItemForm', () => {
  it('starts with no name, the first category, 1 and no notes, under its heading, asking and saying nothing', async () => {
    const app = await createSyncedTestApp([]);
    renderInApp(<FormInView />, app);

    const form = screen.getByRole('form', { name: 'Add an item' });

    expect({
      heading: within(form).getByRole('heading', { level: 2 }).textContent,
      ...readForm(),
    }).toEqual({
      heading: 'Add an item',
      name: '',
      category: 'Produce',
      quantity: '1',
      notes: '',
      isNameInvalid: 'false',
      alert: '',
      status: '',
    });
  });

  it("lists every category by its label, in the categories' order", async () => {
    const app = await createSyncedTestApp([]);
    renderInApp(<FormInView />, app);

    const options = within(categoryField()).getAllByRole('option');

    expect(options.map((option) => option.textContent)).toEqual(
      CATEGORY_LABELS,
    );
  });

  it('adds 3 Bread under Bakery with the notes Sourdough, and queues one AddItem for them', async () => {
    const app = await createSyncedTestApp([]);
    renderInApp(<FormInView />, app);
    fillInBread();

    tapAdd();

    await screen.findByText('Added Bread.');
    expect(await app.db.outbox.toArray()).toEqual([
      {
        seq: 1,
        intent: {
          intent: 'AddItem',
          // The action makes the item's ID first, then the mutation's.
          mutationId: testId(2),
          itemId: testId(1),
          occurredAt: CLOCK_START,
          device: TEST_DEVICE_NAME,
          name: 'Bread',
          category: 'bakery',
          quantity: 3,
          notes: 'Sourdough',
        },
      },
    ]);
  });

  it('adds an item from its name alone when the form is submitted, as Enter in a field does, with the first category, 1 and no notes', async () => {
    const app = await createSyncedTestApp([]);
    renderInApp(<FormInView />, app);
    type(nameField(), 'Kale');

    fireEvent.submit(screen.getByRole('form', { name: 'Add an item' }));

    await screen.findByText('Added Kale.');
    expect(await app.db.outbox.toArray()).toEqual([
      {
        seq: 1,
        intent: {
          intent: 'AddItem',
          mutationId: testId(2),
          itemId: testId(1),
          occurredAt: CLOCK_START,
          device: TEST_DEVICE_NAME,
          name: 'Kale',
          category: 'produce',
          quantity: 1,
          notes: '',
        },
      },
    ]);
  });

  it('keeps the browser from sending the form, which would load a new page', async () => {
    const app = await createSyncedTestApp([]);
    renderInApp(<FormInView />, app);
    const form = screen.getByRole('form', { name: 'Add an item' });

    // dispatchEvent answers false once a handler has called preventDefault().
    // With no name, nothing runs after the submit.
    const isSent = fireEvent.submit(form);

    expect(isSent).toBe(false);
  });

  it('says what it added, trimmed, then empties the name, the quantity and the notes, keeps the category and focuses the name', async () => {
    const app = await createSyncedTestApp([]);
    renderInApp(<FormInView />, app);
    type(nameField(), '  Bread  ');
    chooseCategory('Bakery');
    stepUp();
    type(notesField(), 'Sourdough');

    tapAdd();

    await screen.findByText('Added Bread.');
    expect({
      ...readForm(),
      isNameFocused: document.activeElement === nameField(),
    }).toEqual({
      name: '',
      category: 'Bakery',
      quantity: '1',
      notes: '',
      isNameInvalid: 'false',
      alert: '',
      status: 'Added Bread.',
      isNameFocused: true,
    });
  });

  it.each([
    { case: 'an empty name', typed: '' },
    { case: 'a name of spaces alone', typed: '   ' },
  ])(
    'asks for a name in an alert that describes the field, adds nothing and focuses the name, for $case',
    async ({ typed }) => {
      const app = await createSyncedTestApp([]);
      const addItem = vi.spyOn(app.actions, 'addItem');
      renderInApp(<FormInView />, app);
      type(nameField(), typed);

      tapAdd();

      const alert = screen.getByRole('alert');
      expect({
        calls: addItem.mock.calls,
        isNameInvalid: nameField().getAttribute('aria-invalid'),
        describedBy: nameField().getAttribute('aria-describedby'),
        alert: alert.textContent,
        isNameFocused: document.activeElement === nameField(),
      }).toEqual({
        calls: [],
        isNameInvalid: 'true',
        describedBy: alert.id,
        alert: NAME_MISSING,
        isNameFocused: true,
      });
    },
  );

  it('queues one AddItem for two taps on Add before the first add is saved, and leaves the name focused', async () => {
    const app = await createSyncedTestApp([]);
    renderInApp(<FormInView />, app);
    type(nameField(), 'Bread');

    // fake-indexeddb answers in setImmediate, which neither tap waits for, so
    // the first add is still out as the second tap comes.
    tapAdd();
    tapAdd();
    const isNameFocused = document.activeElement === nameField();

    await screen.findByText('Added Bread.');
    const queued = await app.db.outbox.toArray();
    expect({
      queued: queued.map(({ intent }) => intent.intent),
      isNameFocused,
    }).toEqual({ queued: ['AddItem'], isNameFocused: true });
  });

  it('stops asking for a name once an item is added', async () => {
    const app = await createSyncedTestApp([]);
    renderInApp(<FormInView />, app);
    tapAdd();
    const asked = screen.getByRole('alert').textContent;
    type(nameField(), 'Bread');

    tapAdd();

    await screen.findByText('Added Bread.');
    expect({
      asked,
      isNameInvalid: nameField().getAttribute('aria-invalid'),
      alert: screen.getByRole('alert').textContent,
    }).toEqual({ asked: NAME_MISSING, isNameInvalid: 'false', alert: '' });
  });

  it('stops saying what it added once a name is missing', async () => {
    const app = await createSyncedTestApp([]);
    renderInApp(<FormInView />, app);
    type(nameField(), 'Bread');
    tapAdd();
    await screen.findByText('Added Bread.');

    tapAdd();

    expect({
      alert: screen.getByRole('alert').textContent,
      status: screen.getByRole('status').textContent,
    }).toEqual({ alert: NAME_MISSING, status: '' });
  });

  it('keeps everything typed when the add was turned down, as on a device that has never synced', async () => {
    const app = createTestAppData();
    renderInApp(<FormInView />, app);
    fillInBread();

    tapAdd();

    await screen.findByText(NOT_SET_UP);
    expect(readForm()).toEqual({
      name: 'Bread',
      category: 'Bakery',
      quantity: '3',
      notes: 'Sourdough',
      isNameInvalid: 'false',
      alert: '',
      status: '',
    });
  });

  it('limits the name to 80 characters and the notes to 500, as the shared schemas do', async () => {
    const app = await createSyncedTestApp([]);
    renderInApp(<FormInView />, app);

    expect({
      name: nameField().maxLength,
      notes: notesField().maxLength,
    }).toEqual({ name: 80, notes: 500 });
  });
});
