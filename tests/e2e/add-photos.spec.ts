import { rm, writeFile } from 'node:fs/promises';
import type { Locator, Page } from '@playwright/test';
import sharp from 'sharp';
import { expect, test } from './fixtures.ts';
import {
  CLEAN_SCAN,
  findSmallTargets,
  readOverflow,
  scanPage,
  waitForBothPulls,
} from './page-checks.ts';
import type { TestServer } from './run-server.ts';
import { ANY_TEST_SERVER_ORIGIN } from './test-server.ts';

const UPLOAD_PATH = '/api/photos/upload';
// The line that the server logs for a photo that it took, with the photo's size.
const TAKEN = new RegExp(
  `"bytes":(\\d+),"method":"POST","path":"${UPLOAD_PATH}","status":200,`,
  'g',
);
// The browser logs each request that fails, at its URL.
const UPLOAD_FAILS = new RegExp(
  `^console error at ${ANY_TEST_SERVER_ORIGIN}${UPLOAD_PATH}: Failed to load resource: `,
);
// WebKit also logs a file that it can't read, at an address of its own making.
const WEBKIT_CANNOT_READ = new RegExp(
  `^console error at blob:${ANY_TEST_SERVER_ORIGIN}/\\S+: Failed to load resource`,
);
const DROP_HINT = 'Or drop JPGs anywhere on this page.';
const ONE_UPLOADED = '1 photo uploaded. It shows here within about a minute.';
const TWO_UPLOADED = '2 photos uploaded. They show here within about a minute.';
const STOPPED =
  "The upload has stopped, because it didn't go through. Try again once this device reaches HomeHub.";
const UNREADABLE = "Can't be read. If it's a folder, drop the photos in it.";
// As wide as the list gets, so that how a file stands is near its name.
const LIST_WIDTH_PX = 576;
// The smallest phone (WEB-10), and its touch target (WEB-7).
const SMALLEST_PHONE = { width: 360, height: 640 };
const PHONE_TARGET_PX = 48;
// Far wider than that phone, and no line can break in it.
const LONG_NAME = 'Lake_at_dawn_the_second_save_of_that_morning_'.repeat(2);
// At each point of the page that readHits tries, a pointer meets what's under
// the frame, and the frame is the topmost thing there.
const OVER_ALL_AND_IN_NO_WAY = { asItIs: 0, oncePointersMeetIt: 3 };

/** A file that someone adds, as Playwright takes one. */
interface AddedFile {
  readonly name: string;
  readonly mimeType: string;
  readonly buffer: Buffer;
}

test('uploads the JPGs among the files that someone picks with Add photos, and says how each file went', async ({
  page,
  server,
}) => {
  const lake = await makeJpg('Lake at dawn.jpg');
  const sledding = await makeJpg('Sledding.jpg');
  await page.goto('/photos');
  // A finger has nothing to drop.
  await expect(page.getByText(DROP_HINT)).toBeHidden();

  const chooser = await openChooser(page);
  await chooser.setFiles([lake, await makePng('Map.png'), sledding]);

  await expect(page.getByText(TWO_UPLOADED)).toBeVisible();
  expect(await readUploads(page)).toEqual([
    ['Lake at dawn.jpg', 'Uploaded'],
    ['Map.png', 'Not a JPG'],
    ['Sledding.jpg', 'Uploaded'],
  ]);
  const list = await uploadList(page).boundingBox();
  expect(list?.width).toBeLessThanOrEqual(LIST_WIDTH_PX);
  await expectTaken(server, [lake, sledding]);
});

test.describe('with a mouse', () => {
  test.use({ hasTouch: false, isMobile: false });

  test('takes a JPG that someone drops on the navigation, far from the button, with a frame around the whole page until then', async ({
    page,
    server,
  }) => {
    const lake = await makeJpg('Lake at dawn.jpg');
    await page.goto('/photos');
    await expect(page.getByText(DROP_HINT)).toBeVisible();

    const drop = await dragOver(page.getByRole('navigation'), [lake]);
    const hits = await readHits(dropFrame(page));
    await drop();

    await expect(page.getByText(ONE_UPLOADED)).toBeVisible();
    await expect(dropFrame(page)).toBeHidden();
    expect(hits).toEqual(OVER_ALL_AND_IN_NO_WAY);
    await expectTaken(server, [lake]);
  });
});

test.describe('while a photo is open', () => {
  test.use({ photos: 1 });

  test('takes a JPG that someone drops on it, with the frame over it until then', async ({
    page,
    server,
  }) => {
    const lake = await makeJpg('Lake at dawn.jpg');
    await page.goto('/photos');
    await page.getByRole('link', { name: 'Photo 1 of 1' }).tap();
    const photo = page.getByRole('dialog', { name: 'Photo 1 of 1' });

    const drop = await dragOver(photo, [lake]);
    const hits = await readHits(dropFrame(page));
    await drop();
    await photo.getByRole('button', { name: 'Close' }).tap();

    await expect(page.getByText(ONE_UPLOADED)).toBeVisible();
    expect(hits).toEqual(OVER_ALL_AND_IN_NO_WAY);
    await expectTaken(server, [lake]);
  });
});

test('says with no signal that the upload has stopped, says so still after a look at another view, and uploads each photo on Try again once the signal is back', async ({
  page,
  context,
  server,
  expectProblem,
}) => {
  expectProblem(UPLOAD_FAILS);
  const lake = await makeJpg('Lake at dawn.jpg');
  const sledding = await makeJpg('Sledding.jpg');
  const bothWait = [
    ['Lake at dawn.jpg', 'Waiting'],
    ['Sledding.jpg', 'Waiting'],
  ];
  await page.goto('/photos');
  await waitForBothPulls(page);
  const chooser = await openChooser(page);
  await context.setOffline(true);

  await chooser.setFiles([lake, sledding]);
  await expect(page.getByRole('alert')).toHaveText(STOPPED);
  const offline = await readUploads(page);
  // Before the other view, because Chromium asks for the page's icon again as
  // the address changes.
  await context.setOffline(false);
  await openView(page, 'Groceries');
  await openView(page, 'Photos');
  await expect(page.getByRole('alert')).toHaveText(STOPPED);
  const backOnline = await readUploads(page);
  await page.getByRole('button', { name: 'Try again' }).tap();

  await expect(page.getByText(TWO_UPLOADED)).toBeVisible();
  await expect(page.getByRole('alert')).toBeHidden();
  expect({ offline, backOnline }).toEqual({
    offline: bothWait,
    backOnline: bothWait,
  });
  await expectTaken(server, [lake, sledding]);
});

test.describe('on the smallest phone', () => {
  test.use({ viewport: SMALLEST_PHONE });

  test('fits long names beside how each file stands, and a stop with its Try again', async ({
    page,
    browserName,
    expectProblem,
  }, testInfo) => {
    expectProblem(UPLOAD_FAILS);
    if (browserName === 'webkit') expectProblem(WEBKIT_CANNOT_READ);
    const names = ['1', '2', '3'].map((n) => `${LONG_NAME}${n}.jpg`);
    // Files on the disk, so that the second can go before its turn comes, when
    // the device reads it. That has the longest text of them all.
    const paths = names.map((name) => testInfo.outputPath(name));
    // One after the other, because the oldest is sent first.
    for (const path of paths) {
      const { buffer } = await makeJpg(path);
      await writeFile(path, buffer);
    }
    const [, goes = ''] = paths;
    const answers = [{ json: { status: 'received' } }, { status: 503 }];
    await page.route(
      (url) => url.pathname === UPLOAD_PATH,
      async (route) => {
        await rm(goes, { force: true });
        await route.fulfill(answers.shift());
      },
    );
    await page.goto('/photos');

    const chooser = await openChooser(page);
    await chooser.setFiles(paths);

    await expect(page.getByRole('alert')).toHaveText(STOPPED);
    expect(await readUploads(page)).toEqual([
      [names[0], 'Uploaded'],
      [names[1], UNREADABLE],
      [names[2], 'Waiting'],
    ]);
    expect((await readOverflow(page)).x).toBe(0);
    expect(
      await findSmallTargets(
        {
          'Add photos': page.getByRole('button', { name: 'Add photos' }),
          'Try again': page.getByRole('button', { name: 'Try again' }),
        },
        PHONE_TARGET_PX,
      ),
    ).toEqual([]);
    expect(await scanPage(page)).toEqual(CLEAN_SCAN);
  });
});

/**
 * A small JPG with that name, made here so that no picture goes into the repo
 * (GIT-7). The name is in its EXIF too, so that a longer one makes a larger file,
 * by which expectTaken knows it.
 */
async function makeJpg(name: string): Promise<AddedFile> {
  const buffer = await makePicture()
    .withExif({ IFD0: { ImageDescription: name } })
    .jpeg()
    .toBuffer();
  return { name, mimeType: 'image/jpeg', buffer };
}

async function makePng(name: string): Promise<AddedFile> {
  const buffer = await makePicture().png().toBuffer();
  return { name, mimeType: 'image/png', buffer };
}

function makePicture() {
  return sharp({
    create: { width: 60, height: 40, channels: 3, background: '#7a8b99' },
  });
}

/** Taps Add photos, and returns the device's chooser that it opens. */
async function openChooser(page: Page) {
  const opening = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Add photos' }).tap();
  return opening;
}

/** Opens a view by its link in the navigation. */
async function openView(page: Page, name: string): Promise<void> {
  const link = page.getByRole('navigation').getByRole('link', { name });
  await link.tap();
  await expect(link).toHaveAttribute('aria-current', 'page');
}

/** Drags the files over the element, as from another window, and returns what drops them there. */
async function dragOver(
  target: Locator,
  files: readonly AddedFile[],
): Promise<() => Promise<void>> {
  const dataTransfer = await target.page().evaluateHandle(
    (brought) => {
      const transfer = new DataTransfer();
      for (const { name, mimeType, bytes } of brought) {
        const file = new File([Uint8Array.from(bytes)], name, {
          type: mimeType,
        });
        transfer.items.add(file);
      }
      return transfer;
    },
    files.map(({ name, mimeType, buffer }) => ({
      name,
      mimeType,
      bytes: [...buffer],
    })),
  );
  await target.dispatchEvent('dragover', { dataTransfer });
  return () => target.dispatchEvent('drop', { dataTransfer });
}

/** The frame that shows while files are over the page. */
function dropFrame(page: Page): Locator {
  return page.getByText('Drop the photos to add them.').locator('..');
}

/**
 * At how many of three points, in the middle of the page and in two of its
 * corners, a pointer meets the element: as it is, and once it takes pointers,
 * and so does everything that's inert. A page names what's on top at a point
 * only among what takes them.
 */
async function readHits(element: Locator) {
  return element.evaluate((frame) => {
    const { innerWidth, innerHeight } = window;
    const points = [
      [1, 1],
      [innerWidth / 2, innerHeight / 2],
      [innerWidth - 2, innerHeight - 2],
    ] as const;
    const countHits = () =>
      points.filter(([x, y]) => frame.contains(document.elementFromPoint(x, y)))
        .length;
    const asItIs = countHits();
    frame.style.pointerEvents = 'auto';
    for (const part of document.querySelectorAll('[inert]')) {
      part.removeAttribute('inert');
    }
    return { asItIs, oncePointersMeetIt: countHits() };
  });
}

function uploadList(page: Page): Locator {
  return page.getByRole('list', { name: 'Uploads' });
}

/** The list of uploads as it reads: each file's name, and how it stands. */
async function readUploads(page: Page): Promise<(string | null)[][]> {
  return uploadList(page)
    .getByRole('listitem')
    .evaluateAll((items) =>
      items.map(({ children }) =>
        [...children].map(({ textContent }) => textContent),
      ),
    );
}

/** Checks which files the server took, and in what order, by the sizes in its log. */
async function expectTaken(
  server: TestServer,
  files: readonly AddedFile[],
): Promise<void> {
  await expect
    .poll(() =>
      [...server.output().matchAll(TAKEN)].map(([, bytes]) => Number(bytes)),
    )
    .toEqual(files.map(({ buffer }) => buffer.length));
}
