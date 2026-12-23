import { createContext, useContext } from 'react';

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
  /** A block between the view's root and the list's frame. */
  readonly fill: string;
  /** The add form. */
  readonly addForm: string;
  /** What gives a part of the add form a line of its own beside a row of fields: its heading and its status. */
  readonly ownRow: string;
  /** What lines Add up with the fields beside it, under their labels. */
  readonly besideFields: string;
  /** What holds the list's sections. */
  readonly sections: string;
  /** The edit sheet. */
  readonly sheet: string;
}

// The phone's page scrolls, and its view is one column. The wall's page never
// scrolls (WEB-10): its view fills the open card, every block from the root
// down to the list's frame a column that takes what's left of its parent's
// height, and can take less than its content (min-h-0), so that the frame
// scrolls by itself. The add form is a row of five under its heading, so that
// the list starts in the screen's upper half, above a touch keyboard, and the
// list is three columns that no section breaks across. The columns have no
// height of their own: columns in a box with a height overflow sideways
// (CLAUDE.md).
const LAYOUT_STYLES: Readonly<Record<GroceryLayout, LayoutStyles>> = {
  phone: {
    sectionHeading: 'h2',
    text: 'text-base',
    quiet: 'text-sm',
    heading: 'text-xl font-semibold',
    target: 'min-h-12',
    squareTarget: 'size-12',
    row: 'gap-3 py-2',
    checkbox: 'size-6',
    view: 'flex flex-col',
    fill: '',
    addForm: 'flex flex-col gap-4',
    ownRow: '',
    besideFields: '',
    sections: 'flex flex-col gap-6',
    sheet: '',
  },
  wall: {
    sectionHeading: 'h3',
    text: 'text-2xl',
    quiet: 'text-xl',
    heading: 'text-3xl font-semibold',
    target: 'min-h-16',
    squareTarget: 'size-16',
    row: 'gap-4 py-3',
    checkbox: 'size-10',
    view: 'flex min-h-0 flex-1 flex-col',
    fill: 'flex min-h-0 flex-1 flex-col',
    // Name, Category, the stepper, Notes and Add. Each starts at the row's
    // top, so that the name's question under its field moves none of them.
    addForm:
      'grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto_minmax(0,2fr)_auto] items-start gap-x-6 gap-y-4',
    ownRow: 'col-span-full',
    // Below a label's line and the gap under it, as the fields are.
    besideFields: 'mt-[calc(1lh+0.25rem)]',
    sections: 'columns-3 gap-x-12 space-y-6 *:break-inside-avoid',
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
