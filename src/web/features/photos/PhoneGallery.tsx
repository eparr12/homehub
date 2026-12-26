import { type Ref, useId, useState } from 'react';
import { Link, useMatches, useOutlet } from 'react-router';
import { photoImagePath } from '../../../shared/photos.ts';
import { BUTTON } from '../../components/buttons.ts';
import { FOCUS_RING } from '../../components/focus-ring.ts';
import type { ListedPhoto } from '../../data/photo-list.ts';
import { usePhotoActions } from '../../data/use-photo-actions.ts';
import { usePhotos } from '../../data/use-photos.ts';
import { AddPhotos } from './AddPhotos.tsx';
import { Heart } from './Heart.tsx';
import {
  LOADING_PHOTOS,
  namePhoto,
  NO_PHOTOS,
  NOT_CHANGED,
  PHOTOS_OUT_OF_REACH,
} from './messages.ts';
import { FROM_THE_GRID, type OpenPhotoContext } from './OpenPhoto.tsx';
import { usePhotoChange } from './use-photo-change.ts';

/**
 * The photos that the note and the focus are for. One state, because a Put back
 * that goes through changes both, or neither once the note is another photo's.
 */
interface LastPhotos {
  /** The photo that was removed last, until it's put back. */
  readonly removedId?: string;
  /** The photo that was open or put back last. */
  readonly lastId?: string;
}

/**
 * The phone's second view: every photo in the rotation, the newest first, below
 * the title and what adds more, and over them the one whose address is open. The
 * grid stays in the page under it, out of reach, so that it's scrolled where it
 * was once the photo has closed.
 *
 * Closing a photo gives the focus back to its thumbnail, or, once it has been
 * removed, to Put back in the note at the grid's end. Put back gives it to the
 * thumbnail of the photo that came back.
 */
export function PhoneGallery() {
  const photos = usePhotos();
  const [{ removedId, lastId }, setLastPhotos] = useState<LastPhotos>({});
  // The child route's, because only a photo's address has one.
  const openId = useMatches().at(-1)?.params.id;
  if (openId !== undefined && openId !== lastId) {
    setLastPhotos({ removedId, lastId: openId });
  }
  const closedId = openId === undefined ? lastId : undefined;
  const openPhoto = useOutlet({
    photos,
    onRemoved: (id) => {
      setLastPhotos((last) => ({ ...last, removedId: id }));
    },
  } satisfies OpenPhotoContext);
  return (
    <>
      <div inert={openId !== undefined}>
        <AddPhotos>
          <h1 className="text-3xl font-semibold">Photos</h1>
        </AddPhotos>
        {photos && photos.length > 0 ? (
          <Grid
            photos={photos}
            // A removed photo can still be in the list for a moment, while the
            // focus is on Put back.
            focusedId={closedId === removedId ? undefined : closedId}
          />
        ) : (
          <p role="status" className="text-text-muted">
            {explainNoPhotos(photos)}
          </p>
        )}
        {removedId !== undefined && (
          <RemovedNote
            key={removedId}
            id={removedId}
            putBackRef={removedId === closedId ? focusInPlace : undefined}
            onPutBack={() => {
              // Another photo can have been removed meanwhile.
              setLastPhotos((last) =>
                last.removedId === removedId ? { lastId: removedId } : last,
              );
            }}
          />
        )}
      </div>
      {openPhoto}
    </>
  );
}

/** Why there's no photo to show, as the wall's card says it. */
function explainNoPhotos(
  photos: readonly ListedPhoto[] | null | undefined,
): string {
  if (photos === undefined) return LOADING_PHOTOS;
  return photos === null ? PHOTOS_OUT_OF_REACH : NO_PHOTOS;
}

/**
 * A ref callback that focuses its element and scrolls nothing. Defined once, as
 * focusOnMount is, so that React calls it only as an element gets it. A Link
 * undoes that: it gives its <a> a new ref at every render, which calls this one
 * again.
 */
function focusInPlace(element: HTMLElement | null): void {
  element?.focus({ preventScroll: true });
}

/**
 * The same for the link in an <li>, from the <li>'s ref. On the Link itself,
 * every change of the list took the focus back from wherever it had gone.
 */
function focusLinkInPlace(item: HTMLElement | null): void {
  focusInPlace(item?.querySelector('a') ?? null);
}

interface GridProps {
  /** At least one, the newest last. */
  readonly photos: readonly ListedPhoto[];
  /** The photo whose thumbnail takes the focus. */
  readonly focusedId: string | undefined;
}

function Grid({ photos, focusedId }: GridProps) {
  return (
    <ul className="grid grid-cols-3 gap-2">
      {photos
        .map((photo, index) => (
          <li
            key={photo.id}
            ref={photo.id === focusedId ? focusLinkInPlace : undefined}
          >
            <Thumbnail photo={photo} name={namePhoto(photos, index)} />
          </li>
        ))
        .toReversed()}
    </ul>
  );
}

interface ThumbnailProps {
  readonly photo: ListedPhoto;
  readonly name: string;
}

/** A photo cut to a square, which leads to the whole one, with a small heart in its corner when it's a favorite. */
function Thumbnail({ photo, name }: ThumbnailProps) {
  return (
    <Link
      to={photo.id}
      state={FROM_THE_GRID}
      aria-label={photo.isFavorite ? `${name}, a favorite` : name}
      className={`relative block rounded-lg bg-surface-raised ${FOCUS_RING} focus-visible:outline-offset-2`}
    >
      <img
        src={photoImagePath(photo.id, 'thumb')}
        alt=""
        // As it comes near the screen.
        loading="lazy"
        // A dragged picture brings a file, and dropped here by accident ours
        // would be on the list as no JPG, because it's WebP.
        draggable={false}
        className="aspect-square w-full rounded-lg object-cover"
      />
      {photo.isFavorite && (
        <span className="absolute right-1 bottom-1 rounded-full bg-placard p-1 text-placard-text">
          <Heart isFilled />
        </span>
      )}
    </Link>
  );
}

interface RemovedNoteProps {
  /** The photo that was removed. */
  readonly id: string;
  readonly putBackRef: Ref<HTMLButtonElement> | undefined;
  /** Called once the photo has been put back. */
  readonly onPutBack: () => void;
}

/**
 * Says that a photo was removed, and puts it back. It lies at the end of the
 * grid, and stays above the navigation however far the grid is scrolled.
 */
function RemovedNote({ id, putBackRef, onPutBack }: RemovedNoteProps) {
  const actions = usePhotoActions();
  const { isOnItsWay, hasFailed, run } = usePhotoChange();
  const textId = useId();
  const putBack = async (): Promise<void> => {
    if (await run(() => actions.putBack(id))) onPutBack();
  };
  return (
    // The navigation is 57 px high, and 8 px of the page's own come before it.
    <div className="sticky bottom-[calc(65px+env(safe-area-inset-bottom))] mt-4 rounded-lg border border-border bg-surface-raised p-2 pl-4">
      <p role="alert" className="font-semibold">
        {hasFailed && NOT_CHANGED}
      </p>
      <div className="flex items-center justify-between gap-4">
        <p id={textId}>Photo removed.</p>
        <button
          type="button"
          ref={putBackRef}
          aria-describedby={textId}
          // Never disabled, which would drop the focus (CLAUDE.md).
          aria-disabled={isOnItsWay}
          onClick={() => {
            // Voided because run() never rejects.
            void putBack();
          }}
          className={`${BUTTON} min-h-12 aria-disabled:opacity-40`}
        >
          Put back
        </button>
      </div>
    </div>
  );
}
