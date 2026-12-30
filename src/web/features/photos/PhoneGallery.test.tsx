import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { createMemoryRouter, type RouteObject } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import type { PhotoChange } from '../../../shared/photos.ts';
import type { AppData } from '../../data/app-data.ts';
import { createPhotoActions } from '../../data/photo-actions.ts';
import type { ListedPhoto } from '../../data/photo-list.ts';
import { createTestAppData } from '../../data/test-app-data.ts';
import { testId } from '../../data/test-support.ts';
import { renderInApp } from '../grocery/test-support.tsx';
import { OpenPhoto } from './OpenPhoto.tsx';
import { PhoneGallery } from './PhoneGallery.tsx';
import { photo, portrait, readReach } from './test-support.ts';

// Word for word what the wall's card says.
const LOADING = 'Loading the photos…';
const NO_PHOTOS =
  'No photos yet. One saved from Lightroom into the HomeHub inbox shows here within minutes.';
const OUT_OF_REACH = 'The photos appear once this device reaches the server.';

const NOT_CHANGED =
  "That didn't go through, so nothing has changed. Try again once this phone reaches HomeHub.";
const PHOTO_REMOVED = 'Photo removed.';

const FAVORITE = 'Favorite';
const REMOVE = 'Remove';
const CLOSE = 'Close';
const PUT_BACK = 'Put back';
const ADD_PHOTOS = 'Add photos';
const THE_BUTTONS = [FAVORITE, REMOVE, CLOSE];

const GALLERY = '/photos';
const ANOTHER_VIEW = '/';
const A_STEP_BACK = -1;

// The gallery's two routes and one other view, which comes before the gallery
// in every test's history.
const ROUTES: RouteObject[] = [
  { path: ANOTHER_VIEW, element: <h1>Another view</h1> },
  {
    path: GALLERY,
    Component: PhoneGallery,
    children: [{ path: ':id', Component: OpenPhoto }],
  },
];

/** What becomes of a change: the server makes it, or can't be reached. */
type Ending = 'made' | 'no-answer';

/**
 * Opens the gallery at the path on a phone that has kept this list of photos,
 * or null for none. Its changes go to a server that makes each one, unless the
 * test says otherwise.
 */
async function openGallery(
  photos: readonly ListedPhoto[] | null,
  path = GALLERY,
) {
  const app = createTestAppData();
  if (photos !== null) await keepPhotos(app, photos);
  const server = createPhotoServer(app, photos ?? []);
  const router = createMemoryRouter(ROUTES, {
    initialEntries: [ANOTHER_VIEW, path],
  });
  renderInApp(<RouterProvider router={router} />, {
    ...app,
    photoActions: server.photoActions,
  });
  return { ...server, app, router };
}

type Gallery = Awaited<ReturnType<typeof openGallery>>;

/** Keeps a list of photos in the device's database, as the refresher does. */
async function keepPhotos(
  { db }: Pick<AppData, 'db'>,
  photos: readonly ListedPhoto[],
): Promise<void> {
  await db.meta.put({ key: 'photos', value: photos });
}

/**
 * The photos' actions over the device's database and a stand-in for the
 * server, whose whole list the device keeps after each change, as it asks for
 * it then.
 */
function createPhotoServer(app: AppData, photos: readonly ListedPhoto[]) {
  const sent: ({ readonly id: string } & PhotoChange)[] = [];
  const removed = new Set<string>();
  const favorites = new Set(
    photos.filter(({ isFavorite }) => isFavorite).map(({ id }) => id),
  );
  let ending: Ending | Promise<Ending> = 'made';
  const keptLists: Promise<void>[] = [];
  onTestFinished(async () => {
    await Promise.all(keptLists);
  });
  const photoActions = createPhotoActions({
    request: async (id, change) => {
      sent.push({ id, ...change });
      if ((await ending) === 'no-answer') return { kind: 'no-answer' };
      put(removed, id, change.isRemoved);
      put(favorites, id, change.isFavorite);
      return {
        kind: 'ok',
        body: { isFavorite: favorites.has(id), isRemoved: removed.has(id) },
      };
    },
    db: app.db,
    onChanged: () => {
      const list = photos
        .filter(({ id }) => !removed.has(id))
        .map((listed) => ({ ...listed, isFavorite: favorites.has(listed.id) }));
      keptLists.push(keepPhotos(app, list));
    },
    logError: (message, cause) => {
      throw new Error(message, { cause });
    },
  });
  return {
    photoActions,
    /** Every change that the phone has sent, the oldest first. */
    sent,
    /** Has each change from now on end so. */
    endWith: (next: Ending | Promise<Ending>) => {
      ending = next;
    },
  };
}

/** Puts the ID in the set or takes it out, or leaves the set as it is for undefined. */
function put(ids: Set<string>, id: string, isIn: boolean | undefined): void {
  if (isIn === true) ids.add(id);
  if (isIn === false) ids.delete(id);
}

/**
 * Has the router take a step only once the test says, as a browser takes a step
 * back in a task of its own, after whatever else is about to happen.
 */
function holdSteps({ router }: Gallery): () => Promise<void> {
  const navigate = router.navigate.bind(router);
  const steps: number[] = [];
  const hold = vi.spyOn(router, 'navigate').mockImplementation(
    // navigate has overloads, and a mock's function is typed by the last, which
    // takes no number, so this one is cast.
    ((step: number) => {
      steps.push(step);
      return Promise.resolve();
    }) as typeof router.navigate,
  );
  return async () => {
    hold.mockRestore();
    await act(async () => {
      for (const step of steps) await navigate(step);
    });
  };
}

/** The thumbnail of photo n. */
function thumbnail(n: number): HTMLElement {
  const link = screen
    .queryAllByRole('link')
    .find((shown) => shown.getAttribute('href') === `${GALLERY}/${testId(n)}`);
  if (link === undefined) throw new Error(`Photo ${String(n)} isn't there`);
  return link;
}

/** The numbers of the photos in the grid, the first on the screen first. */
function readGrid(): number[] {
  return screen
    .queryAllByRole('link')
    .map((link) => numberIn(link.getAttribute('href')));
}

/** The number of the photo whose ID the path has. */
function numberIn(path: string | null): number {
  const numbers = [1, 2, 3];
  const number = numbers.find((n) => path?.split('/').includes(testId(n)));
  if (number === undefined) throw new Error(`No photo at ${String(path)}`);
  return number;
}

/** Waits until the grid has these photos. */
async function waitForGrid(numbers: readonly number[]): Promise<void> {
  await waitFor(() => {
    expect(readGrid()).toEqual(numbers);
  });
}

/** Taps photo n's thumbnail, and returns the photo once it's open. */
async function openFromGrid(n: number): Promise<HTMLElement> {
  await waitFor(() => {
    fireEvent.click(thumbnail(n));
  });
  return screen.findByRole('dialog');
}

const openPhoto = () => screen.queryByRole('dialog');

/**
 * Waits until no photo is open and the grid is in reach again: a photo that has
 * left the list is gone a moment before the step back to the grid.
 */
async function waitForClosed(): Promise<void> {
  await waitFor(() => {
    expect(openPhoto()).toBeNull();
    expect(document.querySelector('[inert]')).toBeNull();
  });
}

function tap(name: string): void {
  fireEvent.click(screen.getByRole('button', { name }));
}

/** What the phone's Back does. */
async function goBack({ router }: Gallery): Promise<void> {
  await act(() => router.navigate(A_STEP_BACK));
}

/** Where the phone is, and where its next Back leads. */
async function readWayBack(gallery: Gallery) {
  const { pathname: at } = gallery.router.state.location;
  await goBack(gallery);
  return { at, backLeadsTo: gallery.router.state.location.pathname };
}

const readStatus = () => screen.queryByRole('status')?.textContent;

const readAlert = () => screen.getByRole('alert').textContent;

/** Which of the open photo's images can be seen, the lowest first. */
function readImages(photoOnTop: HTMLElement): (string | undefined)[] {
  return [...photoOnTop.querySelectorAll('img')]
    .filter((image) => !image.hidden)
    .map((image) => image.getAttribute('src')?.split('/').at(-1));
}

/** The open photo's wall version, which it lays over the thumbnail. */
function wallVersion(photoOnTop: HTMLElement): HTMLImageElement {
  const image = photoOnTop.querySelector<HTMLImageElement>(
    'img[src$="/wall.webp"]',
  );
  if (image === null) throw new Error('The photo has no wall version');
  return image;
}

/** The buttons that say they're disabled. None is, for the focus's sake: it would drop to the page's body. */
function readDisabled(): string[] {
  return screen
    .getAllByRole<HTMLButtonElement>('button')
    .filter((button) => {
      expect(button.disabled).toBe(false);
      return button.getAttribute('aria-disabled') === 'true';
    })
    .map((button) => button.textContent);
}

/** Favorite's state, and how its heart is drawn. */
function readHeart() {
  const button = screen.getByRole('button', { name: FAVORITE });
  return {
    isPressed: button.getAttribute('aria-pressed'),
    fill: button.querySelector('svg')?.getAttribute('fill'),
  };
}

const NO_HEART = { isPressed: 'false', fill: 'none' };
const A_HEART = { isPressed: 'true', fill: 'currentColor' };

/** Waits until Favorite stands so. */
async function waitForHeart(heart: typeof A_HEART): Promise<void> {
  await waitFor(() => {
    expect(readHeart()).toEqual(heart);
  });
}

/** Opens photo n from the grid, removes it, and waits for the note. */
async function removeFromGrid(n: number): Promise<void> {
  await openFromGrid(n);
  tap(REMOVE);
  await waitForClosed();
  await screen.findByText(PHOTO_REMOVED);
}

describe('the gallery, with no photo to show', () => {
  it.each([
    { phone: 'has never had a list', photos: null, says: OUT_OF_REACH },
    { phone: 'has an empty one', photos: [], says: NO_PHOTOS },
  ])(
    "says that the photos are loading, and then what the wall's card says, on a phone that $phone",
    async ({ photos, says }) => {
      await openGallery(photos);
      const atFirst = readStatus();

      await waitFor(() => {
        expect(readStatus()).not.toBe(LOADING);
      });

      expect({ atFirst, then: readStatus() }).toEqual({
        atFirst: LOADING,
        then: says,
      });
    },
  );
});

describe('the grid', () => {
  it('has a thumbnail for each photo, the newest first, which loads as it comes near and leads to the photo, with its place for a name, and a heart on a favorite alone', async () => {
    await openGallery([photo(1), portrait(2, { isFavorite: true }), photo(3)]);

    await waitForGrid([3, 2, 1]);

    const thumbnails = screen.getAllByRole('link').map((link) => {
      const image = link.querySelector('img');
      return {
        name: link.getAttribute('aria-label'),
        image: image?.getAttribute('src'),
        loading: image?.getAttribute('loading'),
        heart: link.querySelector('svg')?.getAttribute('fill'),
      };
    });
    expect({ thumbnails, status: readStatus() }).toEqual({
      thumbnails: [
        {
          name: 'Photo 1 of 3',
          image: `/media/photos/${testId(3)}/thumb.webp`,
          loading: 'lazy',
          heart: undefined,
        },
        {
          name: 'Photo 2 of 3, a favorite',
          image: `/media/photos/${testId(2)}/thumb.webp`,
          loading: 'lazy',
          heart: A_HEART.fill,
        },
        {
          name: 'Photo 3 of 3',
          image: `/media/photos/${testId(1)}/thumb.webp`,
          loading: 'lazy',
          heart: undefined,
        },
      ],
      status: undefined,
    });
  });
});

describe('an open photo', () => {
  it("lies over the grid with its two images, its placard's lines and three buttons, with the focus on Close and nothing else in reach", async () => {
    await openGallery([
      photo(1),
      photo(2, {
        camera: 'Made-up Camera',
        focalLength: 50,
        aperture: 1.8,
        shutter: '1/250',
        iso: 100,
        keywords: ['Lake', 'Summer'],
      }),
      photo(3),
    ]);

    const opened = await openFromGrid(2);

    expect({
      name: opened.getAttribute('aria-label'),
      images: [...opened.querySelectorAll('img')].map((image) =>
        image.getAttribute('src'),
      ),
      lines: within(opened)
        .getAllByRole('paragraph')
        .map((line) => line.textContent),
      focused: document.activeElement?.textContent,
      inReach: readReach(),
      grid: readGrid(),
    }).toEqual({
      name: 'Photo 2 of 3',
      images: [
        `/media/photos/${testId(2)}/thumb.webp`,
        `/media/photos/${testId(2)}/wall.webp`,
      ],
      lines: [
        'Made-up Camera',
        '50 mm · f/1.8 · 1/250 s · ISO 100',
        'Lake, Summer',
      ],
      focused: CLOSE,
      inReach: THE_BUTTONS,
      grid: [3, 2, 1],
    });
  });

  // A list that the photo read for itself would come only some turns of the
  // event loop later, and act() waits for one at most.
  it('is there as soon as its thumbnail is tapped', async () => {
    await openGallery([photo(1)]);
    await waitForGrid([1]);

    await act(async () => {
      thumbnail(1).click();
      await Promise.resolve();
    });

    expect(openPhoto()).not.toBeNull();
  });

  it('shows its thumbnail alone until the wall version has come, and then that over it', async () => {
    await openGallery([photo(1)]);
    const opened = await openFromGrid(1);
    const atFirst = readImages(opened);

    fireEvent.load(wallVersion(opened));

    expect({ atFirst, then: readImages(opened) }).toEqual({
      atFirst: ['thumb.webp'],
      then: ['thumb.webp', 'wall.webp'],
    });
  });

  it('keeps showing its thumbnail when the wall version fails', async () => {
    await openGallery([photo(1)]);
    const opened = await openFromGrid(1);

    fireEvent.error(wallVersion(opened));

    expect(readImages(opened)).toEqual(['thumb.webp']);
  });
});

describe('a picture of the gallery', () => {
  // A picture that's dragged brings a file with it, so one that was dropped on
  // the page by accident would be on the list of uploads.
  it("can't be dragged, neither in the grid nor open", async () => {
    await openGallery([photo(1), photo(2)]);
    await openFromGrid(1);

    const pictures = [...document.querySelectorAll('img')].map((image) => ({
      version: image.getAttribute('src')?.split('/').at(-1),
      draggable: image.getAttribute('draggable'),
    }));

    expect(pictures).toEqual([
      { version: 'thumb.webp', draggable: 'false' },
      { version: 'thumb.webp', draggable: 'false' },
      { version: 'thumb.webp', draggable: 'false' },
      { version: 'wall.webp', draggable: 'false' },
    ]);
  });
});

describe('closing a photo', () => {
  it.each([
    {
      how: 'Close',
      close: () => {
        tap(CLOSE);
        return Promise.resolve();
      },
    },
    { how: "the phone's Back", close: goBack },
  ])(
    'is a step back to the grid by $how, which gives the focus back to the thumbnail',
    async ({ close }) => {
      const gallery = await openGallery([photo(1), photo(2), photo(3)]);
      await openFromGrid(2);

      await close(gallery);
      await waitForClosed();

      expect({
        isThumbnailFocused: document.activeElement === thumbnail(2),
        inReach: readReach(),
        ...(await readWayBack(gallery)),
      }).toEqual({
        isThumbnailFocused: true,
        inReach: [ADD_PHOTOS, 'Photo 1 of 3', 'Photo 2 of 3', 'Photo 3 of 3'],
        at: GALLERY,
        backLeadsTo: ANOTHER_VIEW,
      });
    },
  );

  it('gives the focus to the thumbnail once, and a list that changes later leaves it where it has gone', async () => {
    const { app } = await openGallery([photo(1), photo(2)]);
    await openFromGrid(1);
    tap(CLOSE);
    await waitForClosed();
    thumbnail(2).focus();

    await keepPhotos(app, [photo(1), photo(2), photo(3)]);
    await waitForGrid([3, 2, 1]);

    expect(document.activeElement).toBe(thumbnail(2));
  });

  it('is one step back for two taps on Close', async () => {
    const gallery = await openGallery([photo(1)]);
    await openFromGrid(1);
    const takeSteps = holdSteps(gallery);

    tap(CLOSE);
    tap(CLOSE);
    await takeSteps();

    expect(await readWayBack(gallery)).toEqual({
      at: GALLERY,
      backLeadsTo: ANOTHER_VIEW,
    });
  });

  it('takes as many taps on Close as the photo is in the history, which two taps on its thumbnail at once can put there twice', async () => {
    const gallery = await openGallery([photo(1)]);
    await waitForGrid([1]);
    act(() => {
      thumbnail(1).click();
      thumbnail(1).click();
    });
    await screen.findByRole('dialog');

    tap(CLOSE);
    await act(() => Promise.resolve());
    const afterOne = gallery.router.state.location.pathname;
    tap(CLOSE);
    await waitForClosed();

    expect({ afterOne, ...(await readWayBack(gallery)) }).toEqual({
      afterOne: `${GALLERY}/${testId(1)}`,
      at: GALLERY,
      backLeadsTo: ANOTHER_VIEW,
    });
  });

  it('puts the grid in the place of a photo that a link opened, so that Back leads out and never to the photo', async () => {
    const gallery = await openGallery([photo(1)], `${GALLERY}/${testId(1)}`);
    await screen.findByRole('dialog');

    tap(CLOSE);
    await waitForClosed();

    expect({
      grid: readGrid(),
      isThumbnailFocused: document.activeElement === thumbnail(1),
      ...(await readWayBack(gallery)),
    }).toEqual({
      grid: [1],
      isThumbnailFocused: true,
      at: GALLERY,
      backLeadsTo: ANOTHER_VIEW,
    });
  });

  it.each([
    { how: 'the grid', path: GALLERY },
    { how: 'a link', path: `${GALLERY}/${testId(1)}` },
  ])(
    'happens by itself once a photo that $how opened has left the list, and leaves Back leading out',
    async ({ path }) => {
      const gallery = await openGallery([photo(1), photo(2)], path);
      if (path === GALLERY) await openFromGrid(1);
      await screen.findByRole('dialog');

      await keepPhotos(gallery.app, [photo(2)]);
      await waitForClosed();

      expect({
        grid: readGrid(),
        inReach: readReach(),
        ...(await readWayBack(gallery)),
      }).toEqual({
        grid: [2],
        inReach: [ADD_PHOTOS, 'Photo 1 of 1'],
        at: GALLERY,
        backLeadsTo: ANOTHER_VIEW,
      });
    },
  );

  it.each([
    { list: 'a list of others', photos: [photo(2)], grid: [2] },
    { list: 'an empty list', photos: [], grid: [] },
    { list: 'no list', photos: null, grid: [] },
  ])(
    'happens by itself at an address that no photo has, on a phone with $list',
    async ({ photos, grid }) => {
      const gallery = await openGallery(photos, `${GALLERY}/${testId(1)}`);

      await waitFor(() => {
        expect(gallery.router.state.location.pathname).toBe(GALLERY);
      });

      await waitForGrid(grid);
      expect(await readWayBack(gallery)).toEqual({
        at: GALLERY,
        backLeadsTo: ANOTHER_VIEW,
      });
    },
  );
});

describe('the heart', () => {
  it('is given and taken away by Favorite, which shows how the photo stands', async () => {
    const { sent } = await openGallery([photo(1)]);
    await openFromGrid(1);
    const atFirst = readHeart();

    tap(FAVORITE);
    await waitForHeart(A_HEART);
    tap(FAVORITE);
    await waitForHeart(NO_HEART);

    expect({ atFirst, sent }).toEqual({
      atFirst: NO_HEART,
      sent: [
        { id: testId(1), isFavorite: true },
        { id: testId(1), isFavorite: false },
      ],
    });
  });
});

describe('a change to an open photo', () => {
  it.each([
    { name: FAVORITE, change: { isFavorite: true } },
    { name: REMOVE, change: { isRemoved: true } },
  ])(
    'goes alone: while $name is on its way, Favorite and Remove are disabled and send nothing, and Close is not',
    async ({ name, change }) => {
      const answer = Promise.withResolvers<Ending>();
      const gallery = await openGallery([photo(1)]);
      await openFromGrid(1);
      gallery.endWith(answer.promise);

      tap(name);
      const meanwhile = readDisabled();
      tap(FAVORITE);
      tap(REMOVE);
      answer.resolve('no-answer');
      await waitFor(() => {
        expect(readDisabled()).toEqual([]);
      });

      expect({ meanwhile, sent: gallery.sent }).toEqual({
        meanwhile: [FAVORITE, REMOVE],
        sent: [{ id: testId(1), ...change }],
      });
    },
  );

  // The alert is in the page from the start, because a screen reader reads out
  // what fills a live region that's already there.
  it("that doesn't go through says so, until the next one does", async () => {
    const gallery = await openGallery([photo(1)]);
    await openFromGrid(1);
    const atFirst = readAlert();
    const alerts: string[] = [];
    const answers = [
      { name: FAVORITE, ending: 'no-answer' },
      { name: REMOVE, ending: 'no-answer' },
      { name: FAVORITE, ending: 'made' },
    ] as const;

    for (const { name, ending } of answers) {
      const answer = Promise.withResolvers<Ending>();
      gallery.endWith(answer.promise);
      tap(name);
      alerts.push(`before: ${readAlert()}`);
      answer.resolve(ending);
      await waitFor(() => {
        expect(readDisabled()).toEqual([]);
      });
      alerts.push(`after: ${readAlert()}`);
    }

    expect({ atFirst, alerts }).toEqual({
      atFirst: '',
      alerts: [
        'before: ',
        `after: ${NOT_CHANGED}`,
        `before: ${NOT_CHANGED}`,
        `after: ${NOT_CHANGED}`,
        `before: ${NOT_CHANGED}`,
        'after: ',
      ],
    });
  });

  it("that didn't go through isn't held against a photo that was opened in the same moment", async () => {
    const gallery = await openGallery([photo(1), photo(2)]);
    await waitForGrid([2, 1]);
    act(() => {
      thumbnail(1).click();
      thumbnail(2).click();
    });
    await screen.findByRole('dialog', { name: 'Photo 1 of 2' });
    gallery.endWith('no-answer');
    tap(FAVORITE);
    await waitFor(() => {
      expect(readAlert()).toBe(NOT_CHANGED);
    });

    tap(CLOSE);
    await screen.findByRole('dialog', { name: 'Photo 2 of 2' });

    expect(readAlert()).toBe('');
  });
});

describe('Remove', () => {
  it('takes the photo out of the grid and closes it, with the focus on Put back in a note that says what happened', async () => {
    const { sent } = await openGallery([photo(1), photo(2), photo(3)]);
    await openFromGrid(2);

    tap(REMOVE);
    await waitForClosed();
    await waitForGrid([3, 1]);

    const putBack = screen.getByRole('button', {
      name: PUT_BACK,
      description: PHOTO_REMOVED,
    });
    expect({
      sent,
      isPutBackFocused: document.activeElement === putBack,
      inReach: readReach(),
      alert: readAlert(),
    }).toEqual({
      sent: [{ id: testId(2), isRemoved: true }],
      isPutBackFocused: true,
      inReach: [ADD_PHOTOS, 'Photo 1 of 2', 'Photo 2 of 2', PUT_BACK],
      alert: '',
    });
  });

  it.each([
    { how: 'the grid', path: GALLERY },
    { how: 'a link', path: `${GALLERY}/${testId(1)}` },
  ])(
    'leaves no step behind for a photo that $how opened, so that Back leads out',
    async ({ path }) => {
      const gallery = await openGallery([photo(1), photo(2)], path);
      if (path === GALLERY) await openFromGrid(1);
      await screen.findByRole('dialog');

      tap(REMOVE);
      await waitForClosed();
      await waitForGrid([2]);

      expect(await readWayBack(gallery)).toEqual({
        at: GALLERY,
        backLeadsTo: ANOTHER_VIEW,
      });
    },
  );

  // As when the phone can't write its list: the server has made the change.
  it("closes the photo even while the phone's own list still has it", async () => {
    const { photoActions } = await openGallery([photo(1)]);
    vi.spyOn(photoActions, 'remove').mockResolvedValue(true);
    await openFromGrid(1);

    tap(REMOVE);
    await waitForClosed();

    expect({
      grid: readGrid(),
      note: screen.queryByText(PHOTO_REMOVED),
      focused: document.activeElement?.textContent,
    }).toEqual({
      grid: [1],
      note: expect.any(HTMLElement) as HTMLElement,
      focused: PUT_BACK,
    });
  });

  it("keeps the photo open, and in the grid, when it doesn't go through", async () => {
    const gallery = await openGallery([photo(1), photo(2)]);
    await openFromGrid(1);
    gallery.endWith('no-answer');

    tap(REMOVE);
    await waitFor(() => {
      expect(readAlert()).toBe(NOT_CHANGED);
    });

    expect({
      isOpen: openPhoto() !== null,
      grid: readGrid(),
      note: screen.queryByText(PHOTO_REMOVED),
    }).toEqual({ isOpen: true, grid: [2, 1], note: null });
  });

  it.each([
    {
      how: 'Close',
      close: () => {
        tap(CLOSE);
        return Promise.resolve();
      },
    },
    { how: "the phone's Back", close: goBack },
  ])(
    'that goes through once $how has closed the photo stays in the gallery, with its note',
    async ({ close }) => {
      const answer = Promise.withResolvers<Ending>();
      const gallery = await openGallery([photo(1), photo(2)]);
      await openFromGrid(1);
      gallery.endWith(answer.promise);
      tap(REMOVE);
      await close(gallery);
      await waitForClosed();

      answer.resolve('made');
      await screen.findByText(PHOTO_REMOVED);
      await waitForGrid([2]);

      expect(await readWayBack(gallery)).toEqual({
        at: GALLERY,
        backLeadsTo: ANOTHER_VIEW,
      });
    },
  );

  // A browser takes a step back a moment after it's asked, and the answer can
  // come in between.
  it('that goes through between a tap on Close and its step back takes no step of its own', async () => {
    const answer = Promise.withResolvers<Ending>();
    const gallery = await openGallery([photo(1), photo(2)]);
    await openFromGrid(1);
    gallery.endWith(answer.promise);
    const takeSteps = holdSteps(gallery);
    tap(REMOVE);
    tap(CLOSE);

    answer.resolve('made');
    await screen.findByText(PHOTO_REMOVED);
    await waitForGrid([2]);
    await takeSteps();

    expect(await readWayBack(gallery)).toEqual({
      at: GALLERY,
      backLeadsTo: ANOTHER_VIEW,
    });
  });
});

describe('the note of a removed photo', () => {
  it('puts the photo back, goes, and leaves the focus on its thumbnail', async () => {
    const { sent } = await openGallery([photo(1), photo(2), photo(3)]);
    await removeFromGrid(2);
    await waitForGrid([3, 1]);

    tap(PUT_BACK);
    await waitForGrid([3, 2, 1]);

    expect({
      sent,
      note: screen.queryByText(PHOTO_REMOVED),
      isThumbnailFocused: document.activeElement === thumbnail(2),
    }).toEqual({
      sent: [
        { id: testId(2), isRemoved: true },
        { id: testId(2), isRemoved: false },
      ],
      note: null,
      isThumbnailFocused: true,
    });
  });

  it('is there for the only photo too, below the sentence for none', async () => {
    await openGallery([photo(1)]);

    await removeFromGrid(1);
    await waitForGrid([]);

    expect({ status: readStatus(), inReach: readReach() }).toEqual({
      status: NO_PHOTOS,
      inReach: [ADD_PHOTOS, PUT_BACK],
    });
  });

  it('leaves the focus to the thumbnail of a photo that is opened and closed after it', async () => {
    await openGallery([photo(1), photo(2)]);
    await removeFromGrid(1);
    await openFromGrid(2);

    tap(CLOSE);
    await waitForClosed();

    expect(document.activeElement).toBe(thumbnail(2));
  });

  it('gives the focus to the photo that it puts back, also when another has been open since', async () => {
    await openGallery([photo(1), photo(2)]);
    await removeFromGrid(1);
    await waitForGrid([2]);
    await openFromGrid(2);
    tap(CLOSE);
    await waitForClosed();

    tap(PUT_BACK);
    await waitForGrid([2, 1]);

    expect(document.activeElement).toBe(thumbnail(1));
  });

  // As when the phone can't write its list, so its thumbnail never went.
  it("gives the focus to the photo that it puts back while the phone's own list has had it all along", async () => {
    const { photoActions } = await openGallery([photo(1)]);
    vi.spyOn(photoActions, 'remove').mockResolvedValue(true);
    await removeFromGrid(1);

    tap(PUT_BACK);
    await waitFor(() => {
      expect(screen.queryByText(PHOTO_REMOVED)).toBeNull();
    });

    expect(document.activeElement).toBe(thumbnail(1));
  });

  it('is for the last of two photos', async () => {
    const { sent } = await openGallery([photo(1), photo(2), photo(3)]);
    await removeFromGrid(1);
    await removeFromGrid(3);
    const notes = screen.getAllByText(PHOTO_REMOVED).length;

    tap(PUT_BACK);
    await waitForGrid([3, 2]);

    expect({ notes, last: sent.at(-1) }).toEqual({
      notes: 1,
      last: { id: testId(3), isRemoved: false },
    });
  });

  it("stays when Put back doesn't go through, and says so until it does", async () => {
    const gallery = await openGallery([photo(1), photo(2)]);
    await removeFromGrid(1);
    await waitForGrid([2]);
    gallery.endWith('no-answer');

    tap(PUT_BACK);
    await waitFor(() => {
      expect(readAlert()).toBe(NOT_CHANGED);
    });
    const stays = screen.queryByText(PHOTO_REMOVED) !== null;
    gallery.endWith('made');
    tap(PUT_BACK);
    await waitForGrid([2, 1]);

    expect({ stays, alert: screen.queryByRole('alert') }).toEqual({
      stays: true,
      alert: null,
    });
  });

  it("starts without the alert of the last photo's", async () => {
    const gallery = await openGallery([photo(1), photo(2)]);
    await removeFromGrid(1);
    gallery.endWith('no-answer');
    tap(PUT_BACK);
    await waitFor(() => {
      expect(readAlert()).toBe(NOT_CHANGED);
    });

    gallery.endWith('made');
    await removeFromGrid(2);

    expect(readAlert()).toBe('');
  });

  it('sends one Put back at a time', async () => {
    const answer = Promise.withResolvers<Ending>();
    const gallery = await openGallery([photo(1), photo(2)]);
    await removeFromGrid(1);
    gallery.endWith(answer.promise);

    tap(PUT_BACK);
    const meanwhile = readDisabled();
    tap(PUT_BACK);
    answer.resolve('made');
    await waitForGrid([2, 1]);

    expect({ meanwhile, changes: gallery.sent.length }).toEqual({
      meanwhile: [PUT_BACK],
      changes: 2,
    });
  });

  it('of the last photo stays when a Put back of the one before it goes through late', async () => {
    const answer = Promise.withResolvers<Ending>();
    const gallery = await openGallery([photo(1), photo(2), photo(3)]);
    await removeFromGrid(1);
    gallery.endWith(answer.promise);
    tap(PUT_BACK);
    gallery.endWith('made');
    await removeFromGrid(2);

    answer.resolve('made');
    await waitForGrid([3, 1]);

    expect({
      note: screen.queryByText(PHOTO_REMOVED),
      focused: document.activeElement?.textContent,
    }).toEqual({
      note: expect.any(HTMLElement) as HTMLElement,
      focused: PUT_BACK,
    });
  });

  it('is gone once the gallery has been left and opened again', async () => {
    const { router } = await openGallery([photo(1), photo(2)]);
    await removeFromGrid(1);

    await act(() => router.navigate(ANOTHER_VIEW));
    await act(() => router.navigate(GALLERY));
    await waitForGrid([2]);

    expect(screen.queryByText(PHOTO_REMOVED)).toBeNull();
  });
});
