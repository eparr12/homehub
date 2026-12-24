import { AxeBuilder } from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';
import { expect } from './fixtures.ts';

const PULL_PATH = '/api/grocery/sync/pull';
// The first sync's pull, and the one that the event stream's opening asks for.
const PULLS_AS_THE_PAGE_SETTLES = 2;
// axe's ID for its check of a text's contrast (WEB-6).
const CONTRAST_RULE = 'color-contrast';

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

/** A text whose contrast axe can't judge: its element, and what's in the way. */
export interface UnjudgedText {
  readonly html: string;
  readonly why: string;
}

/** What axe says of a page: what's wrong, and what it couldn't tell. */
export interface Scan {
  readonly violations: readonly Violation[];
  readonly unjudged: readonly UnjudgedText[];
}

/** A page on which axe judged every text and found nothing wrong. */
export const CLEAN_SCAN: Scan = { violations: [], unjudged: [] };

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
export async function findViolations(
  page: Page,
): Promise<readonly Violation[]> {
  const { violations } = await scanPage(page);
  return violations;
}

/**
 * findViolations, and with them each text whose contrast axe calls incomplete,
 * such as one under a button that covers it. A page that axe couldn't read has
 * no violation either, so a test of a page's colors asks for both to be empty.
 */
export async function scanPage(page: Page): Promise<Scan> {
  const { violations, incomplete } = await new AxeBuilder({ page }).analyze();
  return {
    violations: violations.map(({ id, help, nodes }) => ({
      id,
      help,
      targets: nodes.map(({ target }) => target),
    })),
    unjudged: incomplete
      .filter(({ id }) => id === CONTRAST_RULE)
      .flatMap(({ nodes }) => nodes)
      .map(({ html, any }) => ({
        html,
        why: any.map(({ message }) => message).join(' '),
      })),
  };
}
