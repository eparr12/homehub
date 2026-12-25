import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { testId } from './test-support.ts';
import {
  createWallPhotoLoader,
  type WallPhotoLoaderDependencies,
} from './wall-photo-loader.ts';

// The name of the worker's cache, as a literal, as in photo-thumbnails.test.ts.
const CACHE_NAME = 'photos';
const JUST_BEFORE_THE_TIMEOUT_MS = 14_999;
const THE_LAST_MS = 1;

// The images' paths, spelled out as the server answers them.
const WALL_IMAGE = `/media/photos/${testId(1)}/wall.webp`;
const ITS_THUMBNAIL = `/media/photos/${testId(1)}/thumb.webp`;
const ANOTHER_WALL_IMAGE = `/media/photos/${testId(2)}/wall.webp`;

const CACHE_ERROR = new DOMException('The cache is broken', 'UnknownError');

type Caches = NonNullable<WallPhotoLoaderDependencies['caches']>;

/** A stand-in for Cache Storage, whose cache named photos has the images at these paths. */
function cachesWith(...paths: string[]): Caches {
  return {
    open: (name) =>
      Promise.resolve({
        match: (path) => {
          const isKept = name === CACHE_NAME && paths.some((p) => p === path);
          return Promise.resolve(isKept ? new Response() : undefined);
        },
      }),
  };
}

/**
 * Stand-ins for img elements, because jsdom decodes no image. They keep every
 * src that they're given, in order, and the newest one's decode() waits for
 * finish() or fail(). Without a src it rejects at once, as a browser's does.
 */
function createFakeImages() {
  const sources: string[] = [];
  const cannotDecode = new DOMException('No image', 'EncodingError');
  let decoding = Promise.withResolvers<undefined>();
  const createImage = () => {
    decoding = Promise.withResolvers();
    const { promise } = decoding;
    let current = '';
    return {
      get src() {
        return current;
      },
      set src(path: string) {
        current = path;
        sources.push(path);
      },
      decode: () => (current === '' ? Promise.reject(cannotDecode) : promise),
    };
  };
  return {
    createImage,
    sources,
    finish: () => {
      decoding.resolve(undefined);
    },
    fail: () => {
      decoding.reject(cannotDecode);
    },
  };
}

/** Starts to load photo 1, and keeps the answer once it comes. */
function startToLoad({
  caches,
  isOffline = false,
}: {
  // With no default, which would stand in for a page that has none.
  readonly caches: WallPhotoLoaderDependencies['caches'];
  readonly isOffline?: boolean;
}) {
  const images = createFakeImages();
  const loadPhoto = createWallPhotoLoader({
    caches,
    isOffline: () => isOffline,
    createImage: images.createImage,
  });
  const answers: boolean[] = [];
  void loadPhoto(testId(1)).then((canShow) => answers.push(canShow));
  return { ...images, answers };
}

/** Lets everything that's ready happen, with the clock standing still. */
async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
}

describe('createWallPhotoLoader', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    {
      case: 'online, though the device lacks it',
      isOffline: false,
      caches: cachesWith(),
    },
    {
      case: 'online, on a page with no Cache Storage',
      isOffline: false,
      caches: undefined,
    },
    {
      case: 'offline, when the device has it',
      isOffline: true,
      caches: cachesWith(WALL_IMAGE),
    },
  ])(
    'answers yes once the wall version is decoded, and not before, $case',
    async ({ isOffline, caches }) => {
      const loading = startToLoad({ isOffline, caches });
      await settle();
      const answersBefore = [...loading.answers];

      loading.finish();
      await settle();

      expect({
        sources: loading.sources,
        answersBefore,
        answers: loading.answers,
      }).toEqual({
        sources: [WALL_IMAGE],
        answersBefore: [],
        answers: [true],
      });
    },
  );

  it("answers no for an image that doesn't come, or that can't be decoded", async () => {
    const loading = startToLoad({ caches: cachesWith() });

    loading.fail();
    await settle();

    expect(loading.answers).toEqual([false]);
  });

  it('answers no after 15 s, and not a millisecond before, and lets go of the download then', async () => {
    const loading = startToLoad({ caches: cachesWith() });
    await vi.advanceTimersByTimeAsync(JUST_BEFORE_THE_TIMEOUT_MS);
    const before = [[...loading.answers], [...loading.sources]];

    await vi.advanceTimersByTimeAsync(THE_LAST_MS);

    expect({ before, after: [loading.answers, loading.sources] }).toEqual({
      before: [[], [WALL_IMAGE]],
      after: [[false], [WALL_IMAGE, '']],
    });
  });

  it.each([
    {
      case: 'the cache has only other images',
      caches: cachesWith(ITS_THUMBNAIL, ANOTHER_WALL_IMAGE),
    },
    { case: 'the page has no Cache Storage', caches: undefined },
    {
      case: "the cache can't be opened",
      caches: { open: () => Promise.reject(CACHE_ERROR) },
    },
    {
      case: "the cache can't be read",
      caches: {
        open: () =>
          Promise.resolve({ match: () => Promise.reject(CACHE_ERROR) }),
      },
    },
  ])(
    'answers no offline, and asks for nothing, when $case',
    async ({ caches }) => {
      const loading = startToLoad({ isOffline: true, caches });

      await settle();

      expect([loading.answers, loading.sources]).toEqual([[false], []]);
    },
  );

  it("asks for an image that the device doesn't have once the server can be reached again", async () => {
    let isOffline = true;
    const images = createFakeImages();
    const loadPhoto = createWallPhotoLoader({
      caches: cachesWith(),
      isOffline: () => isOffline,
      createImage: images.createImage,
    });
    const whileOffline = await loadPhoto(testId(1));

    isOffline = false;
    void loadPhoto(testId(1));

    expect([whileOffline, images.sources]).toEqual([false, [WALL_IMAGE]]);
  });
});
