import { AxeBuilder } from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';
import { expect } from './fixtures.ts';

const PULL_PATH = '/api/grocery/sync/pull';
// The first sync's pull, and the one that the event stream's opening asks for.
const PULLS_AS_THE_PAGE_SETTLES = 2;
// axe's ID for its check of a text's contrast (WEB-6).
const CONTRAST_RULE = 'color-contrast';
// How far a focus ring reaches outside its control: 4 px wide, 2 px away.
const RING_PX = 6;
// Where tapTwice taps, below its target's top edge: near enough that the second
// tap lands on what's above once the page has moved down by a line.
const BELOW_THE_EDGE_PX = 8;
// How far tapTwice's pause jumps ahead, because it takes a time that's to come:
// more than the slowest machine needs to ask for it.
const PAUSE_AHEAD_MS = 10_000;

/** A place on the screen, in CSS pixels. */
export interface Place {
  readonly x: number;
  readonly y: number;
}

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
  readonly violations: Violation[];
  readonly unjudged: UnjudgedText[];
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
  await waitForPulls(page, PULLS_AS_THE_PAGE_SETTLES);
}

/**
 * Waits until that many of the page's pulls are answered, counted from its
 * load: the two above, then one for each change that the server tells it of, and
 * one with each sync that a change of its own asks for.
 */
export async function waitForPulls(page: Page, count: number): Promise<void> {
  await expect.poll(() => countPulls(page)).toBeGreaterThanOrEqual(count);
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

/**
 * Taps the wall's card with that title and waits until its dialog covers the
 * screen: until then it's scaled down from 0.96 (WEB-8), and so is everything
 * in it. Returns the open card.
 */
export async function openCard(page: Page, title: string): Promise<Locator> {
  const dialog = page.getByRole('dialog', { name: title });
  await page.getByRole('button', { name: title }).tap();
  await expect
    .poll(() => dialog.boundingBox())
    .toEqual({ x: 0, y: 0, ...page.viewportSize() });
  return dialog;
}

/**
 * Taps twice at one place, near the target's top edge, as a finger does by
 * accident: the second tap lands on whatever is there by then. It goes out once
 * the page shows what the first one brings, and apartMs after it to the
 * millisecond, by the page's timers and by the animation that keeps taps off a
 * view that has just shown. Both stand still in between, because taps in real
 * time come up to 140 ms late on a busy machine. Returns the place.
 */
export async function tapTwice(
  target: Locator,
  apartMs: number,
  brought: Locator,
): Promise<Place> {
  const page = target.page();
  const box = await target.boundingBox();
  if (box === null) throw new Error('The target is not drawn');
  const place = { x: box.x + box.width / 2, y: box.y + BELOW_THE_EDGE_PX };
  // touchscreen.tap() waits for nothing, so this waits until the target's view
  // has shown for half a second. The target's own tap() would wait too, but it
  // scrolls the page meanwhile.
  await expect
    .poll(() => readTargetAt(page, place))
    .toBe(await target.textContent());
  await page.evaluate((ms) => {
    const standStill = new CSSStyleSheet();
    standStill.replaceSync(
      `.animate-settle { animation-delay: -${String(ms)}ms; animation-play-state: paused; }`,
    );
    document.adoptedStyleSheets = [standStill];
  }, apartMs);
  const now = await page.evaluate(() => Date.now());
  await page.clock.pauseAt(now + PAUSE_AHEAD_MS);

  await page.touchscreen.tap(place.x, place.y);
  let passedMs = 0;
  await expect
    .poll(async () => {
      // A live query runs in timers of 0 ms, and on this clock one that's set
      // while another runs is due a millisecond later.
      await page.clock.runFor(1);
      passedMs += 1;
      return brought.count();
    })
    .toBe(1);
  await page.clock.runFor(apartMs - passedMs);
  await page.touchscreen.tap(place.x, place.y);

  await page.evaluate(() => {
    document.adoptedStyleSheets = [];
  });
  await page.clock.resume();
  return place;
}

/**
 * The text of the row or the button that a tap at that place would land on, or
 * none, as while its view has just shown.
 */
export function readTargetAt(page: Page, place: Place): Promise<string> {
  return page.evaluate(
    ({ x, y }) =>
      document.elementFromPoint(x, y)?.closest('label, button')?.textContent ??
      '',
    place,
  );
}

/**
 * Hides the buttons that cover the wall's cards, each named by its card's
 * title, and no other. They show nothing, but axe takes the texts under them
 * for hidden behind something, and judges none.
 */
export async function uncoverCards(page: Page): Promise<void> {
  await page
    .getByRole('main')
    .locator('button[aria-labelledby]')
    .evaluateAll((buttons: HTMLElement[]) => {
      for (const button of buttons) button.hidden = true;
    });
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
 * How far an open card's content reaches past its dialog's box: its
 * scrollHeight less its clientHeight. The dialog is a fixed box, and what
 * leaves a fixed box is no part of the page's overflow, which readOverflow
 * reads.
 */
export async function readSpill(dialog: Locator): Promise<number> {
  return dialog.evaluate(
    (element) => element.scrollHeight - element.clientHeight,
  );
}

/**
 * How many of an open card's buttons and checkboxes are too close to the edge
 * of the frame that scrolls them for the whole of their focus ring, which the
 * frame would cut off (WEB-11). It reads them as they are, so none of the
 * frames should have anything to scroll to.
 */
export async function countCutRings(dialog: Locator): Promise<number> {
  return dialog.locator('button, input').evaluateAll(
    (controls, ring) =>
      controls.filter((control) => {
        let frame = control.parentElement;
        while (frame !== null && getComputedStyle(frame).overflowY !== 'auto') {
          frame = frame.parentElement;
        }
        if (frame === null) return false;
        const edge = frame.getBoundingClientRect();
        const box = control.getBoundingClientRect();
        return (
          box.left - ring < edge.left ||
          box.top - ring < edge.top ||
          box.right + ring > edge.right ||
          box.bottom + ring > edge.bottom
        );
      }).length,
    RING_PX,
  );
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
