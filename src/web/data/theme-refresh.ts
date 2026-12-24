import type { ApiClient } from './api-client.ts';
import type { Log } from './app-data.ts';
import type { GroceryDb } from './grocery-db.ts';
import type { Now } from './now.ts';
import {
  settle,
  SYNC_REQUEST_TIMEOUT_MS,
  type SyncAnswer,
} from './sync-api.ts';
import type { SyncPage } from './sync-manager.ts';
import { type ThemeAnswer, themeAnswerSchema } from './theme-answer.ts';

/**
 * The longest a visible page goes without asking, and the wait after an answer
 * that asking again soon wouldn't change: a 4xx, or one this version can't
 * read.
 */
export const THEME_REFRESH_MS = 3_600_000;

/**
 * The wait after a 5xx or no answer, and the shortest there is: a device whose
 * clock runs ahead of the server's finds nextChangeAt already past, and would
 * otherwise ask in a loop.
 */
export const THEME_RETRY_MS = 60_000;

const REFRESH_FAILED = 'theme refresh failed';

/** One request for the server's answer. */
export type ThemeRequest = () => Promise<SyncAnswer<ThemeAnswer>>;

/** What the refresher needs from main.tsx (TS-11). */
export interface ThemeRefresherDependencies {
  readonly request: ThemeRequest;
  /** Where the answer is kept, under meta's themeAnswer. */
  readonly db: GroceryDb;
  /** window: the refresher asks as it becomes visible, and never while it's hidden. */
  readonly page: Pick<SyncPage, 'document'>;
  readonly now: Now;
  /** Where a request or a write that threw is logged, once (OBS-3). */
  readonly logError: Log;
}

/** What keeps the device's copy of the server's answer up to date. */
export interface ThemeRefresher {
  /** Listens to the page and asks at once. */
  readonly start: () => void;
}

/**
 * Creates the request for GET /api/themes/current over the client from
 * main.tsx. It settles as the sync's requests do, so a request that fails is
 * an answer too, and has their timeout.
 */
export function createThemeRequest(client: ApiClient): ThemeRequest {
  return () =>
    settle(
      (init) => client.api.themes.current.$get(undefined, { init }),
      themeAnswerSchema,
      SYNC_REQUEST_TIMEOUT_MS,
    );
}

/**
 * Creates the refresher, which asks as it starts, as the page becomes visible,
 * at the answer's nextChangeAt and at least every THEME_REFRESH_MS, one
 * request at a time. It keeps each answer this version can read, for
 * useThemeKey and useThemeAnswer, and after anything else the last one stays,
 * however old it is (ADR-0010). Nothing stops it for good, and it tells nobody
 * of a refusal, because the sync already says why (use-sync-status.ts).
 */
export function createThemeRefresher({
  request,
  db,
  page,
  now,
  logError,
}: ThemeRefresherDependencies): ThemeRefresher {
  let wait: ReturnType<typeof setTimeout> | undefined;
  let isAsking = false;

  // Every request starts here, so a hidden page and a request that's still out
  // hold the others back. A wait that ends on a hidden page isn't started
  // again, because the page asks as soon as it shows.
  function ask(): void {
    if (page.document.visibilityState !== 'visible' || isAsking) return;
    clearTimeout(wait);
    // Voided because nothing awaits it: run() never rejects, since refresh()
    // catches what a request or a write throws.
    void run();
  }

  async function run(): Promise<void> {
    isAsking = true;
    const waitMs = await refresh();
    isAsking = false;
    wait = setTimeout(ask, waitMs);
  }

  /** Asks once, keeps an answer it can read, and says how long to wait before the next request. */
  async function refresh(): Promise<number> {
    try {
      const answer = await request();
      switch (answer.kind) {
        case 'ok':
          await db.meta.put({ key: 'themeAnswer', value: answer.body });
          return untilNextChange(answer.body, now());
        case 'failed':
        case 'no-answer':
          return THEME_RETRY_MS;
        case 'refused':
        case 'unreadable':
          return THEME_REFRESH_MS;
      }
    } catch (error) {
      logError(REFRESH_FAILED, error);
      return THEME_RETRY_MS;
    }
  }

  return {
    start: () => {
      page.document.addEventListener('visibilitychange', ask);
      ask();
    },
  };
}

/** The time from nowMs to the answer's next change, held between the two waits. */
function untilNextChange({ nextChangeAt }: ThemeAnswer, nowMs: number): number {
  const untilChange = Date.parse(nextChangeAt) - nowMs;
  return Math.min(Math.max(untilChange, THEME_RETRY_MS), THEME_REFRESH_MS);
}
