import { describe, expect, it } from 'vitest';
import { API_BODY_LIMIT_BYTES, type AppType } from '../../app.ts';
import {
  ALEX_HEADERS,
  ANY_NUMBER,
  captureLogs,
  createTestApp,
  openMigratedDatabase,
  readProblem,
  TEST_INSTANT,
  testId,
} from '../../test-support.ts';
import { createChangeNotifier } from '../events/notifier.ts';

const START_PATH = '/api/shopping/start';
const END_PATH = '/api/shopping/end';
const PUSH_PATH = '/api/grocery/sync/push';
const PULL_PATH = '/api/grocery/sync/pull';
const EVENTS_PATH = '/api/events';

// Each 400's one fixed sentence, which echoes nothing from the request.
const NOT_A_START =
  "The request's body isn't JSON with a session's ID, a store's ID and a device's name.";
const NOT_AN_END = "The request's body isn't JSON with a session's ID.";

// Zoë's identity headers, as Serve sends a login and a name that aren't
// ASCII. The display name, Zoë Example, isn't the short name, zoe.
const ZOE_HEADERS = {
  'Tailscale-User-Login': '=?utf-8?q?zo=C3=AB@example.com?=',
  'Tailscale-User-Name': '=?utf-8?q?Zo=C3=AB_Example?=',
} as const;

const START = { id: testId(1), storeId: testId(2), device: 'alex-phone' };
const END = { id: START.id };
// Taken, it would put another session into the pulls.
const NEXT_START = { ...START, id: testId(3), storeId: testId(4) };

// Two hours after TEST_INSTANT, which a test app's clock reads.
const SESSION = {
  id: START.id,
  storeId: START.storeId,
  expiresAt: '2026-11-28T18:10:02.537Z',
};

// What a pull answers from a list that nothing was ever pushed to.
const NOTHING_TO_PULL = { items: [], cursor: 0, hasMore: false };

/** A push's body with one change from a device: a new item of its own. */
function batchFrom(device: string, n: number): unknown {
  return {
    mutations: [
      {
        intent: 'AddItem',
        mutationId: testId(100 + n),
        itemId: testId(200 + n),
        occurredAt: '2026-11-28T16:05:00.000Z',
        device,
        name: `Milk ${String(n)}`,
        category: 'dairy',
        quantity: 1,
        notes: '',
      },
    ],
  };
}

/** Sends `body` as JSON, from Alex unless `headers` name someone else. */
async function post(
  app: AppType,
  path: string,
  body: unknown,
  headers: Readonly<Record<string, string>> = ALEX_HEADERS,
): Promise<Response> {
  return app.request(path, {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { ...headers, 'Content-Type': 'application/json' },
  });
}

/** A response's status and its body, raw, so that an extra field shows. */
async function readAnswer(
  response: Response,
): Promise<{ readonly status: number; readonly body: unknown }> {
  const body: unknown = await response.json();
  return { status: response.status, body };
}

/** What a pull of the items alone answers Alex, raw. */
async function pull(app: AppType): Promise<unknown> {
  const response = await app.request(`${PULL_PATH}?since=0`, {
    headers: ALEX_HEADERS,
  });
  return response.json();
}

/** A refusal's status and its Problem Details, raw, once its media type is checked. */
async function readRefusal(
  response: Response,
): Promise<{ readonly status: number; readonly problem: unknown }> {
  return { status: response.status, problem: await readProblem(response) };
}

/** The refusal that a test expects, with the request's ID. */
function refusal(
  response: Response,
  status: number,
  title: string,
  detail?: string,
): unknown {
  return {
    status,
    problem: {
      type: 'about:blank',
      title,
      status,
      detail,
      requestId: response.headers.get('X-Request-Id'),
    },
  };
}

/** The 400 for a body that isn't what its route takes. */
function badRequest(response: Response, detail?: string): unknown {
  return refusal(response, 400, 'Bad Request', detail);
}

/** The line that a request of Alex's logs, with what its route puts there. */
function requestLine(
  response: Response,
  path: string,
  fields: Readonly<Record<string, unknown>> = {},
): unknown {
  return {
    level: 'info',
    requestId: response.headers.get('X-Request-Id'),
    user: 'alex',
    ...fields,
    method: 'POST',
    path,
    status: 200,
    durationMs: ANY_NUMBER,
    msg: 'request completed',
  };
}

describe('POST /api/shopping/start and /end', () => {
  it('put the session into the pulls between them and into no other, and answer with its ID', async () => {
    const app = await createTestApp();

    const before = await pull(app);
    const start = await readAnswer(await post(app, START_PATH, START));
    const during = await pull(app);
    const end = await readAnswer(await post(app, END_PATH, END));
    const after = await pull(app);

    expect({ before, start, during, end, after }).toEqual({
      before: NOTHING_TO_PULL,
      start: { status: 200, body: { id: START.id } },
      during: { ...NOTHING_TO_PULL, shoppingSession: SESSION },
      end: { status: 200, body: { id: START.id } },
      after: NOTHING_TO_PULL,
    });
  });

  // A phone that got no answer asks again.
  it.each([
    { what: 'a start that comes twice', path: START_PATH, body: START },
    { what: 'an end that comes twice', path: END_PATH, body: END },
    { what: 'an end of no session', path: END_PATH, body: { id: testId(9) } },
  ])('answer $what with the 200 of the first', async ({ path, body }) => {
    const app = await createTestApp();
    await post(app, START_PATH, START);
    await post(app, path, body);

    const response = await post(app, path, body);

    expect(await readAnswer(response)).toEqual({
      status: 200,
      body: { id: body.id },
    });
  });

  // The wall is signed in as one of us, and its We're home ends either's trip.
  it('end a session that the other of us started', async () => {
    const app = await createTestApp();
    await post(app, START_PATH, START, ZOE_HEADERS);

    const end = await readAnswer(await post(app, END_PATH, END));

    expect({ end, after: await pull(app) }).toEqual({
      end: { status: 200, body: { id: START.id } },
      after: NOTHING_TO_PULL,
    });
  });

  it("keep who started it by the request's short name, whatever the body says", async () => {
    const db = await openMigratedDatabase();
    const app = await createTestApp({ db });
    const claim = { startedBy: 'sam', actor: 'sam', user: 'sam' };

    await post(app, START_PATH, { ...START, ...claim }, ZOE_HEADERS);

    expect(
      db.prepare('SELECT started_by, device FROM shopping_sessions').all(),
    ).toEqual([{ started_by: 'zoe', device: 'alex-phone' }]);
  });
});

// A client's bug, which SYNC-9 never retries. A session is on, and stays as it
// is.
describe('POST /api/shopping/start and /end, given a body that they refuse', () => {
  it.each([
    {
      what: 'an empty object',
      path: START_PATH,
      body: {},
      detail: NOT_A_START,
    },
    { what: 'null', path: START_PATH, body: null, detail: NOT_A_START },
    {
      what: 'a start without a device',
      path: START_PATH,
      body: { id: testId(3), storeId: testId(4) },
      detail: NOT_A_START,
    },
    { what: 'an empty object', path: END_PATH, body: {}, detail: NOT_AN_END },
    { what: 'null', path: END_PATH, body: null, detail: NOT_AN_END },
    {
      what: 'an ID in capitals',
      path: END_PATH,
      body: { id: START.id.toUpperCase() },
      detail: NOT_AN_END,
    },
  ])(
    'answer $what at $path with the 400 problem, and change nothing',
    async ({ path, body, detail }) => {
      const app = await createTestApp();
      await post(app, START_PATH, START);

      const response = await post(app, path, body);

      expect({
        refused: await readRefusal(response),
        after: await pull(app),
      }).toEqual({
        refused: badRequest(response, detail),
        after: { ...NOTHING_TO_PULL, shoppingSession: SESSION },
      });
    },
  );

  it.each([START_PATH, END_PATH])(
    "answer a body that isn't JSON at %s with a 400 problem, and change nothing",
    async (path) => {
      const app = await createTestApp();
      await post(app, START_PATH, START);

      const response = await app.request(path, {
        method: 'POST',
        body: '{"id":',
        headers: { ...ALEX_HEADERS, 'Content-Type': 'application/json' },
      });

      expect({
        refused: await readRefusal(response),
        after: await pull(app),
      }).toEqual({
        refused: badRequest(response),
        after: { ...NOTHING_TO_PULL, shoppingSession: SESSION },
      });
    },
  );

  // A page on another origin can send text/plain without a CORS preflight.
  // Marked same-origin, so that csrf passes it on to the route (SEC-4).
  it.each([
    {
      what: 'a start',
      path: START_PATH,
      body: NEXT_START,
      detail: NOT_A_START,
    },
    { what: 'an end', path: END_PATH, body: END, detail: NOT_AN_END },
  ])(
    'answer $what sent as text/plain with the 400 problem, and change nothing',
    async ({ path, body, detail }) => {
      const app = await createTestApp();
      await post(app, START_PATH, START);

      const response = await app.request(path, {
        method: 'POST',
        body: JSON.stringify(body),
        headers: {
          ...ALEX_HEADERS,
          'Content-Type': 'text/plain',
          'Sec-Fetch-Site': 'same-origin',
        },
      });

      expect({
        refused: await readRefusal(response),
        after: await pull(app),
      }).toEqual({
        refused: badRequest(response, detail),
        after: { ...NOTHING_TO_PULL, shoppingSession: SESSION },
      });
    },
  );

  // Only the body limit can answer this, because the schemas drop a field that
  // they don't know (SEC-5).
  it.each([
    { what: 'a start', path: START_PATH, body: NEXT_START },
    { what: 'an end', path: END_PATH, body: END },
  ])(
    'answer $what past the body limit with a 413 problem, and change nothing',
    async ({ path, body }) => {
      const app = await createTestApp();
      await post(app, START_PATH, START);
      const padding = 'x'.repeat(API_BODY_LIMIT_BYTES);

      const response = await post(app, path, { ...body, padding });

      expect({
        refused: await readRefusal(response),
        after: await pull(app),
      }).toEqual({
        refused: refusal(response, 413, 'Payload Too Large'),
        after: { ...NOTHING_TO_PULL, shoppingSession: SESSION },
      });
    },
  );
});

describe('POST /api/shopping/start and /end, in the log', () => {
  // A trip is a start's line and the end's that has hasEnded true (OBS-7).
  it("put hasEnded on the line of an end, false for one that ended nothing, and nothing more on a start's", async () => {
    const { log, lines } = captureLogs('debug');
    const app = await createTestApp({ log });

    const start = await post(app, START_PATH, START);
    const end = await post(app, END_PATH, END);
    const again = await post(app, END_PATH, END);

    expect(lines).toEqual([
      requestLine(start, START_PATH),
      requestLine(end, END_PATH, { hasEnded: true }),
      requestLine(again, END_PATH, { hasEnded: false }),
    ]);
  });

  // Where one of us shops, and when, is nobody's to read in a log (SEC-7).
  it("say nothing of a body, taken or refused, on their own lines, a push's or a pull's: no ID, store or device", async () => {
    const { log, lines } = captureLogs('debug');
    const app = await createTestApp({ log });
    const refused = { id: START.id, device: START.device };
    await post(app, START_PATH, START);
    await post(app, START_PATH, refused);
    await post(app, PUSH_PATH, batchFrom(START.device, 1));
    await pull(app);
    await post(app, END_PATH, END);

    const texts = Object.values(START);
    expect({
      lines: lines.length,
      logged: lines.flatMap((line) =>
        texts.filter((text) => JSON.stringify(line).includes(text)),
      ),
    }).toEqual({ lines: 5, logged: [] });
  });
});

// The shopping feature and the grocery feature read one clock, the app's.
describe('a push, while a session is on', () => {
  it.each([
    {
      what: 'gives it two hours more when its phone sends the push',
      device: 'alex-phone',
      expiresAt: '2026-11-28T18:40:02.537Z',
    },
    {
      what: 'leaves it as it is when the wall sends the push',
      device: 'wall',
      expiresAt: SESSION.expiresAt,
    },
  ])('$what', async ({ device, expiresAt }) => {
    let now = TEST_INSTANT;
    const app = await createTestApp({ clock: () => now });
    await post(app, START_PATH, START);
    now = TEST_INSTANT.add({ minutes: 30 });

    await post(app, PUSH_PATH, batchFrom(device, 1));

    expect(await pull(app)).toMatchObject({
      shoppingSession: { id: START.id, expiresAt },
    });
  });
});

// The stream ends when the test closes the notifier, so its text is
// everything it was written, after its opening comment.
describe('POST /api/shopping/start and /end, with an event stream open', () => {
  // The second push is a replay, which took version 2 and told nobody, and an
  // end that ends nothing tells nobody either.
  it("tell the stream of the start and of the end, each once, at the last push's version", async () => {
    const notifier = createChangeNotifier();
    const app = await createTestApp({ notifier });
    const stream = await app.request(EVENTS_PATH, { headers: ALEX_HEADERS });
    await post(app, PUSH_PATH, batchFrom('wall', 1));
    await post(app, PUSH_PATH, batchFrom('wall', 1));

    await post(app, START_PATH, START);
    await post(app, END_PATH, END);
    await post(app, END_PATH, END);
    notifier.close();

    expect(await stream.text()).toBe(
      ': open\n\nevent: changed\ndata: 1\n\nevent: changed\ndata: 2\n\nevent: changed\ndata: 2\n\n',
    );
  });
});
