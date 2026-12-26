/** How many cells a sky has each way. */
export const SKY_CELLS = 83;

// Red, green, blue and alpha.
const CHANNELS = 4;
const OPAQUE = 255;

const AN_HOUR_MS = 3_600_000;
// How long before the newest sky an older one is that says how the rain moves:
// the loop's of 10 to 30 minutes before, which are about five. In the five
// minutes before the newest, rain of 50 km/h gets less than a cell.
const SHORTEST_MS = 450_000;
const LONGEST_MS = 1_950_000;
// How alike the skies have to be, from 0 to 1, for anyone to say how it moves.
const LEAST_LIKENESS = 0.5;

/** A radar's picture as a square of SKY_CELLS cells each way. */
export interface Sky {
  /** When it was so, in epoch milliseconds. */
  readonly at: number;
  /** How strong the echo is in each cell, row by row from the top left. */
  readonly strengths: readonly number[];
}

/** How far the rain gets, in cells: less than 0 is to the left, or up. */
export interface Motion {
  readonly right: number;
  readonly down: number;
}

interface OlderSky extends Pick<Sky, 'strengths'> {
  /** How long before the newest sky it was so. */
  readonly ageMs: number;
}

const STILL: Motion = { right: 0, down: 0 };

/**
 * Reads how strong the echo is in each cell from a picture that has a pixel for
 * each, in red, green, blue and alpha: how far the color is from gray, because
 * NOAA's go from grays over blues to greens, yellows and reds as the rain gets
 * stronger.
 */
export function readStrengths(pixels: Uint8Array): readonly number[] {
  return Array.from({ length: pixels.length / CHANNELS }, (_, cell) => {
    const start = cell * CHANNELS;
    const [red = 0, green = 0, blue = 0, alpha = 0] = pixels.subarray(
      start,
      start + CHANNELS,
    );
    const color = Math.max(red, green, blue) - Math.min(red, green, blue);
    return (color * alpha) / OPAQUE;
  });
}

/**
 * Finds how far the rain gets in an hour, as one motion for the whole sky: the
 * shift that makes the older skies the most like the newest, of all that are no
 * faster than the fastest, in cells an hour. The skies come the oldest first.
 * Undefined when nobody can say, because no shift fits or no sky is old enough.
 */
export function findMotion(
  skies: readonly Sky[],
  { fastest }: { readonly fastest: number },
): Motion | undefined {
  const newest = skies.at(-1);
  if (newest === undefined) return undefined;
  // Nothing is there that could move.
  if (newest.strengths.every((strength) => strength === 0)) return STILL;
  const older = skies
    .map(({ at, strengths }) => ({ ageMs: newest.at - at, strengths }))
    .filter(({ ageMs }) => ageMs >= SHORTEST_MS && ageMs <= LONGEST_MS);
  if (older.length === 0) return undefined;

  const longestMs = Math.max(...older.map(({ ageMs }) => ageMs));
  // Rounded down, because one cell more would be faster than the fastest.
  const reach = Math.floor((fastest * longestMs) / AN_HOUR_MS);
  const best = listShifts(reach)
    .map((shift) => ({
      shift,
      likeness: averageLikeness(newest, older, shift, longestMs),
    }))
    // The first of those that fit as well, which is the one that stands still.
    .reduce((first, next) => (next.likeness > first.likeness ? next : first));
  if (best.likeness < LEAST_LIKENESS) return undefined;
  const timesAnHour = AN_HOUR_MS / longestMs;
  return {
    right: best.shift.right * timesAnHour,
    down: best.shift.down * timesAnHour,
  };
}

/** Every shift of at most so many whole cells each way, the one that stands still first. */
function listShifts(reach: number): readonly Motion[] {
  const steps = Array.from(
    { length: 2 * reach + 1 },
    (_, index) => index - reach,
  );
  return [
    STILL,
    ...steps.flatMap((down) => steps.map((right) => ({ right, down }))),
  ];
}

/**
 * How alike the newest sky and the older ones are on average, when the rain
 * makes that shift in the longest time, and in any other its share of it.
 */
function averageLikeness(
  newest: Sky,
  older: readonly OlderSky[],
  shift: Motion,
  longestMs: number,
): number {
  const sum = older.reduce((total, { ageMs, strengths }) => {
    const share = ageMs / longestMs;
    const moved = {
      right: Math.round(shift.right * share),
      down: Math.round(shift.down * share),
    };
    return total + likeness(newest.strengths, strengths, moved);
  }, 0);
  return sum / older.length;
}

/**
 * How alike two skies are once the older one has moved, from 0, for nothing in
 * common, to 1: the cosine between them, over the cells that both have then. So
 * an echo that gets stronger is as like as one that doesn't, and rain that has
 * come in from outside the older sky doesn't count.
 */
function likeness(
  newest: readonly number[],
  older: readonly number[],
  { right, down }: Motion,
): number {
  const lastRow = SKY_CELLS - 1 + Math.min(0, down);
  const lastColumn = SKY_CELLS - 1 + Math.min(0, right);
  let inBoth = 0;
  let inNewest = 0;
  let inOlder = 0;
  for (let row = Math.max(0, down); row <= lastRow; row += 1) {
    for (let column = Math.max(0, right); column <= lastColumn; column += 1) {
      const now = newest[row * SKY_CELLS + column] ?? 0;
      const before = older[(row - down) * SKY_CELLS + column - right] ?? 0;
      inBoth += now * before;
      inNewest += now * now;
      inOlder += before * before;
    }
  }
  // Without this, two empty skies would be 0 / 0.
  return inBoth === 0 ? 0 : inBoth / Math.sqrt(inNewest * inOlder);
}
