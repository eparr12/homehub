import type { ListedPhoto } from '../../data/photo-list.ts';
import { type Slide, takeTurn, type Turn, type Waits } from './turns.ts';

/** What the rotation needs from its caller (TS-11). */
export interface PhotoRotationDependencies {
  /**
   * Loads a photo's image, by the photo's ID, and answers whether it can be
   * shown now. It never rejects.
   */
  readonly loadPhoto: (id: string) => Promise<boolean>;
  /** A number from 0 up to 1 by chance, as Math.random() gives. */
  readonly random: () => number;
}

/** What the rotation goes by, as it is now. */
export interface RotationInput {
  /** The photos in the list, the newest last. */
  readonly photos: readonly ListedPhoto[];
  /** The keys of the themes that are active. */
  readonly activeThemes: readonly string[];
  /**
   * When this turn started. Any other number is another turn, an earlier one
   * too, as after a clock that was set back.
   */
  readonly turnStart: number;
}

/** What the wall shows of the photos, one slide after another. */
export interface PhotoRotation {
  /** Tells the rotation what it goes by now, as often as the caller likes. */
  readonly update: (input: RotationInput) => void;
  /**
   * What's on the wall: undefined until the first slide has loaded, and again
   * once the list is empty, and null when the list has photos and none of them
   * could be loaded.
   */
  readonly slide: () => Slide | null | undefined;
  /**
   * Calls onChange each time that slide() has changed, until the function that
   * it returns is called.
   */
  readonly subscribe: (onChange: () => void) => () => void;
}

/**
 * Creates the rotation. It loads each slide as soon as the one before it
 * shows, so that no change waits on the network, and changes when a new turn
 * starts, or once the next slide has loaded if that's later.
 */
export function createPhotoRotation({
  loadPhoto,
  random,
}: PhotoRotationDependencies): PhotoRotation {
  let photos: readonly ListedPhoto[] = [];
  let activeThemes: readonly string[] = [];
  let turnStart: number | undefined;

  let shown: Slide | null | undefined;
  let waits: Waits | undefined;
  // The turn to take next, once its slide has loaded.
  let next: Turn | undefined;
  // Whether what's on the wall has had its turn, or has left the list.
  let isDue = false;
  let isLooking = false;
  const listeners = new Set<() => void>();

  function show(slide: Slide | null | undefined): void {
    if (slide === shown) return;
    shown = slide;
    for (const listener of listeners) listener();
  }

  /** Whether every photo of the slide is still in the list. */
  function isListed(slide: Slide): boolean {
    return slide.every(({ id }) => photos.some((photo) => photo.id === id));
  }

  /** Shows the next slide once it's due and there, and looks for one while there's none. */
  function moveOn(): void {
    if (isDue && next !== undefined) {
      const { slide } = next;
      // Only now, so that a slide that never shows costs no photo its place.
      waits = next.waits;
      next = undefined;
      isDue = false;
      show(slide);
    }
    // It never rejects, because loadPhoto doesn't.
    if (next === undefined && !isLooking) void lookAhead();
  }

  /**
   * Loads the next slide, and picks another for as long as one of its photos
   * can't be loaded, or has left the list meanwhile. When no photo can be, it
   * gives up until the next turn, or the next list.
   */
  async function lookAhead(): Promise<void> {
    isLooking = true;
    const onTheWall = new Set(shown?.map(({ id }) => id));
    const passedOver = new Set<string>();
    const pick = () =>
      takeTurn({ photos, activeThemes, waits, onTheWall, passedOver, random });
    for (let turn = pick(); turn !== undefined; turn = pick()) {
      const { slide } = turn;
      const canShow = await Promise.all(slide.map(({ id }) => loadPhoto(id)));
      const failed = slide.filter((_, i) => !canShow[i]);
      for (const { id } of failed) passedOver.add(id);
      if (failed.length === 0 && isListed(slide)) {
        isLooking = false;
        next = turn;
        moveOn();
        return;
      }
    }
    isLooking = false;
    if (photos.length === 0) show(undefined);
    else if (shown === undefined) show(null);
  }

  return {
    update: (input) => {
      const isNewTurn = input.turnStart !== turnStart;
      const isNewList = input.photos !== photos;
      ({ photos, activeThemes, turnStart } = input);
      if (next !== undefined && !isListed(next.slide)) next = undefined;
      if (isNewTurn || (shown && !isListed(shown))) isDue = true;
      // Only these give a photo that couldn't be loaded another try, so that a
      // caller can update as often as it likes.
      if (isNewTurn || isNewList) moveOn();
    },
    slide: () => shown,
    subscribe: (onChange) => {
      listeners.add(onChange);
      return () => {
        listeners.delete(onChange);
      };
    },
  };
}
