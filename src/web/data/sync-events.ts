import { CHANGED_EVENT, PHOTOS_CHANGED_EVENT } from '../../shared/events.ts';
import type { Now } from './now.ts';
import type { SyncPage } from './sync-manager.ts';

/**
 * The server's event stream, which main.tsx opens with an EventSource: the
 * one request that doesn't go through the typed client (SRV-3).
 */
export const EVENTS_PATH = '/api/events';

// The least time from one stream's opening to the next. An opening asks for a
// sync, and a sync that went through opens a stream when none is open, so a
// server that dropped each stream at once would otherwise get a stream and a
// pull, round and round. Counted from the opening, not the break, so a stream
// that worked for an hour is replaced by the first sync that goes through.
const MIN_REOPEN_MS = 5_000;

/** The part of a browser's EventSource that the events use. */
export interface EventStream {
  addEventListener(
    type: 'open' | 'error' | typeof CHANGED_EVENT | typeof PHOTOS_CHANGED_EVENT,
    listener: () => void,
  ): void;
  close(): void;
}

/** What the events need from startAppData (TS-11). */
export interface SyncEventsDependencies {
  /** Opens a stream at EVENTS_PATH: main.tsx's opens an EventSource. */
  readonly openStream: () => EventStream;
  /** window: a hidden page holds no stream. */
  readonly page: SyncPage;
  readonly now: Now;
  /** Asks for a sync soon: the manager's syncSoon(). */
  readonly onPullNow: () => void;
  /** Asks for the photo list: the photo refresher's askNow(). */
  readonly onPhotosChanged: () => void;
}

/** The device's hold on the server's event stream, which follows the sync. */
export interface SyncEvents {
  /** Listens to the page: one that becomes hidden closes its stream. */
  readonly start: () => void;
  /**
   * Says that a sync went through, which opens a stream when none is open,
   * the page is visible and the last one opened at least 5 s ago. Nothing
   * else opens one.
   */
  readonly onSynced: () => void;
}

/**
 * Creates the events, with no stream open. A stream's opening and each of its
 * changed events ask for a sync, whose pull brings whatever changed, and each
 * photos-changed event asks for the photo list and for no sync, so an event's
 * data is never read (SYNC-7). Any error closes the stream for good: a
 * browser's EventSource gives up for good on any answer but a 200, such as the
 * 502 that Tailscale Serve gives while the container restarts, so the next sync
 * that goes through opens a new one instead.
 */
export function createSyncEvents({
  openStream,
  page,
  now,
  onPullNow,
  onPhotosChanged,
}: SyncEventsDependencies): SyncEvents {
  let held: EventStream | undefined;
  // When the last stream opened, whatever became of it, until the page hides.
  let lastOpenedAt: number | undefined;

  function open(): void {
    const stream = openStream();
    let hasOpened = false;
    held = stream;
    lastOpenedAt = now();
    // A change may have committed after the last pull and before the server
    // held this stream, which no event tells, so the opening asks too. It asks
    // for no photo list, because the device asked as the page opened.
    stream.addEventListener('open', () => {
      hasOpened = true;
      onPullNow();
    });
    stream.addEventListener(CHANGED_EVENT, () => {
      onPullNow();
    });
    stream.addEventListener(PHOTOS_CHANGED_EVENT, () => {
      onPhotosChanged();
    });
    stream.addEventListener('error', () => {
      stream.close();
      held = undefined;
      // The server may be gone: the sync finds out, shows the offline badge
      // if it is, and opens a new stream if it isn't. A stream that never
      // opened, such as one a server without the route refused, asks for
      // nothing, so it costs a request at each heartbeat and no more.
      if (hasOpened) onPullNow();
    });
  }

  function isWaiting(): boolean {
    return lastOpenedAt !== undefined && now() - lastOpenedAt < MIN_REOPEN_MS;
  }

  return {
    start: () => {
      // A hidden page doesn't sync, and on a phone the heartbeats would keep
      // the radio awake. The manager syncs at once when the page is visible
      // again, and that sync opens a stream at once.
      page.document.addEventListener('visibilitychange', () => {
        if (page.document.visibilityState === 'visible') return;
        held?.close();
        held = undefined;
        lastOpenedAt = undefined;
      });
    },
    onSynced: () => {
      if (held !== undefined) return;
      if (page.document.visibilityState !== 'visible') return;
      if (isWaiting()) return;
      open();
    },
  };
}
