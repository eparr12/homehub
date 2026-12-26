import { act, fireEvent, render, screen } from '@testing-library/react';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import type { RadarLoop } from '../../data/weather-answer.ts';
import { Radar } from './Radar.tsx';

const MAP_PATH = '/media/weather/map.webp';
const STEP_MS = 100;

/** A radar with a picture from each of these times of an evening at home in New York, and none of the next hour. */
function radarOf(...times: readonly string[]): RadarLoop {
  return { mapPath: MAP_PATH, frames: picturesOf(...times) };
}

function picturesOf(...times: readonly string[]): RadarLoop['frames'] {
  return times.map((time) => ({
    at: `2026-12-23T${time}-05:00`,
    path: pathOf(time),
  }));
}

function pathOf(time: string): string {
  return `/media/weather/${time}.webp`;
}

const RADAR = radarOf('22:29:48', '22:35:12', '22:39:27');
// What one sees of each: its picture alone, and its time.
const FIRST = [pathOf('22:29:48'), '10:29 PM'];
const SECOND = [pathOf('22:35:12'), '10:35 PM'];
const NEWEST = [pathOf('22:39:27'), '10:39 PM'];

/** What one sees over the map: each picture that isn't transparent, and the time that the radar says. */
function readShown(): readonly (string | null)[] {
  const region = screen.getByRole('region', { name: 'Radar' });
  const [, ...frames] = region.querySelectorAll('img');
  return [
    ...frames
      .filter((frame) => !frame.classList.contains('opacity-0'))
      .map((frame) => frame.getAttribute('src')),
    region.textContent,
  ];
}

/** The path of each picture in the page, the map's first. */
function listPaths(): readonly (string | null)[] {
  return [...document.querySelectorAll('img')].map((image) =>
    image.getAttribute('src'),
  );
}

/** Says of these pictures what a browser says of one that it can't load. */
function failToLoad(...paths: readonly string[]): void {
  for (const path of paths) {
    const image = document.querySelector(`img[src="${path}"]`);
    if (image === null) throw new Error(`${path} isn't in the page`);
    fireEvent.error(image);
  }
}

/**
 * Moves the clock on in steps shorter than a turn, because React draws what a
 * timer changed only as act() ends, and the next turn begins only then.
 */
async function moveOn(ms: number): Promise<void> {
  let left = ms;
  do {
    const step = Math.min(left, STEP_MS);
    await act(() => vi.advanceTimersByTimeAsync(step));
    left -= step;
  } while (left > 0);
}

// jsdom has no matchMedia. Motion asks once for the page, at its first use, and
// then only listens.
const motionPreference = {
  matches: false,
  tellMotion: () => undefined as unknown,
};

function preferReducedMotion(isPreferred: boolean): void {
  motionPreference.matches = isPreferred;
  motionPreference.tellMotion();
}

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: () => ({
      get matches() {
        return motionPreference.matches;
      },
      addEventListener: (_event: string, listener: () => unknown) => {
        motionPreference.tellMotion = listener;
      },
    }),
  });
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv('TZ', 'America/New_York');
});

afterEach(() => {
  preferReducedMotion(false);
  document.documentElement.removeAttribute('data-theme');
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('Radar', () => {
  // The times as literals, so that a slip in the code's own fails a test.
  it('shows each picture for 0.4 s and the newest for 2 s, one at a time with its time, from the oldest on and round again', async () => {
    render(<Radar radar={RADAR} />);

    const seen: unknown[] = [];
    let sinceStart = 0;
    for (const ms of [0, 399, 400, 799, 800, 2_799, 2_800, 3_200]) {
      await moveOn(ms - sinceStart);
      sinceStart = ms;
      seen.push([ms, ...readShown()]);
    }

    expect(seen).toEqual([
      [0, ...FIRST],
      [399, ...FIRST],
      [400, ...SECOND],
      [799, ...SECOND],
      [800, ...NEWEST],
      [2_799, ...NEWEST],
      [2_800, ...FIRST],
      [3_200, ...SECOND],
    ]);
  });

  // jsdom draws nothing, so this and the next two read a class.
  it('has the map and every picture in the page from the start, one over the other, each filling the panel', () => {
    render(<Radar radar={RADAR} />);

    const filling = document.querySelectorAll(
      'img.absolute.inset-0.size-full.object-cover',
    );

    expect([...filling].map((image) => image.getAttribute('src'))).toEqual([
      MAP_PATH,
      ...RADAR.frames.map(({ path }) => path),
    ]);
  });

  it('lets the map through the picture that shows', () => {
    render(<Radar radar={RADAR} />);

    const throughs = document.querySelectorAll('img.opacity-85');

    expect([...throughs].map((image) => image.getAttribute('src'))).toEqual([
      pathOf('22:29:48'),
    ]);
  });

  it('has the map gray on a light theme, and inverted and a little darker too as a dark one takes its place', async () => {
    const style = document.createElement('style');
    style.textContent = `
      [data-theme='day'] { color-scheme: light; }
      [data-theme='night'] { color-scheme: dark; }
    `;
    document.head.append(style);
    const setTheme = (theme: string) => {
      document.documentElement.setAttribute('data-theme', theme);
    };
    const readFilters = () =>
      ['brightness-90', 'grayscale', 'invert'].filter((filter) =>
        document.querySelector('img')?.classList.contains(filter),
      );

    setTheme('day');
    render(<Radar radar={RADAR} />);
    const byDay = readFilters();
    setTheme('night');
    await moveOn(0);
    const byNight = readFilters();
    style.remove();

    expect({ byDay, byNight }).toEqual({
      byDay: ['grayscale'],
      byNight: ['brightness-90', 'grayscale', 'invert'],
    });
  });

  it('names the map alone for screen readers', () => {
    render(<Radar radar={RADAR} />);

    const images = screen.getAllByRole('img');

    expect(images.map((image) => image.getAttribute('alt'))).toEqual([
      'Rain and snow within 75 miles of home, on a map',
    ]);
  });

  it('stands still on the newest picture for anyone who prefers reduced motion', async () => {
    // Motion's own, in development alone, of what the test asks for.
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    preferReducedMotion(true);
    render(<Radar radar={RADAR} />);
    const atTheStart = readShown();

    await moveOn(10_000);

    expect([atTheStart, readShown()]).toEqual([NEWEST, NEWEST]);
  });

  it('leaves no timer behind', async () => {
    const { unmount } = render(<Radar radar={RADAR} />);
    await moveOn(400);

    unmount();

    expect(vi.getTimerCount()).toBe(0);
  });

  it('looks at no theme that comes once it has gone', async () => {
    const { unmount } = render(<Radar radar={RADAR} />);
    const readStyle = vi.spyOn(window, 'getComputedStyle');

    unmount();
    document.documentElement.setAttribute('data-theme', 'night');
    await moveOn(0);

    expect(readStyle).not.toHaveBeenCalled();
  });
});

describe('Radar, with the next hour', () => {
  const BOTH_HOURS: RadarLoop = {
    ...RADAR,
    ahead: picturesOf('22:44:27', '22:49:27', '22:54:27'),
  };
  const SOONEST = [pathOf('22:44:27'), '10:44 PM · forecast'];
  const SOON = [pathOf('22:49:27'), '10:49 PM · forecast'];
  const LAST = [pathOf('22:54:27'), '10:54 PM · forecast'];

  /** How far the pictures hide the map that aren't transparent. */
  function readOpacities(): readonly string[] {
    const shown = 'section > img:not(.opacity-0):not([alt^="Rain"])';
    return [...document.querySelectorAll(shown)].flatMap(({ classList }) =>
      [...classList].filter((name) => name.startsWith('opacity-')),
    );
  }

  /** What one sees at each of these times after the start. */
  async function watch(times: readonly number[]): Promise<readonly unknown[]> {
    const seen: unknown[] = [];
    let sinceStart = 0;
    for (const ms of times) {
      await moveOn(ms - sinceStart);
      sinceStart = ms;
      seen.push([ms, ...readShown(), ...readOpacities()]);
    }
    return seen;
  }

  it('goes on from the newest to what is still to come, fainter and called a forecast, for 0.4 s each and 2 s on the last, and round again', async () => {
    render(<Radar radar={BOTH_HOURS} />);

    const seen = await watch([
      0, 400, 800, 2_799, 2_800, 3_199, 3_200, 3_599, 3_600, 5_599, 5_600,
      6_000,
    ]);

    expect(seen).toEqual([
      [0, ...FIRST, 'opacity-85'],
      [400, ...SECOND, 'opacity-85'],
      [800, ...NEWEST, 'opacity-85'],
      [2_799, ...NEWEST, 'opacity-85'],
      [2_800, ...SOONEST, 'opacity-60'],
      [3_199, ...SOONEST, 'opacity-60'],
      [3_200, ...SOON, 'opacity-60'],
      [3_599, ...SOON, 'opacity-60'],
      [3_600, ...LAST, 'opacity-60'],
      [5_599, ...LAST, 'opacity-60'],
      [5_600, ...FIRST, 'opacity-85'],
      [6_000, ...SECOND, 'opacity-85'],
    ]);
  });

  // As the server answers while nobody can say how the rain moves.
  it('starts again after the newest when there is nothing to come', async () => {
    render(<Radar radar={{ ...RADAR, ahead: [] }} />);

    const seen = await watch([800, 2_799, 2_800]);

    expect(seen).toEqual([
      [800, ...NEWEST, 'opacity-85'],
      [2_799, ...NEWEST, 'opacity-85'],
      [2_800, ...FIRST, 'opacity-85'],
    ]);
  });

  it('has every picture of both hours in the page from the start', () => {
    render(<Radar radar={BOTH_HOURS} />);

    expect(listPaths()).toEqual([
      MAP_PATH,
      ...['22:29:48', '22:35:12', '22:39:27'].map(pathOf),
      ...['22:44:27', '22:49:27', '22:54:27'].map(pathOf),
    ]);
  });

  it("leaves out one that can't be loaded, and rests on the last that can", async () => {
    render(<Radar radar={BOTH_HOURS} />);

    failToLoad(pathOf('22:44:27'), pathOf('22:54:27'));
    const seen = await watch([2_799, 2_800, 4_799, 4_800]);

    expect(seen).toEqual([
      [2_799, ...NEWEST, 'opacity-85'],
      [2_800, ...SOON, 'opacity-60'],
      [4_799, ...SOON, 'opacity-60'],
      [4_800, ...FIRST, 'opacity-85'],
    ]);
  });

  it('leaves nothing, and no timer, once no picture of the last hour can be loaded, though those to come can', () => {
    const { container } = render(<Radar radar={BOTH_HOURS} />);

    failToLoad(...RADAR.frames.map(({ path }) => path));

    expect({
      page: container.innerHTML,
      timers: vi.getTimerCount(),
    }).toEqual({ page: '', timers: 0 });
  });

  it('stands still on the newest, and not on the last, for anyone who prefers reduced motion', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    preferReducedMotion(true);
    render(<Radar radar={BOTH_HOURS} />);

    const seen = await watch([0, 10_000]);

    expect(seen).toEqual([
      [0, ...NEWEST, 'opacity-85'],
      [10_000, ...NEWEST, 'opacity-85'],
    ]);
  });
});

describe('Radar, when a new answer comes', () => {
  it('goes on from the picture that shows, and has the new one in its turn', async () => {
    const { rerender } = render(<Radar radar={RADAR} />);
    await moveOn(1_000);

    rerender(<Radar radar={radarOf('22:35:12', '22:39:27', '22:44:51')} />);
    const seen = [readShown()];
    for (const ms of [400, 1_999, 1]) {
      await moveOn(ms);
      seen.push(readShown());
    }

    const newest = [pathOf('22:44:51'), '10:44 PM'];
    expect(seen).toEqual([NEWEST, newest, newest, SECOND]);
  });

  // The wall asks each minute, and the server has a new one every five.
  it('keeps to its times when the answer brings the same pictures', async () => {
    const { rerender } = render(<Radar radar={RADAR} />);
    await moveOn(300);

    rerender(<Radar radar={structuredClone(RADAR)} />);
    await moveOn(99);
    const before = readShown();
    await moveOn(1);

    expect([before, readShown()]).toEqual([FIRST, SECOND]);
  });

  it('keeps the element of each picture that was there, so that none loads again', () => {
    const { rerender } = render(<Radar radar={RADAR} />);
    const before = new Set(document.querySelectorAll('img'));

    rerender(<Radar radar={radarOf('22:35:12', '22:39:27', '22:44:51')} />);

    const kept = [...document.querySelectorAll('img')].filter((image) =>
      before.has(image),
    );
    expect(kept.map((image) => image.getAttribute('src'))).toEqual([
      MAP_PATH,
      pathOf('22:35:12'),
      pathOf('22:39:27'),
    ]);
  });

  it('starts again from the oldest when the picture that shows is gone', async () => {
    const { rerender } = render(<Radar radar={RADAR} />);
    await moveOn(800);

    rerender(<Radar radar={radarOf('22:29:48', '22:35:12')} />);
    const seen = [readShown()];
    await moveOn(400);
    seen.push(readShown());

    expect(seen).toEqual([FIRST, SECOND]);
  });
});

describe('Radar, when a picture is missing', () => {
  it("leaves one that can't be loaded out of the loop", async () => {
    render(<Radar radar={RADAR} />);

    failToLoad(pathOf('22:35:12'));
    const seen = [readShown()];
    for (const ms of [400, 2_000]) {
      await moveOn(ms);
      seen.push(readShown());
    }

    expect(seen).toEqual([FIRST, NEWEST, FIRST]);
    expect(listPaths()).toEqual([
      MAP_PATH,
      pathOf('22:29:48'),
      pathOf('22:39:27'),
    ]);
  });

  it.each([
    { what: 'the map', missing: [MAP_PATH] },
    { what: 'every picture', missing: RADAR.frames.map(({ path }) => path) },
  ])(
    "leaves nothing, and no timer, once $what can't be loaded",
    ({ missing }) => {
      const { container } = render(<Radar radar={RADAR} />);

      failToLoad(...missing);

      expect({
        page: container.innerHTML,
        timers: vi.getTimerCount(),
      }).toEqual({ page: '', timers: 0 });
    },
  );
});
