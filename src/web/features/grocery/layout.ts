import { createContext, useContext } from 'react';

/** The screen the grocery view is drawn for. */
export type GroceryLayout = 'phone' | 'wall';

/** Hands the screen that GroceryView is drawn for to what it holds. */
export const GroceryLayoutContext = createContext<GroceryLayout | null>(null);

/** What differs between the screens: a section's heading level, and the classes that size the view. */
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
}

// The wall's are a first guess, which its view's tests draw with: build-plan
// step 2.6's part 5 draws the wall.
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
