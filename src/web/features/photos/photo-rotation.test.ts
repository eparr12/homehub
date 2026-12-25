import { describe, expect, it } from 'vitest';
import type { ListedPhoto } from '../../data/photo-list.ts';
import { createPhotoRotation, type RotationInput } from './photo-rotation.ts';
import { photo, portrait } from './test-support.ts';

const HEX = 16;
const ID_COUNT_DIGITS = 12;

/** The number that photo() or portrait() gave the photo with this ID. */
function numberOf(id: string): number {
  return Number.parseInt(id.slice(-ID_COUNT_DIGITS), HEX);
}

/**
 * Starts a rotation over these photos, in its first turn, with a loader whose
 * every photo waits until the test says whether it can be shown. Unless the
 * test gives another chance, it's always 0, so the photos take their turns in
 * the list's order, round and round.
 */
function startRotation(
  photos: readonly ListedPhoto[],
  {
    random = () => 0,
    ...rest
  }: Partial<RotationInput> & { readonly random?: () => number } = {},
) {
  const asked: number[] = [];
  const loading = new Map<number, (canShow: boolean) => void>();
  const rotation = createPhotoRotation({
    loadPhoto: (id) => {
      const n = numberOf(id);
      asked.push(n);
      return new Promise((resolve) => {
        loading.set(n, resolve);
      });
    },
    random,
  });
  let input: RotationInput = {
    photos,
    activeThemes: [],
    turnStart: 1,
    ...rest,
  };
  rotation.update(input);

  /** Ends photo n's download, and lets the rotation act on it. */
  async function end(n: number, canShow: boolean): Promise<void> {
    const answer = loading.get(n);
    if (answer === undefined) throw new Error(`${String(n)} isn't loading`);
    loading.delete(n);
    answer(canShow);
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
  }

  /** Gives the rotation what it had, with this change, or with none. */
  function update(change: Partial<RotationInput> = {}): void {
    input = { ...input, ...change };
    rotation.update(input);
  }

  return {
    subscribe: rotation.subscribe,
    /** The numbers of the photos on the wall, from the left. */
    wall: () =>
      rotation.slide()?.map(({ id }) => numberOf(id)) ?? rotation.slide(),
    /** The numbers of the photos that it has asked for so far, in order. */
    asked: () => [...asked],
    loads: (n: number) => end(n, true),
    fails: (n: number) => end(n, false),
    update,
    startNextTurn: () => {
      update({ turnStart: input.turnStart + 1 });
    },
  };
}

describe('createPhotoRotation', () => {
  it('holds nothing until its first slide has loaded, and then shows it and loads the next one, both at once', async () => {
    const { wall, asked, loads } = startRotation([photo(1), photo(2)]);
    const before = { wall: wall(), asked: asked() };

    await loads(1);

    expect({ before, after: { wall: wall(), asked: asked() } }).toEqual({
      before: { wall: undefined, asked: [1] },
      after: { wall: [1], asked: [1, 2] },
    });
  });

  it('shows the next slide as each new turn starts, and never before', async () => {
    const rotation = startRotation([photo(1), photo(2), photo(3)]);
    await rotation.loads(1);
    await rotation.loads(2);

    rotation.update();
    const inTheFirstTurn = rotation.wall();
    rotation.startNextTurn();
    const inTheSecond = rotation.wall();
    await rotation.loads(3);
    rotation.update();
    const laterInTheSecond = rotation.wall();
    rotation.startNextTurn();

    expect({
      inTheFirstTurn,
      inTheSecond,
      laterInTheSecond,
      inTheThird: rotation.wall(),
    }).toEqual({
      inTheFirstTurn: [1],
      inTheSecond: [2],
      laterInTheSecond: [2],
      inTheThird: [3],
    });
  });

  // As after a clock that was set back.
  it('takes a turn that started earlier than the last for a new one too', async () => {
    const rotation = startRotation([photo(1), photo(2)], { turnStart: 5 });
    await rotation.loads(1);
    await rotation.loads(2);

    rotation.update({ turnStart: 3 });

    expect(rotation.wall()).toEqual([2]);
  });

  it('loads another photo next, though the one on the wall is due before it', async () => {
    // Photo 2 starts with most of its wait to go, and photo 1's new wait, once
    // it has shown, is only a half.
    const chance = [0, 0.875];
    const rotation = startRotation([photo(1), photo(2)], {
      random: () => chance.shift() ?? 0,
    });

    await rotation.loads(1);

    expect(rotation.asked()).toEqual([1, 2]);
  });

  it('asks for both photos of a pair at once, and shows it when the second of them has loaded', async () => {
    const rotation = startRotation([portrait(1), portrait(2)]);
    const asked = rotation.asked();
    await rotation.loads(2);
    const withOne = rotation.wall();

    await rotation.loads(1);

    expect({ asked, withOne, withBoth: rotation.wall() }).toEqual({
      asked: [1, 2],
      withOne: undefined,
      withBoth: [1, 2],
    });
  });

  it('shows a slide that comes late as soon as it has loaded, having asked for it once, and for no more than the turn that it came in', async () => {
    const rotation = startRotation([photo(1), photo(2), photo(3)]);
    await rotation.loads(1);

    rotation.startNextTurn();
    rotation.startNextTurn();
    const whileItLoads = { wall: rotation.wall(), asked: rotation.asked() };
    await rotation.loads(2);
    const once = rotation.wall();
    await rotation.loads(3);
    const inTheSameTurn = rotation.wall();
    rotation.startNextTurn();

    expect({
      whileItLoads,
      once,
      inTheSameTurn,
      inTheNext: rotation.wall(),
    }).toEqual({
      whileItLoads: { wall: [1], asked: [1, 2] },
      once: [2],
      inTheSameTurn: [2],
      inTheNext: [3],
    });
  });

  it('goes by the chance it is given, and by the active themes of the last update', async () => {
    // Every wait starts at a half, so a photo of the active theme is due first.
    const rotation = startRotation(
      [
        photo(1),
        photo(2, { themes: ['spring'] }),
        photo(3, { themes: ['winter'] }),
      ],
      { random: () => 0.5, activeThemes: ['winter'] },
    );
    rotation.update({ activeThemes: ['spring'] });

    await rotation.loads(3);

    expect(rotation.asked()).toEqual([3, 2]);
  });

  it('tells a listener of each change on the wall and of nothing else, until it unsubscribes', async () => {
    const rotation = startRotation([photo(1), photo(2), photo(3)]);
    const seen: unknown[] = [];
    const unsubscribe = rotation.subscribe(() => seen.push(rotation.wall()));

    await rotation.loads(1);
    await rotation.loads(2);
    rotation.update();
    rotation.startNextTurn();
    unsubscribe();
    await rotation.loads(3);
    rotation.startNextTurn();

    expect(seen).toEqual([[1], [2]]);
  });
});

describe('createPhotoRotation, over an empty list', () => {
  it('tells a listener nothing as a new turn starts', () => {
    const rotation = startRotation([]);
    const seen: unknown[] = [];
    rotation.subscribe(() => seen.push(rotation.wall()));

    rotation.startNextTurn();

    expect(seen).toEqual([]);
  });
});

describe("createPhotoRotation, with photos that don't load", () => {
  it('passes over one, loads another at once, and tries the first again after that', async () => {
    const rotation = startRotation([photo(1), photo(2), photo(3)]);
    await rotation.loads(1);

    await rotation.fails(2);
    await rotation.loads(3);
    rotation.startNextTurn();

    expect({ wall: rotation.wall(), asked: rotation.asked() }).toEqual({
      wall: [3],
      asked: [1, 2, 3, 2],
    });
  });

  it('shows a portrait beside another when its first partner is the one', async () => {
    const rotation = startRotation([portrait(1), portrait(2), portrait(3)]);

    await rotation.loads(1);
    await rotation.fails(2);
    await rotation.loads(1);
    await rotation.loads(3);

    expect(rotation.wall()).toEqual([1, 3]);
  });

  it('holds null when none loads at the start, and tries again at the next turn, not before', async () => {
    const rotation = startRotation([photo(1), photo(2)]);

    await rotation.fails(1);
    await rotation.fails(2);
    rotation.update();
    const inTheFirstTurn = { wall: rotation.wall(), asked: rotation.asked() };
    rotation.startNextTurn();
    await rotation.loads(1);

    expect({ inTheFirstTurn, inTheNext: rotation.wall() }).toEqual({
      inTheFirstTurn: { wall: null, asked: [1, 2] },
      inTheNext: [1],
    });
  });

  it("keeps what's on the wall while none loads, and tries again at every turn", async () => {
    const rotation = startRotation([photo(1), photo(2)]);
    await rotation.loads(1);
    const walls: unknown[] = [];

    // The one on the wall is the last that it tries.
    for (let turn = 0; turn < 3; turn += 1) {
      await rotation.fails(2);
      await rotation.fails(1);
      walls.push(rotation.wall());
      rotation.startNextTurn();
    }
    await rotation.loads(2);

    expect({ walls, once: rotation.wall() }).toEqual({
      walls: [[1], [1], [1]],
      once: [2],
    });
  });
});

describe('createPhotoRotation, as the list changes', () => {
  it.each([
    {
      case: 'a landscape that has left',
      photos: [photo(1), photo(2)],
      shown: [1],
      left: [photo(2)],
      next: 2,
    },
    {
      case: 'a pair, one of which has left',
      photos: [portrait(1), portrait(2), photo(3)],
      shown: [1, 2],
      left: [portrait(1), photo(3)],
      next: 3,
    },
  ])(
    'replaces $case in the middle of its turn, once the next slide has loaded',
    async ({ photos, shown, left, next }) => {
      const rotation = startRotation(photos);
      for (const n of shown) await rotation.loads(n);

      rotation.update({ photos: left });
      const whileItLoads = rotation.wall();
      await rotation.loads(next);

      expect({ whileItLoads, then: rotation.wall() }).toEqual({
        whileItLoads: shown,
        then: [next],
      });
    },
  );

  it('replaces a photo that has left at once when the next slide is loaded already', async () => {
    const rotation = startRotation([photo(1), photo(2), photo(3)]);
    await rotation.loads(1);
    await rotation.loads(2);

    rotation.update({ photos: [photo(2), photo(3)] });

    expect(rotation.wall()).toEqual([2]);
  });

  it.each([
    {
      case: 'a landscape that has left',
      photos: [photo(1), photo(2), photo(3)],
      ahead: [2],
      left: [photo(1), photo(3)],
      next: 3,
    },
    {
      case: 'a pair, one of which has left',
      photos: [photo(1), portrait(2), portrait(3)],
      ahead: [2, 3],
      left: [photo(1), portrait(2)],
      next: 2,
    },
  ])(
    'drops $case though it was loaded ahead, and loads another',
    async ({ photos, ahead, left, next }) => {
      const rotation = startRotation(photos);
      await rotation.loads(1);
      for (const n of ahead) await rotation.loads(n);

      rotation.update({ photos: left });
      await rotation.loads(next);
      const inTheSameTurn = rotation.wall();
      rotation.startNextTurn();

      expect({ inTheSameTurn, inTheNext: rotation.wall() }).toEqual({
        inTheSameTurn: [1],
        inTheNext: [next],
      });
    },
  );

  it('gives a portrait its turn all the same when the partner that it was loaded ahead with has left', async () => {
    const rotation = startRotation([
      photo(1),
      portrait(2),
      portrait(3),
      photo(4),
    ]);
    for (const n of [1, 2, 3]) await rotation.loads(n);

    rotation.update({ photos: [photo(1), portrait(2), photo(4)] });

    expect(rotation.asked()).toEqual([1, 2, 3, 2]);
  });

  it('never shows a photo that leaves while it loads, though its turn has come', async () => {
    const rotation = startRotation([photo(1), photo(2), photo(3)]);
    await rotation.loads(1);
    rotation.startNextTurn();

    rotation.update({ photos: [photo(1), photo(3)] });
    await rotation.loads(2);
    const once = rotation.wall();
    await rotation.loads(3);

    expect({ once, then: rotation.wall() }).toEqual({ once: [1], then: [3] });
  });

  it('never looks for two slides at once, whatever changes while one loads', async () => {
    const rotation = startRotation([photo(1), photo(2)]);

    rotation.update({ photos: [photo(1), photo(2), photo(3)] });
    rotation.startNextTurn();
    const whileOneLoads = rotation.asked();
    await rotation.loads(1);

    expect({ whileOneLoads, then: rotation.asked().length }).toEqual({
      whileOneLoads: [1],
      then: 2,
    });
  });

  it('shows a photo that joins after the slide that is loaded already, and before every other', async () => {
    const rotation = startRotation([photo(1), photo(2), photo(3)]);
    await rotation.loads(1);
    await rotation.loads(2);

    rotation.update({ photos: [photo(1), photo(2), photo(3), photo(4)] });
    rotation.startNextTurn();

    expect({ wall: rotation.wall(), asked: rotation.asked() }).toEqual({
      wall: [2],
      asked: [1, 2, 4],
    });
  });

  it('shows the first photos that a list has at once, with no wait for the next turn', async () => {
    const rotation = startRotation([]);
    const withNone = rotation.wall();

    rotation.update({ photos: [photo(1)] });
    const whileItLoads = rotation.wall();
    await rotation.loads(1);

    expect({ withNone, whileItLoads, withOne: rotation.wall() }).toEqual({
      withNone: undefined,
      whileItLoads: undefined,
      withOne: [1],
    });
  });

  it('takes the last photo off the wall when the list has none left', async () => {
    const rotation = startRotation([photo(1)]);
    await rotation.loads(1);
    await rotation.loads(1);

    rotation.update({ photos: [] });

    expect(rotation.wall()).toBeUndefined();
  });

  it('holds nothing in place of null when a list of which none loaded has none left', async () => {
    const rotation = startRotation([photo(1)]);
    await rotation.fails(1);
    const withOne = rotation.wall();

    rotation.update({ photos: [] });

    expect([withOne, rotation.wall()]).toEqual([null, undefined]);
  });
});
