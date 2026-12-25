import {
  type ReactNode,
  useEffect,
  useState,
  useSyncExternalStore,
} from 'react';
import type { ListedPhoto } from '../../data/photo-list.ts';
import { readActiveThemes } from '../../data/theme-answer.ts';
import { useClockStep } from '../../data/use-clock-step.ts';
import { usePhotos } from '../../data/use-photos.ts';
import { useThemeAnswer } from '../../data/use-theme-answer.ts';
import { useWallPhotoLoader } from '../../data/use-wall-photo-loader.ts';
import {
  PhotoRotationContext,
  usePhotoRotation,
} from './photo-rotation-context.ts';
import { createPhotoRotation } from './photo-rotation.ts';
import { type PhotoPlace, PhotoSlides } from './PhotoSlides.tsx';
import type { Slide } from './turns.ts';

/** How long each slide has the wall. */
const TURN_MS = 30_000;

/** Holds the wall's one rotation, so that the open card shows the very slide that's on the card. */
export function PhotoRotationProvider({
  children,
}: {
  readonly children: ReactNode;
}) {
  const loadPhoto = useWallPhotoLoader();
  const [rotation] = useState(() =>
    createPhotoRotation({ loadPhoto, random: Math.random }),
  );
  return (
    <PhotoRotationContext value={rotation}>{children}</PhotoRotationContext>
  );
}

/**
 * What the wall's Photos card shows. It also keeps the rotation going, for the
 * open card too, because the grid stays in the page under an open card.
 */
export function WallPhotoTile() {
  const rotation = usePhotoRotation();
  const photos = usePhotos();
  const answer = useThemeAnswer();
  const turnStart = useClockStep(TURN_MS);
  useEffect(() => {
    // The first slide waits until both have been read, so that it goes by the
    // active themes too.
    if (!photos || answer === undefined) return;
    const activeThemes = answer === null ? [] : readActiveThemes(answer);
    rotation.update({ photos, activeThemes, turnStart });
  }, [rotation, photos, answer, turnStart]);
  return <SlideOrMessage place="card" photos={photos} />;
}

/** What the open Photos card shows: the card's slide, larger. */
export function WallOpenPhotos() {
  return <SlideOrMessage place="openCard" photos={usePhotos()} />;
}

const MESSAGE_STYLES: Readonly<Record<PhotoPlace, string>> = {
  card: 'p-8 text-2xl text-text-muted',
  openCard: 'flex-1 p-12 text-3xl text-text-muted',
};

interface SlideOrMessageProps {
  readonly place: PhotoPlace;
  /** The photos in the list, as usePhotos() has them. */
  readonly photos: readonly ListedPhoto[] | null | undefined;
}

/** The slide that's on the wall, or why there's none. */
function SlideOrMessage({ place, photos }: SlideOrMessageProps) {
  const rotation = usePhotoRotation();
  const slide = useSyncExternalStore(rotation.subscribe, rotation.slide);
  // First, because the rotation can hold on to a last photo for a moment.
  if (photos?.length !== 0 && slide) {
    return <PhotoSlides slide={slide} place={place} />;
  }
  return (
    <p role="status" className={MESSAGE_STYLES[place]}>
      {explainNoSlide(photos, slide)}
    </p>
  );
}

/** Why there's no slide to show. */
function explainNoSlide(
  photos: SlideOrMessageProps['photos'],
  slide: Slide | null | undefined,
): string {
  if (photos?.length === 0) {
    return 'No photos yet. One saved from Lightroom into the HomeHub inbox shows here within minutes.';
  }
  // The device has never had a list, or could load none of its photos.
  if (photos === null || slide === null) {
    return 'The photos appear once this device reaches the server.';
  }
  return 'Loading the photos…';
}
