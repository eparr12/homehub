import type Database from 'better-sqlite3';
import { z } from 'zod';
import type { PhotoMetadata } from './metadata.ts';

/** A photo whose files the server has made. */
export interface Photo extends PhotoMetadata {
  readonly id: string;
  /** Its original file's, in lowercase hex. */
  readonly sha256: string;
  /** The name that its file had in the inbox. */
  readonly fileName: string;
  /** Its size as it's seen, upright. */
  readonly width: number;
  readonly height: number;
  readonly isFavorite: boolean;
  /** When the server added it. */
  readonly createdAt: Temporal.Instant;
}

/** What tells whether a new file is another save of a photo. */
export type ShownPhoto = Pick<Photo, 'id' | 'fileName' | 'isFavorite'>;

/** What the photo list is made of. */
export type ListedPhoto = Pick<
  Photo,
  | 'id'
  | 'takenLocal'
  | 'width'
  | 'height'
  | 'camera'
  | 'focalLength'
  | 'aperture'
  | 'shutter'
  | 'iso'
  | 'keywords'
  | 'isFavorite'
>;

/** The photos table's reads and writes. */
export interface PhotosRepo {
  /**
   * The ID of the photo made from the file with this hash, removed or not, or
   * undefined when there's none.
   */
  readonly findIdBySha256: (sha256: string) => string | undefined;
  /** The photos taken at this second that haven't been removed, by ID. */
  readonly listShownTakenAt: (takenLocal: string) => readonly ShownPhoto[];
  /**
   * The photos after this ID that haven't been removed, at most `limit` of
   * them, by ID, which is the order they were added in (TS-9). Every ID comes
   * after ''.
   */
  readonly listShownAfter: (
    id: string,
    limit: number,
  ) => readonly ListedPhoto[];
  /** Adds a photo to the rotation. A second one of the same file throws. */
  readonly insertPhoto: (photo: Photo) => void;
  /** Takes a photo out of the rotation. Its row and its files stay. */
  readonly removePhoto: (id: string) => void;
}

// A photos row as the INSERT below writes it. better-sqlite3 binds no boolean,
// so a flag is 0 or 1 (DATA-3). is_removed isn't here: a new photo is in the
// rotation.
interface PhotoRow {
  readonly id: string;
  readonly sha256: string;
  readonly file_name: string;
  readonly taken_local: string | null;
  readonly width: number;
  readonly height: number;
  readonly camera: string | null;
  readonly lens: string | null;
  readonly focal_length: number | null;
  readonly aperture: number | null;
  readonly shutter: string | null;
  readonly iso: number | null;
  readonly keywords: string;
  readonly is_favorite: 0 | 1;
  readonly created_at: number;
}

type ShownPhotoRow = Pick<PhotoRow, 'id' | 'file_name' | 'is_favorite'>;

type ListedPhotoRow = Pick<
  PhotoRow,
  | 'id'
  | 'taken_local'
  | 'width'
  | 'height'
  | 'camera'
  | 'focal_length'
  | 'aperture'
  | 'shutter'
  | 'iso'
  | 'keywords'
  | 'is_favorite'
>;

// The keywords column's JSON (TS-5).
const keywordsSchema = z.array(z.string());

const SELECT_ID_BY_SHA256_SQL = 'SELECT id FROM photos WHERE sha256 = ?';

/**
 * listShownTakenAt's query, exported so that a test can read its plan. It
 * finds the second in photos_by_taken_local (DATA-8), then sorts the few
 * photos that one second can hold, which is also why it has no LIMIT (SRV-7).
 */
export const SHOWN_TAKEN_AT_SQL = `
  SELECT id, file_name, is_favorite
  FROM photos
  WHERE taken_local = ? AND is_removed = 0
  ORDER BY id`;

/**
 * listShownAfter's query, exported so that a test can read its plan. It starts
 * at the ID in the primary key's own index, whose order is the list's, so
 * nothing scans or sorts (DATA-8).
 */
export const SHOWN_AFTER_SQL = `
  SELECT id, taken_local, width, height, camera, focal_length, aperture,
    shutter, iso, keywords, is_favorite
  FROM photos
  WHERE id > ? AND is_removed = 0
  ORDER BY id
  LIMIT ?`;

// A plain INSERT, never OR IGNORE or OR REPLACE, so that a second photo of one
// file throws.
const INSERT_PHOTO_SQL = `
  INSERT INTO photos (
    id, sha256, file_name, taken_local, width, height, camera, lens,
    focal_length, aperture, shutter, iso, keywords, is_favorite, is_removed,
    created_at
  ) VALUES (
    :id, :sha256, :file_name, :taken_local, :width, :height, :camera, :lens,
    :focal_length, :aperture, :shutter, :iso, :keywords, :is_favorite, 0,
    :created_at
  )`;

const REMOVE_PHOTO_SQL = 'UPDATE photos SET is_removed = 1 WHERE id = ?';

/**
 * Creates the photos repo: the SQL for photos, and no rules (ARCH-5). Its
 * caller runs writes that belong together inside one db.transaction() of its
 * own (DATA-7). It prepares each statement once, here, and preparing one
 * before its table exists throws, so `db` must be one that migrate() has run
 * on.
 */
export function createPhotosRepo(db: Database.Database): PhotosRepo {
  const selectId = db.prepare<[string], Pick<PhotoRow, 'id'>>(
    SELECT_ID_BY_SHA256_SQL,
  );
  const selectShown = db.prepare<[string], ShownPhotoRow>(SHOWN_TAKEN_AT_SQL);
  const selectShownAfter = db.prepare<[string, number], ListedPhotoRow>(
    SHOWN_AFTER_SQL,
  );
  const insertRow = db.prepare<PhotoRow>(INSERT_PHOTO_SQL);
  const removeRow = db.prepare<[string]>(REMOVE_PHOTO_SQL);
  return {
    findIdBySha256: (sha256) => selectId.get(sha256)?.id,
    listShownTakenAt: (takenLocal) =>
      selectShown.all(takenLocal).map((row) => ({
        id: row.id,
        fileName: row.file_name,
        isFavorite: row.is_favorite === 1,
      })),
    listShownAfter: (id, limit) =>
      selectShownAfter.all(id, limit).map(toListedPhoto),
    insertPhoto: (photo) => {
      insertRow.run(toRow(photo));
    },
    removePhoto: (id) => {
      removeRow.run(id);
    },
  };
}

function toListedPhoto(row: ListedPhotoRow): ListedPhoto {
  return {
    id: row.id,
    takenLocal: row.taken_local,
    width: row.width,
    height: row.height,
    camera: row.camera,
    focalLength: row.focal_length,
    aperture: row.aperture,
    shutter: row.shutter,
    iso: row.iso,
    keywords: keywordsSchema.parse(JSON.parse(row.keywords)),
    isFavorite: row.is_favorite === 1,
  };
}

function toRow(photo: Photo): PhotoRow {
  return {
    id: photo.id,
    sha256: photo.sha256,
    file_name: photo.fileName,
    taken_local: photo.takenLocal,
    width: photo.width,
    height: photo.height,
    camera: photo.camera,
    lens: photo.lens,
    focal_length: photo.focalLength,
    aperture: photo.aperture,
    shutter: photo.shutter,
    iso: photo.iso,
    keywords: JSON.stringify(photo.keywords),
    is_favorite: photo.isFavorite ? 1 : 0,
    created_at: photo.createdAt.epochMilliseconds,
  };
}
