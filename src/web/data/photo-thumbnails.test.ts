import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createPhotoThumbnails,
  type PhotoThumbnailsDependencies,
} from './photo-thumbnails.ts';
import { testId } from './test-support.ts';

const TEST_ORIGIN = 'http://homehub.test';
// The name of the worker's cache, as a literal, because the worker of a version
// that a device already runs keeps the images it shows under it.
const CACHE_NAME = 'photos';
const SLOW_IMAGE_MS = 10_000;
const JUST_BEFORE_THE_TIMEOUT_MS = 14_999;
const THE_LAST_MS = 1;

type FetchImage = PhotoThumbnailsDependencies['fetch'];

// What a look at the thumbnails hears while nothing has changed since.
const NOT_ASKED_AGAIN = () => false;

// The images' paths, spelled out as the server answers them.
function thumb(n: number): string {
  return `/media/photos/${testId(n)}/thumb.webp`;
}
function wall(n: number): string {
  return `/media/photos/${testId(n)}/wall.webp`;
}

/** The IDs of the photos from the first to the last, as the list has them, the newest last. */
function photoIds(first: number, last: number): string[] {
  return Array.from({ length: last - first + 1 }, (_, i) => testId(first + i));
}

/** An image as the server answers it. Its bytes are no text, so that one read as text shows. */
function image(...bytes: number[]): Response {
  return new Response(Uint8Array.from([0xff, 0xd8, ...bytes]), {
    headers: { 'Content-Type': 'image/webp' },
  });
}

/** An image whose bytes start to come, and then don't, for the reason that end() is given. */
function unfinishedImage() {
  let end: (reason: unknown) => void = () => undefined;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(Uint8Array.from([0xff, 0xd8]));
      end = (reason) => {
        controller.error(reason);
      };
    },
  });
  const response = new Response(body, {
    headers: { 'Content-Type': 'image/webp' },
  });
  return { response, end };
}

/**
 * A stand-in for Cache Storage, whose caches start with these images. It names
 * an image by its whole address, as a browser does, and a write is refused
 * with refusal when the test gives one, as a full disk's is. A delete takes a
 * turn of the event loop, so that one that nobody waits for shows.
 */
function createFakeCaches(
  kept: readonly string[] = [],
  refusal?: DOMException,
) {
  const addressOf = (path: string) => new URL(path, TEST_ORIGIN).href;
  const images = new Map(
    kept.map((path) => [addressOf(path), image()] as const),
  );
  const opened = new Set<string>();
  const caches = {
    open: (name: string) => {
      opened.add(name);
      return Promise.resolve({
        keys: () =>
          Promise.resolve([...images.keys()].map((url) => new Request(url))),
        put: (path: string, response: Response) => {
          if (refusal !== undefined) return Promise.reject(refusal);
          images.set(addressOf(path), response);
          return Promise.resolve();
        },
        delete: async (request: Request) => {
          await new Promise<void>((resolve) => {
            setImmediate(resolve);
          });
          return images.delete(request.url);
        },
      });
    },
  };
  return {
    caches,
    /** The names of the caches it was asked for, each once. */
    opened: () => [...opened],
    /** The paths of the images it has, in the order they came. */
    paths: () => [...images.keys()].map((url) => new URL(url).pathname),
    /** The type and the bytes of the image at that path. */
    read: async (path: string) => {
      const found = images.get(addressOf(path));
      if (found === undefined) throw new Error(`No image is kept at ${path}`);
      return {
        type: found.headers.get('Content-Type'),
        bytes: [...new Uint8Array(await found.arrayBuffer())],
      };
    },
  };
}

/**
 * A stand-in for fetch, which answers each path a turn after it's asked, as
 * the test says, and keeps the paths in order and the most requests that were
 * out at once.
 */
function createFakeFetch(answer: (path: string) => Response) {
  const asked: string[] = [];
  let out = 0;
  let mostOut = 0;
  const fetchImage: FetchImage = async (path) => {
    asked.push(path);
    out += 1;
    mostOut = Math.max(mostOut, out);
    await Promise.resolve();
    out -= 1;
    return answer(path);
  };
  return { fetch: fetchImage, asked, mostOut: () => mostOut };
}

describe('createPhotoThumbnails', () => {
  it('downloads the thumbnails that are missing, the newest first and never two at once, and keeps each with its type and its bytes in the cache named photos', async () => {
    // The third photo's thumbnail is there, and only the wall's version of the
    // second's, as on a device that has shown it.
    const store = createFakeCaches([thumb(3), wall(2)]);
    const server = createFakeFetch((path) =>
      path === thumb(4) ? image(4) : image(0),
    );
    const thumbnails = createPhotoThumbnails({
      caches: store.caches,
      fetch: server.fetch,
    });

    const isThrough = await thumbnails.keepReady(
      photoIds(1, 4),
      NOT_ASKED_AGAIN,
    );

    expect({
      isThrough,
      asked: server.asked,
      mostOut: server.mostOut(),
      opened: store.opened(),
      paths: store.paths(),
      newest: await store.read(thumb(4)),
    }).toEqual({
      isThrough: true,
      asked: [thumb(4), thumb(2), thumb(1)],
      mostOut: 1,
      opened: [CACHE_NAME],
      paths: [thumb(3), wall(2), thumb(4), thumb(2), thumb(1)],
      newest: { type: 'image/webp', bytes: [0xff, 0xd8, 4] },
    });
  });

  it("downloads the thumbnails of the newest 200 photos of 201, and leaves alone what it has of the oldest, which it doesn't", async () => {
    const store = createFakeCaches([wall(1)]);
    const server = createFakeFetch(() => image());
    const thumbnails = createPhotoThumbnails({
      caches: store.caches,
      fetch: server.fetch,
    });

    await thumbnails.keepReady(photoIds(1, 201), NOT_ASKED_AGAIN);
    // Now the oldest is the newest that's missing, and it isn't asked for.
    await thumbnails.keepReady(photoIds(1, 201), NOT_ASKED_AGAIN);

    expect({
      count: server.asked.length,
      first: server.asked[0],
      last: server.asked.at(-1),
      ofTheOldest: store.paths().filter((path) => path.includes(testId(1))),
    }).toEqual({
      count: 200,
      first: thumb(201),
      last: thumb(2),
      ofTheOldest: [wall(1)],
    });
  });

  // Before the downloads, so that a removed photo leaves the device even while
  // the thumbnails don't come.
  it("deletes both images of a photo that has left the list, and neither of one that's still in it, though a thumbnail doesn't come", async () => {
    const store = createFakeCaches([thumb(1), wall(1), thumb(2), wall(2)]);
    const server = createFakeFetch(() => new Response(null, { status: 503 }));
    const thumbnails = createPhotoThumbnails({
      caches: store.caches,
      fetch: server.fetch,
    });

    const isThrough = await thumbnails.keepReady(
      photoIds(2, 3),
      NOT_ASKED_AGAIN,
    );

    expect({ isThrough, paths: store.paths() }).toEqual({
      isThrough: false,
      paths: [thumb(2), wall(2)],
    });
  });

  it.each([
    {
      case: 'a network error',
      answer: () => {
        throw new TypeError('Failed to fetch');
      },
    },
    {
      case: 'a 502',
      answer: () => new Response('<h1>502</h1>', { status: 502 }),
    },
    { case: 'a 401', answer: () => new Response('{}', { status: 401 }) },
    // An answer of the 2xx that's no whole image either.
    { case: 'a 206', answer: () => new Response('RIFF', { status: 206 }) },
    {
      case: 'a body cut short',
      answer: () => {
        const { response, end } = unfinishedImage();
        end(new TypeError('terminated'));
        return response;
      },
    },
  ])(
    'ends at the first thumbnail that comes to $case, and keeps the one that came before',
    async ({ answer }) => {
      const store = createFakeCaches();
      const server = createFakeFetch((path) =>
        path === thumb(2) ? answer() : image(),
      );
      const thumbnails = createPhotoThumbnails({
        caches: store.caches,
        fetch: server.fetch,
      });

      const isThrough = await thumbnails.keepReady(
        photoIds(1, 3),
        NOT_ASKED_AGAIN,
      );

      expect({
        isThrough,
        asked: server.asked,
        paths: store.paths(),
      }).toEqual({
        isThrough: false,
        asked: [thumb(3), thumb(2)],
        paths: [thumb(3)],
      });
    },
  );

  it("passes over a thumbnail that the server doesn't have, and keeps nothing for it", async () => {
    const store = createFakeCaches();
    const server = createFakeFetch((path) =>
      path === thumb(2) ? new Response('{}', { status: 404 }) : image(),
    );
    const thumbnails = createPhotoThumbnails({
      caches: store.caches,
      fetch: server.fetch,
    });

    const isThrough = await thumbnails.keepReady(
      photoIds(1, 3),
      NOT_ASKED_AGAIN,
    );

    expect({ isThrough, asked: server.asked, paths: store.paths() }).toEqual({
      isThrough: true,
      asked: [thumb(3), thumb(2), thumb(1)],
      paths: [thumb(3), thumb(1)],
    });
  });

  it('rejects with what the cache says when it refuses an image, as a full disk does', async () => {
    const diskFull = new DOMException('The disk is full', 'QuotaExceededError');
    const thumbnails = createPhotoThumbnails({
      caches: createFakeCaches([], diskFull).caches,
      fetch: createFakeFetch(() => image()).fetch,
    });

    await expect(
      thumbnails.keepReady(photoIds(1, 2), NOT_ASKED_AGAIN),
    ).rejects.toBe(diskFull);
  });

  // The list has changed by then, and the next one brings the rest.
  it.each([
    {
      when: 'as the second of three is on its way',
      isAskedAgain: (asked: readonly string[]) => asked.includes(thumb(2)),
      came: [thumb(3), thumb(2)],
    },
    { when: 'before the first', isAskedAgain: () => true, came: [] },
  ])(
    'stops before the next thumbnail when it is asked again $when, keeps those that came, and answers false',
    async ({ isAskedAgain, came }) => {
      const store = createFakeCaches();
      const server = createFakeFetch(() => image());
      const thumbnails = createPhotoThumbnails({
        caches: store.caches,
        fetch: server.fetch,
      });

      const isThrough = await thumbnails.keepReady(photoIds(1, 3), () =>
        isAskedAgain(server.asked),
      );

      expect({ isThrough, asked: server.asked, paths: store.paths() }).toEqual({
        isThrough: false,
        asked: came,
        paths: came,
      });
    },
  );

  it('asks for nothing on a page with no Cache Storage, and says it got through', async () => {
    const server = createFakeFetch(() => image());
    const thumbnails = createPhotoThumbnails({
      caches: undefined,
      fetch: server.fetch,
    });

    const isThrough = await thumbnails.keepReady(
      photoIds(1, 2),
      NOT_ASKED_AGAIN,
    );

    expect({ isThrough, asked: server.asked }).toEqual({
      isThrough: true,
      asked: [],
    });
  });
});

describe('createPhotoThumbnails, on a server that stops answering', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  // As a browser's fetch does, each ends with its signal's reason once the
  // signal aborts.
  const NEVER_ANSWERS: FetchImage = (_path, { signal }) =>
    new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => {
        reject(signal.reason as Error);
      });
    });
  const STOPS_HALF_WAY: FetchImage = (_path, { signal }) => {
    const { response, end } = unfinishedImage();
    signal.addEventListener('abort', () => {
      end(signal.reason);
    });
    return Promise.resolve(response);
  };

  it.each([
    { case: 'never comes', fetchImage: NEVER_ANSWERS },
    { case: 'stops half-way', fetchImage: STOPS_HALF_WAY },
  ])(
    'gives up on a thumbnail that $case after 15 s of its own, and not a millisecond before',
    async ({ fetchImage }) => {
      // The newest takes 10 s to come, and the next one has its 15 s after
      // that.
      const thumbnails = createPhotoThumbnails({
        caches: createFakeCaches().caches,
        fetch: async (path, init) => {
          if (path !== thumb(2)) return fetchImage(path, init);
          await new Promise((resolve) => setTimeout(resolve, SLOW_IMAGE_MS));
          return image();
        },
      });
      const ends: boolean[] = [];
      void thumbnails
        .keepReady(photoIds(1, 2), NOT_ASKED_AGAIN)
        .then((isThrough) => ends.push(isThrough));

      await vi.advanceTimersByTimeAsync(SLOW_IMAGE_MS);
      await vi.advanceTimersByTimeAsync(JUST_BEFORE_THE_TIMEOUT_MS);
      const endsBefore = [...ends];
      await vi.advanceTimersByTimeAsync(THE_LAST_MS);

      expect({ endsBefore, ends }).toEqual({ endsBefore: [], ends: [false] });
    },
  );
});
