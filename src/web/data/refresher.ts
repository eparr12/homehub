import type { SyncPage } from './sync-manager.ts';

/** What a refresher needs from the one that asks through it (TS-11). */
export interface RefresherDependencies {
  /**
   * Asks the server, keeps what it answers, and says how long to wait, in
   * milliseconds, before the next time. It never rejects.
   */
  readonly refresh: () => Promise<number>;
  /** window: the refresher asks as it becomes visible, and never while it's hidden. */
  readonly page: Pick<SyncPage, 'document'>;
}

/** What keeps the device's copy of something on the server up to date. */
export interface Refresher {
  /** Listens to the page and asks at once. */
  readonly start: () => void;
}

/**
 * Creates the timing that the theme's refresher and the photos' share: it asks
 * as it starts, as the page becomes visible and once refresh()'s wait is over,
 * one time after another. Nothing stops it for good.
 */
export function createRefresher({
  refresh,
  page,
}: RefresherDependencies): Refresher {
  let wait: ReturnType<typeof setTimeout> | undefined;
  let isAsking = false;

  // Every refresh starts here, so a hidden page and a refresh that's still out
  // hold the others back. A wait that ends on a hidden page isn't started
  // again, because the page asks as soon as it shows.
  function ask(): void {
    if (page.document.visibilityState !== 'visible' || isAsking) return;
    clearTimeout(wait);
    // Voided because nothing awaits it: run() never rejects, since refresh()
    // doesn't.
    void run();
  }

  async function run(): Promise<void> {
    isAsking = true;
    const waitMs = await refresh();
    isAsking = false;
    wait = setTimeout(ask, waitMs);
  }

  return {
    start: () => {
      page.document.addEventListener('visibilitychange', ask);
      ask();
    },
  };
}
