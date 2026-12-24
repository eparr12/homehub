import { useCallback, useSyncExternalStore } from 'react';
import { useAppData } from './app-data.ts';

/**
 * The time on the data layer's clock, in milliseconds since the epoch, cut to
 * the start of its step of stepMs, and moved on as each new step begins until
 * the component unmounts (TS-8).
 *
 * The steps count from the epoch, where useNow's count from the mount, so
 * every component and every device moves on at one moment. Local midnight
 * begins one too, as long as they fit evenly into a quarter of an hour: every
 * time zone is a whole number of quarters away from UTC.
 */
export function useClockStep(stepMs: number): number {
  const { now } = useAppData();
  const subscribe = useCallback(
    (onStep: () => void) => {
      let timer: ReturnType<typeof setTimeout>;
      // Each wait is measured on the clock again, never as one whole step: a
      // phone holds a frozen page's timers back while its clock runs on.
      const waitForNextStep = () => {
        timer = setTimeout(
          () => {
            onStep();
            waitForNextStep();
          },
          stepMs - (now() % stepMs),
        );
      };
      waitForNextStep();
      return () => {
        clearTimeout(timer);
      };
    },
    [now, stepMs],
  );
  return useSyncExternalStore(subscribe, () => {
    const time = now();
    return time - (time % stepMs);
  });
}
