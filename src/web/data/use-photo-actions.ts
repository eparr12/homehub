import { useAppData } from './app-data.ts';
import type { PhotoActions } from './photo-actions.ts';

/** The photos' actions, a screen's only way to change a photo (WEB-4). */
export function usePhotoActions(): PhotoActions {
  return useAppData().photoActions;
}
