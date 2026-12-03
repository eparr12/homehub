import type { GroceryItem } from '../../../shared/grocery/item.ts';
import type { GroceryRepo } from './repo.ts';

/**
 * How many items a pull asks the repo for. A page holds whole versions, so
 * it holds at least this many when that many are waiting, and goes past it by
 * fewer items than its last version holds.
 */
export const PULL_PAGE_SIZE = 500;

/** A pull's answer. */
export interface PullPage {
  /**
   * The items changed after `since`, oldest change first and then by ID,
   * tombstones included (SYNC-6), each as the repo stored it.
   */
  readonly items: readonly GroceryItem[];
  /**
   * Where the next pull starts: the version of the page's last item, or
   * `since` when the page is empty.
   */
  readonly cursor: number;
  /** Whether any item changed after the cursor, so the client pulls again. */
  readonly hasMore: boolean;
}

/** What the grocery service needs from main.ts or a test (TS-11). */
export interface GroceryServiceDependencies {
  readonly repo: GroceryRepo;
}

/** The grocery sync's rules (ARCH-5). */
export interface GroceryService {
  /**
   * A page of the items changed after version `since`, with the next cursor
   * and whether more is waiting.
   */
  readonly pull: (since: number) => PullPage;
}

/** Creates the grocery service: the sync's rules, over the repo's SQL. */
export function createGroceryService({
  repo,
}: GroceryServiceDependencies): GroceryService {
  return {
    pull: (since) => {
      // No transaction: better-sqlite3 is synchronous and the server has one
      // connection, so no write can land between the page's query and
      // hasMore's.
      const page = repo.listItemsChangedSince(since, PULL_PAGE_SIZE);
      // A row's version, never sync_state's: a push takes a version even when
      // it changes no item, so the counter can sit above the newest row for
      // good.
      const cursor = page.at(-1)?.syncVersion ?? since;
      return {
        // As stored, unparsed: after a rollback, an older image's schema
        // would refuse the rows a newer one wrote (repo.ts).
        items: page.map(({ item }) => item),
        cursor,
        // Asked of the rows, not guessed from the page's length, which can
        // be past PULL_PAGE_SIZE: so it's false after a full page when
        // nothing else is waiting, and a client never needs an empty pull to
        // find out.
        hasMore: repo.hasItemsChangedSince(cursor),
      };
    },
  };
}
