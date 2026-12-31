import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { createMemoryRouter, type RouteObject } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import type { RegisterSWOptions } from 'virtual:pwa-register/react';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type Mock,
  vi,
} from 'vitest';
import type { HealthResponse } from '../../shared/health.ts';
import { ApiClientContext, createApiClient } from '../data/api-client.ts';
import { type AppData, AppDataContext } from '../data/app-data.ts';
import {
  ConnectivityContext,
  createConnectivity,
} from '../data/connectivity.ts';
import type { MetaRow } from '../data/grocery-db.ts';
import { createTestAppData, type TestAppData } from '../data/test-app-data.ts';
import { fakeTimersForDexie } from '../data/test-support.ts';
import { settleUntil } from '../features/grocery/test-support.tsx';
import { photo, readReach } from '../features/photos/test-support.ts';
import {
  AppUpdates,
  type BrowserPage,
  BrowserPageContext,
  UPDATE_CHECK_MS,
} from './AppUpdates.tsx';
import { WALL_PATH } from './paths.ts';
import { PhoneLayout } from './PhoneLayout.tsx';
import { routes } from './routes.tsx';
import { ViewError } from './ViewError.tsx';

const TEST_ORIGIN = 'http://homehub.test';
const HEALTHY: HealthResponse = {
  status: 'ok',
  database: 'ok',
  version: 'dev',
};
const WALL_CARDS = ['Photos', 'Countdown', 'Groceries', 'Weather'];
const SW_URL = '/sw.js';
// What the Groceries tile says in the items' place on a device that has never
// synced, as every device here is.
const TILE_BEFORE_THE_FIRST_SYNC =
  'The list appears once this device has synced.';

/** What the fake useRegisterSW below keeps, so a test can act as the plugin. */
interface FakeRegisterSW {
  options: RegisterSWOptions;
  setNeedRefresh: (isReady: boolean) => void;
  readonly updateServiceWorker: Mock<() => Promise<void>>;
}

// Under Vitest the plugin serves a stub of virtual:pwa-register/react that
// never reports a new version, so this fake replaces it: it keeps what
// AppUpdates passes in, and the helpers below act as the plugin would.
const pwa = vi.hoisted((): FakeRegisterSW => ({
  options: {},
  setNeedRefresh: () => undefined,
  updateServiceWorker: vi.fn(() => Promise.resolve()),
}));

vi.mock(import('virtual:pwa-register/react'), async () => {
  const { useEffect, useState } = await import('react');
  return {
    useRegisterSW(options = {}) {
      const needRefresh = useState(false);
      const offlineReady = useState(false);
      const [, setNeedRefresh] = needRefresh;
      useEffect(() => {
        pwa.options = options;
        pwa.setNeedRefresh = setNeedRefresh;
      });
      return {
        needRefresh,
        offlineReady,
        updateServiceWorker: pwa.updateServiceWorker,
      };
    },
  };
});

const answerHealthy: typeof fetch = () =>
  Promise.resolve(Response.json(HEALTHY));

function Broken(): never {
  throw new Error('broken view');
}

/** Lets pending requests answer and React render what they return. */
async function settle(): Promise<void> {
  await act(() => vi.advanceTimersByTimeAsync(0));
}

/** A stand-in for window: the service worker container, reload, visibility and keystrokes. */
function createFakePage({ hasController = true } = {}) {
  const controller: object | null = hasController ? {} : null;
  const serviceWorker = Object.assign(new EventTarget(), { controller });
  const visibility: { visibilityState: DocumentVisibilityState } = {
    visibilityState: 'visible',
  };
  // An element of the page's own, so that a theme set anywhere else shows.
  const documentElement = document.createElement('html');
  const setAttribute = vi.spyOn(documentElement, 'setAttribute');
  const fakeDocument = Object.assign(new EventTarget(), visibility, {
    documentElement,
  });
  const reload = vi.fn();
  const page: BrowserPage = {
    navigator: { serviceWorker },
    location: { reload },
    document: fakeDocument,
  };
  return {
    page,
    reload,
    /** What the browser does once the new worker controls the page. */
    takeControl: () => {
      serviceWorker.dispatchEvent(new Event('controllerchange'));
    },
    setVisibility: (state: DocumentVisibilityState) => {
      fakeDocument.visibilityState = state;
      fakeDocument.dispatchEvent(new Event('visibilitychange'));
    },
    /** What a keystroke in any field of the page dispatches: an input event, which bubbles up to the document. */
    type: () => {
      act(() => {
        fakeDocument.dispatchEvent(new Event('input'));
      });
    },
    /** Every theme set on the page's html element so far, the newest last. */
    themes: () =>
      setAttribute.mock.calls.flatMap(([name, value]) =>
        name === 'data-theme' ? [value] : [],
      ),
  };
}

/** Keeps an answer with this theme in the device's database, as the refresher does. */
async function keepTheme(app: AppData, key: string | null): Promise<void> {
  await app.db.meta.put({
    key: 'themeAnswer',
    value: {
      theme: key === null ? null : { key },
      upcoming: [],
      nextChangeAt: '2026-12-24T05:00:00.000Z',
    },
  });
}

/** A device that has kept an answer whose one upcoming holiday is Christmas. */
async function createAppCountingToChristmas(): Promise<TestAppData> {
  const app = createTestAppData();
  await app.db.meta.put({
    key: 'themeAnswer',
    value: {
      theme: null,
      upcoming: [{ name: 'Christmas', date: '2026-12-25' }],
      nextChangeAt: '2026-12-24T05:00:00.000Z',
    },
  });
  return app;
}

/** A wall that has kept a new forecast of one hour, the one that goes on, and no day. */
async function createAppWithWeather(): Promise<TestAppData> {
  const app = createTestAppData();
  const hour = {
    startsAt: '2026-11-28T16:00:00.000Z',
    temperature: 41,
    precipitationChance: 0,
    condition: 'clear',
    text: 'Sunny',
    isDay: true,
  };
  await app.db.meta.put({
    key: 'weatherAnswer',
    value: {
      isSetUp: true,
      forecast: {
        updatedAt: '2026-11-28T16:05:00.000Z',
        hours: [hour],
        periods: [],
      },
      warnings: null,
      radar: null,
      sun: [],
    },
  });
  return app;
}

/** A wall whose last sync brought a shopping session, at a store that it doesn't have. */
async function createAppWithSession(): Promise<TestAppData> {
  const app = createTestAppData();
  app.server.putSession({
    id: '01a222e9-5c3e-7b18-9a47-3d8f1e6c2b05',
    storeId: '01a21c04-2b8e-7a13-8f56-1e9c4d7b0a62',
    expiresAt: '2026-11-28T18:07:28.941Z',
  });
  await app.syncOnce();
  return app;
}

/**
 * Watches the device's database, and returns a function that says whether the
 * kept answer has been read from it.
 */
function watchThemeReads({ db }: AppData): () => boolean {
  let hasBeenRead = false;
  // Dexie hands the hook undefined for a row that isn't there.
  db.meta.hook('reading', (row: MetaRow | undefined) => {
    if (row?.key === 'themeAnswer') hasBeenRead = true;
    return row;
  });
  return () => hasBeenRead;
}

/**
 * Watches the listeners added to the document for that type, and returns a
 * function that says how many of them are still there: added and never
 * removed.
 */
function watchListeners(
  document: BrowserPage['document'],
  type: string,
): () => number {
  const added = vi.spyOn(document, 'addEventListener');
  const removed = vi.spyOn(document, 'removeEventListener');
  const listenersOf = (spy: typeof added | typeof removed) =>
    spy.mock.calls
      .filter(([listenedFor]) => listenedFor === type)
      .map(([, listener]) => listener);
  return () => {
    const gone = listenersOf(removed);
    return listenersOf(added).filter((listener) => !gone.includes(listener))
      .length;
  };
}

/**
 * Watches the waits of a minute set from now on, as the wall's wait after a
 * keystroke is, and returns a function that says how many of them are still
 * set: set and never cleared.
 */
function watchMinuteWaits(): () => number {
  const set = vi.spyOn(globalThis, 'setTimeout');
  const cleared = vi.spyOn(globalThis, 'clearTimeout');
  return () => {
    const gone: readonly unknown[] = cleared.mock.calls.map(([wait]) => wait);
    const waits = set.mock.calls.flatMap(([, ms], index) => {
      const wait: unknown = set.mock.results[index]?.value;
      return ms === 60_000 ? [wait] : [];
    });
    return waits.filter((wait) => !gone.includes(wait)).length;
  };
}

/** Moves the fake clock on, and lets React render what its timers did. */
async function wait(ms: number): Promise<void> {
  await act(() => vi.advanceTimersByTimeAsync(ms));
}

/** Renders `path` the way main.tsx wires the app, then settles. */
async function renderRoute(
  path: string,
  {
    isOnline = true,
    routeTree = routes,
    page = createFakePage().page,
    app = createTestAppData(),
    network = answerHealthy,
  } = {},
) {
  const connectivity = createConnectivity({
    navigator: { onLine: isOnline },
    addEventListener: () => undefined,
  });
  const client = createApiClient(TEST_ORIGIN, connectivity.trackFetch(network));
  const view = render(
    <BrowserPageContext value={page}>
      <ConnectivityContext value={connectivity}>
        <ApiClientContext value={client}>
          <AppDataContext value={app}>
            <RouterProvider
              router={createMemoryRouter(routeTree, {
                initialEntries: [path],
              })}
            />
          </AppDataContext>
        </ApiClientContext>
      </ConnectivityContext>
    </BrowserPageContext>,
  );
  await settle();
  return view;
}

/** What the plugin does when it finds a new worker waiting. */
function reportNewVersion(): void {
  act(() => {
    pwa.setNeedRefresh(true);
    pwa.options.onNeedRefresh?.();
  });
}

/** What the plugin does once the browser has registered the worker. */
function finishRegistration(registration: {
  update: () => Promise<unknown>;
}): void {
  act(() => {
    // AppUpdates uses only update().
    pwa.options.onRegisteredSW?.(
      SW_URL,
      registration as unknown as ServiceWorkerRegistration,
    );
  });
}

/** The first route in `tree` that `matches` picks, searched depth first. */
function findRoute(
  tree: readonly RouteObject[],
  matches: (route: RouteObject) => boolean,
): RouteObject | undefined {
  for (const route of tree) {
    if (matches(route)) return route;
    const found = findRoute(route.children ?? [], matches);
    if (found !== undefined) return found;
  }
  return undefined;
}

/** `tree` with the route that `matches` picks swapped for one that throws. */
function withBrokenRoute(
  matches: (route: RouteObject) => boolean,
  tree: readonly RouteObject[] = routes,
): RouteObject[] {
  return tree.map((route): RouteObject => {
    if (route.index === true) return route;
    if (matches(route)) return { ...route, Component: Broken };
    if (route.children === undefined) return route;
    return { ...route, children: withBrokenRoute(matches, route.children) };
  });
}

const isWallRoute = (route: RouteObject) => route.path === WALL_PATH;
const isPhoneLayout = (route: RouteObject) => route.Component === PhoneLayout;

const reloadButton = () => screen.queryByRole('button', { name: 'Reload' });

/** The phone layout's live region below the header, which holds the prompt. */
function promptRegion(): HTMLElement | undefined {
  const header = screen.getByRole('banner');
  return screen
    .getAllByRole('status')
    .find((region) => !header.contains(region));
}

beforeEach(() => {
  // Not every timer: "/" shows the grocery list, whose database answers in
  // setImmediate.
  fakeTimersForDexie();
  pwa.updateServiceWorker.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('/wall', () => {
  it('shows the photos, countdown, groceries and weather cards, and all four open', async () => {
    await renderRoute('/wall');

    expect({
      cards: screen
        .getAllByRole('heading', { level: 2 })
        .map((heading) => heading.textContent),
      opening: WALL_CARDS.filter(
        (name) => screen.queryByRole('button', { name }) !== null,
      ),
    }).toEqual({ cards: WALL_CARDS, opening: WALL_CARDS });
  });

  it('shows the status it reads from /api/health on the status line', async () => {
    await renderRoute('/wall');

    const line = screen.getByRole('region', { name: 'Status' });

    expect(within(line).queryByText('Server and database OK')).not.toBeNull();
  });

  // The device has never synced, so the tile says that the list appears once
  // it has, and the open card asks for its name first.
  it('shows the grocery tile on the Groceries card, and the whole view once the card is opened, which offers wall', async () => {
    await renderRoute('/wall');
    const card = screen.getByRole('region', { name: 'Groceries' });
    await settleUntil(
      () => within(card).queryByText(TILE_BEFORE_THE_FIRST_SYNC) !== null,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Groceries' }));

    const dialog = screen.getByRole('dialog', { name: 'Groceries' });
    await settleUntil(() => within(dialog).queryByRole('textbox') !== null);
    expect({
      offered: within(dialog).getByRole<HTMLInputElement>('textbox', {
        name: 'Device name',
      }).value,
      tileInTheDialog: within(dialog).queryByText(TILE_BEFORE_THE_FIRST_SYNC),
      formOnTheCard: within(card).queryByRole('form'),
    }).toEqual({
      offered: 'wall',
      tileInTheDialog: null,
      formOnTheCard: null,
    });
  });

  it('says on the Groceries card alone that one of us is shopping, and on the open one', async () => {
    const app = await createAppWithSession();
    await renderRoute('/wall', { app });
    const readBanners = (view: HTMLElement) =>
      within(view)
        .queryAllByRole('region', { name: 'Shopping' })
        .map((banner) =>
          banner.closest('section[aria-labelledby], [role=dialog]'),
        );
    const grid = screen.getByRole('main');
    await settleUntil(() => readBanners(grid).length > 0);
    const onTheGrid = readBanners(grid);

    fireEvent.click(screen.getByRole('button', { name: 'Groceries' }));

    const dialog = screen.getByRole('dialog', { name: 'Groceries' });
    await settleUntil(() => readBanners(dialog).length > 0);
    expect({ onTheGrid, onTheOpenCard: readBanners(dialog) }).toEqual({
      onTheGrid: [screen.getByRole('region', { name: 'Groceries' })],
      onTheOpenCard: [dialog],
    });
  });

  // The two say the same, so their lists' classes tell them apart: a card with
  // no FullContent would show the card's own countdown full screen.
  it('counts down on the Countdown card, and in its larger open view once the card is tapped', async () => {
    const app = await createAppCountingToChristmas();
    await renderRoute('/wall', { app });
    const card = screen.getByRole('region', { name: 'Countdown' });
    await settleUntil(() => within(card).queryByText('Christmas') !== null);

    fireEvent.click(screen.getByRole('button', { name: 'Countdown' }));

    const dialog = screen.getByRole('dialog', { name: 'Countdown' });
    await settleUntil(() => within(dialog).queryByText('Christmas') !== null);
    expect(within(dialog).getByRole('list').className).not.toBe(
      within(card).getByRole('list').className,
    );
  });

  it("opens the Weather card on the hours, which the card on the grid doesn't show, with nothing to tap but Close", async () => {
    const app = await createAppWithWeather();
    await renderRoute('/wall', { app });
    const card = screen.getByRole('region', { name: 'Weather' });
    await settleUntil(() => within(card).queryByText('41°') !== null);

    fireEvent.click(screen.getByRole('button', { name: 'Weather' }));

    const dialog = screen.getByRole('dialog', { name: 'Weather' });
    await settleUntil(() => within(dialog).queryByText('41°') !== null);
    const [onTheCard, onTheOpenCard] = [card, dialog].map(
      (view) => within(view).queryAllByText('Now').length,
    );
    expect({
      onTheCard,
      onTheOpenCard,
      buttons: within(dialog)
        .getAllByRole('button')
        .map((button) => button.textContent),
    }).toEqual({ onTheCard: 0, onTheOpenCard: 1, buttons: ['Close'] });
  });
});

describe('the phone layout', () => {
  it('switches views from the bottom navigation and marks the current one', async () => {
    await renderRoute('/');

    fireEvent.click(screen.getByRole('link', { name: 'Photos' }));
    await settle();

    expect({
      view: screen.getByRole('heading', { level: 1 }).textContent,
      current: screen.getByRole('link', { current: 'page' }).textContent,
    }).toEqual({ view: 'Photos', current: 'Photos' });
  });

  it('links to the wall layout', async () => {
    await renderRoute('/');

    const link = screen.getByRole('link', { name: 'Wall' });

    expect(link.getAttribute('href')).toBe('/wall');
  });

  it('shows the grocery list at /, which asks a new device for its name first and offers phone', async () => {
    await renderRoute('/');

    await settleUntil(() => screen.queryByRole('textbox') !== null);

    expect({
      view: screen.getByRole('heading', { level: 1 }).textContent,
      offered: screen.getByRole<HTMLInputElement>('textbox', {
        name: 'Device name',
      }).value,
    }).toEqual({ view: 'Groceries', offered: 'phone' });
  });

  it('counts down to the next holidays behind the Holidays link', async () => {
    const app = await createAppCountingToChristmas();
    await renderRoute('/', { app });

    fireEvent.click(screen.getByRole('link', { name: 'Holidays' }));
    await settleUntil(() => screen.queryByText('Christmas') !== null);

    const view = screen.getByRole('main');
    expect({
      title: within(view).getByRole('heading', { level: 1 }).textContent,
      holidays: within(view).getAllByRole('listitem').length,
    }).toEqual({ title: 'Holidays', holidays: 1 });
  });

  // The prompt too: it lies under the photo, where a Tab would still reach it.
  it('has its header, its Reload prompt and its navigation in reach, but for as long as a photo is open', async () => {
    const app = createTestAppData();
    await app.db.meta.put({ key: 'photos', value: [photo(1)] });
    await renderRoute('/photos', { app });
    reportNewVersion();
    const all = [
      'Wall',
      'Reload',
      'Add photos',
      'Photo 1 of 1',
      'Groceries',
      'Photos',
      'Holidays',
    ];
    await settleUntil(() => readReach().length === all.length);
    const before = readReach();

    fireEvent.click(screen.getByRole('link', { name: 'Photo 1 of 1' }));
    await settleUntil(() => screen.queryByRole('dialog') !== null);
    const whileOpen = readReach();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await settleUntil(() => screen.queryByRole('dialog') === null);

    expect({ before, whileOpen, after: readReach() }).toEqual({
      before: all,
      whileOpen: ['Favorite', 'Remove', 'Close'],
      after: all,
    });
  });

  // The error page says to pick a view below, which nobody can while the
  // address is a photo's.
  it('has its navigation in reach once the gallery has thrown under an open photo', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const app = createTestAppData();
    const refuse = () => {
      throw new Error('Internal error');
    };
    app.db.meta.hook('reading', refuse);

    await renderRoute(`/photos/${photo(1).id}`, { app });
    await settleUntil(
      () => screen.queryByText('Something went wrong') !== null,
    );
    // The database's own check, as the test ends, reads it too.
    app.db.meta.hook('reading').unsubscribe(refuse);

    expect(readReach()).toEqual(['Wall', 'Groceries', 'Photos', 'Holidays']);
  });

  it('keeps the navigation when a view throws', async () => {
    // React reports the caught error to the console.
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const routeTree: RouteObject[] = [
      {
        // The layout's update prompt reads what AppUpdates provides.
        Component: AppUpdates,
        children: [
          {
            Component: PhoneLayout,
            children: [
              { index: true, Component: Broken, ErrorBoundary: ViewError },
            ],
          },
        ],
      },
    ];

    await renderRoute('/', { routeTree });

    const navigation = screen.getByRole('navigation');
    expect({
      view: screen.getByRole('heading', { level: 1 }).textContent,
      links: within(navigation)
        .getAllByRole('link')
        .map((link) => link.textContent),
    }).toEqual({
      view: 'Something went wrong',
      links: ['Groceries', 'Photos', 'Holidays'],
    });
  });

  // A view without its own boundary would hand its error to RouteError,
  // which replaces the whole layout, navigation included (WEB-9).
  it('gives every phone view its own error boundary', () => {
    const layout = findRoute(
      routes,
      (route) => route.Component === PhoneLayout,
    );
    const views = layout?.children ?? [];

    expect({
      hasViews: views.length > 0,
      unguarded: views
        .filter((view) => !view.ErrorBoundary)
        .map((view) => view.path ?? 'the index view'),
    }).toEqual({ hasViews: true, unguarded: [] });
  });
});

// The phones don't show it, so they don't ask.
describe('the weather', () => {
  it.each([
    { path: WALL_PATH, asked: ['/api/health', '/api/weather'] },
    { path: '/', asked: [] },
  ])('is asked for at /wall alone: $path asks $asked', async (route) => {
    const asked: string[] = [];
    const network: typeof fetch = (input, init) => {
      asked.push(new URL(new Request(input, init).url).pathname);
      return answerHealthy(input, init);
    };

    await renderRoute(route.path, { network });

    expect(asked.toSorted()).toEqual(route.asked);
  });
});

describe('the offline badge', () => {
  it('shows in the phone header while the browser is offline', async () => {
    await renderRoute('/', { isOnline: false });

    const header = screen.getByRole('banner');

    expect(within(header).queryByText('Offline')).not.toBeNull();
  });

  it("shows in the wall's status line while the browser is offline", async () => {
    await renderRoute('/wall', { isOnline: false });

    const line = screen.getByRole('region', { name: 'Status' });

    expect(within(line).queryByText('Offline')).not.toBeNull();
  });
});

describe('the theme', () => {
  // The whole list, so that a theme set before the database has been read,
  // while the page should keep what it was served with, shows too.
  it.each(['/', WALL_PATH])(
    "sets the kept answer's theme on the page's html element at %s, and nothing before that",
    async (path) => {
      const fake = createFakePage();
      const app = createTestAppData();
      await keepTheme(app, 'christmas');

      await renderRoute(path, { page: fake.page, app });
      await settleUntil(() => fake.themes().length > 0);

      expect(fake.themes()).toEqual(['christmas']);
    },
  );

  it('sets default while no answer is kept yet', async () => {
    const fake = createFakePage();

    await renderRoute('/', { page: fake.page });
    await settleUntil(() => fake.themes().length > 0);

    expect(fake.themes()).toEqual(['default']);
  });

  it('follows each new answer without a reload, back to default when no theme shows', async () => {
    const fake = createFakePage();
    const app = createTestAppData();
    await keepTheme(app, 'christmas');
    await renderRoute(WALL_PATH, { page: fake.page, app });
    await settleUntil(() => fake.themes().length > 0);

    await keepTheme(app, 'newyear');
    await settleUntil(() => fake.themes().length > 1);
    await keepTheme(app, null);
    await settleUntil(() => fake.themes().length > 2);

    expect(fake.themes()).toEqual(['christmas', 'newyear', 'default']);
  });

  // A rule can arrive before a version that has its palette, and then
  // themes.css shows the default's colors.
  it('sets a theme that has no palette as it is', async () => {
    const fake = createFakePage();
    const app = createTestAppData();
    await keepTheme(app, 'pi-day');

    await renderRoute('/', { page: fake.page, app });
    await settleUntil(() => fake.themes().length > 0);

    expect(fake.themes()).toEqual(['pi-day']);
  });

  // The view inside the layout says that something went wrong, as it did
  // before the root route's component read the database too.
  it('keeps the layout and its Reload prompt, and the theme the page has, when the database refuses every read', async () => {
    const logError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    const fake = createFakePage();
    const app = createTestAppData();
    const refuse = () => {
      throw new Error('Internal error');
    };
    app.db.meta.hook('reading', refuse);
    await renderRoute('/', { page: fake.page, app });
    await settleUntil(
      () => screen.queryByText('Something went wrong') !== null,
    );

    reportNewVersion();
    // The database's own check, as the test ends, reads it too.
    app.db.meta.hook('reading').unsubscribe(refuse);

    expect({
      hasNavigation: screen.queryByRole('navigation') !== null,
      hasPrompt: reloadButton() !== null,
      themes: fake.themes(),
      saysWhy: logError.mock.calls.some(
        ([message]) => message === 'theme read failed',
      ),
    }).toEqual({
      hasNavigation: true,
      hasPrompt: true,
      themes: [],
      saysWhy: true,
    });
  });

  // Each waits until the kept answer has been read, then compares the whole
  // list, so that a kept theme that takes the page back shows.
  it.each([
    { path: '/', named: 'halloween', kept: 'christmas' },
    { path: WALL_PATH, named: 'halloween', kept: 'christmas' },
    { path: WALL_PATH, named: 'halloween', kept: null },
    // Any path will do, not only the two layouts' first views.
    { path: '/photos', named: 'halloween', kept: 'christmas' },
    // Any key will do, and this one has no palette.
    { path: '/', named: 'pi-day', kept: 'christmas' },
  ])(
    'is $named at $path?theme=$named in development (kept: $kept)',
    async ({ path, named, kept }) => {
      const fake = createFakePage();
      const app = createTestAppData();
      await keepTheme(app, kept);
      const hasReadTheme = watchThemeReads(app);

      await renderRoute(`${path}?theme=${named}`, { page: fake.page, app });
      await settleUntil(hasReadTheme);

      expect(fake.themes()).toEqual([named]);
    },
  );

  it('is the kept one again once a link leads to a path without ?theme=', async () => {
    const fake = createFakePage();
    const app = createTestAppData();
    await keepTheme(app, 'christmas');
    const hasReadTheme = watchThemeReads(app);
    await renderRoute('/?theme=halloween', { page: fake.page, app });
    await settleUntil(hasReadTheme);

    fireEvent.click(screen.getByRole('link', { name: 'Photos' }));
    await settle();

    expect(fake.themes()).toEqual(['halloween', 'christmas']);
  });

  it('is the kept one in a production build, whatever ?theme= names', async () => {
    vi.stubEnv('DEV', false);
    const fake = createFakePage();
    const app = createTestAppData();
    await keepTheme(app, 'christmas');

    await renderRoute('/?theme=halloween', { page: fake.page, app });
    await settleUntil(() => fake.themes().length > 0);

    expect(fake.themes()).toEqual(['christmas']);
  });
});

describe('an unknown path', () => {
  it('shows a "Page not found" heading', async () => {
    await renderRoute('/nowhere');

    const heading = screen.getByRole('heading');

    expect(heading.textContent).toBe('Page not found');
  });
});

describe('a new version', () => {
  it('shows the Reload prompt on the phone only once one is ready', async () => {
    const fake = createFakePage();
    await renderRoute('/', { page: fake.page });
    const hadPrompt = reloadButton() !== null;

    reportNewVersion();

    expect({
      hadPrompt,
      hasPrompt: reloadButton() !== null,
      // The old version keeps running until Reload is tapped.
      toldWorker: pwa.updateServiceWorker.mock.calls.length,
      reloads: fake.reload.mock.calls.length,
    }).toEqual({
      hadPrompt: false,
      hasPrompt: true,
      toldWorker: 0,
      reloads: 0,
    });
  });

  // What the class does shows only in a browser.
  it("has the phone's view take no tap as the prompt comes in above it, and not before", async () => {
    await renderRoute('/');
    const view = screen.getByRole('main');
    const before = view.classList.contains('animate-settle');

    reportNewVersion();

    expect({
      before,
      onceReady: view.classList.contains('animate-settle'),
    }).toEqual({ before: false, onceReady: true });
  });

  it('reloads the phone after Reload, once the new worker takes control', async () => {
    const fake = createFakePage();
    await renderRoute('/', { page: fake.page });
    reportNewVersion();

    fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    const reloadsBeforeControl = fake.reload.mock.calls.length;
    fake.takeControl();

    expect({
      toldWorker: pwa.updateServiceWorker.mock.calls.length,
      reloadsBeforeControl,
      reloads: fake.reload.mock.calls.length,
    }).toEqual({ toldWorker: 1, reloadsBeforeControl: 0, reloads: 1 });
  });

  // Nothing controls a page from a device's first visit, so no
  // controllerchange would come.
  it('reloads at once after Reload when no worker controls the page', async () => {
    const fake = createFakePage({ hasController: false });
    await renderRoute('/', { page: fake.page });
    reportNewVersion();

    fireEvent.click(screen.getByRole('button', { name: 'Reload' }));

    expect(fake.reload).toHaveBeenCalledTimes(1);
  });

  it('reloads the wall without a prompt, once the new worker takes control', async () => {
    const fake = createFakePage();
    await renderRoute(WALL_PATH, { page: fake.page });

    reportNewVersion();
    fake.takeControl();

    expect({
      hasPrompt: reloadButton() !== null,
      reloads: fake.reload.mock.calls.length,
    }).toEqual({ hasPrompt: false, reloads: 1 });
  });

  // A reload would lose a half-typed item. Each wait is a literal, so that a
  // slip in the constant fails the test.
  it('holds a version that is ready on the wall while someone types, until a minute after the last keystroke and not a millisecond less', async () => {
    const fake = createFakePage();
    await renderRoute(WALL_PATH, { page: fake.page });
    fake.type();
    await wait(30_000);
    fake.type();
    reportNewVersion();

    await wait(59_999);
    const toldWorkerTooSoon = pwa.updateServiceWorker.mock.calls.length;
    await wait(1);

    expect({
      toldWorkerTooSoon,
      toldWorker: pwa.updateServiceWorker.mock.calls.length,
    }).toEqual({ toldWorkerTooSoon: 0, toldWorker: 1 });
  });

  it('takes a version that is ready on the wall at once when the last keystroke is a minute old', async () => {
    const fake = createFakePage();
    await renderRoute(WALL_PATH, { page: fake.page });
    fake.type();
    await wait(60_000);

    reportNewVersion();

    expect(pwa.updateServiceWorker).toHaveBeenCalledTimes(1);
  });

  it('still shows the phone its prompt while someone types', async () => {
    const fake = createFakePage();
    await renderRoute('/', { page: fake.page });
    fake.type();

    reportNewVersion();

    expect({
      hasPrompt: reloadButton() !== null,
      toldWorker: pwa.updateServiceWorker.mock.calls.length,
    }).toEqual({ hasPrompt: true, toldWorker: 0 });
  });

  it('leaves no keystroke listener, and no wait after a keystroke, once it unmounts', async () => {
    const fake = createFakePage();
    const keystrokeListeners = watchListeners(fake.page.document, 'input');
    const { unmount } = await renderRoute(WALL_PATH, { page: fake.page });
    const minuteWaits = watchMinuteWaits();
    fake.type();
    const whileMounted = {
      listeners: keystrokeListeners(),
      waits: minuteWaits(),
    };

    unmount();

    expect({
      whileMounted,
      afterUnmount: { listeners: keystrokeListeners(), waits: minuteWaits() },
    }).toEqual({
      whileMounted: { listeners: 1, waits: 1 },
      afterUnmount: { listeners: 0, waits: 0 },
    });
  });

  it('announces the prompt from a live region that was already in the page', async () => {
    await renderRoute('/');
    const region = promptRegion();
    const textBefore = region?.textContent;

    reportNewVersion();

    expect({
      textBefore,
      isSameRegion: promptRegion() === region,
      holdsReload:
        region !== undefined &&
        within(region).queryByRole('button', { name: 'Reload' }) !== null,
    }).toEqual({ textBefore: '', isSameRegion: true, holdsReload: true });
  });

  // Both the wall's own effect and the error page take the new version, and
  // the page reloads once.
  it('still reloads the wall once after the wall page throws', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const fake = createFakePage();
    await renderRoute(WALL_PATH, {
      page: fake.page,
      routeTree: withBrokenRoute(isWallRoute),
    });

    reportNewVersion();
    fake.takeControl();

    expect({
      heading: screen.getByRole('heading').textContent,
      reloads: fake.reload.mock.calls.length,
    }).toEqual({ heading: 'Something went wrong', reloads: 1 });
  });

  // The error page replaces the layout and its prompt, and a broken page has
  // nothing to keep.
  it('reloads the phone without a prompt after its layout throws', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const fake = createFakePage();
    await renderRoute('/', {
      page: fake.page,
      routeTree: withBrokenRoute(isPhoneLayout),
    });

    reportNewVersion();
    fake.takeControl();

    expect({
      heading: screen.getByRole('heading').textContent,
      reloads: fake.reload.mock.calls.length,
    }).toEqual({ heading: 'Something went wrong', reloads: 1 });
  });

  it('logs a registration that fails', async () => {
    const logError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    const failure = new TypeError('Failed to register a ServiceWorker');
    await renderRoute('/');

    act(() => {
      pwa.options.onRegisterError?.(failure);
    });

    expect(logError).toHaveBeenCalledWith(
      'service worker registration failed',
      failure,
    );
  });

  it('asks the server for one every hour', async () => {
    const registration = { update: vi.fn(() => Promise.resolve()) };
    await renderRoute(WALL_PATH);
    finishRegistration(registration);

    await act(() => vi.advanceTimersByTimeAsync(2 * UPDATE_CHECK_MS));

    expect(registration.update).toHaveBeenCalledTimes(2);
  });

  it('asks the server for one when the page becomes visible, not when it hides', async () => {
    const fake = createFakePage();
    const registration = { update: vi.fn(() => Promise.resolve()) };
    await renderRoute('/', { page: fake.page });
    finishRegistration(registration);

    fake.setVisibility('hidden');
    fake.setVisibility('visible');

    expect(registration.update).toHaveBeenCalledTimes(1);
  });

  it('keeps asking after a check that gets no answer, and warns', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const registration = {
      update: vi
        .fn<() => Promise<void>>()
        .mockRejectedValueOnce(new TypeError('Failed to update'))
        .mockResolvedValue(undefined),
    };
    await renderRoute(WALL_PATH);
    finishRegistration(registration);

    await act(() => vi.advanceTimersByTimeAsync(2 * UPDATE_CHECK_MS));

    expect({
      checks: registration.update.mock.calls.length,
      warnings: warn.mock.calls.length,
    }).toEqual({ checks: 2, warnings: 1 });
  });

  it('stops asking once it unmounts', async () => {
    const fake = createFakePage();
    const registration = { update: vi.fn(() => Promise.resolve()) };
    const { unmount } = await renderRoute(WALL_PATH, { page: fake.page });
    finishRegistration(registration);

    unmount();
    await act(() => vi.advanceTimersByTimeAsync(UPDATE_CHECK_MS));
    fake.setVisibility('hidden');
    fake.setVisibility('visible');

    expect(registration.update).not.toHaveBeenCalled();
  });
});
