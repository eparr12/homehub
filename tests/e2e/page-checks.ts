import { AxeBuilder } from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';
import { expect } from './fixtures.ts';

const PULL_PATH = '/api/grocery/sync/pull';
// The first sync's pull, and the one that the event stream's opening asks for.
const PULLS_AS_THE_PAGE_SETTLES = 2;

/** How far a page overflows its viewport, in CSS pixels. */
export interface Overflow {
  readonly x: number;
  readonly y: number;
}

/** An axe violation, cut down to what a failure message needs. */
export interface Violation {
  readonly id: string;
  readonly help: string;
  readonly targets: readonly unknown[];
}

/**
 * Waits until both pulls that a page makes as it loads are answered. From then
 * on it pulls no more until its heartbeat, 30 s after its last sync, so a test
 * that changes what the server answers knows which request meets the change
 * first. "Synced just now." is too early a sign: the first pull brings it, and
 * the second goes out at least 250 ms later.
 */
export async function waitForBothPulls(page: Page): Promise<void> {
  await expect
    .poll(() => countPulls(page))
    .toBeGreaterThanOrEqual(PULLS_AS_THE_PAGE_SETTLES);
}

/**
 * How many of the page's pulls have been answered. The browser lists each
 * request once its answer is in, so a test needs no listener from before the
 * page loads.
 */
async function countPulls(page: Page): Promise<number> {
  return page.evaluate(
    (pullPath) =>
      performance
        .getEntriesByType('resource')
        .filter(({ name }) => new URL(name).pathname === pullPath).length,
    PULL_PATH,
  );
}

/** How far the page can scroll each way: 0 by 0 when it can't (WEB-10). */
export async function readOverflow(page: Page): Promise<Overflow> {
  return page.evaluate(() => {
    const { scrollWidth, scrollHeight, clientWidth, clientHeight } =
      document.documentElement;
    return { x: scrollWidth - clientWidth, y: scrollHeight - clientHeight };
  });
}

/**
 * The named targets smaller than minPx in either direction, each with its
 * size as drawn, transforms included (WEB-7). Empty when every one is big
 * enough.
 */
export async function findSmallTargets(
  targets: Readonly<Record<string, Locator>>,
  minPx: number,
): Promise<string[]> {
  const measured = await Promise.all(
    Object.entries(targets).map(async ([name, target]) => ({
      name,
      box: await target.boundingBox(),
    })),
  );
  return measured.flatMap(({ name, box }) => {
    if (box === null) return [`${name}: not drawn`];
    if (box.width >= minPx && box.height >= minPx) return [];
    return [`${name}: ${String(box.width)} by ${String(box.height)}`];
  });
}

/**
 * axe's violations on the page as it is now, under the server's real
 * Content Security Policy. Only violations: axe lists what it can't decide,
 * such as text under a button that covers it, as incomplete, and
 * themes.test.ts checks every color pair the UI draws (WEB-6).
 */
export async function findViolations(page: Page): Promise<Violation[]> {
  const { violations } = await new AxeBuilder({ page }).analyze();
  return violations.map(({ id, help, nodes }) => ({
    id,
    help,
    targets: nodes.map(({ target }) => target),
  }));
}
