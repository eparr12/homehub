import { describe, expect, it } from 'vitest';
import { findMotion, type Motion, readStrengths, type Sky } from './ahead.ts';

const A_MINUTE_MS = 60_000;
const NOW = Date.parse('2026-12-24T18:00:51Z');
const EVERY_TEN_MINUTES = [30, 20, 10, 0];

// As literals, so that a slip in the code's own fails a test.
const CELLS = 83;
const LAST_CELL = 82;
// In cells an hour, which are 12 in the half hour that most tests look back.
const FASTEST = 24;

interface Cell {
  readonly column: number;
  readonly row: number;
}

/** A round storm, by its middle, whose echo gets weaker outwards. */
interface Storm extends Cell {
  /** How many cells it goes on around its middle, two unless a test says otherwise. */
  readonly size?: number;
}

const MIDDLE: Storm = { column: 41, row: 41 };

/** How strong the echo is in each cell, row by row from the top left. */
function fillSky(strengthIn: (cell: Cell) => number): readonly number[] {
  return Array.from({ length: CELLS * CELLS }, (_, index) =>
    strengthIn({ column: index % CELLS, row: Math.floor(index / CELLS) }),
  );
}

/** A whole number, so that the sums of its squares are exact. */
function strengthOf({ size = 2, ...middle }: Storm, cell: Cell): number {
  const distance = Math.max(
    Math.abs(cell.column - middle.column),
    Math.abs(cell.row - middle.row),
  );
  return Math.max(0, (size + 1 - distance) * 30);
}

function drawStorms(storms: readonly Storm[]): readonly number[] {
  return fillSky((cell) =>
    Math.max(0, ...storms.map((storm) => strengthOf(storm, cell))),
  );
}

/** A sky of so many minutes ago. */
function skyOf(minutesAgo: number, strengths: readonly number[]): Sky {
  return { at: NOW - minutesAgo * A_MINUTE_MS, strengths };
}

/** Where a storm was so many minutes ago, to the nearest cell, when it moves so far in an hour. */
function moveBack(storm: Storm, { right, down }: Motion, minutesAgo: number) {
  return {
    ...storm,
    column: storm.column - Math.round((right * minutesAgo) / 60),
    row: storm.row - Math.round((down * minutesAgo) / 60),
  };
}

/** The skies of so many minutes ago each, with a storm that's now in the middle and moves so far in an hour. */
function skiesOf(
  minutesAgo: readonly number[],
  motion: Motion,
): readonly Sky[] {
  return minutesAgo.map((minutes) =>
    skyOf(minutes, drawStorms([moveBack(MIDDLE, motion, minutes)])),
  );
}

const EMPTY = drawStorms([]);
const STILL: Motion = { right: 0, down: 0 };

/** Matches a number that's the same but for how it's rounded. */
function closeTo(value: number): unknown {
  return expect.closeTo(value, 6);
}

describe('findMotion, of a storm', () => {
  // In half an hour, these are 7 cells, or 5 and 8. In ten and in twenty
  // minutes, none is a whole number of cells.
  it.each([
    { goes: 'to the right', motion: { right: 14, down: 0 } },
    { goes: 'to the left', motion: { right: -14, down: 0 } },
    { goes: 'down', motion: { right: 0, down: 14 } },
    { goes: 'up', motion: { right: 0, down: -14 } },
    { goes: 'to the right and up', motion: { right: 10, down: -16 } },
    { goes: 'to the left and down', motion: { right: -10, down: 16 } },
    { goes: 'nowhere', motion: STILL },
  ])('finds to the cell how far one gets that goes $goes', ({ motion }) => {
    const found = findMotion(skiesOf(EVERY_TEN_MINUTES, motion), {
      fastest: FASTEST,
    });

    expect(found).toEqual(motion);
  });

  it.each([
    { right: 24, down: -24 },
    { right: -24, down: 24 },
  ])('finds one that is as fast as the fastest, at %o', (motion) => {
    const found = findMotion(skiesOf(EVERY_TEN_MINUTES, motion), {
      fastest: FASTEST,
    });

    expect(found).toEqual(motion);
  });

  // The shift is scaled by each sky's own time, and none of these is a round one.
  it('finds how far one gets in an hour from skies at any times', () => {
    const motion = { right: (9 * 60) / 31.9, down: (-4 * 60) / 31.9 };

    const found = findMotion(skiesOf([31.9, 22.7, 14.1, 8.3, 0], motion), {
      fastest: FASTEST,
    });

    expect(found).toEqual({
      right: closeTo(motion.right),
      down: closeTo(motion.down),
    });
  });

  it('stands still for an echo that only gets stronger', () => {
    const storm = drawStorms([MIDDLE]);
    const skies = EVERY_TEN_MINUTES.map((minutes) =>
      skyOf(
        minutes,
        storm.map((strength) => (strength * (40 - minutes)) / 40),
      ),
    );

    expect(findMotion(skies, { fastest: FASTEST })).toEqual(STILL);
  });

  // Every shift fits as well there, so the first one that's tried counts.
  it('stands still for rain that is the same all over the sky', () => {
    const rain = fillSky(() => 90);
    const skies = EVERY_TEN_MINUTES.map((minutes) => skyOf(minutes, rain));

    expect(findMotion(skies, { fastest: FASTEST })).toEqual(STILL);
  });

  // At 13 cells an hour the fastest gets 6.5 in half of one, and the storm 7.
  // One cell more would be further than the fastest.
  it('goes as far as the fastest, rounded down, for one that is a little faster', () => {
    const skies = skiesOf(EVERY_TEN_MINUTES, { right: 14, down: 0 });

    expect(findMotion(skies, { fastest: 13 })).toEqual({ right: 12, down: 0 });
  });

  it('is undefined for one that is much faster than the fastest', () => {
    const skies = skiesOf(EVERY_TEN_MINUTES, { right: 40, down: 0 });

    expect(findMotion(skies, { fastest: FASTEST })).toBeUndefined();
  });
});

describe('findMotion, by how old the older skies are', () => {
  // Two cells in that time.
  it.each([
    { minutes: 7.5, right: 16 },
    { minutes: 32.5, right: 120 / 32.5 },
  ])('goes by a sky of $minutes minutes before', ({ minutes, right }) => {
    const skies = skiesOf([minutes, 0], { right, down: 0 });

    expect(findMotion(skies, { fastest: FASTEST })).toEqual({
      right: closeTo(right),
      down: 0,
    });
  });

  it.each([7.4, 32.6])(
    'is undefined when the only one is of %d minutes before',
    (minutes) => {
      const skies = skiesOf([minutes, 0], STILL);

      expect(findMotion(skies, { fastest: FASTEST })).toBeUndefined();
    },
  );

  it('is undefined without an older one', () => {
    const skies = skiesOf([0], STILL);

    expect(findMotion(skies, { fastest: FASTEST })).toBeUndefined();
  });

  it('is undefined without any sky', () => {
    expect(findMotion([], { fastest: FASTEST })).toBeUndefined();
  });
});

describe('findMotion, of an echo of one cell', () => {
  const ECHO: Storm = { ...MIDDLE, size: 0 };

  /** The skies of an echo that came up so many minutes ago. */
  function comeUp(minutesAgo: number, motion: Motion): readonly Sky[] {
    return EVERY_TEN_MINUTES.map((minutes) =>
      skyOf(
        minutes,
        minutes > minutesAgo
          ? EMPTY
          : drawStorms([moveBack(ECHO, motion, minutes)]),
      ),
    );
  }

  // Four cells in half an hour are 1.33 in ten minutes and 2.67 in twenty, and
  // it was one cell away then, and three.
  it.each([
    { right: 8, down: 0 },
    { right: -8, down: 0 },
    { right: 0, down: 8 },
    { right: 0, down: -8 },
  ])(
    'finds by the nearest cells how one moves that came up 20 minutes ago, at %o',
    (motion) => {
      const found = findMotion(comeUp(20, motion), { fastest: FASTEST });

      expect(found).toEqual(motion);
    },
  );

  // One older sky in three has it, and the shift has to fit them all.
  it('is undefined for one that came up only 10 minutes ago', () => {
    const skies = comeUp(10, { right: 8, down: 0 });

    expect(findMotion(skies, { fastest: FASTEST })).toBeUndefined();
  });

  // Five cells further on it's in the first or the last cell that both skies
  // have, or in the older one it was.
  it.each([
    { motion: { right: 30, down: 0 }, column: 5, row: 41 },
    { motion: { right: 30, down: 0 }, column: LAST_CELL, row: 41 },
    { motion: { right: -30, down: 0 }, column: LAST_CELL - 5, row: 41 },
    { motion: { right: -30, down: 0 }, column: 0, row: 41 },
    { motion: { right: 0, down: 30 }, column: 41, row: 5 },
    { motion: { right: 0, down: 30 }, column: 41, row: LAST_CELL },
    { motion: { right: 0, down: -30 }, column: 41, row: LAST_CELL - 5 },
    { motion: { right: 0, down: -30 }, column: 41, row: 0 },
  ])(
    'finds how one moves that is or was at the edge of the sky: $motion to $column, $row',
    ({ motion, ...cell }) => {
      const echo = { ...cell, size: 0 };
      const skies = [
        skyOf(10, drawStorms([moveBack(echo, motion, 10)])),
        skyOf(0, drawStorms([echo])),
      ];

      expect(findMotion(skies, { fastest: 36 })).toEqual(motion);
    },
  );
});

describe('findMotion, of rain that comes and goes', () => {
  // The five cells along one edge that the older sky doesn't reach, and those
  // along the other that have left the newest, are full of rain, which is much
  // more than the one storm that both have.
  it.each([
    {
      edge: 'left',
      motion: { right: 30, down: 0 },
      isNew: ({ column }: Cell) => column < 5,
      hasLeft: ({ column }: Cell) => column > LAST_CELL - 5,
    },
    {
      edge: 'right',
      motion: { right: -30, down: 0 },
      isNew: ({ column }: Cell) => column > LAST_CELL - 5,
      hasLeft: ({ column }: Cell) => column < 5,
    },
    {
      edge: 'top',
      motion: { right: 0, down: 30 },
      isNew: ({ row }: Cell) => row < 5,
      hasLeft: ({ row }: Cell) => row > LAST_CELL - 5,
    },
    {
      edge: 'bottom',
      motion: { right: 0, down: -30 },
      isNew: ({ row }: Cell) => row > LAST_CELL - 5,
      hasLeft: ({ row }: Cell) => row < 5,
    },
  ])(
    'goes by the cells that both skies have when storms have just come in at the $edge, and others have left',
    ({ motion, isNew, hasLeft }) => {
      const before = moveBack(MIDDLE, motion, 10);
      const skies = [
        skyOf(
          10,
          fillSky((cell) => (hasLeft(cell) ? 255 : strengthOf(before, cell))),
        ),
        skyOf(
          0,
          fillSky((cell) => (isNew(cell) ? 255 : strengthOf(MIDDLE, cell))),
        ),
      ];

      expect(findMotion(skies, { fastest: 36 })).toEqual(motion);
    },
  );

  const MOTION: Motion = { right: 14, down: 0 };
  const NEW_STORMS: readonly Storm[] = [
    { column: 15, row: 15 },
    { column: 65, row: 15 },
    { column: 15, row: 65 },
    { column: 65, row: 65 },
  ];

  /** The skies of a storm that moved, beside so many that only the newest has. */
  function besideNewOnes(count: number): readonly Sky[] {
    return [
      ...skiesOf(EVERY_TEN_MINUTES.slice(0, -1), MOTION),
      skyOf(0, drawStorms([MIDDLE, ...NEW_STORMS.slice(0, count)])),
    ];
  }

  // The likeness is one over the root of how many there are: 0.58 and 0.5.
  it.each([2, 3])(
    'goes by one storm that moved beside %d as strong that are new',
    (count) => {
      const found = findMotion(besideNewOnes(count), { fastest: FASTEST });

      expect(found).toEqual(MOTION);
    },
  );

  // And here 0.45.
  it('is undefined for one that moved beside four, which is too few to go by', () => {
    const found = findMotion(besideNewOnes(4), { fastest: FASTEST });

    expect(found).toBeUndefined();
  });

  it('is undefined for rain that no shift fits, because it has another shape', () => {
    const isNear = (place: number) => Math.abs(place - 41) < 20;
    const across = fillSky(({ column, row }) =>
      row === 41 && isNear(column) ? 90 : 0,
    );
    const upright = fillSky(({ column, row }) =>
      column === 41 && isNear(row) ? 90 : 0,
    );
    const skies = [30, 20, 10]
      .map((minutes) => skyOf(minutes, upright))
      .concat(skyOf(0, across));

    expect(findMotion(skies, { fastest: FASTEST })).toBeUndefined();
  });

  it('is undefined for a storm in a sky that had no echo before', () => {
    const skies = EVERY_TEN_MINUTES.map((minutes) =>
      skyOf(minutes, minutes === 0 ? drawStorms([MIDDLE]) : EMPTY),
    );

    expect(findMotion(skies, { fastest: FASTEST })).toBeUndefined();
  });

  // Nothing is there that could move, whatever was before.
  it.each([
    { before: 'none before either', older: [EMPTY, EMPTY] },
    { before: 'a storm before', older: [drawStorms([MIDDLE]), EMPTY] },
    { before: 'no older sky', older: [] },
  ])('stands still for a sky without an echo, with $before', ({ older }) => {
    const skies = older
      .map((strengths, index) => skyOf(20 - index * 10, strengths))
      .concat(skyOf(0, EMPTY));

    expect(findMotion(skies, { fastest: FASTEST })).toEqual(STILL);
  });
});

describe('readStrengths', () => {
  it("is how far a color is from gray, which grows with the rain in NOAA's", () => {
    // Of -10, 5, 20 and 40 dBZ.
    const pixels = Buffer.of(
      ...[187, 194, 180, 255],
      ...[86, 105, 165, 255],
      ...[62, 214, 138, 255],
      ...[253, 222, 5, 255],
    );

    expect(readStrengths(pixels)).toEqual([14, 79, 152, 248]);
  });

  it('goes by the strongest of the three and the weakest, whichever they are', () => {
    const pixels = Buffer.of(
      ...[40, 20, 10, 255],
      ...[40, 10, 20, 255],
      ...[20, 40, 10, 255],
      ...[10, 40, 20, 255],
      ...[20, 10, 40, 255],
      ...[10, 20, 40, 255],
    );

    expect(readStrengths(pixels)).toEqual([30, 30, 30, 30, 30, 30]);
  });

  it("is nothing for a gray, and where there's no color", () => {
    const pixels = Buffer.of(
      ...[180, 180, 180, 255],
      ...[0, 0, 0, 0],
      ...[253, 222, 5, 0],
    );

    expect(readStrengths(pixels)).toEqual([0, 0, 0]);
  });

  it('is half as much where the picture is half transparent', () => {
    const pixels = Buffer.of(...[255, 0, 0, 255], ...[255, 0, 0, 128]);

    expect(readStrengths(pixels)).toEqual([255, 128]);
  });

  it('has each cell in its place, row by row from the top left', () => {
    const pixels = Buffer.alloc(CELLS * CELLS * 4);
    pixels.set([62, 214, 138, 255], (1 * CELLS + 2) * 4);

    const expected = fillSky(({ column, row }) =>
      column === 2 && row === 1 ? 152 : 0,
    );
    expect(readStrengths(pixels)).toEqual(expected);
  });
});
