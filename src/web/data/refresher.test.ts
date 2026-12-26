import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRefresher } from './refresher.ts';
import type { SyncPage } from './sync-manager.ts';

// Every wait is a literal (sync.md, A wait is measured on the fake clock
// against a literal). The refresh says to wait 20 s, which no constant does.
const THE_WAIT_MS = 20_000;
const JUST_BEFORE_THE_WAIT_MS = 19_999;
const THE_LAST_MS = 1;
const SEVEN_SECONDS_MS = 7_000;
const AN_HOUR_MS = 3_600_000;

/** A stand-in for window: the document's visibility, and show() and hide(), as the browser does either. */
function createTestPage(visibility: DocumentVisibilityState) {
  const documentEvents = new EventTarget();
  const document = {
    visibilityState: visibility,
    addEventListener: (type: 'visibilitychange', listener: () => void) => {
      documentEvents.addEventListener(type, listener);
    },
  };
  const page: Pick<SyncPage, 'document'> = { document };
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

/** A refresher that has started, whose refreshes stay out until the test ends each. */
function startTestRefresher(visibility: DocumentVisibilityState = 'visible') {
  const { page, show, hide } = createTestPage(visibility);
  const startedAt = Date.now();
  const askedAt: number[] = [];
  let answer: (waitMs: number) => void = () => undefined;
  let hears: () => boolean = () => false;
  const refresher = createRefresher({
    refresh: (isAskedAgain) => {
      askedAt.push(Date.now() - startedAt);
      hears = isAskedAgain;
      return new Promise<number>((resolve) => {
        answer = resolve;
      });
    },
    page,
  });
  refresher.start();
  return {
    askNow: refresher.askNow,
    show,
    hide,
    /** When each refresh began, in milliseconds since the start. */
    askedAt,
    /** What the newest refresh hears now: whether it was asked again since it began. */
    isAskedAgain: () => hears(),
    /** Ends the refresh that's out, which says to wait 20 s, and lets what follows run. */
    endRefresh: async () => {
      answer(THE_WAIT_MS);
      await vi.advanceTimersByTimeAsync(0);
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('createRefresher, askNow', () => {
  it('asks at once, in the middle of a wait, and the next time a whole wait after that', async () => {
    const test = startTestRefresher();
    await test.endRefresh();
    await vi.advanceTimersByTimeAsync(SEVEN_SECONDS_MS);

    test.askNow();
    const askedAtOnce = [...test.askedAt];
    await test.endRefresh();
    await vi.advanceTimersByTimeAsync(JUST_BEFORE_THE_WAIT_MS);
    const askedBefore = [...test.askedAt];
    await vi.advanceTimersByTimeAsync(THE_LAST_MS);

    expect({ askedAtOnce, askedBefore, askedAt: test.askedAt }).toEqual({
      askedAtOnce: [0, 7_000],
      askedBefore: [0, 7_000],
      askedAt: [0, 7_000, 27_000],
    });
  });

  // The one that's out may have been answered before the change.
  it('asks once more after a refresh that is out, however often it is told, and then waits as ever', async () => {
    const test = startTestRefresher();
    await vi.advanceTimersByTimeAsync(SEVEN_SECONDS_MS);

    test.askNow();
    test.askNow();
    test.askNow();
    const askedWhileOut = [...test.askedAt];
    await test.endRefresh();
    const askedAfter = [...test.askedAt];
    await test.endRefresh();
    await vi.advanceTimersByTimeAsync(JUST_BEFORE_THE_WAIT_MS);
    const askedBefore = [...test.askedAt];
    await vi.advanceTimersByTimeAsync(THE_LAST_MS);

    expect({
      askedWhileOut,
      askedAfter,
      askedBefore,
      askedAt: test.askedAt,
    }).toEqual({
      askedWhileOut: [0],
      askedAfter: [0, 7_000],
      askedBefore: [0, 7_000],
      askedAt: [0, 7_000, 27_000],
    });
  });

  // So that it can leave out an answer from before the change.
  it('lets the refresh that is out hear that it was asked again, and not the one after it', async () => {
    const test = startTestRefresher();
    const before = test.isAskedAgain();

    test.askNow();
    const after = test.isAskedAgain();
    await test.endRefresh();

    expect({
      before,
      after,
      inTheNextOne: test.isAskedAgain(),
      askedAt: test.askedAt,
    }).toEqual({
      before: false,
      after: true,
      inTheNextOne: false,
      askedAt: [0, 0],
    });
  });

  it('asks for nothing on a hidden page, which asks once as it shows', async () => {
    const test = startTestRefresher('hidden');

    test.askNow();
    await vi.advanceTimersByTimeAsync(AN_HOUR_MS);
    const askedWhileHidden = [...test.askedAt];
    test.show();
    await test.endRefresh();

    expect({ askedWhileHidden, askedAt: test.askedAt }).toEqual({
      askedWhileHidden: [],
      askedAt: [3_600_000],
    });
  });

  it('asks for nothing more after a refresh when the page has been hidden meanwhile, and once as it shows', async () => {
    const test = startTestRefresher();
    test.askNow();
    test.hide();

    await test.endRefresh();
    await vi.advanceTimersByTimeAsync(AN_HOUR_MS);
    const askedWhileHidden = [...test.askedAt];
    test.show();
    await test.endRefresh();

    expect({ askedWhileHidden, askedAt: test.askedAt }).toEqual({
      askedWhileHidden: [0],
      askedAt: [0, 3_600_000],
    });
  });
});
