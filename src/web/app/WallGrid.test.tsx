import { act, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import {
  ConnectivityContext,
  createConnectivity,
} from '../data/connectivity.ts';
import { comesBefore } from '../features/grocery/test-support.tsx';
import { type WallCardSpec, WallGrid } from './WallGrid.tsx';

// Longer than the card transition, so an exit animation has finished.
const TRANSITION_DONE_MS = 1_000;
const FALLBACK_TEXT = 'This card stopped working.';
const FULL_SCREEN_FALLBACK_TEXT =
  'This view stopped working. Close it and try again.';
const LINE_FALLBACK_TEXT = 'The status line stopped working.';

function testCard(title: string, isExpandable = true): WallCardSpec {
  return {
    id: title.toLowerCase(),
    title,
    placement: '',
    Content: () => <p>Content of {title}</p>,
    isExpandable,
  };
}

const CARDS = [
  testCard('One'),
  testCard('Two'),
  testCard('Three'),
  testCard('Four', false),
] as const;

const FULL_BLEED: WallCardSpec = { ...CARDS[0], isFullBleed: true };
const TITLE_HIDDEN: WallCardSpec = { ...CARDS[0], isTitleHidden: true };
const WITH_A_BANNER: WallCardSpec = {
  ...CARDS[0],
  Banner: () => <button type="button">Banner of One</button>,
};

function Broken(): never {
  throw new Error('broken card');
}

function renderGrid({
  cards = CARDS,
  status = <p>All is well</p>,
  isOnline = true,
}: {
  cards?: readonly WallCardSpec[];
  status?: ReactNode;
  isOnline?: boolean;
} = {}): void {
  const connectivity = createConnectivity({
    navigator: { onLine: isOnline },
    addEventListener: () => undefined,
  });
  render(
    <ConnectivityContext value={connectivity}>
      <WallGrid cards={cards} status={status} />
    </ConnectivityContext>,
  );
}

/** The cards' titles in there: those on the screen, and those for screen readers alone. */
function readTitles(place: HTMLElement) {
  const titles = within(place).getAllByRole('heading', { level: 2 });
  const read = (isForScreenReaders: boolean) =>
    titles
      .filter(
        (title) => title.classList.contains('sr-only') === isForScreenReaders,
      )
      .map((title) => title.textContent);
  return { onTheScreen: read(false), forScreenReaders: read(true) };
}

/** What an element holds, each child as its tag and its text. */
function readChildren(parent: Element | null | undefined): string[] {
  return Array.from(
    parent?.children ?? [],
    ({ tagName, textContent }) => `${tagName} ${textContent}`,
  );
}

async function advance(ms: number): Promise<void> {
  await act(() => vi.advanceTimersByTimeAsync(ms));
}

// One fake clock for the whole file. jsdom runs animation frames on an
// interval it creates once, on whichever clock is installed then, and Motion
// keeps one frame loop for the page, so a clock swapped out between tests
// would leave later tests without frames.
beforeAll(() => {
  vi.useFakeTimers();
});

afterAll(() => {
  vi.useRealTimers();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('WallGrid', () => {
  it('opens a card full screen with its Close button focused', () => {
    renderGrid();

    fireEvent.click(screen.getByRole('button', { name: 'One' }));

    const dialog = screen.getByRole('dialog', { name: 'One' });
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Close' }),
    );
    expect(dialog.textContent).toContain('Content of One');
  });

  it('shows a card with a FullContent full screen in its place, and its Content on the grid', () => {
    renderGrid({
      cards: [
        { ...CARDS[0], FullContent: () => <p>All of One</p> },
        ...CARDS.slice(1),
      ],
    });
    const texts = ['Content of One', 'All of One'];

    fireEvent.click(screen.getByRole('button', { name: 'One' }));

    const dialog = screen.getByRole('dialog', { name: 'One' });
    const grid = screen.getByRole('main');
    expect({
      fullScreen: texts.filter(
        (text) => within(dialog).queryByText(text) !== null,
      ),
      onTheGrid: texts.filter(
        (text) => within(grid).queryByText(text) !== null,
      ),
    }).toEqual({ fullScreen: ['All of One'], onTheGrid: ['Content of One'] });
  });

  it('closes the full-screen card and returns focus to the card', async () => {
    renderGrid();
    const card = screen.getByRole('button', { name: 'One' });
    fireEvent.click(card);

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await advance(TRANSITION_DONE_MS);

    expect({
      isDialogGone: screen.queryByRole('dialog') === null,
      isCardFocused: document.activeElement === card,
    }).toEqual({ isDialogGone: true, isCardFocused: true });
  });

  it('closes the full-screen card with Escape', async () => {
    renderGrid();
    fireEvent.click(screen.getByRole('button', { name: 'One' }));

    fireEvent.keyDown(screen.getByRole('button', { name: 'Close' }), {
      key: 'Escape',
    });
    await advance(TRANSITION_DONE_MS);

    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('makes the grid inert while a card is open', () => {
    renderGrid();

    fireEvent.click(screen.getByRole('button', { name: 'One' }));

    expect(screen.getByRole('main').hasAttribute('inert')).toBe(true);
  });

  it('shows the offline badge in the full-screen view', () => {
    renderGrid({ isOnline: false });

    fireEvent.click(screen.getByRole('button', { name: 'One' }));

    const dialog = screen.getByRole('dialog', { name: 'One' });
    expect(within(dialog).getByRole('status').textContent).toBe('Offline');
  });

  it('keeps the other cards up when one throws', () => {
    // React reports the caught error to the console.
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    renderGrid({
      cards: [{ ...CARDS[0], Content: Broken }, ...CARDS.slice(1)],
    });

    expect({
      fallbacks: screen.getAllByText(FALLBACK_TEXT).length,
      cards: screen.getAllByText(/^Content of/).map((p) => p.textContent),
    }).toEqual({
      fallbacks: 1,
      cards: ['Content of Two', 'Content of Three', 'Content of Four'],
    });
  });

  it('brings a card that threw back with Try again', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let isBroken = true;
    function Flaky() {
      if (isBroken) throw new Error('flaky card');
      return <p>Content of One</p>;
    }
    renderGrid({ cards: [{ ...CARDS[0], Content: Flaky }, ...CARDS.slice(1)] });
    isBroken = false;

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(
      screen.getAllByText(/^Content of/).map((p) => p.textContent),
    ).toEqual([
      'Content of One',
      'Content of Two',
      'Content of Three',
      'Content of Four',
    ]);
  });

  it('keeps Close in the full-screen view when the content throws there', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let isBroken = false;
    function Fragile() {
      if (isBroken) throw new Error('fragile card');
      return <p>Content of One</p>;
    }
    renderGrid({
      cards: [{ ...CARDS[0], Content: Fragile }, ...CARDS.slice(1)],
    });
    isBroken = true;

    fireEvent.click(screen.getByRole('button', { name: 'One' }));

    const dialog = screen.getByRole('dialog', { name: 'One' });
    expect({
      hasFallback:
        within(dialog).queryByText(FULL_SCREEN_FALLBACK_TEXT) !== null,
      hasClose:
        within(dialog).queryByRole('button', { name: 'Close' }) !== null,
    }).toEqual({ hasFallback: true, hasClose: true });
  });
});

describe('a full-bleed card', () => {
  it('has its title for screen readers alone, on the grid and full screen, beside a card that shows its own', () => {
    renderGrid({ cards: [FULL_BLEED, CARDS[1]] });

    fireEvent.click(screen.getByRole('button', { name: 'One' }));

    expect({
      grid: readTitles(screen.getByRole('main')),
      fullScreen: readTitles(screen.getByRole('dialog', { name: 'One' })),
    }).toEqual({
      grid: { onTheScreen: ['Two'], forScreenReaders: ['One'] },
      fullScreen: { onTheScreen: [], forScreenReaders: ['One'] },
    });
  });

  // With no content to know it by, the title is all that says which card it is.
  it('shows its title once it has stopped working, as every other card does', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    renderGrid({ cards: [{ ...FULL_BLEED, Content: Broken }] });

    expect(readTitles(screen.getByRole('main'))).toEqual({
      onTheScreen: ['One'],
      forScreenReaders: [],
    });
  });
});

describe('a card whose title the grid hides', () => {
  it('has its title for screen readers alone on the grid, and shows it full screen', () => {
    renderGrid({ cards: [TITLE_HIDDEN, CARDS[1]] });

    fireEvent.click(screen.getByRole('button', { name: 'One' }));

    expect({
      grid: readTitles(screen.getByRole('main')),
      fullScreen: readTitles(screen.getByRole('dialog', { name: 'One' })),
    }).toEqual({
      grid: { onTheScreen: ['Two'], forScreenReaders: ['One'] },
      fullScreen: { onTheScreen: ['One'], forScreenReaders: [] },
    });
  });

  it('shows its title once it has stopped working', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    renderGrid({ cards: [{ ...TITLE_HIDDEN, Content: Broken }] });

    expect(readTitles(screen.getByRole('main'))).toEqual({
      onTheScreen: ['One'],
      forScreenReaders: [],
    });
  });
});

describe("a card's banner", () => {
  // Of two that lie at one place, the last in the page is on top.
  it('takes a tap in the place of the button that covers the card, and opens nothing, where a tap on the card opens it', () => {
    renderGrid({ cards: [WITH_A_BANNER, CARDS[1]] });
    const card = screen.getByRole('button', { name: 'One' });
    const banner = screen.getByRole('button', { name: 'Banner of One' });

    fireEvent.click(banner);
    const afterTheBanner = screen.queryByRole('dialog');
    fireEvent.click(card);

    expect({
      isOnTop: comesBefore(card, banner),
      afterTheBanner,
      afterTheCard: screen.queryByRole('dialog', { name: 'One' }) !== null,
    }).toEqual({ isOnTop: true, afterTheBanner: null, afterTheCard: true });
  });

  it('is between the title and Close on the open card', () => {
    renderGrid({ cards: [WITH_A_BANNER, CARDS[1]] });

    fireEvent.click(screen.getByRole('button', { name: 'One' }));

    const dialog = screen.getByRole('dialog', { name: 'One' });
    const title = within(dialog).getByRole('heading', { level: 2 });
    expect(readChildren(title.parentElement)).toEqual([
      'H2 One',
      'DIV Banner of One',
      'DIV Close',
    ]);
  });

  it('adds no element to a card that has none, on the grid or open', () => {
    renderGrid({ cards: [WITH_A_BANNER, CARDS[1]] });
    const card = screen.getByRole('region', { name: 'Two' });
    const onTheGrid = readChildren(card);

    fireEvent.click(screen.getByRole('button', { name: 'Two' }));

    const dialog = screen.getByRole('dialog', { name: 'Two' });
    expect({
      onTheGrid,
      header: readChildren(dialog.firstElementChild),
    }).toEqual({
      onTheGrid: ['H2 Two', 'P Content of Two', 'BUTTON '],
      header: ['H2 Two', 'DIV Close'],
    });
  });

  it('goes by itself when it throws, on the grid and on the open card, and leaves the card as it is', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    renderGrid({ cards: [{ ...CARDS[0], Banner: Broken }, CARDS[1]] });
    const card = screen.getByRole('region', { name: 'One' });
    const onTheGrid = card.textContent;

    fireEvent.click(screen.getByRole('button', { name: 'One' }));

    expect({
      onTheGrid,
      open: screen.getByRole('dialog', { name: 'One' }).textContent,
    }).toEqual({
      onTheGrid: 'OneContent of One',
      open: 'OneCloseContent of One',
    });
  });
});

describe('the status line', () => {
  const readLine = () =>
    screen.getByRole('region', { name: 'Status' }).textContent;

  it('has what it is given, in a region named Status', () => {
    renderGrid({ status: <p>Server and database OK</p> });

    expect(readLine()).toBe('Server and database OK');
  });

  it('is as inert as the grid while a card is open', () => {
    renderGrid();
    const line = screen.getByRole('region', { name: 'Status' });

    fireEvent.click(screen.getByRole('button', { name: 'One' }));

    expect(line.closest('[inert]')).not.toBeNull();
  });

  it('says so when it stops working, and leaves every card up', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    renderGrid({ status: <Broken /> });

    expect({
      line: readLine(),
      cards: screen.getAllByText(/^Content of/).length,
    }).toEqual({ line: LINE_FALLBACK_TEXT, cards: CARDS.length });
  });
});
