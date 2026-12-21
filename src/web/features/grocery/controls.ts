import { FOCUS_RING } from '../../components/focus-ring.ts';

// The looks of the grocery view's controls. Each use adds the touch target its
// screen needs, from useLayoutStyles (WEB-7). Every pair they draw is one that
// themes.test.ts checks already (WEB-6).

/** A text field's or a select's: the text on the raised surface, edged in text-muted. */
export const FIELD = `w-full rounded-lg border-2 border-text-muted bg-surface-raised px-3 ${FOCUS_RING} focus-visible:outline-offset-2`;

/** The button that does what a form or a view is for, such as Add: the surface on text. */
export const BUTTON = `rounded-lg bg-text px-4 font-semibold text-surface ${FOCUS_RING} focus-visible:outline-offset-2`;

/** A button beside it, such as Back to the list: the text on the raised surface, edged as a field is. */
export const QUIET_BUTTON = `rounded-lg border-2 border-text-muted bg-surface-raised font-semibold ${FOCUS_RING} focus-visible:outline-offset-2`;
