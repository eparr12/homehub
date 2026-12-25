import type { ListedPhoto } from '../../data/photo-list.ts';

// How fast a photo's wait runs down, and so how often it shows, against a
// plain photo's 1.
const ACTIVE_THEME_WEIGHT = 4;
const FAVORITE_WEIGHT = 2;
// The new wait of a photo that has shown is this and up to 1 more, by chance: 1
// on average.
const SHORTEST_WAIT = 0.5;
// How much of the old wait counts toward the new one at most, whether it's what
// was left of it or how late the photo was. With no limit, photos that were
// passed over for long have the wall to themselves afterwards. And a portrait
// that's taken along as a partner more often than its weight asks for gets so
// far ahead that it stays away for days once others have joined.
const MOST_CARRIED_OVER = 1;

/** What the wall shows at once: a landscape, two portraits with the older on the left, or the only portrait. */
export type Slide = readonly ListedPhoto[];

/**
 * How long each photo has to wait for its turn, by its ID: 0 once it's due,
 * and below 0 when it's overdue, as one is that was passed over. A photo
 * that's missing has joined since, and shows next.
 */
export type Waits = ReadonlyMap<string, number>;

/** What a turn goes by. */
export interface TurnInput {
  /** The photos in the list, the newest last. */
  readonly photos: readonly ListedPhoto[];
  /** The keys of the themes that are active. */
  readonly activeThemes: readonly string[];
  /** As the last turn left them, or undefined on the first. */
  readonly waits: Waits | undefined;
  /** The IDs of the photos on the wall now, each of which comes last of all. */
  readonly onTheWall: ReadonlySet<string>;
  /** The IDs of the photos that can't show this time. */
  readonly passedOver: ReadonlySet<string>;
  /** A number from 0 up to 1 by chance, as Math.random() gives. */
  readonly random: () => number;
}

/** A slide, and the waits as its turn leaves them. */
export interface Turn {
  readonly slide: Slide;
  readonly waits: Waits;
}

/** A photo with what its place in the queue goes by. */
interface QueuedPhoto {
  readonly photo: ListedPhoto;
  readonly weight: number;
  /** Undefined for one that has joined. */
  readonly wait: number | undefined;
  readonly dueIn: number;
  readonly isOnTheWall: boolean;
}

/**
 * Takes the next turn: the photo whose wait is over first shows, a portrait
 * beside another, and the time until then runs off every wait. Undefined when
 * no photo can show.
 */
export function takeTurn({
  photos,
  activeThemes,
  waits,
  onTheWall,
  passedOver,
  random,
}: TurnInput): Turn | undefined {
  const started =
    waits ?? new Map(photos.map(({ id }) => [id, random()] as const));
  const queued = photos.map((photo): QueuedPhoto => {
    const weight = weigh(photo, activeThemes);
    const wait = started.get(photo.id);
    // One that has joined comes even before those that are overdue.
    const dueIn = wait === undefined ? -Infinity : wait / weight;
    return { photo, weight, wait, dueIn, isOnTheWall: onTheWall.has(photo.id) };
  });
  const queue = queued
    .filter(({ photo }) => !passedOver.has(photo.id))
    .toSorted(byTurn);
  const [next] = queue;
  if (next === undefined) return undefined;

  const shown = [next.photo, findPartner(next.photo, queue)];
  return {
    // In the list's order, which has the older photo first.
    slide: photos.filter((photo) => shown.includes(photo)),
    // No time for one that's overdue, or it would put the others back.
    waits: runDown(queued, Math.max(0, next.dueIn), shown, random),
  };
}

/** The waits once this much time has run off them, with a new one for each photo that shows. */
function runDown(
  queued: readonly QueuedPhoto[],
  time: number,
  shown: readonly (ListedPhoto | undefined)[],
  random: () => number,
): Waits {
  const waits = new Map<string, number>();
  for (const { photo, weight, wait } of queued) {
    const isShown = shown.includes(photo);
    // One that joined beside the one that shows has its own turn next.
    if (wait === undefined && !isShown) continue;
    const left = (wait ?? 0) - time * weight;
    const carriedOver = Math.max(
      -MOST_CARRIED_OVER,
      Math.min(left, MOST_CARRIED_OVER),
    );
    waits.set(
      photo.id,
      isShown ? carriedOver + SHORTEST_WAIT + random() : left,
    );
  }
  return waits;
}

/** How fast a photo's wait runs down. */
function weigh(photo: ListedPhoto, activeThemes: readonly string[]): number {
  const isActive = photo.themes.some((theme) => activeThemes.includes(theme));
  return (
    (isActive ? ACTIVE_THEME_WEIGHT : 1) *
    (photo.isFavorite ? FAVORITE_WEIGHT : 1)
  );
}

/** The photo that's due first comes first, but one that's on the wall comes last. */
function byTurn(a: QueuedPhoto, b: QueuedPhoto): number {
  if (a.isOnTheWall !== b.isOnTheWall) return a.isOnTheWall ? 1 : -1;
  // Compared, never subtracted: two that have joined would give NaN.
  if (a.dueIn === b.dueIn) return 0;
  return a.dueIn < b.dueIn ? -1 : 1;
}

/**
 * The portrait to show beside this one: the first in the queue that shares a
 * theme or a keyword with it, or else the first one. Undefined for a landscape
 * and for the only portrait.
 */
function findPartner(
  photo: ListedPhoto,
  queue: readonly QueuedPhoto[],
): ListedPhoto | undefined {
  if (photo.orientation === 'landscape') return undefined;
  const others = queue
    .map((queued) => queued.photo)
    .filter((other) => other.orientation === 'portrait' && other !== photo);
  const tags = new Set(listTags(photo));
  return (
    others.find((other) => listTags(other).some((tag) => tags.has(tag))) ??
    others[0]
  );
}

/** A photo's themes and keywords, in lowercase, as two photos' are compared. */
function listTags({ themes, keywords }: ListedPhoto): string[] {
  return [...themes, ...keywords].map((tag) => tag.toLowerCase());
}
