import type { Locator, Page } from '@playwright/test';
import { expect, type OpenDevice, test } from './fixtures.ts';
import {
  CLEAN_SCAN,
  findSmallTargets,
  readOverflow,
  scanPage,
  waitForBothPulls,
} from './page-checks.ts';
import {
  answerWithPhotos,
  findPictures,
  LONGEST_PLACARD,
  type MadeUpPhoto,
  readServerPhotos,
} from './photos.ts';
import { ANY_TEST_SERVER_ORIGIN } from './test-server.ts';
import { WALL_DEVICE } from './wall-device.ts';

const PHOTOS = 3;
// Rows for more than either phone's screen.
const PHOTOS_TO_SCROLL = 24;
// The phone's touch target (WEB-7).
const PHONE_TARGET_PX = 48;
const NOT_CHANGED =
  "That didn't go through, so nothing has changed. Try again once this phone reaches HomeHub.";
// The browser logs each request that fails, at its URL: a change to a photo,
// and with the network cut also an image that was still on its way.
const PHOTO_REQUEST_FAILS = new RegExp(
  `^console error at ${ANY_TEST_SERVER_ORIGIN}/(api|media)/photos\\S*: Failed to load resource: `,
);

const EVENTS_PATH = '/api/events';
// The wall's clock stands still half-way through a turn of 30 s, so no turn
// ends, and only a removal can take a photo off the wall.
const MIDDLE_OF_A_TURN = '2026-12-24T17:00:15.000Z';
// The server's made-up photos are portraits.
const PHOTOS_PER_SLIDE = 2;
// The next slide takes 1.5 s to fade in, and longer on a busy machine.
const WALL_LIMIT_MS = 10_000;

// Where a tap finds a thumbnail whose upper half is off the screen, without
// Playwright scrolling to it first. Each is 104 px high on the smaller phone.
const IN_THE_LOWER_HALF = { x: 50, y: 90 };

// Between the note and the navigation, as at the end of every phone view.
const GAP_PX = 8;

// The narrowest phone (WEB-10), upright and on its side.
const SCREENS = [
  { width: 360, height: 640 },
  { width: 640, height: 360 },
];
const PORTRAIT: MadeUpPhoto = {
  width: 720,
  height: 1080,
  color: '#99785b',
  placard: LONGEST_PLACARD,
};
const LEAST_PICTURE_HEIGHT_PX = 360;
// Three to a row, each a square that its picture fills.
const A_ROW_OF_SQUARES = {
  rows: 1,
  shapes: [1, 1, 1],
  fits: ['cover', 'cover', 'cover'],
};
// In WebKit, Playwright adds a style element of its own to the page for each
// screenshot, which our security policy blocks.
const WEBKIT_SCREENSHOT_PROBLEMS = [
  /^policy violation: style-src-elem blocked inline$/,
  /^console error at \S+: Refused to apply a stylesheet because /,
];

// What checkView answers for a view that's as it should be (WEB-7, WEB-10, WEB-11).
const FITS = { sideways: 0, smallTargets: [], scan: CLEAN_SCAN };

test.use({ photos: PHOTOS });

test("gives a photo a heart that the server's list then has, and the grid too", async ({
  page,
  request,
}) => {
  await openGallery(page, PHOTOS);
  const photo = await openPhoto(page, 'Photo 2 of 3');

  await button(photo, 'Favorite').tap();

  await expectPressed(button(photo, 'Favorite'), true);
  const listed = await readServerPhotos(request);
  expect(listed.map(({ isFavorite }) => isFavorite)).toEqual([
    false,
    true,
    false,
  ]);
  await button(photo, 'Close').tap();
  await expect(thumbnail(page, 'Photo 2 of 3, a favorite')).toBeFocused();
});

test("takes a photo off the wall beside it within seconds of its Remove, in the middle of the photo's turn, and puts it back", async ({
  page,
  request,
  openDevice,
}) => {
  const listed = await readServerPhotos(request);
  const wall = await openWall(openDevice);
  const [removed] = await readSlide(wall);
  const others = listed.map(({ id }) => id).filter((id) => id !== removed);
  const place = PHOTOS - listed.findIndex(({ id }) => id === removed);
  const name = `Photo ${String(place)} of 3`;
  await openGallery(page, PHOTOS);
  const photo = await openPhoto(page, name);

  await button(photo, 'Remove').tap();

  await expect
    .poll(() => readSlide(wall), { timeout: WALL_LIMIT_MS })
    .toEqual(others);
  await expect(thumbnails(page)).toHaveCount(PHOTOS - 1);
  await expect(button(page, 'Put back')).toBeFocused();
  await button(page, 'Put back').tap();
  await expect(thumbnail(page, name)).toBeFocused();
  await expect(button(page, 'Put back')).toBeHidden();
  expect(await readServerPhotos(request)).toEqual(listed);
});

test("says with no signal that a heart and a Remove didn't go through, changes nothing, and lets the next change through once the signal is back", async ({
  page,
  context,
  request,
  expectProblem,
}) => {
  expectProblem(PHOTO_REQUEST_FAILS);
  const listed = await readServerPhotos(request);
  await openGallery(page, PHOTOS);
  await waitForBothPulls(page);
  const photo = await openPhoto(page, 'Photo 2 of 3');
  const failedChanges = countFailedChanges(page);
  await context.setOffline(true);

  await button(photo, 'Favorite').tap();
  await expect(photo.getByRole('alert')).toHaveText(NOT_CHANGED);
  await button(photo, 'Remove').tap();
  await expect.poll(failedChanges).toBe(2);

  await expect(photo.getByRole('alert')).toHaveText(NOT_CHANGED);
  await expectPressed(button(photo, 'Favorite'), false);
  await context.setOffline(false);
  expect(await readServerPhotos(request)).toEqual(listed);
  await button(photo, 'Favorite').tap();
  await expectPressed(button(photo, 'Favorite'), true);
  await expect(photo.getByRole('alert')).toBeEmpty();
});

test.describe('on a grid longer than the screen', () => {
  test.use({ photos: PHOTOS_TO_SCROLL });

  test('goes back from a photo to the grid where it was, with the focus on the thumbnail', async ({
    page,
  }) => {
    await openGallery(page, PHOTOS_TO_SCROLL);
    await scrollHalfOff(thumbnail(page, 'Photo 5 of 24'));
    const before = await readScroll(page);
    await openPhoto(page, 'Photo 5 of 24', IN_THE_LOWER_HALF);
    // As a finger on the open photo does to the page behind it.
    await scrollTo(page, 1);
    const meanwhile = await readScroll(page);

    await page.goBack();

    await expect(thumbnail(page, 'Photo 5 of 24')).toBeFocused();
    await expect.poll(() => readScroll(page)).toBe(before);
    expect(meanwhile).toBeGreaterThan(before);
  });

  test("has a removed photo's note right above the navigation, however far the grid is scrolled", async ({
    page,
  }) => {
    await openGallery(page, PHOTOS_TO_SCROLL);
    const photo = await openPhoto(page, 'Photo 1 of 24');
    await button(photo, 'Remove').tap();
    await expect(thumbnails(page)).toHaveCount(PHOTOS_TO_SCROLL - 1);

    const gaps: number[] = [];
    for (const part of [0, 0.5, 1]) {
      await scrollTo(page, part);
      gaps.push(await readGapBelowTheNote(page));
    }

    expect(gaps).toEqual([GAP_PX, GAP_PX, GAP_PX]);
    expect(await checkView(page, button(page, 'Put back'))).toEqual(FITS);
  });

  test('leaves the grid where it is as it puts a photo back further up, which takes the focus', async ({
    page,
  }) => {
    await openGallery(page, PHOTOS_TO_SCROLL);
    const photo = await openPhoto(page, 'Photo 1 of 24');
    await button(photo, 'Remove').tap();
    await expect(thumbnails(page)).toHaveCount(PHOTOS_TO_SCROLL - 1);
    await scrollTo(page, 0.5);
    const before = await readScroll(page);

    await button(page, 'Put back').tap();

    await expect(thumbnail(page, 'Photo 1 of 24')).toBeFocused();
    expect(await readScroll(page)).toBe(before);
  });
});

for (const viewport of SCREENS) {
  test.describe(`on a screen of ${String(viewport.width)} by ${String(viewport.height)} px`, () => {
    // One of the screenshot's pixels, which findPictures counts, for each of
    // the page's.
    test.use({ viewport, deviceScaleFactor: 1 });

    test('fits the grid, and over it a whole photo with the longest placard and its buttons, also once a change has failed', async ({
      page,
      browserName,
      expectProblem,
    }) => {
      expectProblem(PHOTO_REQUEST_FAILS);
      if (browserName === 'webkit') {
        for (const problem of WEBKIT_SCREENSHOT_PROBLEMS)
          expectProblem(problem);
      }
      await answerWithPhotos(page, [PORTRAIT, PORTRAIT, PORTRAIT]);
      await openGallery(page, PHOTOS);
      expect(await checkView(page, page.getByRole('link'))).toEqual(FITS);
      expect(await readGrid(page)).toEqual(A_ROW_OF_SQUARES);
      const photo = await openPhoto(page, 'Photo 2 of 3');

      await expectWholePhoto(page, photo);
      // The server has no such photo, so it refuses the change.
      await button(photo, 'Favorite').tap();
      await expect(photo.getByRole('alert')).toHaveText(NOT_CHANGED);
      await expectWholePhoto(page, photo);
    });
  });
}

/** Opens the gallery, and waits until it has that many thumbnails. */
async function openGallery(page: Page, photos: number): Promise<void> {
  await page.goto('/photos');
  await expect(thumbnails(page)).toHaveCount(photos);
}

/** The grid's thumbnails, the newest photo's first. */
function thumbnails(page: Page): Locator {
  return page.getByRole('main').getByRole('link');
}

function thumbnail(page: Page, name: string): Locator {
  return page.getByRole('link', { name, exact: true });
}

/**
 * Taps the thumbnail with that name, in its middle unless the test says where,
 * and returns the photo once it's open over the whole screen.
 */
async function openPhoto(
  page: Page,
  name: string,
  position?: { readonly x: number; readonly y: number },
): Promise<Locator> {
  await thumbnail(page, name).tap(position && { position });
  const photo = page.getByRole('dialog', { name, exact: true });
  await expect
    .poll(() => photo.boundingBox())
    .toEqual({ x: 0, y: 0, ...page.viewportSize() });
  return photo;
}

function button(where: Page | Locator, name: string): Locator {
  return where.getByRole('button', { name });
}

async function expectPressed(favorite: Locator, isPressed: boolean) {
  await expect(favorite).toHaveAttribute('aria-pressed', String(isPressed));
}

/** Counts the changes to a photo that get no answer from now on. The function it returns reads the count. */
function countFailedChanges(page: Page): () => number {
  let failures = 0;
  page.on('requestfailed', (request) => {
    if (request.method() === 'PATCH') failures += 1;
  });
  return () => failures;
}

/** Opens the wall as a second device, and returns its page once a slide shows and its event stream is open. */
async function openWall(openDevice: OpenDevice): Promise<Page> {
  const wall = await openDevice('wall', WALL_DEVICE);
  await wall.clock.setFixedTime(MIDDLE_OF_A_TURN);
  const streamOpens = wall.waitForResponse(
    (response) => new URL(response.url()).pathname === EVENTS_PATH,
  );
  await wall.goto('/wall');
  await streamOpens;
  await expect.poll(() => readSlide(wall)).toHaveLength(PHOTOS_PER_SLIDE);
  return wall;
}

/** The IDs of the photos on the wall, from the left: a slide's, and the next one's too while that fades in. */
async function readSlide(wall: Page): Promise<(string | undefined)[]> {
  return wall
    .getByRole('region', { name: 'Photos' })
    .locator('img')
    .evaluateAll((images: HTMLImageElement[]) =>
      images.map(({ src }) => src.split('/').at(-2)),
    );
}

/** Scrolls to that part of the way down the page, from 0 to 1. By script, because WebKit's phones have no mouse wheel. */
async function scrollTo(page: Page, part: number): Promise<void> {
  await page.evaluate((to) => {
    const { scrollHeight, clientHeight } = document.documentElement;
    window.scrollTo(0, to * (scrollHeight - clientHeight));
  }, part);
}

/** Scrolls until the upper half of the thumbnail is off the screen, where a focus that scrolls to it would show. */
async function scrollHalfOff(photo: Locator): Promise<void> {
  await photo.evaluate((link) => {
    const { top, height } = link.getBoundingClientRect();
    window.scrollBy(0, top + height / 2);
  });
}

async function readScroll(page: Page): Promise<number> {
  return page.evaluate(() => window.scrollY);
}

/** How far above the navigation the note of a removed photo ends: below 0 when it runs under it. */
async function readGapBelowTheNote(page: Page): Promise<number> {
  // The note's own child, which is there, empty, until a Put back fails.
  const note = await page.getByRole('alert').locator('..').boundingBox();
  const navigation = await page.getByRole('navigation').boundingBox();
  if (note === null || navigation === null) {
    throw new Error("The note or the navigation isn't there");
  }
  return Math.round(navigation.y - (note.y + note.height));
}

/** In how many rows the thumbnails lie, how wide each is for its height, and how its picture fills it. */
async function readGrid(page: Page) {
  return thumbnails(page).evaluateAll((links) => {
    const boxes = links.map((link) => link.getBoundingClientRect());
    return {
      rows: new Set(boxes.map(({ y }) => y)).size,
      shapes: boxes.map(({ width, height }) =>
        Number((width / height).toFixed(2)),
      ),
      fits: links.flatMap((link) =>
        [...link.querySelectorAll('img')].map(
          (image) => getComputedStyle(image).objectFit,
        ),
      ),
    };
  });
}

/** How far the page scrolls sideways, which of these controls are too small, and what axe says of it all. */
async function checkView(page: Page, controls: Locator) {
  const targets = (await controls.all()).map(
    (control, n) => [`number ${String(n + 1)}`, control] as const,
  );
  return {
    sideways: (await readOverflow(page)).x,
    smallTargets: await findSmallTargets(
      Object.fromEntries(targets),
      PHONE_TARGET_PX,
    ),
    scan: await scanPage(page),
  };
}

/**
 * Checks that an open photo is all there: its picture, uncut and high enough,
 * which its img's box wouldn't tell, and its buttons. Close is the last of them.
 */
async function expectWholePhoto(page: Page, photo: Locator): Promise<void> {
  // The wall version, which lies over the thumbnail once it has come.
  await expect(photo.locator('img').last()).toBeVisible();
  const pictures = await findPictures(page);
  expect(pictures).toHaveLength(1);
  const [{ width, height } = { width: 0, height: 0 }] = pictures;
  expect(height).toBeGreaterThanOrEqual(LEAST_PICTURE_HEIGHT_PX);
  const wholeWidth = (height * PORTRAIT.width) / PORTRAIT.height;
  // To a pixel, because an edge between two pixels shows in neither.
  expect(Math.abs(width - wholeWidth)).toBeLessThanOrEqual(1);
  await expect(button(photo, 'Close')).toBeInViewport({ ratio: 1 });
  expect(await checkView(page, photo.getByRole('button'))).toEqual(FITS);
}
