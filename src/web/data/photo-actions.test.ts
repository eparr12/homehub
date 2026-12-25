import { Dexie } from 'dexie';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PhotoChange, PhotoFlags } from '../../shared/photos.ts';
import { createApiClient } from './api-client.ts';
import type { Log } from './app-data.ts';
import { readMeta } from './grocery-db.ts';
import {
  createPhotoActions,
  createPhotoChangeRequest,
  type PhotoActions,
} from './photo-actions.ts';
import type { KeptPhoto } from './photo-list.ts';
import type { SyncAnswer } from './sync-api.ts';
import { createTestDb, testId } from './test-support.ts';

const TEST_ORIGIN = 'http://homehub.test';

// The request's time to answer, as literals (sync.md, A wait is measured on the
// fake clock against a literal).
const JUST_BEFORE_THE_TIMEOUT_MS = 14_999;
const THE_LAST_MS = 1;

// The log's message, as the actions write it.
const KEEP_FAILED = 'photo change not kept';

const NO_ANSWER = { kind: 'no-answer' } as const;
// All that a request can come to but a 200 that this version reads.
const OTHER_ANSWERS: readonly SyncAnswer<PhotoFlags>[] = [
  // As for an ID that no photo has, with what Hono's requestId middleware
  // makes: a UUIDv4.
  {
    kind: 'refused',
    status: 404,
    requestId: '2d7f4b1a-9c3e-4a58-b6d0-7e8f1a2b3c4d',
  },
  { kind: 'failed' },
  NO_ANSWER,
  { kind: 'unreadable' },
];

/** The nth photo as a newer server lists it, with a field that this version has never heard of. */
function photo(n: number, isFavorite = false): KeptPhoto {
  return {
    id: testId(n),
    orientation: 'portrait',
    isFavorite,
    themes: ['winter'],
    caption: { text: `Number ${String(n)}` },
  };
}

// What the device keeps before each action: only the second is a favorite.
const LIST = [photo(1), photo(2, true), photo(3)];

interface ActionCase {
  readonly action: string;
  readonly run: (actions: PhotoActions) => Promise<boolean>;
  /** What it asks the server for. */
  readonly id: string;
  readonly change: PhotoChange;
  /** What the server answers. */
  readonly flags: PhotoFlags;
  /** The device's list after it. */
  readonly kept: readonly KeptPhoto[];
}

const ACTIONS: readonly ActionCase[] = [
  {
    action: 'a heart',
    run: ({ setFavorite }) => setFavorite(testId(1), true),
    id: testId(1),
    change: { isFavorite: true },
    flags: { isFavorite: true, isRemoved: false },
    kept: [photo(1, true), photo(2, true), photo(3)],
  },
  {
    action: 'a heart taken away',
    run: ({ setFavorite }) => setFavorite(testId(2), false),
    id: testId(2),
    change: { isFavorite: false },
    flags: { isFavorite: false, isRemoved: false },
    kept: [photo(1), photo(2), photo(3)],
  },
  {
    action: 'a removal',
    run: ({ remove }) => remove(testId(2)),
    id: testId(2),
    change: { isRemoved: true },
    flags: { isFavorite: true, isRemoved: true },
    kept: [photo(1), photo(3)],
  },
  {
    // The device's list has no such photo any more: the next one brings it.
    action: 'a photo put back',
    run: ({ putBack }) => putBack(testId(4)),
    id: testId(4),
    change: { isRemoved: false },
    flags: { isFavorite: true, isRemoved: false },
    kept: LIST,
  },
];

/**
 * The actions over a database of their own, which keeps LIST unless the test
 * wants a device that has never had one. Every request comes to this answer.
 */
async function createTestActions(
  answer: SyncAnswer<PhotoFlags>,
  { hasList = true } = {},
) {
  const db = createTestDb();
  if (hasList) await db.meta.put({ key: 'photos', value: LIST });
  const kept = () => readMeta(db, 'photos');
  const requests: unknown[] = [];
  const listAsks: Promise<unknown>[] = [];
  const logError = vi.fn<Log>();
  const actions = createPhotoActions({
    request: async (id, change) => {
      requests.push({ id, change, kept: await kept() });
      return answer;
    },
    db,
    onChanged: () => {
      // A read made inside the transaction would join it, so only the open
      // transaction tells the two apart. Dexie types currentTransaction as
      // never null, and it is null outside one.
      const transaction: unknown = Dexie.currentTransaction;
      listAsks.push(
        kept().then((photos) => ({
          kept: photos,
          inTransaction: transaction !== null,
        })),
      );
    },
    logError,
  });
  return {
    actions,
    db,
    kept,
    /** Each request, with the device's list as it went out. */
    requests,
    /** The device's list each time that the whole one was asked for, and whether a transaction was open. */
    readListAsks: () => Promise.all(listAsks),
    /** What was logged, one entry for each time. */
    logged: logError.mock.calls,
  };
}

function ok(flags: PhotoFlags): SyncAnswer<PhotoFlags> {
  return { kind: 'ok', body: flags };
}

describe('createPhotoActions, a change that goes through', () => {
  it.each(ACTIONS)(
    "asks the server for $action, then puts it into the device's list, then asks for the whole one",
    async ({ run, id, change, flags, kept }) => {
      const test = await createTestActions(ok(flags));

      const wentThrough = await run(test.actions);

      expect({
        wentThrough,
        requests: test.requests,
        listAsks: await test.readListAsks(),
        logged: test.logged,
      }).toEqual({
        wentThrough: true,
        requests: [{ id, change, kept: LIST }],
        listAsks: [{ kept, inTransaction: false }],
        logged: [],
      });
    },
  );

  // Someone else can have changed the photo since this device had its list.
  it.each([
    {
      what: 'a heart for a photo that was removed already',
      run: ({ setFavorite }: PhotoActions) => setFavorite(testId(1), true),
      flags: { isFavorite: true, isRemoved: true },
      kept: [photo(2, true), photo(3)],
    },
    {
      what: 'a photo put back that the list still has, and that has a heart by now',
      run: ({ putBack }: PhotoActions) => putBack(testId(1)),
      flags: { isFavorite: true, isRemoved: false },
      kept: [photo(1, true), photo(2, true), photo(3)],
    },
  ])(
    'keeps how the server says the photo stands: $what',
    async ({ run, flags, kept }) => {
      const test = await createTestActions(ok(flags));

      await run(test.actions);

      expect(await test.kept()).toEqual(kept);
    },
  );

  // A tap doesn't wait for the one before it.
  it('keeps the hearts of two photos that were tapped at once', async () => {
    const test = await createTestActions(
      ok({ isFavorite: true, isRemoved: false }),
    );

    await Promise.all([
      test.actions.setFavorite(testId(1), true),
      test.actions.setFavorite(testId(3), true),
    ]);

    expect(await test.kept()).toEqual([
      photo(1, true),
      photo(2, true),
      photo(3, true),
    ]);
  });

  // An empty list would say that there are no photos.
  it('makes no list on a device that has never had one, and asks for it', async () => {
    const test = await createTestActions(
      ok({ isFavorite: true, isRemoved: false }),
      { hasList: false },
    );

    const wentThrough = await test.actions.setFavorite(testId(1), true);

    expect({ wentThrough, listAsks: await test.readListAsks() }).toEqual({
      wentThrough: true,
      listAsks: [{ kept: undefined, inTransaction: false }],
    });
  });

  // The server has the change by then.
  it('goes through all the same when the database refuses the list, which it logs once, and asks for the whole one', async () => {
    const test = await createTestActions(
      ok({ isFavorite: true, isRemoved: false }),
    );
    const diskFull = new Error('The disk is full');
    test.db.meta.hook('updating', () => {
      throw diskFull;
    });

    const wentThrough = await test.actions.setFavorite(testId(1), true);

    expect({
      wentThrough,
      logged: test.logged,
      listAsks: await test.readListAsks(),
    }).toEqual({
      wentThrough: true,
      logged: [[KEEP_FAILED, diskFull]],
      listAsks: [{ kept: LIST, inTransaction: false }],
    });
  });
});

describe("createPhotoActions, a change that doesn't go through", () => {
  it.each(
    ACTIONS.flatMap(({ action, run }) =>
      OTHER_ANSWERS.map((answer) => ({ action, run, answer })),
    ),
  )(
    'answers false for $action when the request comes to $answer.kind, and changes, asks for and logs nothing',
    async ({ run, answer }) => {
      const test = await createTestActions(answer);

      const wentThrough = await run(test.actions);

      expect({
        wentThrough,
        requests: test.requests.length,
        kept: await test.kept(),
        listAsks: await test.readListAsks(),
        logged: test.logged,
      }).toEqual({
        wentThrough: false,
        requests: 1,
        kept: LIST,
        listAsks: [],
        logged: [],
      });
    },
  );
});

describe('createPhotoChangeRequest', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("sends one PATCH with the change as JSON to the photo's path, and hands back both flags without a field that this version doesn't know", async () => {
    const requests: unknown[] = [];
    const request = createPhotoChangeRequest(
      createApiClient(TEST_ORIGIN, async (input, init) => {
        const sent = new Request(input, init);
        requests.push({
          method: sent.method,
          url: sent.url,
          contentType: sent.headers.get('Content-Type'),
          body: await sent.text(),
        });
        return Response.json({
          isFavorite: true,
          isRemoved: false,
          changedBy: 'sam',
        });
      }),
    );

    const answer = await request(testId(1), { isFavorite: true });

    expect({ requests, answer }).toEqual({
      requests: [
        {
          method: 'PATCH',
          url: `${TEST_ORIGIN}/api/photos/${testId(1)}`,
          contentType: 'application/json',
          body: '{"isFavorite":true}',
        },
      ],
      answer: ok({ isFavorite: true, isRemoved: false }),
    });
  });

  it('gives up on a server that never answers after 15 s, and not a millisecond before', async () => {
    const request = createPhotoChangeRequest(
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
    const answers: SyncAnswer<PhotoFlags>[] = [];
    // Voided because the test reads the answer from the list, and no request
    // rejects.
    void request(testId(1), { isRemoved: true }).then((answer) =>
      answers.push(answer),
    );

    await vi.advanceTimersByTimeAsync(JUST_BEFORE_THE_TIMEOUT_MS);
    const answersBefore = [...answers];
    await vi.advanceTimersByTimeAsync(THE_LAST_MS);

    expect({ answersBefore, answers }).toEqual({
      answersBefore: [],
      answers: [NO_ANSWER],
    });
  });
});
