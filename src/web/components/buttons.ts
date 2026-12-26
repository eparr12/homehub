import { FOCUS_RING } from './focus-ring.ts';

// The looks of the phone's buttons, and of the grocery view's on the wall,
// defined once so that the views can't drift apart. Each use adds the touch
// target its screen needs (WEB-7). Every pair they draw is one that
// themes.test.ts checks already (WEB-6).

/** The button that does what a form, a view or a note is for, such as Add or Reload: the surface on text. */
export const BUTTON = `rounded-lg bg-text px-4 font-semibold text-surface ${FOCUS_RING} focus-visible:outline-offset-2`;

/** A button beside it, such as Back to the list: the text on the raised surface, edged in text-muted. */
export const QUIET_BUTTON = `rounded-lg border-2 border-text-muted bg-surface-raised font-semibold ${FOCUS_RING} focus-visible:outline-offset-2`;
