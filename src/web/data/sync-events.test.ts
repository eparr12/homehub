import { describe, expect, it, vi } from 'vitest';
import { createSyncEvents, EVENTS_PATH } from './sync-events.ts';
import type { SyncPage } from './sync-manager.ts';
import {
  createFakeEventStreams,
  createTestClock,
  type FakeEventStream,
} from './test-support.ts';

// The least time between two openings, and a millisecond short of it, as
// literals (sync.md, A wait is measured on the fake clock against a literal).
const JUST_BEFORE_THE_WAIT_MS = 4_999;
const THE_LAST_MS = 1;
const THE_WAIT_MS = 5_000;
// Far longer than the wait, so that the wait holds nothing back.
const A_MINUTE_MS = 60_000;
// Events the server never sends: a message without a name, and names a slip
// could take for changed and photos-changed.
const OTHER_EVENTS = ['message', 'change', 'photo-changed'];

/** A stand-in for window: the document's visibility, which the test changes, and its event. */
function createTestPage() {
  const documentEvents = new EventTarget();
  const document = {
    visibilityState: 'visible' as DocumentVisibilityState,
    addEventListener: (type: 'visibilitychange', listener: () => void) => {
      documentEvents.addEventListener(type, listener);
    },
  };
  const page: SyncPage = { document, addEventListener: () => undefined };
  const setVisibility = (state: DocumentVisibilityState) => {
    document.visibilityState = state;
    documentEvents.dispatchEvent(new Event('visibilitychange'));
  };
  return {
    page,
    show: () => {
      setVisibility('visible');
    },
    hide: () => {
      setVisibility('hidden');
    },
  };
}

/**
 * The events on a visible stand-in page, with fake streams, the test clock
 * and spies for onPullNow and onPhotosChanged, started unless the test says
 * otherwise.
 */
function createTestEvents({ isStarted = true } = {}) {
  const { page, show, hide } = createTestPage();
  const { openStream, streams } = createFakeEventStreams();
  const clock = createTestClock();
  const onPullNow = vi.fn<() => void>();
  const onPhotosChanged = vi.fn<() => void>();
  const events = createSyncEvents({
    openStream,
    page,
    now: clock.now,
    onPullNow,
    onPhotosChanged,
  });
  if (isStarted) events.start();
  return {
    events,
    clock,
    show,
    hide,
    /** How many streams have opened. */
    opened: () => streams.length,
    /** The stream that opened nth, counting from 1. */
    stream: (n: number): FakeEventStream => {
      const stream = streams[n - 1];
      if (stream === undefined) {
        throw new Error(`Stream ${String(n)} never opened`);
      }
      return stream;
    },
    /** How many syncs the events have asked for. */
    asked: () => onPullNow.mock.calls.length,
    /** How many times they have asked for the photo list. */
    photosAsked: () => onPhotosChanged.mock.calls.length,
  };
}

type TestEvents = ReturnType<typeof createTestEvents>;

/** Started events whose first stream onSynced() opened, at the test clock's start. */
function createOpenEvents(): TestEvents {
  const test = createTestEvents();
  test.events.onSynced();
  return test;
}

describe('createSyncEvents, opening a stream', () => {
  it('opens no stream before onSynced(), then one', () => {
    const test = createTestEvents();
    const openedBefore = test.opened();

    test.events.onSynced();

    expect([openedBefore, test.opened()]).toEqual([0, 1]);
  });

  it('keeps that one stream open, and opens no other, however many times onSynced() is called', () => {
    const test = createOpenEvents();

    test.clock.advance(A_MINUTE_MS);
    test.events.onSynced();
    test.clock.advance(A_MINUTE_MS);
    test.events.onSynced();

    expect({
      opened: test.opened(),
      isClosed: test.stream(1).isClosed(),
    }).toEqual({ opened: 1, isClosed: false });
  });

  it('names /api/events as the path of the stream', () => {
    expect(EVENTS_PATH).toBe('/api/events');
  });
});

describe('createSyncEvents, asking for a sync', () => {
  it("asks for a sync when the stream reports 'open'", () => {
    const test = createOpenEvents();

    test.stream(1).emit('open');

    expect(test.asked()).toBe(1);
  });

  it("asks for a sync on each 'changed' event, three for three", () => {
    const test = createOpenEvents();

    test.stream(1).emit('changed');
    test.stream(1).emit('changed');
    test.stream(1).emit('changed');

    expect(test.asked()).toBe(3);
  });

  it('asks for nothing on an event of another name', () => {
    const test = createOpenEvents();

    for (const type of OTHER_EVENTS) test.stream(1).emit(type);

    expect({ asked: test.asked(), photosAsked: test.photosAsked() }).toEqual({
      asked: 0,
      photosAsked: 0,
    });
  });

  it("asks for a sync again when the next stream reports 'open', after one that had opened broke", () => {
    const test = createOpenEvents();
    test.stream(1).emit('open');
    test.clock.advance(A_MINUTE_MS);
    test.stream(1).emit('error');
    test.events.onSynced();
    const askedBefore = test.asked();

    test.stream(2).emit('open');

    expect(test.asked() - askedBefore).toBe(1);
  });
});

describe('createSyncEvents, asking for the photo list', () => {
  it("asks for the list on each 'photos-changed' event, three for three, and for no sync", () => {
    const test = createOpenEvents();

    test.stream(1).emit('photos-changed');
    test.stream(1).emit('photos-changed');
    test.stream(1).emit('photos-changed');

    expect({ photosAsked: test.photosAsked(), asked: test.asked() }).toEqual({
      photosAsked: 3,
      asked: 0,
    });
  });

  // The page asked for its list as it opened, so the stream's opening doesn't.
  it("asks for no list when a stream reports 'open', on a 'changed' event or when it breaks", () => {
    const test = createOpenEvents();

    for (const type of ['open', 'changed', 'error']) test.stream(1).emit(type);

    expect({ photosAsked: test.photosAsked(), asked: test.asked() }).toEqual({
      photosAsked: 0,
      asked: 3,
    });
  });
});

describe('createSyncEvents, a stream that breaks', () => {
  it("closes a stream that had opened on 'error', and asks for a sync once", () => {
    const test = createOpenEvents();
    test.stream(1).emit('open');
    const askedBefore = test.asked();

    test.stream(1).emit('error');

    expect({
      isClosed: test.stream(1).isClosed(),
      asked: test.asked() - askedBefore,
    }).toEqual({ isClosed: true, asked: 1 });
  });

  it("closes a stream that never opened on 'error', and asks for nothing", () => {
    const test = createOpenEvents();

    test.stream(1).emit('error');

    expect({
      isClosed: test.stream(1).isClosed(),
      asked: test.asked(),
    }).toEqual({ isClosed: true, asked: 0 });
  });

  it.each([
    { which: 'had opened', hasOpened: true },
    { which: 'never opened', hasOpened: false },
  ])(
    'opens no new stream by itself when one that $which breaks, a minute after its opening',
    ({ hasOpened }) => {
      const test = createOpenEvents();
      if (hasOpened) test.stream(1).emit('open');
      test.clock.advance(A_MINUTE_MS);

      test.stream(1).emit('error');

      expect(test.opened()).toBe(1);
    },
  );

  it('asks for nothing when a new stream breaks before it opens, though the one before it had opened', () => {
    const test = createOpenEvents();
    test.stream(1).emit('open');
    test.clock.advance(A_MINUTE_MS);
    test.stream(1).emit('error');
    test.events.onSynced();
    const askedBefore = test.asked();

    test.stream(2).emit('error');

    expect(test.asked() - askedBefore).toBe(0);
  });
});

describe('createSyncEvents, the wait between two openings', () => {
  it('opens a new stream on onSynced() 5,000 ms after the broken one opened, and not at 4,999', () => {
    const test = createOpenEvents();
    test.stream(1).emit('error');

    test.clock.advance(JUST_BEFORE_THE_WAIT_MS);
    test.events.onSynced();
    const openedBefore = test.opened();
    test.clock.advance(THE_LAST_MS);
    test.events.onSynced();

    expect([openedBefore, test.opened()]).toEqual([1, 2]);
  });

  it("waits 5 s from the opening of a stream that reported 'open' before it broke, as from one that never did", () => {
    const test = createOpenEvents();
    test.stream(1).emit('open');
    test.stream(1).emit('error');

    test.clock.advance(JUST_BEFORE_THE_WAIT_MS);
    test.events.onSynced();
    const openedBefore = test.opened();
    test.clock.advance(THE_LAST_MS);
    test.events.onSynced();

    expect([openedBefore, test.opened()]).toEqual([1, 2]);
  });

  it('opens a new stream on onSynced() at once when the broken one had been open longer than the wait', () => {
    const test = createOpenEvents();
    test.stream(1).emit('open');
    test.clock.advance(A_MINUTE_MS);
    test.stream(1).emit('error');

    test.events.onSynced();

    expect(test.opened()).toBe(2);
  });

  it("waits 5 s from the first new stream's opening before it opens a second", () => {
    const test = createOpenEvents();
    test.stream(1).emit('open');
    test.clock.advance(A_MINUTE_MS);
    test.stream(1).emit('error');
    test.events.onSynced();
    // Broken before it opened, as by a 502 while the server restarts.
    test.stream(2).emit('error');

    test.clock.advance(JUST_BEFORE_THE_WAIT_MS);
    test.events.onSynced();
    const openedBefore = test.opened();
    test.clock.advance(THE_LAST_MS);
    test.events.onSynced();

    expect([openedBefore, test.opened()]).toEqual([2, 3]);
  });

  it("asks for a sync on the new stream's events, and for nothing on the broken one's", () => {
    const test = createOpenEvents();
    test.stream(1).emit('error');
    test.clock.advance(THE_WAIT_MS);
    test.events.onSynced();

    for (const type of ['open', 'changed', 'error']) test.stream(1).emit(type);
    const askedByTheBroken = test.asked();
    test.stream(2).emit('open');
    test.stream(2).emit('changed');

    expect({
      askedByTheBroken,
      askedByTheNew: test.asked() - askedByTheBroken,
    }).toEqual({ askedByTheBroken: 0, askedByTheNew: 2 });
  });
});

describe('createSyncEvents, a hidden page', () => {
  it('closes its stream when the page becomes hidden, and asks for nothing', () => {
    const test = createOpenEvents();
    test.stream(1).emit('open');
    const askedBefore = test.asked();

    test.hide();

    expect({
      isClosed: test.stream(1).isClosed(),
      asked: test.asked() - askedBefore,
    }).toEqual({ isClosed: true, asked: 0 });
  });

  it('opens nothing on onSynced() while the page is hidden', () => {
    const test = createTestEvents();
    test.hide();

    test.events.onSynced();

    expect(test.opened()).toBe(0);
  });

  it('opens nothing by itself when the page becomes visible again', () => {
    const test = createOpenEvents();
    test.hide();

    test.show();

    expect(test.opened()).toBe(1);
  });

  it('opens a stream on the next onSynced() once the page is visible again, however soon after the last opening', () => {
    const test = createOpenEvents();
    test.hide();
    test.show();

    test.events.onSynced();

    expect(test.opened()).toBe(2);
  });

  it('forgets when the last stream opened when the page hides after that stream broke', () => {
    const test = createOpenEvents();
    test.stream(1).emit('error');
    test.hide();
    test.show();

    test.events.onSynced();

    expect(test.opened()).toBe(2);
  });

  it('leaves an open stream alone when the page becomes visible', () => {
    const test = createOpenEvents();

    test.show();

    expect(test.stream(1).isClosed()).toBe(false);
  });

  it('hears no visibilitychange before start()', () => {
    const test = createTestEvents({ isStarted: false });
    test.events.onSynced();

    test.hide();

    expect(test.stream(1).isClosed()).toBe(false);
  });
});
