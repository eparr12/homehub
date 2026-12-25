import { createContext, useContext } from 'react';
import type { PhotoRotation } from './photo-rotation.ts';

/** Hands the wall's one rotation to the Photos card and to the open one. */
export const PhotoRotationContext = createContext<PhotoRotation | null>(null);

/** The wall's one rotation, from the nearest PhotoRotationContext. */
export function usePhotoRotation(): PhotoRotation {
  const rotation = useContext(PhotoRotationContext);
  if (rotation === null) {
    throw new Error('usePhotoRotation needs a PhotoRotationContext above it');
  }
  return rotation;
}
