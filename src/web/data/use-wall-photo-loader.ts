import { useAppData } from './app-data.ts';
import type { LoadWallPhoto } from './wall-photo-loader.ts';

/** The loader that brings each of the wall's photos ahead of its turn, for the rotation. */
export function useWallPhotoLoader(): LoadWallPhoto {
  return useAppData().loadWallPhoto;
}
