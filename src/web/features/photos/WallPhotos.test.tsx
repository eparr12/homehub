import {
  act,
  fireEvent,
  renderHook,
  screen,
  within,
} from '@testing-library/react';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { WallGrid } from '../../app/WallGrid.tsx';
import { WALL_CARDS } from '../../app/WallPage.tsx';
import type { AppData } from '../../data/app-data.ts';
import type { GroceryDb, MetaKey } from '../../data/grocery-db.ts';
import type { ListedPhoto } from '../../data/photo-list.ts';
import { createTestAppData } from '../../data/test-app-data.ts';
import {
  createRunningClock,
  fakeTimersForDexie,
  testId,
} from '../../data/test-support.ts';
import type { LoadWallPhoto } from '../../data/wall-photo-loader.ts';
import { renderInApp, settleUntil } from '../grocery/test-support.tsx';
import { usePhotoRotation } from './photo-rotation-context.ts';
import { photo, portrait } from './test-support.ts';
import { PhotoRotationProvider } from './WallPhotos.tsx';

const LOADING = 'Loading the photos…';
const NO_PHOTOS =
  'No photos yet. One saved from Lightroom into the HomeHub inbox shows here within minutes.';
const OUT_OF_REACH = 'The photos appear once this device reaches the server.';

// A slide's turn as a literal, so that a slip in the code's own constant fails
// a test. The turns begin on the clock at :00 and :30.
const A_TURN_MS = 30_000;
const THE_START_OF_A_TURN = '2026-12-23T19:00:00.000Z';
const THIRTEEN_SECONDS_IN = '2026-12-23T19:00:13.000Z';
const TEN_SECONDS_MS = 10_000;
const HALF_A_SECOND_MS = 500;
const HALF_THE_FADE_MS = 750;
// How far run() moves the timers at a time.
const A_READING_MS = 100;

// The most photos that a test's list has.
const PHOTO_NUMBERS = [1, 2, 3];
// The card as WallPage gives it to the grid.
const PHOTOS_CARD = WALL_CARDS.filter(({ id }) => id === 'photos');

/** What a test's wall has that others don't. */
interface WallOptions {
  /** What its clock reads as it opens. */
  readonly now?: string;
  /** The active themes in its kept answer, or null when it has never had one. */
  readonly activeThemes?: readonly string[] | null;
  /** What it waits for before it reads that answer. */
  readonly themesAreReadAfter?: Promise<unknown>;
  readonly loadWallPhoto?: LoadWallPhoto;
}

// jsdom has no decode(). Each img's settles at once, unless a test sets
// another, which gets the photo's number.
let decode: (shown: string) => Promise<void>;

/**
 * Opens the grid with the Photos card alone, on a wall that has kept this list
 * of photos, or null for none, and whose clock runs on with the fake timers.
 */
async function openWall(
  photos: readonly ListedPhoto[] | null,
  {
    now = THE_START_OF_A_TURN,
    activeThemes = [],
    themesAreReadAfter,
    loadWallPhoto = () => Promise.resolve(true),
  }: WallOptions = {},
): Promise<AppData> {
  const clock = createRunningClock(Date.parse(now));
  const app = { ...createTestAppData(), now: clock.now, loadWallPhoto };
  if (photos !== null) await keepPhotos(app, photos);
  if (activeThemes !== null) {
    await app.db.meta.put({
      key: 'themeAnswer',
      value: {
        theme: null,
        active: activeThemes,
        upcoming: [],
        nextChangeAt: '2026-12-24T05:00:00.000Z',
      },
    });
  }
  if (themesAreReadAfter) holdThemeAnswer(app.db, themesAreReadAfter);
  renderInApp(
    <PhotoRotationProvider>
      <WallGrid cards={PHOTOS_CARD} status={null} />
    </PhotoRotationProvider>,
    app,
  );
  return app;
}

/** Has the device read its kept answer about the theme only once the promise has settled. */
function holdThemeAnswer({ meta }: GroceryDb, until: Promise<unknown>): void {
  const readRow = meta.get.bind(meta);
  vi.spyOn(meta, 'get').mockImplementation(
    // get has overloads, and a mock's function is typed by the last, which
    // takes no plain key, so this one is cast.
    (async (key: MetaKey) => {
      if (key === 'themeAnswer') await until;
      return readRow(key);
    }) as typeof meta.get,
  );
}

/** Opens the wall, and waits until its first slide shows, with the clock standing still. */
async function openWallAtItsFirstSlide(
  photos: readonly ListedPhoto[],
  options?: WallOptions,
): Promise<AppData> {
  const app = await openWall(photos, options);
  await settleUntil(() => readSlides(card()).length > 0);
  return app;
}

/** Keeps a list of photos in the device's database, as the refresher does. */
async function keepPhotos(
  app: AppData,
  photos: readonly ListedPhoto[],
): Promise<void> {
  await app.db.meta.put({ key: 'photos', value: photos });
}

/** The Photos card on the grid, which stays there while it's open. */
function card(): HTMLElement {
  return screen.getByRole('main');
}

/** Taps the card, and returns the view that it opens. */
function openCard(): HTMLElement {
  fireEvent.click(screen.getByRole('button', { name: 'Photos' }));
  return screen.getByRole('dialog', { name: 'Photos' });
}

/** What the card says in a slide's place, or null while it shows one. */
function readStatus(): string | null {
  return within(card()).queryByRole('status')?.textContent ?? null;
}

/** The number that photo() or portrait() gave the photo whose wall version the img shows, or else its src. */
function numberOf(image: HTMLImageElement): string {
  const src = image.getAttribute('src') ?? '';
  const number = PHOTO_NUMBERS.find(
    (n) => src === `/media/photos/${testId(n)}/wall.webp`,
  );
  return String(number ?? src);
}

/** The slides in there, the lowest first. A slide is what holds the photos' figures. */
function findSlides(place: HTMLElement): HTMLElement[] {
  const slides = within(place)
    .queryAllByRole('figure')
    .flatMap(({ parentElement }) => parentElement ?? []);
  return [...new Set(slides)];
}

/** What each slide in there shows, the lowest first: its photos, from the left, and its opacity. */
function readSlides(place: HTMLElement) {
  return findSlides(place).map((slide) => ({
    photos: [...slide.querySelectorAll('img')].map(numberOf).join(' + '),
    opacity: Number(slide.style.opacity),
  }));
}

/** The slides in there in a line, such as "1 under 2 + 3 (fading)". */
function describeSlides(place: HTMLElement): string {
  return readSlides(place)
    .map(({ photos, opacity }) => {
      if (opacity === 1) return photos;
      return `${photos} (${opacity === 0 ? 'not in yet' : 'fading'})`;
    })
    .join(' under ');
}

/** What the placard of each photo in there says, a line each, or null for a photo without one. */
function readPlacards(place: HTMLElement): (string[] | null)[] {
  return within(place)
    .queryAllByRole('figure')
    .map((figure) => {
      const placard = figure.querySelector('figcaption');
      if (placard === null) return null;
      return [...placard.children].map((line) => line.textContent);
    });
}

/**
 * Runs the timers on, at most 100 ms at a time: React draws what they did only
 * as an act() ends, and Motion fades a slide only from the moment it's drawn.
 */
async function run(ms: number): Promise<void> {
  for (let left = ms; left > 0; left -= A_READING_MS) {
    await act(() => vi.advanceTimersByTimeAsync(Math.min(left, A_READING_MS)));
  }
}

/**
 * Runs the timers on and reads the slides every 100 ms: what showed, one after
 * another, and for how long.
 */
async function watchSlides(place: HTMLElement, ms: number) {
  const shown: { slides: string; ms: number }[] = [];
  for (let elapsed = 0; elapsed < ms; elapsed += A_READING_MS) {
    await run(A_READING_MS);
    const slides = describeSlides(place);
    const last = shown.at(-1);
    if (last?.slides === slides) last.ms += A_READING_MS;
    else shown.push({ slides, ms: A_READING_MS });
  }
  return shown;
}

// One fake clock for the whole file, because jsdom and Motion each keep one
// frame loop for the page (CLAUDE.md).
beforeAll(() => {
  fakeTimersForDexie();
  HTMLImageElement.prototype.decode = function decodeInTests() {
    return decode(numberOf(this));
  };
});

afterAll(() => {
  Reflect.deleteProperty(HTMLImageElement.prototype, 'decode');
  vi.useRealTimers();
});

beforeEach(() => {
  decode = () => Promise.resolve();
  // Every chance is a half, so that plain photos take their turns in the
  // list's order, round and round.
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the Photos card, with no slide to show', () => {
  it('says that the photos are loading until the first slide has loaded, and then shows it whole at once', async () => {
    const loading = Promise.withResolvers<boolean>();
    const loadWallPhoto = vi.fn(() => loading.promise);
    await openWall([photo(1)], { loadWallPhoto });
    const atFirst = readStatus();
    await settleUntil(() => loadWallPhoto.mock.calls.length > 0);
    const whileItLoads = readStatus();

    loading.resolve(true);
    await settleUntil(() => readStatus() === null);

    expect({
      atFirst,
      whileItLoads,
      slides: readSlides(card()),
    }).toEqual({
      atFirst: LOADING,
      whileItLoads: LOADING,
      slides: [{ photos: '1', opacity: 1 }],
    });
  });

  it.each([
    { wall: 'has never had a list', photos: null },
    { wall: 'can load none of its photos', photos: [photo(1), portrait(2)] },
  ])(
    'says that the photos appear once the device reaches the server, on a wall that $wall',
    async ({ photos }) => {
      await openWall(photos, { loadWallPhoto: () => Promise.resolve(false) });

      await settleUntil(() => readStatus() !== LOADING);

      expect({ status: readStatus(), slides: readSlides(card()) }).toEqual({
        status: OUT_OF_REACH,
        slides: [],
      });
    },
  );

  it('says how a photo gets there while the list is empty, and shows the first one that the list gets at once, in the middle of a turn', async () => {
    const app = await openWall([], { now: THIRTEEN_SECONDS_IN });
    await settleUntil(() => readStatus() !== LOADING);
    const whileEmpty = readStatus();

    await keepPhotos(app, [photo(1)]);
    await settleUntil(() => readStatus() !== NO_PHOTOS);
    await settleUntil(() => readStatus() === null);

    expect({ whileEmpty, slides: readSlides(card()) }).toEqual({
      whileEmpty: NO_PHOTOS,
      slides: [{ photos: '1', opacity: 1 }],
    });
  });

  // The rotation holds on to its slide for as long as the next one loads.
  it('says that there are no photos as soon as the last one has left the list, even while another is loading', async () => {
    const neverLoads = Promise.withResolvers<boolean>();
    const app = await openWallAtItsFirstSlide([photo(1), photo(2)], {
      loadWallPhoto: (id) =>
        id === testId(2) ? neverLoads.promise : Promise.resolve(true),
    });

    await keepPhotos(app, []);
    await settleUntil(() => readStatus() !== null);

    expect({ status: readStatus(), slides: readSlides(card()) }).toEqual({
      status: NO_PHOTOS,
      slides: [],
    });
  });
});

describe('a slide on the Photos card', () => {
  it('is a landscape alone, with its camera, its settings and its keywords on a line each, and nothing else for a screen reader', async () => {
    await openWallAtItsFirstSlide([
      photo(1, {
        camera: 'Made-up Camera',
        focalLength: 50,
        aperture: 1.8,
        shutter: '1/250',
        iso: 100,
        keywords: ['Christmas', 'Lake'],
      }),
      photo(2),
    ]);

    expect({
      slides: readSlides(card()),
      placards: readPlacards(card()),
      // An img with an empty alt has no such role.
      imagesReadOut: within(card()).queryAllByRole('img'),
    }).toEqual({
      slides: [{ photos: '1', opacity: 1 }],
      placards: [
        [
          'Made-up Camera',
          '50 mm · f/1.8 · 1/250 s · ISO 100',
          'Christmas, Lake',
        ],
      ],
      imagesReadOut: [],
    });
  });

  it('is two portraits side by side, the older on the left, and one that says nothing of itself has no placard', async () => {
    await openWallAtItsFirstSlide([
      portrait(1),
      portrait(2, { camera: 'Made-up Camera' }),
    ]);

    expect({
      slides: readSlides(card()),
      placards: readPlacards(card()),
    }).toEqual({
      slides: [{ photos: '1 + 2', opacity: 1 }],
      placards: [null, ['Made-up Camera']],
    });
  });

  // Photo 1 is first in every other test.
  it('is a photo of an active theme first, though the device reads its photos before the themes', async () => {
    const photosAreIn = Promise.withResolvers<undefined>();
    await openWall([photo(1), photo(2, { themes: ['winter'] })], {
      activeThemes: ['winter'],
      themesAreReadAfter: photosAreIn.promise,
    });
    await run(HALF_A_SECOND_MS);
    const withoutTheThemes = readStatus();

    photosAreIn.resolve(undefined);
    await settleUntil(() => readStatus() === null);

    expect({ withoutTheThemes, slides: describeSlides(card()) }).toEqual({
      withoutTheThemes: LOADING,
      slides: '2',
    });
  });

  it('is there on a wall that has never had an answer about the theme', async () => {
    await openWallAtItsFirstSlide([photo(1)], { activeThemes: null });

    expect(describeSlides(card())).toBe('1');
  });
});

describe('the turns on the Photos card', () => {
  // Opened 13 s into a turn, so that 30 s counted from there would show. Each
  // slide is in the page as its turn begins and starts to fade in as it's
  // drawn, which is one reading.
  it('begin every 30 s on the clock, whenever the card was opened, and each slide fades in over the last one, which stays whole until it is covered and then goes', async () => {
    await openWallAtItsFirstSlide([photo(1), photo(2), photo(3)], {
      now: THIRTEEN_SECONDS_IN,
    });

    const shown = await watchSlides(card(), 49_000);

    expect(shown).toEqual([
      { slides: '1', ms: 16_900 },
      { slides: '1 under 2 (not in yet)', ms: 100 },
      { slides: '1 under 2 (fading)', ms: 1_500 },
      { slides: '2', ms: 28_400 },
      { slides: '2 under 3 (not in yet)', ms: 100 },
      { slides: '2 under 3 (fading)', ms: 1_500 },
      { slides: '3', ms: 500 },
    ]);
  });

  it('have the new slide half-way in at half its fade, by its opacity alone', async () => {
    await openWallAtItsFirstSlide([photo(1), photo(2)]);

    await run(A_TURN_MS + HALF_THE_FADE_MS);

    const [last, next] = readSlides(card());
    expect(last).toEqual({ photos: '1', opacity: 1 });
    expect(next?.opacity).toBeCloseTo(0.5, 1);
    expect(findSlides(card()).map(({ style }) => [...style])).toEqual([
      ['opacity'],
      ['opacity'],
    ]);
  });

  it('fade the first slide in like the rest when it comes round again', async () => {
    await openWallAtItsFirstSlide([photo(1), photo(2)]);
    await run(A_TURN_MS + TEN_SECONDS_MS);

    const shown = await watchSlides(card(), 22_000);

    expect(shown).toEqual([
      { slides: '2', ms: 19_900 },
      { slides: '2 under 1 (not in yet)', ms: 100 },
      { slides: '2 under 1 (fading)', ms: 1_500 },
      { slides: '1', ms: 500 },
    ]);
  });

  // A slide that went by its photos, or by one of them, would change in place.
  it('fade a pair in over another that shares a photo with it', async () => {
    await openWallAtItsFirstSlide([portrait(1), portrait(2), portrait(3)]);

    const shown = await watchSlides(card(), 32_000);

    expect(shown).toEqual([
      { slides: '1 + 2', ms: 29_900 },
      { slides: '1 + 2 under 1 + 3 (not in yet)', ms: 100 },
      { slides: '1 + 2 under 1 + 3 (fading)', ms: 1_500 },
      { slides: '1 + 3', ms: 500 },
    ]);
  });

  // New ones would have to be decoded again, in plain sight. The two pairs
  // begin with the same photo, by which a layer could be taken for the other.
  it('keep the images that have faded in once their slide is whole, instead of drawing it anew', async () => {
    await openWallAtItsFirstSlide([portrait(1), portrait(2), portrait(3)]);
    await run(A_TURN_MS + HALF_THE_FADE_MS);
    const halfWay = [...card().querySelectorAll('img')];

    await run(2_000);

    const whole = [...card().querySelectorAll('img')];
    expect(halfWay.map(numberOf)).toEqual(['1', '2', '1', '3']);
    expect(whole.map((image) => halfWay.indexOf(image))).toEqual([2, 3]);
  });

  it('keep a slide out of sight until the last of its images is decoded, however long that takes', async () => {
    const decoding = Promise.withResolvers<undefined>();
    decode = (shown) => (shown === '3' ? decoding.promise : Promise.resolve());
    await openWallAtItsFirstSlide([photo(1), portrait(2), portrait(3)]);
    await run(A_TURN_MS);

    const whileItWaits = await watchSlides(card(), 5_000);
    decoding.resolve(undefined);
    const then = await watchSlides(card(), 2_000);

    expect({ whileItWaits, then }).toEqual({
      whileItWaits: [{ slides: '1 under 2 + 3 (not in yet)', ms: 5_000 }],
      then: [
        { slides: '1 under 2 + 3 (not in yet)', ms: 100 },
        { slides: '1 under 2 + 3 (fading)', ms: 1_500 },
        { slides: '2 + 3', ms: 400 },
      ],
    });
  });

  it('show a slide all the same when one of its images fails to decode', async () => {
    const cannotDecode = new DOMException('No image', 'EncodingError');
    decode = (shown) =>
      shown === '2' ? Promise.reject(cannotDecode) : Promise.resolve();
    await openWallAtItsFirstSlide([photo(1), portrait(2), portrait(3)]);

    await run(A_TURN_MS + 2_000);

    expect(describeSlides(card())).toBe('2 + 3');
  });

  it('end early for a photo that is removed in the middle of its own', async () => {
    const app = await openWallAtItsFirstSlide([photo(1), photo(2), photo(3)]);
    await run(TEN_SECONDS_MS);

    await keepPhotos(app, [photo(2), photo(3)]);
    await settleUntil(() => describeSlides(card()) !== '1');
    const shown = await watchSlides(card(), 2_000);

    expect(shown).toEqual([
      { slides: '1 under 2 (fading)', ms: 1_500 },
      { slides: '2', ms: 500 },
    ]);
  });

  // In a page that the browser has hidden, as when the wall's display is off,
  // the turns go on and no fade does. Were each slide put on top of the last,
  // they'd pile up all night.
  it('never have more than two slides in the page: one that is still fading in makes way for the next, over the one that is whole', async () => {
    const app = await openWallAtItsFirstSlide([photo(1), photo(2), photo(3)]);
    await run(A_TURN_MS + HALF_A_SECOND_MS);
    const halfASecondIn = describeSlides(card());

    await keepPhotos(app, [photo(1), photo(3)]);
    await settleUntil(() => describeSlides(card()) !== halfASecondIn);
    const withoutTheSecond = describeSlides(card());
    await run(2_000);

    expect({
      halfASecondIn,
      withoutTheSecond,
      twoSecondsLater: describeSlides(card()),
    }).toEqual({
      halfASecondIn: '1 under 2 (fading)',
      withoutTheSecond: '1 under 3 (not in yet)',
      twoSecondsLater: '3',
    });
  });
});

describe('the open Photos card', () => {
  it("has the card's own slide from the start, and then each next one as the card does", async () => {
    await openWallAtItsFirstSlide([photo(1), photo(2)]);
    await run(TEN_SECONDS_MS);

    const dialog = openCard();
    const atOnce = readSlides(dialog);
    const shown = await watchSlides(dialog, 22_000);

    expect({ atOnce, shown, onTheCard: describeSlides(card()) }).toEqual({
      atOnce: [{ photos: '1', opacity: 1 }],
      shown: [
        { slides: '1', ms: 19_900 },
        { slides: '1 under 2 (not in yet)', ms: 100 },
        { slides: '1 under 2 (fading)', ms: 1_500 },
        { slides: '2', ms: 500 },
      ],
      onTheCard: '2',
    });
  });

  it.each([
    { why: 'the list is empty', photos: [], says: NO_PHOTOS },
    {
      why: 'the device has never had a list',
      photos: null,
      says: OUT_OF_REACH,
    },
  ])('says what the card says while $why', async ({ photos, says }) => {
    await openWall(photos);
    await settleUntil(() => readStatus() !== LOADING);

    const dialog = openCard();
    await settleUntil(() => within(dialog).queryByText(says) !== null);

    expect(readStatus()).toBe(says);
  });
});

describe('usePhotoRotation', () => {
  it('throws an error that names the context when there is none', () => {
    expect(() => renderHook(usePhotoRotation)).toThrow(
      'usePhotoRotation needs a PhotoRotationContext above it',
    );
  });
});
