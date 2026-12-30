import type { ReactNode } from 'react';
import { focusOnMount } from '../../components/focus-on-mount.ts';
import { FOCUS_RING } from '../../components/focus-ring.ts';
import { useLayoutStyles } from './layout.ts';

interface SheetHeadingProps {
  /** What the section that it labels finds it by, for one that labels any. */
  readonly id?: string;
  /** Whether it takes the focus as it mounts, as a sheet's does. */
  readonly takesFocus?: boolean;
  readonly children: ReactNode;
}

/**
 * The heading of a sheet, or of a trip: it takes the focus as the sheet opens,
 * from the button that opened it, which is gone by then. A long name in it goes
 * on to the next line.
 */
export function SheetHeading({
  id,
  takesFocus = true,
  children,
}: SheetHeadingProps) {
  const styles = useLayoutStyles();
  const { sectionHeading: Heading } = styles;
  return (
    <Heading
      id={id}
      ref={takesFocus ? focusOnMount : undefined}
      tabIndex={-1}
      className={`${styles.heading} wrap-break-word ${FOCUS_RING} focus-visible:outline-offset-2`}
    >
      {children}
    </Heading>
  );
}
