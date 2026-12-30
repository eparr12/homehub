import { createContext, useContext } from 'react';
import { FIELDS_ON_A_LINE } from './controls.ts';

/** The screen the grocery view is drawn for. */
export type GroceryLayout = 'phone' | 'wall';

/** Hands the screen that GroceryView is drawn for to what it holds. */
export const GroceryLayoutContext = createContext<GroceryLayout | null>(null);

/** What differs between the screens: a section's heading level, and the classes that size and lay out the view. */
export interface LayoutStyles {
  /**
   * A section's heading, a level below the screen's title: the h1 of the
   * phone's view, or the h2 of the wall's card.
   */
  readonly sectionHeading: 'h2' | 'h3';
  /** The view's text. */
  readonly text: string;
  /** The sync line, quieter than the rest. */
  readonly quiet: string;
  /** What keeps the list where it is as the sync line grows. */
  readonly syncLine: string;
  /** A section's heading. */
  readonly heading: string;
  /** What makes a control a touch target: 48 px tall on the phone, 64 on the wall (WEB-7). */
  readonly target: string;
  /** A square touch target, for a button that shows a sign in place of words. */
  readonly squareTarget: string;
  /** The space between a row's checkbox and its text, and above and below them. */
  readonly row: string;
  /** A row's checkbox. */
  readonly checkbox: string;
  /** The view's root, a column of where the sync stands, the alert and what the device shows. */
  readonly view: string;
  /** What the device shows, under the alert, with the gap above it. */
  readonly fill: string;
  /** The add form. */
  readonly addForm: string;
  /** The add form once there's a store to pick: on the wall, with a column for that. */
  readonly addFormWithStore: string;
  /** Around the add form's Category and Store: a line that they share on the phone, and on the wall two of the row's controls. */
  readonly categoryAndStore: string;
  /** Where the add form says what it added: under Add on the phone, and on the wall in one line beside the heading, so that it takes no height from the staples and the list. */
  readonly addFormStatus: string;
  /** What lines Add up with the fields beside it, under their labels. */
  readonly besideFields: string;
  /** The edit sheet. */
  readonly sheet: string;
}

// The phone's page scrolls, and its view is one column. The wall's page never
// scrolls (WEB-10): its view fills the open card, every block from the root
// down to the staples' frame and the list's takes what's left of its parent's
// height, and can take less than its content (min-h-0), so that each frame
// scrolls by itself. The add form is one row under its heading, so that the
// staples and the list start in the screen's upper half, above a touch
// keyboard.
const LAYOUT_STYLES: Readonly<Record<GroceryLayout, LayoutStyles>> = {
  phone: {
    sectionHeading: 'h2',
    text: 'text-base',
    quiet: 'text-sm',
    // Always two lines tall, because a tap on a row has it say on a second one
    // that a change waits, and the rows have to stay under the finger. It takes
    // half a line from the gap above it, and half from the one below, in fill.
    syncLine: '-mt-[0.5lh] flex min-h-[2lh] items-center',
    heading: 'text-xl font-semibold',
    target: 'min-h-12',
    squareTarget: 'size-12',
    row: 'gap-3 py-2',
    checkbox: 'size-6',
    view: 'flex flex-col',
    fill: 'mt-1.5',
    addForm: 'flex flex-col gap-4',
    addFormWithStore: 'flex flex-col gap-4',
    categoryAndStore: FIELDS_ON_A_LINE,
    addFormStatus: '',
    besideFields: '',
    sheet: '',
  },
  wall: {
    sectionHeading: 'h3',
    text: 'text-2xl',
    quiet: 'text-xl',
    syncLine: '',
    heading: 'text-3xl font-semibold',
    target: 'min-h-16',
    squareTarget: 'size-16',
    row: 'gap-4 py-3',
    checkbox: 'size-10',
    view: 'flex min-h-0 flex-1 flex-col',
    fill: 'mt-4 flex min-h-0 flex-1 flex-col',
    // Name, Category, the stepper, Notes and Add, and Store after Category
    // once there's one to pick. Each starts at the row's top, so that the
    // name's question under its field moves none of them.
    addForm:
      'grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto_minmax(0,2fr)_auto] items-start gap-x-6 gap-y-4',
    addFormWithStore:
      'grid grid-cols-[minmax(0,2fr)_repeat(2,minmax(0,1fr))_auto_minmax(0,2fr)_auto] items-start gap-x-6 gap-y-4',
    categoryAndStore: 'contents',
    addFormStatus:
      'col-start-2 -col-end-1 row-start-1 line-clamp-1 self-center',
    // Below a label's line and the gap under it, as the fields are.
    besideFields: 'mt-[calc(1lh+0.25rem)]',
    sheet: 'max-w-3xl',
  },
};

/** The screen the grocery view is drawn for, from the nearest GroceryLayoutContext. */
export function useGroceryLayout(): GroceryLayout {
  const layout = useContext(GroceryLayoutContext);
  if (layout === null) {
    throw new Error('useGroceryLayout needs a GroceryLayoutContext above it');
  }
  return layout;
}

/** What differs between the screens, for the one the grocery view is drawn for. */
export function useLayoutStyles(): LayoutStyles {
  return LAYOUT_STYLES[useGroceryLayout()];
}
