import type Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { openMigratedDatabase } from '../../test-support.ts';
import {
  createPhotosRepo,
  type Photo,
  type PhotosRepo,
  SHOWN_AFTER_SQL,
  SHOWN_TAKEN_AT_SQL,
} from './repo.ts';

const TAKEN_LOCAL = '2026-11-22T16:17:14';
const A_SECOND_LATER = '2026-11-22T16:17:15';

// Made up, with everything a photo can have, and no two values alike where
// their types allow it, so that a value in another column shows.
const FULL_PHOTO: Photo = {
  id: 'photo-1',
  sha256: 'a1b2c3d4'.repeat(8),
  fileName: 'IMG_0042.JPG',
  takenLocal: TAKEN_LOCAL,
  width: 6000,
  height: 4000,
  camera: 'Made-up Camera',
  lens: 'Made-up 24-70mm',
  focalLength: 45.5,
  aperture: 2.8,
  shutter: '1/250',
  iso: 400,
  keywords: ['fall', 'Lake'],
  isFavorite: true,
  createdAt: Temporal.Instant.from('2026-12-24T15:30:12.345Z'),
};
const FULL_ROW = {
  id: 'photo-1',
  sha256: 'a1b2c3d4'.repeat(8),
  file_name: 'IMG_0042.JPG',
  taken_local: '2026-11-22T16:17:14',
  width: 6000,
  height: 4000,
  camera: 'Made-up Camera',
  lens: 'Made-up 24-70mm',
  focal_length: 45.5,
  aperture: 2.8,
  shutter: '1/250',
  iso: 400,
  keywords: '["fall","Lake"]',
  is_favorite: 1,
  is_removed: 0,
  // 2026-12-24T15:30:12.345Z
  created_at: 1798126212345,
};

// From a file that says nothing of the shot.
const BARE_PHOTO: Photo = {
  id: 'photo-2',
  sha256: 'e5f60718'.repeat(8),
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
const BARE_ROW = {
  id: 'photo-2',
  sha256: 'e5f60718'.repeat(8),
  file_name: 'DSC_0007.jpg',
  taken_local: null,
  width: 30,
  height: 20,
  camera: null,
  lens: null,
  focal_length: null,
  aperture: null,
  shutter: null,
  iso: null,
  keywords: '[]',
  is_favorite: 0,
  is_removed: 0,
  // 2026-12-24T15:29:00.000Z
  created_at: 1798126140000,
};

// More than any test here inserts.
const MANY = 10;

interface PlanLine {
  readonly detail: string;
}

async function openRepo(): Promise<{
  readonly db: Database.Database;
  readonly repo: PhotosRepo;
}> {
  const db = await openMigratedDatabase();
  return { db, repo: createPhotosRepo(db) };
}

/** Inserts photo-4, photo-2, photo-1 and photo-3, in that order. */
function insertFour(repo: PhotosRepo): void {
  for (const n of [4, 2, 1, 3]) {
    const digit = String(n);
    repo.insertPhoto({
      ...BARE_PHOTO,
      id: `photo-${digit}`,
      sha256: digit.repeat(64),
    });
  }
}

/** Every photo's row by its columns' names, by ID. */
function photoRows(db: Database.Database): unknown[] {
  return db.prepare('SELECT * FROM photos ORDER BY id').all();
}

describe('insertPhoto', () => {
  it.each([
    { what: 'with everything', photo: FULL_PHOTO, row: FULL_ROW },
    { what: 'with nothing but its size', photo: BARE_PHOTO, row: BARE_ROW },
  ])('stores a photo $what whole, in the rotation', async ({ photo, row }) => {
    const { db, repo } = await openRepo();

    repo.insertPhoto(photo);

    expect(photoRows(db)).toEqual([row]);
  });

  it('throws on a second photo of one file, and keeps the first', async () => {
    const { db, repo } = await openRepo();
    repo.insertPhoto(FULL_PHOTO);

    expect(() => {
      repo.insertPhoto({ ...BARE_PHOTO, sha256: FULL_PHOTO.sha256 });
    }).toThrow('UNIQUE constraint failed: photos.sha256');
    expect(photoRows(db)).toEqual([FULL_ROW]);
  });
});

describe('findBySha256', () => {
  // toStrictEqual, so that a value more fails, even one that's undefined.
  it.each([
    {
      what: 'a favorite with a date',
      photo: FULL_PHOTO,
      found: {
        id: 'photo-1',
        fileName: 'IMG_0042.JPG',
        takenLocal: '2026-11-22T16:17:14',
        isFavorite: true,
        isRemoved: false,
      },
    },
    {
      what: 'a photo with no heart and no date',
      photo: BARE_PHOTO,
      found: {
        id: 'photo-2',
        fileName: 'DSC_0007.jpg',
        takenLocal: null,
        isFavorite: false,
        isRemoved: false,
      },
    },
  ])(
    'finds $what by the file that it was made from, of two photos',
    async ({ photo, found }) => {
      const { repo } = await openRepo();
      repo.insertPhoto(FULL_PHOTO);
      repo.insertPhoto(BARE_PHOTO);

      expect(repo.findBySha256(photo.sha256)).toStrictEqual(found);
    },
  );

  it('finds a photo that is out of the rotation, and says so', async () => {
    const { repo } = await openRepo();
    repo.insertPhoto(FULL_PHOTO);
    repo.changePhoto('photo-1', { isRemoved: true });

    expect(repo.findBySha256(FULL_PHOTO.sha256)).toStrictEqual({
      id: 'photo-1',
      fileName: 'IMG_0042.JPG',
      takenLocal: '2026-11-22T16:17:14',
      isFavorite: true,
      isRemoved: true,
    });
  });

  it('finds nothing for a file that no photo was made from', async () => {
    const { repo } = await openRepo();
    repo.insertPhoto(FULL_PHOTO);

    expect(repo.findBySha256(BARE_PHOTO.sha256)).toBeUndefined();
  });
});

describe('listShownTakenAt', () => {
  // photo-2 goes in first, and is the first by name and by created_at too, so
  // that no order but the one by ID passes.
  it('lists the photos of that second by ID, a favorite and one that is none, and not one of the next second', async () => {
    const { repo } = await openRepo();
    repo.insertPhoto({
      ...BARE_PHOTO,
      id: 'photo-3',
      sha256: 'c'.repeat(64),
      takenLocal: A_SECOND_LATER,
    });
    repo.insertPhoto({ ...BARE_PHOTO, takenLocal: TAKEN_LOCAL });
    repo.insertPhoto(FULL_PHOTO);

    expect(repo.listShownTakenAt(TAKEN_LOCAL)).toEqual([
      { id: 'photo-1', fileName: 'IMG_0042.JPG', isFavorite: true },
      { id: 'photo-2', fileName: 'DSC_0007.jpg', isFavorite: false },
    ]);
  });

  it('leaves out a photo that has been removed', async () => {
    const { repo } = await openRepo();
    repo.insertPhoto(FULL_PHOTO);
    repo.insertPhoto({ ...BARE_PHOTO, takenLocal: TAKEN_LOCAL });
    repo.changePhoto('photo-1', { isRemoved: true });

    expect(repo.listShownTakenAt(TAKEN_LOCAL)).toEqual([
      { id: 'photo-2', fileName: 'DSC_0007.jpg', isFavorite: false },
    ]);
  });
});

describe("listShownTakenAt's query", () => {
  // SQLite's docs say the plan's wording can change between releases, so this
  // reads only what matters: the index is named, and nothing scans.
  it('searches photos_by_taken_local and never scans', async () => {
    const { db } = await openRepo();

    const plan = db
      .prepare<[string], PlanLine>(`EXPLAIN QUERY PLAN ${SHOWN_TAKEN_AT_SQL}`)
      .all(TAKEN_LOCAL)
      .map(({ detail }) => detail);

    expect({
      namesTheIndex: plan.some((line) =>
        line.includes('USING INDEX photos_by_taken_local'),
      ),
      scans: plan.filter((line) => /\bSCAN\b/.test(line)),
    }).toEqual({ namesTheIndex: true, scans: [] });
  });
});

describe('listShownAfter', () => {
  // toStrictEqual, so that a value more, such as the lens or the file's name,
  // fails, even one that's undefined.
  it('lists what the photo list is made of, for a photo with everything and one with nothing', async () => {
    const { repo } = await openRepo();
    repo.insertPhoto(FULL_PHOTO);
    repo.insertPhoto(BARE_PHOTO);

    expect(repo.listShownAfter('', MANY)).toStrictEqual([
      {
        id: 'photo-1',
        takenLocal: TAKEN_LOCAL,
        width: 6000,
        height: 4000,
        camera: 'Made-up Camera',
        focalLength: 45.5,
        aperture: 2.8,
        shutter: '1/250',
        iso: 400,
        keywords: ['fall', 'Lake'],
        isFavorite: true,
      },
      {
        id: 'photo-2',
        takenLocal: null,
        width: 30,
        height: 20,
        camera: null,
        focalLength: null,
        aperture: null,
        shutter: null,
        iso: null,
        keywords: [],
        isFavorite: false,
      },
    ]);
  });

  it.each([
    { what: 'every photo', after: '', limit: MANY, listed: [1, 2, 3, 4] },
    { what: 'the rest', after: 'photo-1', limit: MANY, listed: [2, 3, 4] },
    {
      what: 'as many as asked for',
      after: 'photo-1',
      limit: 2,
      listed: [2, 3],
    },
    { what: 'nothing', after: 'photo-4', limit: MANY, listed: [] },
  ])(
    "lists $what after '$after', at most $limit, by ID and not as they were inserted",
    async ({ after, limit, listed }) => {
      const { repo } = await openRepo();
      insertFour(repo);

      expect(repo.listShownAfter(after, limit).map(({ id }) => id)).toEqual(
        listed.map((n) => `photo-${String(n)}`),
      );
    },
  );

  // One photo would come, not two, if a removed one took a place in the page.
  it('leaves out a photo that has been removed, and still lists as many as asked for', async () => {
    const { repo } = await openRepo();
    insertFour(repo);
    repo.changePhoto('photo-2', { isRemoved: true });

    const photos = repo.listShownAfter('photo-1', 2);

    expect(photos.map(({ id }) => id)).toEqual(['photo-3', 'photo-4']);
  });

  // The table holds the column to JSON, and only the schema to a list of texts
  // (TS-5).
  it('throws on keywords that are JSON and no list of texts', async () => {
    const { db, repo } = await openRepo();
    repo.insertPhoto(FULL_PHOTO);
    db.prepare("UPDATE photos SET keywords = '[400]'").run();

    expect(() => repo.listShownAfter('', MANY)).toThrow(z.ZodError);
  });
});

describe("listShownAfter's query", () => {
  // As above, only what matters of the plan: it starts at the ID in the
  // primary key's own index, and nothing scans or sorts.
  it("searches the primary key's index by the ID, and never scans or sorts", async () => {
    const { db } = await openRepo();

    const plan = db
      .prepare<[string, number], PlanLine>(
        `EXPLAIN QUERY PLAN ${SHOWN_AFTER_SQL}`,
      )
      .all('photo-1', MANY)
      .map(({ detail }) => detail);

    expect({
      searchesById: plan.some((line) =>
        line.includes('USING INDEX sqlite_autoindex_photos_1 (id>?)'),
      ),
      scansOrSorts: plan.filter((line) =>
        /\bSCAN\b|\bTEMP B-TREE\b/.test(line),
      ),
    }).toEqual({ searchesById: true, scansOrSorts: [] });
  });
});

describe('changePhoto', () => {
  // The other photo is neither a favorite nor out, so that a change that
  // reached it as well would show.
  it.each([
    {
      what: "takes a photo's heart away",
      before: { is_favorite: 1, is_removed: 0 },
      change: { isFavorite: false },
      flags: { isFavorite: false, isRemoved: false },
      after: { is_favorite: 0, is_removed: 0 },
    },
    {
      what: 'takes a photo out, with its heart',
      before: { is_favorite: 1, is_removed: 0 },
      change: { isRemoved: true },
      flags: { isFavorite: true, isRemoved: true },
      after: { is_favorite: 1, is_removed: 1 },
    },
    {
      what: 'does both at once',
      before: { is_favorite: 1, is_removed: 0 },
      change: { isFavorite: false, isRemoved: true },
      flags: { isFavorite: false, isRemoved: true },
      after: { is_favorite: 0, is_removed: 1 },
    },
    {
      what: 'puts a removed photo back, with its heart as it was',
      before: { is_favorite: 1, is_removed: 1 },
      change: { isRemoved: false },
      flags: { isFavorite: true, isRemoved: false },
      after: { is_favorite: 1, is_removed: 0 },
    },
    {
      what: 'gives a removed photo a heart, and leaves it out',
      before: { is_favorite: 0, is_removed: 1 },
      change: { isFavorite: true },
      flags: { isFavorite: true, isRemoved: true },
      after: { is_favorite: 1, is_removed: 1 },
    },
  ])(
    '$what, answers with both flags, and changes nothing else, of two',
    async ({ before, change, flags, after }) => {
      const { db, repo } = await openRepo();
      repo.insertPhoto(FULL_PHOTO);
      repo.insertPhoto(BARE_PHOTO);
      db.prepare(
        `UPDATE photos SET is_favorite = :is_favorite, is_removed = :is_removed
        WHERE id = 'photo-1'`,
      ).run(before);

      const answer = repo.changePhoto('photo-1', change);

      expect(answer).toStrictEqual(flags);
      expect(photoRows(db)).toEqual([{ ...FULL_ROW, ...after }, BARE_ROW]);
    },
  );

  it('answers undefined for an ID that no photo has, and changes no photo', async () => {
    const { db, repo } = await openRepo();
    repo.insertPhoto(FULL_PHOTO);

    const answer = repo.changePhoto('photo-2', { isRemoved: true });

    expect(answer).toBeUndefined();
    expect(photoRows(db)).toEqual([FULL_ROW]);
  });
});
