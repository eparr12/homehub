import { useSyncExternalStore } from 'react';
import { useAppData } from './app-data.ts';
import type { PhotoUploads, PhotoUploadsState } from './photo-uploads.ts';

/** How the page's uploads stand, and what a screen can do with them. */
export type PhotoUploader = PhotoUploadsState &
  Pick<PhotoUploads, 'add' | 'tryAgain' | 'forgetEnded'>;

/** The page's uploads, a screen's only way to add a photo (WEB-4). */
export function usePhotoUploads(): PhotoUploader {
  const { state, subscribe, add, tryAgain, forgetEnded } =
    useAppData().photoUploads;
  const { uploads, hasStopped } = useSyncExternalStore(subscribe, state);
  return { uploads, hasStopped, add, tryAgain, forgetEnded };
}
