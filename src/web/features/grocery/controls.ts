import { FOCUS_RING } from '../../components/focus-ring.ts';

// The looks of the grocery view's controls. Each use adds the touch target its
// screen needs, from useLayoutStyles (WEB-7). Every pair they draw is one that
// themes.test.ts checks already (WEB-6).

export { BUTTON, QUIET_BUTTON } from '../../components/buttons.ts';

/** A text field's or a select's: the text on the raised surface, edged in text-muted. */
export const FIELD = `w-full rounded-lg border-2 border-text-muted bg-surface-raised px-3 ${FOCUS_RING} focus-visible:outline-offset-2`;

/** Fields on one line, each as wide as the others, and one that's alone as wide as the line. */
export const FIELDS_ON_A_LINE = 'grid auto-cols-fr grid-flow-col gap-4';
