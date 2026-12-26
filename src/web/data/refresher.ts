import type { SyncPage } from './sync-manager.ts';

/** What a refresher needs from the one that asks through it (TS-11). */
export interface RefresherDependencies {
  /**
   * Asks the server, keeps what it answers, and says how long to wait, in
   * milliseconds, before the next time. It never rejects. isAskedAgain() says
   * whether an askNow() has come since it began. Then its answer may be older
   * than what there is to ask for, and the next refresh waits for it to end.
   */
  readonly refresh: (isAskedAgain: () => boolean) => Promise<number>;
  /** window: the refresher asks as it becomes visible, and never while it's hidden. */
  readonly page: Pick<SyncPage, 'document'>;
}

/** What keeps the device's copy of something on the server up to date. */
export interface Refresher {
  /** Listens to the page and asks at once. */
  readonly start: () => void;
  /**
   * Asks at once, or once more after the refresh that's out, which hears of it
   * through isAskedAgain(). A hidden page asks for nothing, because it asks as
   * it shows.
   */
  readonly askNow: () => void;
}

/**
 * Creates the timing that the theme's refresher and the photos' share: it asks
 * as it starts, as the page becomes visible, once refresh()'s wait is over and
 * when it's told to, one time after another. Nothing stops it for good.
 */
export function createRefresher({
  refresh,
  page,
}: RefresherDependencies): Refresher {
  let wait: ReturnType<typeof setTimeout> | undefined;
  let isAsking = false;
  // Set by an askNow() that came while a refresh was out.
  let isAskedAgain = false;

  // Every refresh starts here, so a hidden page and a refresh that's still out
  // hold the others back. A wait that ends on a hidden page isn't started
  // again, because the page asks as soon as it shows.
  function ask(): void {
    if (page.document.visibilityState !== 'visible' || isAsking) return;
    clearTimeout(wait);
    isAskedAgain = false;
    // Voided because nothing awaits it: run() never rejects, since refresh()
    // doesn't.
    void run();
  }

  async function run(): Promise<void> {
    isAsking = true;
    const waitMs = await refresh(() => isAskedAgain);
    isAsking = false;
    if (isAskedAgain) ask();
    else wait = setTimeout(ask, waitMs);
  }

  return {
    start: () => {
      page.document.addEventListener('visibilitychange', ask);
      ask();
    },
    askNow: () => {
      if (isAsking) isAskedAgain = true;
      else ask();
    },
  };
}
