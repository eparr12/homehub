import { Navigate, useMatch } from 'react-router';
import { OPEN_PHOTO_PATH, PHOTOS_PATH } from './paths.ts';

/**
 * Replaces a phone view that failed to render. It sits inside the phone
 * layout, so the navigation stays and leads to the other views (WEB-9). At an
 * open photo's address the navigation is out of reach, so that address first
 * gives way to the gallery's, where the view is tried again.
 */
export function ViewError() {
  const isPhotoOpen = useMatch(OPEN_PHOTO_PATH) !== null;
  if (isPhotoOpen) return <Navigate to={PHOTOS_PATH} replace />;
  return (
    <>
      <h1 className="text-3xl font-semibold">Something went wrong</h1>
      <p className="mt-2 text-text-muted">
        This view stopped working. Pick a view below to try again.
      </p>
    </>
  );
}
