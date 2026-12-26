import type Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { openMigratedDatabase } from '../../test-support.ts';
import { createPhotosRepo, type Photo, type PhotosRepo } from './repo.ts';
import {
  createPhotosService,
  PHOTOS_PAGE_SIZE,
  type PhotosService,
  type PhotosServiceDependencies,
} from './service.ts';

// Made up, from a file that says nothing of the shot.
const BARE_PHOTO: Photo = {
  id: photoId(1),
  sha256: '1'.padStart(64, '0'),
  fileName: 'DSC_0007.jpg',
  takenLocal: null,
  width: 30,
  height: 20,
  camera: null,
  lens: null,
  focalLength: null,
  aperture: null,
  shutter: null,
  iso: null,
  keywords: [],
  isFavorite: false,
  createdAt: Temporal.Instant.from('2026-12-24T15:29:00.000Z'),
};

// How a photo can stand.
const SHOWN = { isFavorite: false, isRemoved: false };
const FAVORITE = { isFavorite: true, isRemoved: false };
const REMOVED = { isFavorite: true, isRemoved: true };

// More pages than any table here fills.
const MAX_PAGES = 5;

/** A UUIDv7 that sorts by `n`, as the photos do by when they were added. */
function photoId(n: number): string {
  return `01a2a6ea-94de-7047-b7ff-${n.toString(16).padStart(12, '0')}`;
}

/**
 * The service on an empty table, with a photo in no theme unless a test says.
 * `told` has the table's flags as they were each time it told onChanged.
 */
async function openService(
  findPhotoThemes: PhotosServiceDependencies['findPhotoThemes'] = () => [],
): Promise<{
  readonly db: Database.Database;
  readonly repo: PhotosRepo;
  readonly service: PhotosService;
  readonly told: readonly unknown[];
}> {
  const db = await openMigratedDatabase();
  const repo = createPhotosRepo(db);
  const told: unknown[] = [];
  const onChanged = (): void => {
    told.push(
      db.prepare('SELECT id, is_favorite, is_removed FROM photos').all(),
    );
  };
  const service = createPhotosService({ repo, findPhotoThemes, onChanged });
  return { db, repo, service, told };
}

/** Inserts photos 1 to `count`, in one transaction. */
function insertMany(
  db: Database.Database,
  repo: PhotosRepo,
  count: number,
): void {
  db.transaction(() => {
    for (let n = 1; n <= count; n += 1) {
      const sha256 = String(n).padStart(64, '0');
      repo.insertPhoto({ ...BARE_PHOTO, id: photoId(n), sha256 });
    }
  })();
}

/**
 * Asks as a device does, page after page, until there's no next one, and
 * returns how many photos each page had and the IDs that arrived.
 */
function listEverything(service: PhotosService): {
  readonly pages: readonly number[];
  readonly ids: readonly string[];
} {
  const pages: number[] = [];
  const ids: string[] = [];
  let after: string | undefined;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const { photos, next } = service.list(after);
    pages.push(photos.length);
    ids.push(...photos.map(({ id }) => id));
    if (next === null) break;
    after = next;
  }
  return { pages, ids };
}

describe('PHOTOS_PAGE_SIZE', () => {
  it('is 200', () => {
    expect(PHOTOS_PAGE_SIZE).toBe(200);
  });
});

describe('list', () => {
  it.each([
    { width: 6000, height: 4000, orientation: 'landscape' },
    { width: 4000, height: 6000, orientation: 'portrait' },
    { width: 3000, height: 3000, orientation: 'portrait' },
    { width: 3001, height: 3000, orientation: 'landscape' },
  ])(
    'calls a photo of $width by $height a $orientation',
    async ({ width, height, orientation }) => {
      const { repo, service } = await openService();
      repo.insertPhoto({ ...BARE_PHOTO, width, height });

      expect(service.list().photos).toMatchObject([{ orientation }]);
    },
  );

  // The function answers with what it was asked, so each photo shows its own.
  it("asks for each photo's themes with its time and its keywords", async () => {
    const { repo, service } = await openService((takenLocal, keywords) => [
      `taken ${String(takenLocal)}`,
      ...keywords,
    ]);
    repo.insertPhoto({
      ...BARE_PHOTO,
      takenLocal: '2026-11-22T16:17:14',
      keywords: ['Christmas', 'Lake'],
    });
    repo.insertPhoto({
      ...BARE_PHOTO,
      id: photoId(2),
      sha256: '2'.padStart(64, '0'),
    });

    expect(service.list().photos.map(({ themes }) => themes)).toEqual([
      ['taken 2026-11-22T16:17:14', 'Christmas', 'Lake'],
      ['taken null'],
    ]);
  });

  it('answers no photos and no next page from an empty table', async () => {
    const { service } = await openService();

    expect(service.list()).toEqual({ photos: [], next: null });
  });

  it('answers a page of exactly 200 photos, and no next one', async () => {
    const { db, repo, service } = await openService();
    insertMany(db, repo, 200);

    const { photos, next } = service.list();

    expect({ count: photos.length, next }).toEqual({ count: 200, next: null });
  });

  it('answers 401 photos in three pages, each photo once and in order', async () => {
    const { db, repo, service } = await openService();
    insertMany(db, repo, 401);

    expect(listEverything(service)).toEqual({
      pages: [200, 200, 1],
      ids: Array.from({ length: 401 }, (_, index) => photoId(index + 1)),
    });
  });
});

describe('change', () => {
  it.each([
    {
      what: 'a heart',
      before: SHOWN,
      change: { isFavorite: true },
      flags: FAVORITE,
    },
    {
      what: 'a heart taken away',
      before: FAVORITE,
      change: { isFavorite: false },
      flags: SHOWN,
    },
    {
      what: 'a removal',
      before: FAVORITE,
      change: { isRemoved: true },
      flags: REMOVED,
    },
    {
      what: 'a photo put back',
      before: REMOVED,
      change: { isRemoved: false },
      flags: FAVORITE,
    },
    {
      what: 'a heart for a photo that has one',
      before: FAVORITE,
      change: { isFavorite: true },
      flags: FAVORITE,
    },
  ])(
    'stores $what, tells of it once after that, and answers with how the photo stands now',
    async ({ before, change, flags }) => {
      const { repo, service, told } = await openService();
      repo.insertPhoto(BARE_PHOTO);
      repo.changePhoto(photoId(1), before);

      const answer = service.change(photoId(1), change);

      const stored = {
        id: photoId(1),
        is_favorite: Number(flags.isFavorite),
        is_removed: Number(flags.isRemoved),
      };
      expect({ answer, told }).toEqual({ answer: flags, told: [[stored]] });
    },
  );

  it("answers undefined for a photo that isn't there, and tells nobody", async () => {
    const { repo, service, told } = await openService();
    repo.insertPhoto(BARE_PHOTO);

    const flags = service.change(photoId(2), { isRemoved: true });

    expect({ flags, told }).toEqual({ flags: undefined, told: [] });
  });
});
