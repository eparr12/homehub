import type { SSEStreamingApi } from 'hono/streaming';
import { CHANGED_EVENT, PHOTOS_CHANGED_EVENT } from '../../../shared/events.ts';

/**
 * How often every open stream gets a heartbeat, a comment that keeps the
 * connection from ever sitting silent: a proxy may drop a quiet one, and a
 * stream whose device has gone without a word is found out only when a write
 * can't reach it.
 */
export const HEARTBEAT_MS = 25_000;

// Comments, which a browser's EventSource reads and passes on to nobody.
const OPENED = ': open\n\n';
const HEARTBEAT = ': heartbeat\n\n';

/**
 * Holds the open event streams and tells them when the grocery list, who's
 * shopping or the photos have changed.
 */
export interface ChangeNotifier {
  /**
   * Writes every open stream one CHANGED_EVENT, `changed`, whose data is the
   * version of the last push, as digits and nothing else (SYNC-7).
   */
  readonly notifyChanged: (syncVersion: number) => void;
  /**
   * Writes every open stream one PHOTOS_CHANGED_EVENT, `photos-changed`, which
   * says nothing but its name (SYNC-7).
   */
  readonly notifyPhotosChanged: () => void;
  /**
   * Holds a stream and writes it an opening comment. Resolves once the
   * stream has left: when its device goes, or on close().
   */
  readonly hold: (stream: SSEStreamingApi) => Promise<void>;
  /** Ends every hold; from then on, a hold resolves at once and holds nothing. */
  readonly close: () => void;
  /** How many streams are open. */
  readonly streams: () => number;
}

/**
 * Creates a notifier with no stream open. A stream is told nothing of what
 * happened before it opened, because the app pulls when its stream opens, and
 * asks for the photo list as its page opens.
 */
export function createChangeNotifier(): ChangeNotifier {
  // Each open stream, with what ends its hold.
  const open = new Map<SSEStreamingApi, () => void>();
  // One for every stream, and none while no stream is open.
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let isClosed = false;

  // No write is awaited: a write resolves only once the device has read what
  // came before, so a device that reads nothing would hold back every stream
  // after it. A write to a stream that has gone resolves without throwing.
  function write(stream: SSEStreamingApi, text: string): void {
    void stream.write(text);
  }

  function writeAll(text: string): void {
    for (const stream of open.keys()) write(stream, text);
  }

  function release(stream: SSEStreamingApi): void {
    const endHold = open.get(stream);
    if (endHold === undefined) return;
    open.delete(stream);
    if (open.size === 0) {
      clearInterval(heartbeat);
      heartbeat = undefined;
    }
    endHold();
  }

  return {
    notifyChanged: (syncVersion) => {
      writeAll(`event: ${CHANGED_EVENT}\ndata: ${String(syncVersion)}\n\n`);
    },
    notifyPhotosChanged: () => {
      // With a data line, though it's empty: a browser drops an event that has
      // none.
      writeAll(`event: ${PHOTOS_CHANGED_EVENT}\ndata:\n\n`);
    },
    hold: (stream) => {
      if (isClosed) return Promise.resolve();
      const held = new Promise<void>((resolve) => {
        open.set(stream, resolve);
      });
      // Fires when @hono/node-server cancels the response, as the device's
      // connection closes.
      stream.onAbort(() => {
        release(stream);
      });
      // At once, because a proxy may hold a response's headers until its
      // first bytes, and a browser reports the stream open only once it has
      // them.
      write(stream, OPENED);
      heartbeat ??= setInterval(() => {
        writeAll(HEARTBEAT);
      }, HEARTBEAT_MS);
      return held;
    },
    close: () => {
      isClosed = true;
      for (const stream of [...open.keys()]) release(stream);
    },
    streams: () => open.size,
  };
}
