import {
  type ReactNode,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from 'react';
import {
  useLocation,
  useNavigate,
  useOutletContext,
  useParams,
} from 'react-router';
import { photoImagePath } from '../../../shared/photos.ts';
import { QUIET_BUTTON } from '../../components/buttons.ts';
import { focusOnMount } from '../../components/focus-on-mount.ts';
import type { ListedPhoto } from '../../data/photo-list.ts';
import { usePhotoActions } from '../../data/use-photo-actions.ts';
import { Heart } from './Heart.tsx';
import { namePhoto, NOT_CHANGED } from './messages.ts';
import { describePhoto } from './placard.ts';
import { usePhotoChange } from './use-photo-change.ts';

/** The state of an address that the grid's own link opened: a step back from it is the grid. */
export const FROM_THE_GRID = 'from the grid';

const A_STEP_BACK = -1;

/** What the gallery hands the photo that's open over it. */
export interface OpenPhotoContext {
  /** The photos in the list, as the gallery has read them, so that the photo is there at once. */
  readonly photos: readonly ListedPhoto[] | null | undefined;
  /** Called with the ID of a photo that was removed here, even once it's closed. */
  readonly onRemoved: (id: string) => void;
}

/**
 * The photo at the address, over the whole screen. One that isn't in the list,
 * or has left it, gives way to the grid. Until the list has been read, nothing
 * shows.
 */
export function OpenPhoto() {
  const { photos, onRemoved } = useOutletContext<OpenPhotoContext>();
  const { id } = useParams();
  const close = useCloseOnce();
  const photo = photos?.find((listed) => listed.id === id);
  const isMissing = photos !== undefined && photo === undefined;
  const giveWay = useEffectEvent(close);
  useEffect(() => {
    if (isMissing) giveWay();
  }, [isMissing]);
  if (!photos || photo === undefined) return null;
  return (
    <PhotoView
      key={photo.id}
      photo={photo}
      name={namePhoto(photos, photos.indexOf(photo))}
      onClose={close}
      onRemoved={() => {
        onRemoved(photo.id);
        close();
      }}
    />
  );
}

/**
 * Closes the open photo: a step back when the grid opened it, and the grid in
 * its place when a link did, so that Back never opens it again.
 *
 * Once, whoever asks. A second tap on Close, the list without the photo after
 * its Remove, or a Remove that goes through once the photo has been closed
 * would each step back again, out of the gallery.
 */
function useCloseOnce(): () => void {
  const navigate = useNavigate();
  const location = useLocation();
  const isClosedRef = useRef(false);
  // For each step in the history, by its key: two taps on a thumbnail at once
  // open its photo twice, and closing the second leads to the first.
  useEffect(() => {
    isClosedRef.current = false;
    return () => {
      isClosedRef.current = true;
    };
  }, [location.key]);
  return () => {
    if (isClosedRef.current) return;
    isClosedRef.current = true;
    // Voided because nothing here can fail: no route has a loader.
    void (location.state === FROM_THE_GRID
      ? navigate(A_STEP_BACK)
      : navigate('..', { replace: true }));
  };
}

interface PhotoViewProps {
  readonly photo: ListedPhoto;
  readonly name: string;
  readonly onClose: () => void;
  /** Called once Remove has gone through. */
  readonly onRemoved: () => void;
}

/**
 * The photo above its placard's lines and its three buttons, or beside them
 * with the phone on its side, where the photo has the screen's whole height and
 * an alert takes the lines' place for want of room.
 *
 * Favorite and Remove are aria-disabled while a change is on its way, never
 * disabled: the focus is on one of them then, and would drop to the page's body
 * (CLAUDE.md).
 */
function PhotoView({ photo, name, onClose, onRemoved }: PhotoViewProps) {
  const actions = usePhotoActions();
  const { isOnItsWay, hasFailed, run } = usePhotoChange();
  const remove = async (): Promise<void> => {
    if (await run(() => actions.remove(photo.id))) onRemoved();
  };
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={name}
      // Over the navigation, which is sticky and comes later in the page.
      className="fixed inset-0 z-10 flex flex-col bg-surface pt-[env(safe-area-inset-top)] pl-[env(safe-area-inset-left)] landscape:flex-row"
    >
      <WholePhoto id={photo.id} />
      <div className="flex flex-col justify-between gap-3 p-3 pr-[max(0.75rem,env(safe-area-inset-right))] pb-[max(0.75rem,env(safe-area-inset-bottom))] text-sm landscape:box-content landscape:w-38">
        <div>
          <div className={hasFailed ? 'landscape:hidden' : ''}>
            {describePhoto(photo)?.map((line, index) => (
              // By its place, because two lines can be alike.
              <p
                key={index}
                className="line-clamp-1 wrap-break-word landscape:line-clamp-2"
              >
                {line}
              </p>
            ))}
          </div>
          <p role="alert" className="font-semibold">
            {hasFailed && NOT_CHANGED}
          </p>
        </div>
        <div className="grid grid-cols-3 gap-2 landscape:grid-cols-1">
          <PhotoButton
            isPressed={photo.isFavorite}
            isDisabled={isOnItsWay}
            onTap={() => {
              // Voided because run() never rejects.
              void run(() => actions.setFavorite(photo.id, !photo.isFavorite));
            }}
          >
            <Heart isFilled={photo.isFavorite} />
            Favorite
          </PhotoButton>
          <PhotoButton
            isDisabled={isOnItsWay}
            onTap={() => {
              // Voided because run() never rejects.
              void remove();
            }}
          >
            Remove
          </PhotoButton>
          <PhotoButton isFocusedFirst onTap={onClose}>
            Close
          </PhotoButton>
        </div>
      </div>
    </div>
  );
}

// Never cut, however the screen is shaped.
const WHOLE = 'absolute inset-0 size-full object-contain';

/**
 * The photo's thumbnail, and its wall version over it once that has come, which
 * without a signal may be never. What we know of the photo is in its placard,
 * so neither has a text of its own. Neither can be dragged, as in the grid.
 */
function WholePhoto({ id }: { readonly id: string }) {
  const [hasWallVersion, setHasWallVersion] = useState(false);
  return (
    <div className="relative min-h-0 min-w-0 flex-1">
      <img
        src={photoImagePath(id, 'thumb')}
        alt=""
        draggable={false}
        className={WHOLE}
      />
      <img
        src={photoImagePath(id, 'wall')}
        alt=""
        draggable={false}
        hidden={!hasWallVersion}
        onLoad={() => {
          setHasWallVersion(true);
        }}
        className={WHOLE}
      />
    </div>
  );
}

interface PhotoButtonProps {
  readonly onTap: () => void;
  readonly isPressed?: boolean;
  readonly isDisabled?: boolean;
  /** Whether it takes the focus as the photo opens. */
  readonly isFocusedFirst?: boolean;
  readonly children: ReactNode;
}

function PhotoButton({
  onTap,
  isPressed,
  isDisabled,
  isFocusedFirst = false,
  children,
}: PhotoButtonProps) {
  return (
    <button
      type="button"
      ref={isFocusedFirst ? focusOnMount : undefined}
      aria-pressed={isPressed}
      aria-disabled={isDisabled}
      onClick={onTap}
      className={`${QUIET_BUTTON} flex min-h-12 items-center justify-center gap-1.5 text-base aria-disabled:opacity-40`}
    >
      {children}
    </button>
  );
}
