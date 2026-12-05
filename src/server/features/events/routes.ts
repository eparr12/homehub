import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import type { IdentifiedEnv } from '../../middleware/identity.ts';
import type { ChangeNotifier } from './notifier.ts';

/**
 * The event stream's route, for app.ts to mount at /api/events below
 * identity, so that only an allowed user gets a stream (SEC-3). A stream
 * stays open until its device leaves or the server shuts down, and carries
 * only what the notifier writes it (SYNC-7).
 */
export function createEventsRoutes(notifier: ChangeNotifier) {
  return new Hono<IdentifiedEnv>().get('/', (c) => {
    // Hono answers a HEAD with this handler and drops the body without
    // cancelling it, so a held stream would stay held until shutdown.
    if (c.req.method === 'HEAD') return streamSSE(c, () => Promise.resolve());
    // Taken before the count goes on, for the line the stream logs as it
    // closes: pino would write the request line's streams beside its own.
    const log = c.get('log');
    // A duration needs a monotonic timer, and TS-8 is about the wall clock.
    const start = performance.now();
    // streamSSE closes the stream as soon as this callback returns, so the
    // callback waits on the hold.
    const response = streamSSE(c, async (stream) => {
      await notifier.hold(stream);
      log.info(
        { streams: notifier.streams(), durationMs: performance.now() - start },
        'event stream closed',
      );
    });
    // streamSSE has run the callback up to its first await, so the notifier
    // counts this stream (OBS-7).
    c.set('log', log.child({ streams: notifier.streams() }));
    return response;
  });
}
