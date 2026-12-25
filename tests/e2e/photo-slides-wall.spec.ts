import type { Locator, Page } from '@playwright/test';
import sharp from 'sharp';
import { expect, test } from './fixtures.ts';
import { findViolations, readOverflow } from './page-checks.ts';
import {
  findPictures,
  type MadeUpPhoto,
  openPhotos,
  openWithPhotos,
  type Placard,
  type Place,
} from './photos.ts';
import { findTheme } from './themes.ts';

// Every test but the one of a turn has the photos of one slide and no more, so
// that no turn changes what it reads.

// What's inside the Photos card's border at 1920 by 1080, which is 3 by 2.
const CARD: Place = { x: 25, y: 25, width: 1017, height: 678 };
// What the open card has beside the column that Close is in, 3 by 2 as well.
const OPEN_CARD: Place = { x: 0, y: 0, width: 1620, height: 1080 };

const LANDSCAPE: MadeUpPhoto = { width: 1620, height: 1080, color: '#5b7c99' };
const PORTRAIT: MadeUpPhoto = { width: 720, height: 1080, color: '#99785b' };
const PANORAMA: MadeUpPhoto = { width: 1920, height: 640, color: '#5b9978' };

const SHORT_PLACARD: Placard = {
  camera: 'Made-up Camera',
  focalLength: 50,
  aperture: 1.8,
  shutter: '1/250',
  iso: 100,
  keywords: ['Lake', 'Summer'],
};
// A name and keywords as long, and as many, as the server's metadata.ts keeps.
const LONGEST_PLACARD: Placard = {
  camera: 'Made-up Camera '.repeat(7).slice(0, 100),
  focalLength: 1200.5,
  aperture: 22.6,
  shutter: '1/16000',
  iso: 409600,
  keywords: Array.from({ length: 50 }, () =>
    'Sledding '.repeat(8).slice(0, 64),
  ),
};
// The camera's name, its settings and the keywords.
const PLACARD_LINES = 3;

// How wide the ring that shows focus is, and as wide again the band inside it.
const RING_PX = 4;

// Half a second before a turn of 30 s ends, and in the next one. The timers run
// on, so the wall looks at the clock again as the half second is over.
const THE_END_OF_A_TURN = '2026-12-24T17:00:29.500Z';
const THE_NEXT_TURN = '2026-12-24T17:00:30.000Z';
// Often enough to meet a fade of 1.5 s.
const OFTEN = { intervals: [50] };

const WHITE = 'rgb(255, 255, 255)';
// WCAG AA's minimum for body text (WEB-6).
const BODY_TEXT_CONTRAST = 4.5;
// WCAG's relative luminance: https://www.w3.org/TR/WCAG22/#dfn-relative-luminance
const LUMINANCE_WEIGHTS = [0.2126, 0.7152, 0.0722];

test('fills the card with a landscape from edge to edge', async ({ page }) => {
  await openWall(page, [LANDSCAPE]);

  expect(await findPictures(page)).toEqual([CARD]);
});

test('stands two portraits on the card at its full height, with as much room before and after them as between them', async ({
  page,
}) => {
  await openWall(page, [PORTRAIT, PORTRAIT]);

  expect(measure(await findPictures(page), CARD)).toEqual({
    sizes: ['452 by 678', '452 by 678'],
    // A third of 113 px for each, to the pixel.
    strips: [38, 37, 38],
  });
});

test('shows two portraits at 1080 px on the open card, with as much room around each, and clear of Close', async ({
  page,
}) => {
  const photos = [PORTRAIT, PORTRAIT];
  await openWall(page, photos);

  const dialog = await openPhotos(page);
  await waitForPictures(dialog, photos.length);

  expect(measure(await findPictures(page), OPEN_CARD)).toEqual({
    sizes: ['720 by 1080', '720 by 1080'],
    strips: [60, 60, 60],
  });
  const close = dialog.getByRole('button', { name: 'Close' });
  const { x = 0 } = (await close.boundingBox()) ?? {};
  expect(x).toBeGreaterThan(OPEN_CARD.width);
});

test('has the strips around a portrait in the color of the card, and on the open card in the color of the page', async ({
  page,
}) => {
  const card = await openWall(page, [PORTRAIT]);
  const onTheCard = await readSurfaces(card);

  const dialog = await openPhotos(page);
  await waitForPictures(dialog, 1);
  const onTheOpenCard = await readSurfaces(dialog);

  expect(onTheCard.slide).toBe(onTheCard.around);
  expect(onTheOpenCard.slide).toBe(onTheOpenCard.around);
});

test('stands a lone portrait in the middle of the card', async ({ page }) => {
  await openWall(page, [PORTRAIT]);

  expect(measure(await findPictures(page), CARD)).toEqual({
    sizes: ['452 by 678'],
    strips: [283, 282],
  });
});

// Its placard isn't at the picture's own edge, on purpose: the words keep their
// place from one landscape to the next.
test("shows a panorama whole, as wide as the card, with its placard along the card's lower edge", async ({
  page,
}) => {
  const card = await openWall(page, [{ ...PANORAMA, placard: SHORT_PLACARD }]);

  const pictures = measure(await findPictures(page), CARD);
  const placards = await readPlaces(card.locator('figcaption'));

  expect({ pictures, placards: placards.map(describeLowerEdge) }).toEqual({
    pictures: { sizes: ['1017 by 339'], strips: [0, 0] },
    placards: [describeLowerEdge(CARD)],
  });
});

test('lays the next slide over the last one while it fades in, and has it there alone once it is in', async ({
  page,
}) => {
  const photos = [LANDSCAPE, LANDSCAPE];
  await openWithPhotos(page, '/wall', photos, THE_END_OF_A_TURN);
  const card = page.getByRole('region', { name: 'Photos' });
  await waitForPictures(card, 1);

  await page.clock.setFixedTime(THE_NEXT_TURN);

  const images = card.locator('img');
  await expect.poll(() => readPlaces(images), OFTEN).toEqual([CARD, CARD]);
  await expect.poll(() => readPlaces(images)).toEqual([CARD]);
});

test("lays each photo's placard over its own lower edge, from side to side", async ({
  page,
}) => {
  const photo = { ...PORTRAIT, placard: SHORT_PLACARD };
  const card = await openWall(page, [photo, photo]);

  const images = await readPlaces(card.locator('img'));
  const placards = await readPlaces(card.locator('figcaption'));

  expect(placards.map(describeLowerEdge)).toEqual(
    images.map(describeLowerEdge),
  );
});

test('cuts each line of the longest placard, which takes no more room than a short one', async ({
  page,
}) => {
  const card = await openWall(page, [
    { ...PORTRAIT, placard: SHORT_PLACARD },
    { ...PORTRAIT, placard: LONGEST_PLACARD },
  ]);
  const placards = card.locator('figcaption');

  const [short, longest] = await readPlaces(placards);
  const endings = await placards
    .last()
    .locator('p')
    .evaluateAll((lines) =>
      lines.map((line) => getComputedStyle(line).textOverflow),
    );

  expect(longest?.height).toBe(short?.height);
  expect(endings).toEqual(
    Array.from({ length: PLACARD_LINES }, () => 'ellipsis'),
  );
});

// A photo can have the accent's very color, and then the band shows the ring.
test("shows the focus on a photo as a ring of the accent with a band of the card's color inside it", async ({
  page,
}) => {
  const card = await openWall(page, [LANDSCAPE]);

  await page.keyboard.press('Tab');

  const { accent } = findTheme('christmas');
  const { around } = await readSurfaces(card);
  expect(await readLeftEdge(page, CARD, 2 * RING_PX)).toEqual([
    ...Array.from({ length: RING_PX }, () => accent),
    ...Array.from({ length: RING_PX }, () => around),
  ]);
});

test('has no axe violation and nothing to scroll, on the card and on the open card', async ({
  page,
}) => {
  const photo = { ...PORTRAIT, placard: LONGEST_PLACARD };
  await openWall(page, [photo, photo]);
  const check = async () => ({
    violations: await findViolations(page),
    overflow: await readOverflow(page),
  });

  const onTheCard = await check();
  await openPhotos(page);
  const onTheOpenCard = await check();

  const clean = { violations: [], overflow: { x: 0, y: 0 } };
  expect({ onTheCard, onTheOpenCard }).toEqual({
    onTheCard: clean,
    onTheOpenCard: clean,
  });
});

for (const { place, open } of [
  { place: 'card', open: (_: Page, card: Locator) => Promise.resolve(card) },
  { place: 'open card', open: (page: Page) => openPhotos(page) },
]) {
  test(`has the longest placard in white on black, each line at 4.5:1 or more over a white photo, on the ${place}`, async ({
    page,
  }) => {
    const photo = { ...LANDSCAPE, color: 'white', placard: LONGEST_PLACARD };
    const card = await openWall(page, [photo]);
    const where = await open(page, card);
    await waitForPictures(where, 1);

    const lines = await readPlacard(page, where);

    expect(lines).toHaveLength(PLACARD_LINES);
    for (const { words, behind } of lines) {
      expect(words).toBe(WHITE);
      // Black over white is gray: another color would show in one channel.
      expect(new Set(behind).size).toBe(1);
      expect(contrastWithWhite(behind)).toBeGreaterThanOrEqual(
        BODY_TEXT_CONTRAST,
      );
    }
  });
}

test('shows a landscape on the card as its screenshot does', async ({
  page,
}) => {
  const card = await openWall(page, [{ ...LANDSCAPE, placard: SHORT_PLACARD }]);

  await expect(card).toHaveScreenshot(['photos', 'card.png']);
});

test('shows two portraits on the open card as its screenshot does', async ({
  page,
}) => {
  const photos = [
    { ...PORTRAIT, placard: SHORT_PLACARD },
    { ...PORTRAIT, placard: LONGEST_PLACARD },
  ];
  await openWall(page, photos);

  const dialog = await openPhotos(page);
  await waitForPictures(dialog, photos.length);

  await expect(page).toHaveScreenshot(['photos', 'open-card.png']);
});

/** Opens the wall with these photos, and returns the Photos card once it shows them all. */
async function openWall(
  page: Page,
  photos: readonly MadeUpPhoto[],
): Promise<Locator> {
  await openWithPhotos(page, '/wall', photos);
  const card = page.getByRole('region', { name: 'Photos' });
  await waitForPictures(card, photos.length);
  return card;
}

/** Waits until that many photos are there, with their pictures decoded, so that a screenshot has them. */
async function waitForPictures(where: Locator, count: number): Promise<void> {
  const images = where.locator('img');
  await expect(images).toHaveCount(count);
  await images.evaluateAll((all: HTMLImageElement[]) =>
    Promise.all(all.map((image) => image.decode())),
  );
}

/** Where each of these elements is. */
async function readPlaces(elements: Locator): Promise<Place[]> {
  return elements.evaluateAll((all) =>
    all.map((element) => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return { x, y, width, height };
    }),
  );
}

/** Where a place begins and ends, and how far down it goes. */
function describeLowerEdge({ x, y, width, height }: Place) {
  return { from: x, to: x + width, bottom: y + height };
}

/** The pictures' sizes, and how wide the strips are before, between and after them. */
function measure(pictures: readonly Place[], { x, width }: Place) {
  const starts = [...pictures.map((picture) => picture.x), x + width];
  const ends = [x, ...pictures.map((picture) => picture.x + picture.width)];
  return {
    sizes: pictures.map(
      (picture) => `${String(picture.width)} by ${String(picture.height)}`,
    ),
    strips: starts.map((start, n) => start - (ends[n] ?? 0)),
  };
}

/** The color of the slide in there, which its strips show, and of what the slide lies on. */
async function readSurfaces(where: Locator) {
  const colorOf = (surface: Locator) =>
    surface.evaluate((element) => getComputedStyle(element).backgroundColor);
  return {
    slide: await colorOf(where.locator(':has(> figure)')),
    around: await colorOf(where),
  };
}

/** The colors of the first pixels from a place's left edge, half-way down, as a computed style writes them. */
async function readLeftEdge(
  page: Page,
  { x, y, height }: Place,
  width: number,
): Promise<string[]> {
  const { data, info } = await sharp(await page.screenshot())
    .extract({ left: x, top: y + height / 2, width, height: 1 })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return Array.from({ length: width }, (_, n) => {
    const start = n * info.channels;
    return `rgb(${[...data.subarray(start, start + info.channels)].join(', ')})`;
  });
}

/**
 * Each line of the placard in there: the color of its words, and the lightest
 * that red, green and blue get behind them. axe can't tell, because a gradient
 * over an image is behind them, so it's read from a screenshot that the words
 * have been taken off.
 */
async function readPlacard(page: Page, where: Locator) {
  const lines = await where
    .locator('figcaption > p')
    .evaluateAll((all: HTMLElement[]) =>
      all.map((line) => {
        const { left, top, width, height } = line.getBoundingClientRect();
        line.style.visibility = 'hidden';
        const words = getComputedStyle(line).color;
        return { words, box: { left, top, width, height } };
      }),
    );
  const screenshot = await page.screenshot();
  return Promise.all(
    lines.map(async ({ words, box }) => {
      // In two steps, because stats() reads the image that sharp was given.
      const line = await sharp(screenshot).extract(box).toBuffer();
      const { channels } = await sharp(line).stats();
      const behind = LUMINANCE_WEIGHTS.map((_, n) => channels[n]?.max ?? 0);
      return { words, behind };
    }),
  );
}

/** White's contrast with a color of these channels, each from 0 to 255. */
function contrastWithWhite(channels: readonly number[]): number {
  const luminance = channels
    .map((channel) => channel / 255)
    .map((value) =>
      value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4,
    )
    .reduce((sum, value, n) => sum + value * (LUMINANCE_WEIGHTS[n] ?? 0), 0);
  return (1 + 0.05) / (luminance + 0.05);
}
