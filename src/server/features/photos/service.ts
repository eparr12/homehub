import type { PhotoChange, PhotoFlags } from '../../../shared/photos.ts';
import type { ListedPhoto, PhotosRepo } from './repo.ts';

/** The most photos that one page of the list has. */
export const PHOTOS_PAGE_SIZE = 200;

// Every ID comes after it.
const BEFORE_EVERY_ID = '';

/**
 * A photo as the devices get it: what the rotation, the gallery and the
 * placard need, and nothing more of it (SEC-6).
 */
export interface PhotoInList {
  readonly id: string;
  readonly orientation: 'landscape' | 'portrait';
  readonly isFavorite: boolean;
  /** The keys of the themes that it belongs to, each once, sorted. */
  readonly themes: readonly string[];
  readonly camera: string | null;
  /** In millimeters. */
  readonly focalLength: number | null;
  /** The f-number. */
  readonly aperture: number | null;
  /** In seconds, such as 1/250 or 0.5. */
  readonly shutter: string | null;
  readonly iso: number | null;
  readonly keywords: readonly string[];
}

/** The answer of GET /api/photos: a page of the photos in the rotation. */
export interface PhotosPage {
  /** By ID, which is the order they were added in. */
  readonly photos: readonly PhotoInList[];
  /** The ID that the next page comes after, or null when this is the last. */
  readonly next: string | null;
}

/** What the photos service needs from its caller (TS-11). */
export interface PhotosServiceDependencies {
  readonly repo: PhotosRepo;
  /** The keys of the themes that a photo belongs to: the themes feature's. */
  readonly findPhotoThemes: (
    takenLocal: string | null,
    keywords: readonly string[],
  ) => readonly string[];
  /** Told of each change once it's stored, so that every device asks again. */
  readonly onChanged: () => void;
}

/** What the photos' routes ask for (ARCH-5). */
export interface PhotosService {
  /** The page that comes after a photo's ID, or the first. */
  readonly list: (after?: string) => PhotosPage;
  /**
   * Changes a photo's flags as far as the change names them, tells onChanged,
   * and answers with both as they are now. For an ID that no photo has it
   * answers undefined, and tells nobody.
   */
  readonly change: (id: string, change: PhotoChange) => PhotoFlags | undefined;
}

/** Creates the photos service: what the devices get of the photos and change. */
export function createPhotosService({
  repo,
  findPhotoThemes,
  onChanged,
}: PhotosServiceDependencies): PhotosService {
  const toPhotoInList = (photo: ListedPhoto): PhotoInList => ({
    id: photo.id,
    // A square one counts as a portrait, because two of them side by side fill
    // the wall better than one alone.
    orientation: photo.width > photo.height ? 'landscape' : 'portrait',
    isFavorite: photo.isFavorite,
    // For each answer, never stored, so that a new rule reaches every photo.
    themes: findPhotoThemes(photo.takenLocal, photo.keywords),
    camera: photo.camera,
    focalLength: photo.focalLength,
    aperture: photo.aperture,
    shutter: photo.shutter,
    iso: photo.iso,
    keywords: photo.keywords,
  });
  return {
    list: (after = BEFORE_EVERY_ID) => {
      // One more than a page has, which tells whether another page follows.
      const found = repo.listShownAfter(after, PHOTOS_PAGE_SIZE + 1);
      const photos = found.slice(0, PHOTOS_PAGE_SIZE).map(toPhotoInList);
      const lastId = photos.at(-1)?.id ?? null;
      return { photos, next: found.length > PHOTOS_PAGE_SIZE ? lastId : null };
    },
    change: (id, change) => {
      const flags = repo.changePhoto(id, change);
      // Also when the photo stood so already, which one UPDATE can't tell: a
      // device that asks once more finds the list that it has.
      if (flags !== undefined) onChanged();
      return flags;
    },
  };
}
