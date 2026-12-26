import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppType } from '../../app.ts';
import {
  ALEX_HEADERS,
  ANY_NUMBER,
  captureLogs,
  createTestApp,
  readProblem,
} from '../../test-support.ts';
import { createChangeNotifier, HEARTBEAT_MS } from './notifier.ts';

const EVENTS_PATH = '/api/events';

// What a stream writes, held as literals: an installed app keeps its version
// until Reload is tapped, so after a deploy it goes on reading these bytes
// from the new server.
const OPENED = ': open\n\n';
const HEARTBEAT = ': heartbeat\n\n';
// Version 1042 is the one in the overview's dead-zone walk-through.
const CHANGED_1042 = 'event: changed\ndata: 1042\n\n';
const CHANGED_1043 = 'event: changed\ndata: 1043\n\n';
// Its data line is empty and has to be there: a browser drops an event without
// one.
const PHOTOS_CHANGED = 'event: photos-changed\ndata:\n\n';

const CONTENT_SECURITY_POLICY =
  "default-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";
const REFUSED_DETAIL =
  'The request has no Tailscale identity on the allowed list.';

interface OpenedStream {
  readonly response: Response;
  /** What the stream wrote first, or null when it ended without a word. */
  readonly first: string | null;
  /** The stream's next chunk, one for each write, or null once it has ended. */
  readonly next: () => Promise<string | null>;
  /**
   * Goes away, as a device does when its connection closes, and lets the
   * server's side of the stream finish.
   */
  readonly leave: () => Promise<void>;
}

/** Opens a stream as Alex and reads its first chunk. */
async function openStream(app: AppType): Promise<OpenedStream> {
  const response = await app.request(EVENTS_PATH, { headers: ALEX_HEADERS });
  if (response.body === null) throw new Error('The stream has no body.');
  // Typed here, because Node's types leave a response's chunks as `any`,
  // which the lint refuses.
  const reader: ReadableStreamDefaultReader<Uint8Array> =
    response.body.getReader();
  const decoder = new TextDecoder();
  const next = async (): Promise<string | null> => {
    const { done, value } = await reader.read();
    return done ? null : decoder.decode(value);
  };
  const leave = async (): Promise<void> => {
    // What @hono/node-server does when the connection closes.
    await reader.cancel();
    // The handler logs the stream's last line in a later microtask, once the
    // hold has ended, and this runs a turn of the real event loop.
    await vi.advanceTimersByTimeAsync(0);
  };
  return { response, first: await next(), next, leave };
}

/** The line a stream's request logs as it opens, counting `streams`. */
function requestLine(stream: OpenedStream, streams: number): unknown {
  return {
    level: 'info',
    requestId: stream.response.headers.get('X-Request-Id'),
    user: 'alex',
    streams,
    method: 'GET',
    path: EVENTS_PATH,
    status: 200,
    durationMs: ANY_NUMBER,
    msg: 'request completed',
  };
}

// The default fake timers move performance.now() with the clock as well, so
// a stream's durationMs is how far the test moved it.
beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('HEARTBEAT_MS', () => {
  it('is 25 s', () => {
    expect(HEARTBEAT_MS).toBe(25_000);
  });
});

describe('GET /api/events', () => {
  it('answers 200 as an event stream with the security policy, writes the opening comment at once, and holds the stream', async () => {
    const notifier = createChangeNotifier();
    const app = await createTestApp({ notifier });

    const stream = await openStream(app);

    expect({
      status: stream.response.status,
      contentType: stream.response.headers.get('Content-Type'),
      cacheControl: stream.response.headers.get('Cache-Control'),
      contentSecurityPolicy: stream.response.headers.get(
        'Content-Security-Policy',
      ),
      first: stream.first,
      streams: notifier.streams(),
    }).toEqual({
      status: 200,
      contentType: 'text/event-stream',
      cacheControl: 'no-cache',
      contentSecurityPolicy: CONTENT_SECURITY_POLICY,
      first: OPENED,
      streams: 1,
    });
  });

  it('answers a request without an identity with the 401 problem, and holds nothing', async () => {
    const notifier = createChangeNotifier();
    const app = await createTestApp({ notifier });

    const response = await app.request(EVENTS_PATH);

    expect({
      status: response.status,
      problem: await readProblem(response),
      streams: notifier.streams(),
    }).toEqual({
      status: 401,
      problem: {
        type: 'about:blank',
        title: 'Unauthorized',
        status: 401,
        detail: REFUSED_DETAIL,
        requestId: response.headers.get('X-Request-Id'),
      },
      streams: 0,
    });
  });

  it('answers a POST with the 404 problem, and holds nothing', async () => {
    const notifier = createChangeNotifier();
    const app = await createTestApp({ notifier });

    // Marked same-origin, like the app's own requests, so that csrf passes
    // it on to the routes.
    const response = await app.request(EVENTS_PATH, {
      method: 'POST',
      headers: { ...ALEX_HEADERS, 'Sec-Fetch-Site': 'same-origin' },
    });

    expect({
      status: response.status,
      problem: await readProblem(response),
      streams: notifier.streams(),
    }).toEqual({
      status: 404,
      problem: {
        type: 'about:blank',
        title: 'Not Found',
        status: 404,
        requestId: response.headers.get('X-Request-Id'),
      },
      streams: 0,
    });
  });

  it("answers a HEAD with the stream's headers and no body, and holds nothing and starts no heartbeat", async () => {
    const notifier = createChangeNotifier();
    const app = await createTestApp({ notifier });

    const response = await app.request(EVENTS_PATH, {
      method: 'HEAD',
      headers: ALEX_HEADERS,
    });

    expect({
      status: response.status,
      contentType: response.headers.get('Content-Type'),
      body: response.body,
      streams: notifier.streams(),
      timers: vi.getTimerCount(),
    }).toEqual({
      status: 200,
      contentType: 'text/event-stream',
      body: null,
      streams: 0,
      timers: 0,
    });
  });
});

// Each test ends the streams with close() before it reads, so that a stream
// shows everything it was written and then its end, and a read never waits
// for a chunk that isn't coming.
describe('GET /api/events, told of a change', () => {
  it('writes every open stream one event with the version, and nothing else', async () => {
    const notifier = createChangeNotifier();
    const app = await createTestApp({ notifier });
    const first = await openStream(app);
    const second = await openStream(app);

    notifier.notifyChanged(1042);
    notifier.close();

    expect({
      first: [await first.next(), await first.next()],
      second: [await second.next(), await second.next()],
    }).toEqual({
      first: [CHANGED_1042, null],
      second: [CHANGED_1042, null],
    });
  });

  it('writes every open stream one event with nothing but its name when the photos have changed', async () => {
    const notifier = createChangeNotifier();
    const app = await createTestApp({ notifier });
    const first = await openStream(app);
    const second = await openStream(app);

    notifier.notifyPhotosChanged();
    notifier.close();

    expect({
      first: [await first.next(), await first.next()],
      second: [await second.next(), await second.next()],
    }).toEqual({
      first: [PHOTOS_CHANGED, null],
      second: [PHOTOS_CHANGED, null],
    });
  });

  it('writes two changes as two events, in order', async () => {
    const notifier = createChangeNotifier();
    const app = await createTestApp({ notifier });
    const stream = await openStream(app);

    notifier.notifyChanged(1042);
    notifier.notifyChanged(1043);
    notifier.close();

    expect([
      await stream.next(),
      await stream.next(),
      await stream.next(),
    ]).toEqual([CHANGED_1042, CHANGED_1043, null]);
  });

  // The app pulls when its stream opens, so nothing before it matters.
  it('tells a stream that opened after a change only of the next one', async () => {
    const notifier = createChangeNotifier();
    const app = await createTestApp({ notifier });
    notifier.notifyChanged(1042);

    const late = await openStream(app);
    notifier.notifyChanged(1043);
    notifier.close();

    expect([late.first, await late.next(), await late.next()]).toEqual([
      OPENED,
      CHANGED_1043,
      null,
    ]);
  });

  // Two changes, because the first write to a stream that reads nothing
  // still fits in its buffer.
  it("doesn't wait for a stream that reads nothing: the next stream gets both of two changes", async () => {
    const notifier = createChangeNotifier();
    const app = await createTestApp({ notifier });
    // Read once, for its opening comment, and never again.
    await openStream(app);
    const reading = await openStream(app);

    notifier.notifyChanged(1042);
    notifier.notifyChanged(1043);
    notifier.close();

    expect([
      await reading.next(),
      await reading.next(),
      await reading.next(),
    ]).toEqual([CHANGED_1042, CHANGED_1043, null]);
  });
});

describe('GET /api/events, with no change to tell', () => {
  // The change marks 24,999 ms in the stream: a heartbeat written by then
  // would come before it.
  it('writes a stream a heartbeat 25 s after it opened, and not a millisecond sooner', async () => {
    const notifier = createChangeNotifier();
    const app = await createTestApp({ notifier });
    const stream = await openStream(app);

    await vi.advanceTimersByTimeAsync(24_999);
    notifier.notifyChanged(1042);
    await vi.advanceTimersByTimeAsync(1);
    notifier.close();

    expect([
      await stream.next(),
      await stream.next(),
      await stream.next(),
    ]).toEqual([CHANGED_1042, HEARTBEAT, null]);
  });

  it('writes every open stream a heartbeat every 25 s', async () => {
    const notifier = createChangeNotifier();
    const app = await createTestApp({ notifier });
    const first = await openStream(app);
    const second = await openStream(app);

    await vi.advanceTimersByTimeAsync(50_000);
    notifier.close();

    expect({
      first: [await first.next(), await first.next(), await first.next()],
      second: [await second.next(), await second.next(), await second.next()],
    }).toEqual({
      first: [HEARTBEAT, HEARTBEAT, null],
      second: [HEARTBEAT, HEARTBEAT, null],
    });
  });

  it('keeps one timer while any stream is open and none once the last has left, and starts it again for the next stream', async () => {
    const notifier = createChangeNotifier();
    const app = await createTestApp({ notifier });
    const timers: number[] = [];

    const first = await openStream(app);
    const second = await openStream(app);
    timers.push(vi.getTimerCount());
    await first.leave();
    timers.push(vi.getTimerCount());
    await second.leave();
    timers.push(vi.getTimerCount());
    const third = await openStream(app);
    timers.push(vi.getTimerCount());
    await vi.advanceTimersByTimeAsync(25_000);
    notifier.close();

    expect({ timers, third: [await third.next(), await third.next()] }).toEqual(
      { timers: [1, 1, 0, 1], third: [HEARTBEAT, null] },
    );
  });
});

describe('GET /api/events, when a device leaves', () => {
  it('lets its stream go, and still tells the others', async () => {
    const notifier = createChangeNotifier();
    const app = await createTestApp({ notifier });
    const leaving = await openStream(app);
    const staying = await openStream(app);

    await leaving.leave();
    const streams = notifier.streams();
    notifier.notifyChanged(1042);
    notifier.close();

    expect({
      streams,
      staying: [await staying.next(), await staying.next()],
    }).toEqual({ streams: 1, staying: [CHANGED_1042, null] });
  });
});

describe('GET /api/events, once the notifier has closed', () => {
  it('ends every open stream, and holds nothing and keeps no timer', async () => {
    const notifier = createChangeNotifier();
    const app = await createTestApp({ notifier });
    const first = await openStream(app);
    const second = await openStream(app);

    notifier.close();

    // Checked before the reads, so that a stream left open fails here and
    // doesn't leave a read waiting.
    expect({
      streams: notifier.streams(),
      timers: vi.getTimerCount(),
    }).toEqual({ streams: 0, timers: 0 });
    expect([await first.next(), await second.next()]).toEqual([null, null]);
  });

  it('answers a stream that opens afterwards with 200 and ends it at once, and writes nothing for a change', async () => {
    const notifier = createChangeNotifier();
    const app = await createTestApp({ notifier });
    notifier.close();

    const late = await openStream(app);
    notifier.notifyChanged(1042);

    expect({
      status: late.response.status,
      first: late.first,
      next: await late.next(),
      streams: notifier.streams(),
      timers: vi.getTimerCount(),
    }).toEqual({ status: 200, first: null, next: null, streams: 0, timers: 0 });
  });
});

describe('GET /api/events, in the log', () => {
  it("puts the number of open streams, this one counted, on each stream's request line", async () => {
    const { log, lines } = captureLogs('debug');
    const app = await createTestApp({ log });

    const first = await openStream(app);
    const second = await openStream(app);

    expect(lines).toEqual([requestLine(first, 1), requestLine(second, 2)]);
  });

  // The clock moves before the streams open, so that a duration read from
  // performance.now() alone shows.
  it('logs one line at info when a stream leaves, with the streams left, how long it was open, the request ID and the user, and nothing for a change or a heartbeat', async () => {
    const { log, lines } = captureLogs('debug');
    const notifier = createChangeNotifier();
    const app = await createTestApp({ notifier, log });
    await vi.advanceTimersByTimeAsync(1_000);
    const leaving = await openStream(app);
    const staying = await openStream(app);
    await vi.advanceTimersByTimeAsync(25_000);
    notifier.notifyChanged(1042);
    await vi.advanceTimersByTimeAsync(2_345);

    await leaving.leave();

    expect(lines).toEqual([
      requestLine(leaving, 1),
      requestLine(staying, 2),
      {
        level: 'info',
        requestId: leaving.response.headers.get('X-Request-Id'),
        user: 'alex',
        streams: 1,
        durationMs: 27_345,
        msg: 'event stream closed',
      },
    ]);
  });

  // pino writes a field bound to a child logger beside a logged field of the
  // same name, and JSON.parse keeps only the last, so only the text shows it.
  it("writes each field of a stream's lines once", async () => {
    const { log, lines, texts } = captureLogs('debug');
    const app = await createTestApp({ log });
    const stream = await openStream(app);

    await stream.leave();

    expect({ count: texts.length, texts }).toEqual({
      count: 2,
      texts: lines.map((line) => `${JSON.stringify(line)}\n`),
    });
  });
});
