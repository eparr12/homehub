import { type ReactNode, useEffect, useRef } from 'react';
import { MAX_PHOTO_FILE_MB } from '../../../shared/photos.ts';
import { BUTTON } from '../../components/buttons.ts';
import {
  isOnItsWay,
  type PhotoUpload,
  type PhotoUploadStatus,
} from '../../data/photo-uploads.ts';
import { usePhotoUploads } from '../../data/use-photo-uploads.ts';
import { useFileDrop } from './use-file-drop.ts';

const STOPPED =
  "The upload has stopped, because it didn't go through. Try again once this device reaches HomeHub.";

const STATUS_TEXTS: Readonly<Record<PhotoUploadStatus, string>> = {
  waiting: 'Waiting',
  uploading: 'Uploading…',
  uploaded: 'Uploaded',
  'too-large': `Larger than ${String(MAX_PHOTO_FILE_MB)} MB`,
  'not-a-jpg': 'Not a JPG',
  unreadable: "Can't be read. If it's a folder, drop the photos in it.",
};

interface AddPhotosProps {
  /** The view's title, which the button stands beside. */
  readonly children: ReactNode;
}

/**
 * The view's title with a button that adds photos beside it, and under them how
 * each stands. While it's there, the whole page takes photos that are dropped on
 * it. The uploads are the page's, so they go on without this, and are here again
 * once it's back.
 */
export function AddPhotos({ children }: AddPhotosProps) {
  const { uploads, hasStopped, add, tryAgain, forgetEnded } = usePhotoUploads();
  const areFilesOver = useFileDrop(add);
  // As someone leaves the view.
  useEffect(() => forgetEnded, [forgetEnded]);
  return (
    // Narrow on a wide screen too, so that how a file stands is near its name.
    <div className="mb-4 max-w-xl">
      <div className="flex items-center justify-between gap-4">
        {children}
        <ChooserButton onChoose={add} />
      </div>
      <p className="hidden text-sm text-text-muted pointer-fine:block">
        Or drop JPGs anywhere on this page.
      </p>
      <p aria-live="polite" className="not-empty:mt-2">
        {hasStopped ? '' : describeUploads(uploads)}
      </p>
      {/* In the page from the start, because a screen reader reads out what
          fills a live region that's already there, and an alert only while it
          says something, because the view has others. */}
      <p
        role={hasStopped ? 'alert' : undefined}
        aria-live="assertive"
        className="font-semibold not-empty:mt-2"
      >
        {hasStopped && STOPPED}
      </p>
      {hasStopped && (
        <button
          type="button"
          onClick={tryAgain}
          className={`${BUTTON} mt-2 min-h-12`}
        >
          Try again
        </button>
      )}
      {uploads.length > 0 && <UploadList uploads={uploads} />}
      {areFilesOver && <DropFrame />}
    </div>
  );
}

/** How far the uploads are, and once all have ended, how many photos have gone up, if any. */
function describeUploads(uploads: readonly PhotoUpload[]): string {
  const onTheirWay = uploads.filter(isOnItsWay).length;
  if (onTheirWay > 0) {
    const current = uploads.length - onTheirWay + 1;
    return `Uploading ${String(current)} of ${String(uploads.length)}…`;
  }
  const uploaded = uploads.filter(({ status }) => status === 'uploaded').length;
  if (uploaded === 0) return '';
  return uploaded === 1
    ? '1 photo uploaded. It shows here within about a minute.'
    : `${String(uploaded)} photos uploaded. They show here within about a minute.`;
}

interface ChooserButtonProps {
  readonly onChoose: (files: readonly File[]) => void;
}

/** Opens the device's own chooser, for JPGs and for many at once. */
function ChooserButton({ onChoose }: ChooserButtonProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <>
      <button
        type="button"
        onClick={() => {
          inputRef.current?.click();
        }}
        className={`${BUTTON} min-h-12`}
      >
        Add photos
      </button>
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg"
        multiple
        hidden
        onChange={({ currentTarget: input }) => {
          // A list of our own, because emptying the input empties its list.
          onChoose([...(input.files ?? [])]);
          // Or the same file, picked again, would be no change.
          input.value = '';
        }}
      />
    </>
  );
}

function UploadList({ uploads }: { readonly uploads: readonly PhotoUpload[] }) {
  return (
    <ul aria-label="Uploads" className="mt-2 text-sm">
      {uploads.map(({ number, name, status }) => (
        <li
          key={number}
          className="flex justify-between gap-4 border-t border-border py-2"
        >
          <span className="truncate">{name}</span>
          <span className="max-w-3/5 shrink-0 text-right text-text-muted">
            {STATUS_TEXTS[status]}
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Shows while files are over the page. It's inside the grid's part, which an
 * open photo comes after and lies over, so it has to be higher than that. It
 * takes no pointer, so that nothing under it is left as it comes.
 */
function DropFrame() {
  return (
    <div className="pointer-events-none fixed inset-0 z-20 grid place-items-center border-8 border-accent">
      <p className="rounded-lg bg-text px-6 py-4 text-xl font-semibold text-surface">
        Drop the photos to add them.
      </p>
    </div>
  );
}
