import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SentRequest } from '../../data/fake-server.ts';
import { readMeta } from '../../data/grocery-db.ts';
import type { LocalSession } from '../../data/local-session.ts';
import type { TestAppData } from '../../data/test-app-data.ts';
import { fakeTimersForDexie } from '../../data/test-support.ts';
import { ShoppingBanner } from './ShoppingBanner.tsx';
import {
  CORNER_MARKET,
  createSyncedTestApp,
  FARM_STAND,
  fillTheDisk,
  passTime,
  renderInApp,
  settles,
  settleUntil,
} from './test-support.tsx';

const SHOPPING = 'Shopping';
const WERE_HOME = "We're home";
const NOT_SAVED = "That change couldn't be saved on this device. Try again.";

// The banner keeps its place for half a second after the tap, and looks at the
// clock every minute: a millisecond short of each, and the one that completes
// it, as literals.
const JUST_UNDER_HALF_A_SECOND = 499;
const JUST_UNDER_A_MINUTE = 59_999;
const THE_LAST_MS = 1;
// From the test clock's start to a millisecond before the first session below
// runs out.
const UNTIL_JUST_BEFORE_THE_END_MS = 7_048_940;

// The sessions that two phones started, one after the other.
const FIRST: LocalSession = {
  id: '01a222e9-5c3e-7b18-9a47-3d8f1e6c2b05',
  storeId: CORNER_MARKET.id,
  expiresAt: '2026-11-28T18:07:28.941Z',
};
const NEXT: LocalSession = {
  id: '01a222ea-90c7-7d52-8e6b-f4a1c7093d58',
  storeId: FARM_STAND.id,
  expiresAt: '2026-11-28T18:08:48.102Z',
};

/** A device whose last sync brought the first session, and the store where it is. */
async function createAppWithSession(): Promise<TestAppData> {
  const app = await createSyncedTestApp([], [CORNER_MARKET]);
  app.server.putSession(FIRST);
  await app.syncOnce();
  return app;
}

/** The banner as a screen reader finds it, or null. */
function queryBanner(): HTMLElement | null {
  return screen.queryByRole('region', { name: SHOPPING });
}

function findBanner(): Promise<HTMLElement> {
  return screen.findByRole('region', { name: SHOPPING });
}

/** What the banner shows, and which part of it is an alert. */
function readBanner(banner: HTMLElement) {
  return {
    text: banner.textContent,
    alert: within(banner).getByRole('alert').textContent,
  };
}

function getWereHome(banner: HTMLElement): HTMLElement {
  return within(banner).getByRole('button', { name: WERE_HOME });
}

/** The ends of shopping that the server has been sent. */
function endsSent({ server }: TestAppData): SentRequest[] {
  return server.requests.filter(({ kind }) => kind === 'endShopping');
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('ShoppingBanner', () => {
  it("shows nothing until a sync brings a session, and then where one of us is shopping and We're home, and settles", async () => {
    const app = await createSyncedTestApp([], [CORNER_MARKET]);
    const { container } = renderInApp(<ShoppingBanner />, app);
    const partsBefore = container.childElementCount;
    app.server.putSession(FIRST);

    await app.syncOnce();

    const banner = await findBanner();
    expect({
      partsBefore,
      ...readBanner(banner),
      isSettling: settles(banner),
    }).toEqual({
      partsBefore: 0,
      text: "Shopping at Corner Market.Call before adding urgent items.We're home",
      alert: '',
      isSettling: true,
    });
  });

  it("names no store that this device doesn't have", async () => {
    const app = await createSyncedTestApp([], [CORNER_MARKET]);
    app.server.putSession(NEXT);
    await app.syncOnce();
    renderInApp(<ShoppingBanner />, app);

    const banner = await findBanner();

    expect(readBanner(banner).text).toBe(
      "One of us is shopping.Call before adding urgent items.We're home",
    );
  });

  it("goes at the tap on We're home, before the server has heard, and ends the session there with the next sync", async () => {
    const app = await createAppWithSession();
    renderInApp(<ShoppingBanner />, app);

    fireEvent.click(getWereHome(await findBanner()));

    await waitFor(() => {
      expect(queryBanner()).toBeNull();
    });
    const sentAtTheTap = endsSent(app);
    await app.syncOnce();
    expect({
      sentAtTheTap,
      sent: endsSent(app),
      banner: queryBanner(),
    }).toEqual({
      sentAtTheTap: [],
      sent: [{ kind: 'endShopping', id: FIRST.id }],
      banner: null,
    });
  });

  // Under it lies the button that opens the card.
  it("keeps its place for half a second after the tap on We're home, unseen, with a button that does nothing", async () => {
    const app = await createAppWithSession();
    const end = vi.spyOn(app.actions, 'endSession');
    fakeTimersForDexie();
    renderInApp(<ShoppingBanner />, app);
    await settleUntil(() => queryBanner() !== null);
    const banner = screen.getByRole('region', { name: SHOPPING });
    const button = getWereHome(banner);
    fireEvent.click(button);
    await settleUntil(() => queryBanner() === null);

    passTime(JUST_UNDER_HALF_A_SECOND);
    fireEvent.click(button);
    const before = {
      isInPlace: banner.isConnected,
      isUnseen: banner.classList.contains('opacity-0'),
      ends: end.mock.calls,
    };
    passTime(THE_LAST_MS);

    expect({ before, isInPlace: banner.isConnected }).toEqual({
      before: { isInPlace: true, isUnseen: true, ends: [[FIRST.id]] },
      isInPlace: false,
    });
  });

  it("stays when the end can't be saved on this device, and says so in its second line's place until a tap that goes through", async () => {
    const app = await createAppWithSession();
    renderInApp(<ShoppingBanner />, app);
    const banner = await findBanner();
    const makeRoom = fillTheDisk(app, 'meta');
    fireEvent.click(getWereHome(banner));
    await within(banner).findByText(NOT_SAVED);
    const unsaved = {
      isShown:
        queryBanner() === banner && !banner.classList.contains('opacity-0'),
      ...readBanner(banner),
    };
    makeRoom();

    fireEvent.click(getWereHome(banner));

    await waitFor(() => {
      expect(queryBanner()).toBeNull();
    });
    expect({
      unsaved,
      ended: await readMeta(app.db, 'endedSessions'),
    }).toEqual({
      unsaved: {
        isShown: true,
        text: `Shopping at Corner Market.${NOT_SAVED}We're home`,
        alert: NOT_SAVED,
      },
      ended: [FIRST.id],
    });
  });

  it("comes anew for the next session, and says nothing of the last one's end", async () => {
    const app = await createAppWithSession();
    app.server.putStore(FARM_STAND);
    renderInApp(<ShoppingBanner />, app);
    const first = await findBanner();
    const makeRoom = fillTheDisk(app, 'meta');
    fireEvent.click(getWereHome(first));
    await within(first).findByText(NOT_SAVED);
    makeRoom();
    app.server.putSession(NEXT);

    await app.syncOnce();

    await screen.findByText('Shopping at Farm Stand.');
    const next = screen.getByRole('region', { name: SHOPPING });
    expect({ isAnother: next !== first, ...readBanner(next) }).toEqual({
      isAnother: true,
      text: "Shopping at Farm Stand.Call before adding urgent items.We're home",
      alert: '',
    });
  });

  it("stays to the session's last millisecond", async () => {
    const app = await createAppWithSession();
    fakeTimersForDexie();
    renderInApp(<ShoppingBanner />, app);
    await settleUntil(() => queryBanner() !== null);
    const banner = screen.getByRole('region', { name: SHOPPING });
    app.clock.advance(UNTIL_JUST_BEFORE_THE_END_MS);

    passTime(JUST_UNDER_A_MINUTE + THE_LAST_MS);

    expect(queryBanner()).toBe(banner);
  });

  it('goes once the session has run out, at the next look at the clock, a minute after the last one, with no sync', async () => {
    const app = await createAppWithSession();
    fakeTimersForDexie();
    renderInApp(<ShoppingBanner />, app);
    await settleUntil(() => queryBanner() !== null);
    const banner = screen.getByRole('region', { name: SHOPPING });
    app.clock.advance(UNTIL_JUST_BEFORE_THE_END_MS + THE_LAST_MS);

    passTime(JUST_UNDER_A_MINUTE);
    const isThereBeforeTheLook = queryBanner() === banner;
    passTime(THE_LAST_MS);

    expect({ isThereBeforeTheLook, isInPlace: banner.isConnected }).toEqual({
      isThereBeforeTheLook: true,
      isInPlace: false,
    });
  });
});
