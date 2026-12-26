import { useState } from 'react';

/** A screen's way to change a photo, one change at a time. */
export interface PhotoChanger {
  /** Whether a change is on its way. */
  readonly isOnItsWay: boolean;
  /** Whether the last change to end didn't go through. */
  readonly hasFailed: boolean;
  /**
   * Makes the change and answers whether it went through. While another is on
   * its way it does nothing, and answers no. It never rejects, because none of
   * the photos' actions does.
   */
  readonly run: (change: () => Promise<boolean>) => Promise<boolean>;
}

/** Runs a screen's changes to a photo, and keeps whether one is on its way and how the last one ended. */
export function usePhotoChange(): PhotoChanger {
  const [isOnItsWay, setIsOnItsWay] = useState(false);
  const [hasFailed, setHasFailed] = useState(false);
  const run = async (change: () => Promise<boolean>): Promise<boolean> => {
    if (isOnItsWay) return false;
    setIsOnItsWay(true);
    const wentThrough = await change();
    setIsOnItsWay(false);
    setHasFailed(!wentThrough);
    return wentThrough;
  };
  return { isOnItsWay, hasFailed, run };
}
