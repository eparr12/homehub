import type { APIRequestContext, Locator, Page } from '@playwright/test';
import sharp from 'sharp';
import { z } from 'zod';
import type {
  PhotoInList,
  PhotosPage,
} from '../../src/server/features/photos/service.ts';
import { PHOTO_IMAGES_PATH } from '../../src/shared/photos.ts';
import { openWithAnswer } from './countdown.ts';
import { expect } from './fixtures.ts';
import { answerWith, CHRISTMAS_EVE, findTheme } from './themes.ts';

// What the photos' specs share: the server's own list, whose photos are
// made-up-photos.ts's, and for how the photos look a page with other made-up
// ones in place of the server's, the longest placard, the open Photos card, and
// where the pictures are on the screen.

const PHOTOS_PATH = '/api/photos';
// What the specs read of the server's list, keeping each photo whole.
const LIST_ANSWER = z.object({
  photos: z.array(z.looseObject({ id: z.string(), isFavorite: z.boolean() })),
});
// Along each edge of a picture, so that a cut shows, and wide enough that the
// card's round corners leave some of it in every column.
const LINE_PX = 16;
// In no theme and in no placard, so that a screenshot's pixels tell it.
const LINE_COLOR = { r: 255, g: 0, b: 255 };
const NO_PLACARD: Placard = {
  camera: null,
  focalLength: null,
  aperture: null,
  shutter: null,
  iso: null,
  keywords: [],
};

/** What a photo's placard is made of. */
export type Placard = Pick<
  PhotoInList,
  'camera' | 'focalLength' | 'aperture' | 'shutter' | 'iso' | 'keywords'
>;

/** A photo that's one color but for a line along each of its edges. */
export interface MadeUpPhoto {
  /** In pixels, as the server makes the wall's version: 1920 by 1080 at most. */
  readonly width: number;
  readonly height: number;
  readonly color: string;
  /** None when it doesn't say. */
  readonly placard?: Placard;
}

/** One with a name and keywords as long, and as many, as the server's metadata.ts keeps. */
export const LONGEST_PLACARD: Placard = {
  camera: 'Made-up Camera '.repeat(7).slice(0, 100),
  focalLength: 1200.5,
  aperture: 22.6,
  shutter: '1/16000',
  iso: 409600,
  keywords: Array.from({ length: 50 }, () =>
    'Sledding '.repeat(8).slice(0, 64),
  ),
};

/** Where something is on the screen, in CSS pixels. */
export interface Place {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** The photos as the test's server lists them, the newest last. */
export async function readServerPhotos(
  request: APIRequestContext,
): Promise<z.infer<typeof LIST_ANSWER>['photos']> {
  const response = await request.get(PHOTOS_PATH);
  const body: unknown = await response.json();
  return LIST_ANSWER.parse(body).photos;
}

/**
 * Has the page find these photos in place of the server's, the newest last.
 * Only for a device's first page: no service worker controls it, so its
 * requests for the images come by here. The page keeps its clock, on which an
 * axe scan in WebKit on Windows takes 1 s, against 3 s on openWithPhotos'.
 */
export async function answerWithPhotos(
  page: Page,
  photos: readonly MadeUpPhoto[],
): Promise<void> {
  const listed = photos.map(listPhoto);
  const answer: PhotosPage = { photos: listed, next: null };
  await page.route(
    (url) => url.pathname === PHOTOS_PATH,
    (route) => route.fulfill({ json: answer }),
  );
  const pictures = await Promise.all(photos.map(drawPicture));
  for (const [index, { id }] of listed.entries()) {
    const picture = { body: pictures[index], contentType: 'image/png' };
    // The thumbnail too, which every device downloads ahead of time.
    await page.route(
      (url) => url.pathname.startsWith(`${PHOTO_IMAGES_PATH}/${id}/`),
      (route) => route.fulfill(picture),
    );
  }
}

/**
 * Opens the path with these photos, as answerWithPhotos has them, in the
 * christmas theme on Christmas Eve, at noon unless the test says when, as
 * openWithAnswer does.
 */
export async function openWithPhotos(
  page: Page,
  path: string,
  photos: readonly MadeUpPhoto[],
  now = CHRISTMAS_EVE,
): Promise<void> {
  await answerWithPhotos(page, photos);
  await openWithAnswer(page, path, answerWith(findTheme('christmas')), now);
}

/**
 * Taps the Photos card and waits until its dialog covers the screen: until then
 * it's scaled down from 0.96 (WEB-8), and so is everything in it.
 */
export async function openPhotos(page: Page): Promise<Locator> {
  const dialog = page.getByRole('dialog', { name: 'Photos' });
  await page.getByRole('button', { name: 'Photos' }).tap();
  await expect
    .poll(() => dialog.boundingBox())
    .toEqual({ x: 0, y: 0, ...page.viewportSize() });
  return dialog;
}

/**
 * Where the page draws the pictures, from the left. Read from a screenshot, by
 * the line along their edges, because an img element can be larger than its
 * picture and says nothing of what's cut off. For photos without a placard, or
 * with one below the picture: it would hide the line that it lies over.
 */
export async function findPictures(page: Page): Promise<Place[]> {
  const { data, info } = await sharp(await page.screenshot())
    .raw()
    .toBuffer({ resolveWithObject: true });
  const isLine = (x: number, y: number) => {
    const pixel = (y * info.width + x) * info.channels;
    return (
      data[pixel] === LINE_COLOR.r &&
      data[pixel + 1] === LINE_COLOR.g &&
      data[pixel + 2] === LINE_COLOR.b
    );
  };
  const rows = Array.from({ length: info.height }, (_, y) => y);
  const pictures: Place[] = [];
  for (let x = 0; x < info.width; x += 1) {
    const top = rows.find((y) => isLine(x, y));
    const bottom = rows.findLast((y) => isLine(x, y));
    if (top === undefined || bottom === undefined) continue;
    const column = { x, y: top, width: 1, height: bottom - top + 1 };
    const last = pictures.at(-1);
    // The line along a picture's top is in every one of its columns, so columns
    // side by side are one picture's.
    if (last !== undefined && last.x + last.width === x) {
      pictures.splice(-1, 1, join(last, column));
    } else {
      pictures.push(column);
    }
  }
  return pictures;
}

/** The two places as one. */
function join(a: Place, b: Place): Place {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  };
}

/** The photo as the server lists it. */
function listPhoto(
  { width, height, placard = NO_PLACARD }: MadeUpPhoto,
  index: number,
): PhotoInList {
  return {
    id: `made-up-${String(index + 1)}`,
    orientation: width > height ? 'landscape' : 'portrait',
    isFavorite: false,
    themes: [],
    ...placard,
  };
}

function drawPicture({ width, height, color }: MadeUpPhoto): Promise<Buffer> {
  return sharp({
    create: {
      width: width - 2 * LINE_PX,
      height: height - 2 * LINE_PX,
      channels: 3,
      background: color,
    },
  })
    .extend({
      top: LINE_PX,
      bottom: LINE_PX,
      left: LINE_PX,
      right: LINE_PX,
      background: LINE_COLOR,
    })
    .png()
    .toBuffer();
}
