import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PhotoReceived } from '../../shared/photos.ts';
import { createApiClient } from './api-client.ts';
import {
  createPhotoUploadRequest,
  type PhotoUploads,
} from './photo-uploads.ts';
import type { SyncAnswer } from './sync-api.ts';
import {
  createHeldUploads,
  PHOTO_RECEIVED,
  testFolder,
  testJpg,
  testPng,
} from './test-support.ts';

const TEST_ORIGIN = 'http://homehub.test';

// An upload's time to answer, as literals (sync.md, A wait is measured on the
// fake clock against a literal).
const JUST_BEFORE_THE_TIMEOUT_MS = 299_999;
const THE_LAST_MS = 1;

// The largest photo that the server takes, as a literal.
const FIFTY_MB = 52_428_800;

const NO_ANSWER = { kind: 'no-answer' } as const;
// All that an upload can come to but a 200 that this version reads.
const OTHER_ANSWERS: readonly SyncAnswer<PhotoReceived>[] = [
  // Node's own answer to a request that takes too long, which has no body.
  { kind: 'refused', status: 408, requestId: undefined },
  { kind: 'failed' },
  NO_ANSWER,
  { kind: 'unreadable' },
];

/** How the queue stands, each upload as its file's name and its status. */
function read(photoUploads: PhotoUploads) {
  const { uploads, hasStopped } = photoUploads.state();
  return {
    uploads: uploads.map(({ name, status }) => `${name}: ${status}`),
    hasStopped,
  };
}

/**
 * Waits until the queue can't go on without an answer: all that it does by
 * itself, such as reading a file's first bytes, takes no turn of the event loop
 * here.
 */
async function settle(): Promise<void> {
  await new Promise((resolve) => {
    setImmediate(resolve);
  });
}

/** A queue whose test plays the server, and waits for it to settle each time. */
function createTestUploads() {
  const { photoUploads, sent, answer } = createHeldUploads();
  return {
    photoUploads,
    sent,
    add: async (...files: readonly File[]) => {
      photoUploads.add(files);
      await settle();
    },
    /** Answers the uploads one after the other, each once it's on its way. */
    answer: async (...answers: readonly SyncAnswer<PhotoReceived>[]) => {
      for (const next of answers) {
        answer(next);
        await settle();
      }
    },
  };
}

describe('createPhotoUploads', () => {
  it('has none at first, and is the same object for as long as nothing changes', () => {
    const { photoUploads } = createTestUploads();

    const atFirst = photoUploads.state();

    expect(atFirst).toEqual({ uploads: [], hasStopped: false });
    expect(photoUploads.state()).toBe(atFirst);
  });

  it('sends one file at a time, and says at each step how each of them stands', async () => {
    const { photoUploads, sent, add, answer } = createTestUploads();
    const steps: unknown[] = [];
    photoUploads.subscribe(() => {
      steps.push([[...sent], ...read(photoUploads).uploads]);
    });

    await add(testJpg('a.jpg'), testJpg('b.jpg'));
    await answer(PHOTO_RECEIVED, PHOTO_RECEIVED);

    expect(steps).toEqual([
      [[], 'a.jpg: waiting', 'b.jpg: waiting'],
      [[], 'a.jpg: uploading', 'b.jpg: waiting'],
      [['a.jpg'], 'a.jpg: uploaded', 'b.jpg: waiting'],
      [['a.jpg'], 'a.jpg: uploaded', 'b.jpg: uploading'],
      [['a.jpg', 'b.jpg'], 'a.jpg: uploaded', 'b.jpg: uploaded'],
    ]);
  });

  // Of two saves of one photo the later one stays, so it has to come later.
  it('sends the oldest first, whatever order they were picked in, and two of one age in that order', async () => {
    const { photoUploads, sent, add, answer } = createTestUploads();

    await add(
      testJpg('newest.jpg', { lastModified: 3_000 }),
      testJpg('oldest.jpg', { lastModified: 1_000 }),
      testJpg('one of two.jpg', { lastModified: 2_000 }),
      testJpg('another of two.jpg', { lastModified: 2_000 }),
    );
    const listed = read(photoUploads).uploads;
    await answer(PHOTO_RECEIVED, PHOTO_RECEIVED, PHOTO_RECEIVED);

    expect({ listed, sent }).toEqual({
      listed: [
        'oldest.jpg: uploading',
        'one of two.jpg: waiting',
        'another of two.jpg: waiting',
        'newest.jpg: waiting',
      ],
      sent: [
        'oldest.jpg',
        'one of two.jpg',
        'another of two.jpg',
        'newest.jpg',
      ],
    });
  });

  it('gives each file a number that no other has had, which it keeps', async () => {
    const { photoUploads, add, answer } = createTestUploads();
    const readNumbers = () =>
      photoUploads.state().uploads.map(({ number }) => number);

    await add(testJpg('a.jpg'), testJpg('a.jpg'));
    const [first, second] = readNumbers();
    await answer(PHOTO_RECEIVED);
    await add(testJpg('a.jpg'));
    const [kept, third] = readNumbers();

    expect({ kept, different: new Set([first, second, third]).size }).toEqual({
      kept: second,
      different: 3,
    });
  });

  it("sends a JPG of 50 MB, and none that's larger, no JPG or unreadable, but says so and goes on", async () => {
    const { photoUploads, sent, add, answer } = createTestUploads();

    await add(
      testJpg('largest.jpg', { size: FIFTY_MB }),
      testJpg('a byte larger.jpg', { size: FIFTY_MB + 1 }),
      testPng('a PNG.jpg'),
      new File([], 'empty.jpg', { lastModified: 0 }),
      testFolder('a folder'),
      testFolder('a folder on Linux', { size: 4_096 }),
      testJpg('last.jpg'),
    );
    await answer(PHOTO_RECEIVED, PHOTO_RECEIVED);

    expect({ sent, ...read(photoUploads) }).toEqual({
      sent: ['largest.jpg', 'last.jpg'],
      uploads: [
        'largest.jpg: uploaded',
        'a byte larger.jpg: too-large',
        'a PNG.jpg: not-a-jpg',
        'empty.jpg: not-a-jpg',
        'a folder: unreadable',
        'a folder on Linux: unreadable',
        'last.jpg: uploaded',
      ],
      hasStopped: false,
    });
  });

  it.each(OTHER_ANSWERS)(
    'stops at the first that comes to $kind, which waits again, and sends it and the rest on tryAgain()',
    async (other) => {
      const { photoUploads, sent, add, answer } = createTestUploads();
      await add(testJpg('a.jpg'), testJpg('b.jpg'));

      await answer(other);
      const stopped = { sent: [...sent], ...read(photoUploads) };
      photoUploads.tryAgain();
      const hasStoppedStill = photoUploads.state().hasStopped;
      await settle();
      await answer(PHOTO_RECEIVED, PHOTO_RECEIVED);

      expect({ stopped, hasStoppedStill, sent, ...read(photoUploads) }).toEqual(
        {
          stopped: {
            sent: ['a.jpg'],
            uploads: ['a.jpg: waiting', 'b.jpg: waiting'],
            hasStopped: true,
          },
          hasStoppedStill: false,
          sent: ['a.jpg', 'a.jpg', 'b.jpg'],
          uploads: ['a.jpg: uploaded', 'b.jpg: uploaded'],
          hasStopped: false,
        },
      );
    },
  );

  it('goes on after a stop once more are added, behind those on their way however old they are, and takes what has ended off the list', async () => {
    const { photoUploads, sent, add, answer } = createTestUploads();
    await add(
      testJpg('a.jpg', { lastModified: 1_000 }),
      testJpg('b.jpg', { lastModified: 2_000 }),
    );
    await answer(PHOTO_RECEIVED, NO_ANSWER);

    await add(testJpg('older.jpg', { lastModified: 0 }));
    const added = read(photoUploads);
    await answer(PHOTO_RECEIVED, PHOTO_RECEIVED);

    expect({ added, sent }).toEqual({
      added: {
        uploads: ['b.jpg: uploading', 'older.jpg: waiting'],
        hasStopped: false,
      },
      sent: ['a.jpg', 'b.jpg', 'b.jpg', 'older.jpg'],
    });
  });

  // As when someone drops a picture that brings no file with it.
  it('stays as it is when none is added', async () => {
    const { photoUploads, sent, add, answer } = createTestUploads();
    await add(testJpg('a.jpg'), testJpg('b.jpg'));
    await answer(PHOTO_RECEIVED, NO_ANSWER);
    const stopped = photoUploads.state();

    await add();

    expect(photoUploads.state()).toBe(stopped);
    expect(sent).toEqual(['a.jpg', 'b.jpg']);
  });

  it.each([
    {
      what: 'more are added while one is on its way',
      before: [PHOTO_RECEIVED],
      interrupt: ({ add }: PhotoUploads) => {
        add([testJpg('c.jpg')]);
      },
      sent: ['a.jpg', 'b.jpg', 'c.jpg'],
    },
    {
      what: 'someone tries again while one is on its way',
      before: [PHOTO_RECEIVED],
      interrupt: ({ tryAgain }: PhotoUploads) => {
        tryAgain();
      },
      sent: ['a.jpg', 'b.jpg'],
    },
    {
      what: 'someone tries again twice at once',
      before: [PHOTO_RECEIVED, NO_ANSWER],
      interrupt: ({ tryAgain }: PhotoUploads) => {
        tryAgain();
        tryAgain();
      },
      sent: ['a.jpg', 'b.jpg', 'b.jpg'],
    },
  ])(
    'sends each file once at a time when $what',
    async ({ before, interrupt, sent: expected }) => {
      const { photoUploads, sent, add, answer } = createTestUploads();
      await add(testJpg('a.jpg'), testJpg('b.jpg'));
      await answer(...before);

      interrupt(photoUploads);
      await settle();
      const uploading = read(photoUploads).uploads.filter((upload) =>
        upload.endsWith('uploading'),
      );
      await answer(
        ...expected.slice(sent.length - 1).map(() => PHOTO_RECEIVED),
      );

      expect({ uploading, sent }).toEqual({
        uploading: ['b.jpg: uploading'],
        sent: expected,
      });
    },
  );

  it('forgets on forgetEnded() what has ended, however it did, and nothing else', async () => {
    const { photoUploads, sent, add, answer } = createTestUploads();
    await add(
      testJpg('a.jpg'),
      testJpg('too large.jpg', { size: FIFTY_MB + 1 }),
      testPng('a PNG.jpg'),
      testFolder('a folder'),
      testJpg('b.jpg'),
      testJpg('c.jpg'),
    );
    await answer(PHOTO_RECEIVED);

    photoUploads.forgetEnded();
    const onTheirWay = read(photoUploads);
    await answer(NO_ANSWER);
    photoUploads.forgetEnded();

    expect({ onTheirWay, stopped: read(photoUploads), sent }).toEqual({
      onTheirWay: {
        uploads: ['b.jpg: uploading', 'c.jpg: waiting'],
        hasStopped: false,
      },
      stopped: {
        uploads: ['b.jpg: waiting', 'c.jpg: waiting'],
        hasStopped: true,
      },
      sent: ['a.jpg', 'b.jpg'],
    });
  });

  it('tells each listener of every change, until it leaves', () => {
    const { photoUploads } = createTestUploads();
    const leaving = vi.fn();
    const staying = vi.fn();
    const leave = photoUploads.subscribe(leaving);
    photoUploads.subscribe(staying);

    photoUploads.add([testJpg('a.jpg')]);
    leave();
    photoUploads.add([testJpg('b.jpg')]);

    expect({
      leaving: leaving.mock.calls.length,
      staying: staying.mock.calls.length,
    }).toEqual({ leaving: 1, staying: 2 });
  });
});

// A page can be open for weeks, and a photo has several megabytes.
describe('createPhotoUploads, the files themselves', () => {
  // Node's own collector, which it hands out only when it's asked to.
  setFlagsFromString('--expose-gc');
  const collectGarbage = runInNewContext('gc') as (options: {
    readonly execution: 'async';
  }) => Promise<void>;

  it('lets go of each once it has ended, and not before', async () => {
    const { photoUploads, answer } = createTestUploads();
    // In a function, so that nothing here holds the files.
    const addFiles = () => {
      const files = [testJpg('a.jpg'), testJpg('b.jpg'), testJpg('c.jpg')];
      photoUploads.add(files);
      return files.map((file) => new WeakRef(file));
    };
    const files = addFiles();
    await settle();
    await answer(PHOTO_RECEIVED, NO_ANSWER);

    await collectGarbage({ execution: 'async' });

    expect(files.map((file) => file.deref()?.name)).toEqual([
      undefined,
      'b.jpg',
      'c.jpg',
    ]);
  });
});

describe('createPhotoUploadRequest', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("sends one POST with the photo alone in a form, and hands back the answer without a field that this version doesn't know", async () => {
    const requests: unknown[] = [];
    const photo = testJpg('Lake at dawn.jpg');
    const request = createPhotoUploadRequest(
      createApiClient(TEST_ORIGIN, (input, init) => {
        const form = init?.body as FormData;
        requests.push({
          method: init?.method,
          url: input,
          fields: [...form.keys()],
          isThePhoto: form.get('photo') === photo,
        });
        return Promise.resolve(
          Response.json({ status: 'received', waiting: 3 }),
        );
      }),
    );

    const answer = await request(photo);

    expect({ requests, answer }).toEqual({
      requests: [
        {
          method: 'POST',
          url: `${TEST_ORIGIN}/api/photos/upload`,
          fields: ['photo'],
          isThePhoto: true,
        },
      ],
      answer: PHOTO_RECEIVED,
    });
  });

  it('gives up on a server that never answers after 5 minutes, and not a millisecond before', async () => {
    const request = createPhotoUploadRequest(
      createApiClient(
        TEST_ORIGIN,
        (_input, init) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              reject(new Error('The request was aborted'));
            });
          }),
      ),
    );
    const answers: SyncAnswer<PhotoReceived>[] = [];
    // Voided because the test reads the answer from the list, and no request
    // rejects.
    void request(testJpg('a.jpg')).then((answer) => answers.push(answer));

    await vi.advanceTimersByTimeAsync(JUST_BEFORE_THE_TIMEOUT_MS);
    const answersBefore = [...answers];
    await vi.advanceTimersByTimeAsync(THE_LAST_MS);

    expect({ answersBefore, answers }).toEqual({
      answersBefore: [],
      answers: [NO_ANSWER],
    });
  });
});
