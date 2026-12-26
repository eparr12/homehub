import sharp, { type Sharp } from 'sharp';
import type { HomeLocation } from '../../config.ts';
import { toWireInstant } from '../../wire-instant.ts';
import {
  findMotion,
  type Motion,
  readStrengths,
  type Sky,
  SKY_CELLS,
} from './ahead.ts';
import { createAsk } from './ask.ts';

const MAP_URL =
  'https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/export';
// NOAA's radar over the lower 48 states: the base reflectivity, with what isn't
// weather taken out.
const RADAR_LAYER = 'conus_bref_qcd';
const RADAR_URL = `https://opengeo.ncep.noaa.gov/geoserver/conus/${RADAR_LAYER}/ows`;
const TIMES_URL = `${RADAR_URL}?service=WMS&version=1.3.0&request=GetCapabilities`;

// As wide as the wall's panel is inside its border, so that nothing is scaled.
const PICTURE_PX = 702;
// How much ground a picture shows each way: rain at its edge is an hour or two
// from the home, in its middle.
const GROUND_M = 240_000;
// NOAA is asked for this much more on every side, because the rain of the next
// hour is still out there: 130 km, as far as a storm of 130 km/h gets in it.
const MARGIN_PX = 380;
const ASKED_PX = PICTURE_PX + 2 * MARGIN_PX;
// The sphere that Web Mercator takes the earth for.
const EARTH_RADIUS_M = 6_378_137;
const RADIANS_PER_DEGREE = Math.PI / 180;

const FIVE_MINUTES_MS = 300_000;
const HALF_OF_FIVE_MINUTES_MS = FIVE_MINUTES_MS / 2;
// An hour's five minutes on the clock, its first and its last included.
const LOOP_LENGTH = 13;

// One for each five minutes of the next hour.
const PICTURES_AHEAD = 12;
// How wide a cell of ahead.ts's sky is on a picture that NOAA sent.
const CELL_PX = ASKED_PX / SKY_CELLS;
// In cells an hour. The last picture of a faster storm would be cut from
// outside what NOAA sent, which sharp refuses.
const FASTEST = MARGIN_PX / CELL_PX;

// The list is a text, so no schema fits it, and only its times are read (TS-5).
const TIME_LIST = /<Dimension name="time"[^>]*>([^<]*)</;

// How every PNG starts.
const PNG_START = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const MAP_NAME = 'map.webp';

/**
 * What a picture can be called: the map, a frame by its epoch milliseconds, or
 * one of the next hour by those of the frame that it's made of and its own.
 */
export const PICTURE_NAME = /^(?:map|radar-\d+|ahead-\d+-\d+)\.webp$/;

/** A picture by the time that it shows. */
export interface ListedPicture {
  readonly at: string;
  readonly name: string;
}

/** What the radar has to show, by the names that picture() takes. */
export interface RadarList {
  readonly map: string;
  /** The last hour's, the oldest first. */
  readonly frames: readonly ListedPicture[];
  /**
   * The next hour's, the soonest first, and none while nobody can say how the
   * rain moves.
   */
  readonly ahead: readonly ListedPicture[];
}

/** The last hour of radar around the home and the next one, over a map. */
export interface Radar {
  /**
   * Asks for the map until it has it, and for the pictures that the last hour
   * has got since, then makes the next hour's of the newest. It rejects at the
   * first request that fails, with an error that never says where the home is,
   * as ask.ts makes them (SEC-7), and keeps what came before it.
   */
  readonly refresh: (signal: AbortSignal) => Promise<void>;
  /** What there is to show, or null until there's a frame. */
  readonly list: () => RadarList | null;
  /** A picture as WebP, or undefined when there's none of this name. */
  readonly picture: (name: string) => Buffer<ArrayBuffer> | undefined;
}

/** A picture that the server hands out. */
interface Picture {
  /** The time that it shows, in epoch milliseconds. */
  readonly at: number;
  readonly name: string;
  readonly webp: Buffer<ArrayBuffer>;
}

/** A picture of the last hour, and the sky that it shows with its margins. */
interface Frame extends Picture, Sky {}

/** A frame's picture as NOAA sent it, with its margins. */
interface SentPicture {
  readonly at: number;
  readonly png: Sharp;
}

/**
 * Creates the radar over NOAA's own, on a map of the USGS's. It keeps its
 * pictures in memory alone, because a server that starts again has them again
 * in seconds.
 */
export function createRadar(
  home: HomeLocation,
  fetch: typeof globalThis.fetch,
): Radar {
  const ask = createAsk(fetch);
  const mapBox = boxAround(home, PICTURE_PX);
  const radarBox = boxAround(home, ASKED_PX);
  let map: Buffer<ArrayBuffer> | undefined;
  let frames: readonly Frame[] = [];
  let ahead: readonly Picture[] = [];
  let leaving: readonly Picture[] = [];
  // The newest frame's, until the next hour is made of it.
  let sent: SentPicture | undefined;

  /** Makes the next hour of the newest frame, unless it's made already. */
  async function lookAhead() {
    if (sent === undefined) return;
    const motion = findMotion(frames, { fastest: FASTEST });
    const made = motion === undefined ? [] : await makeAhead(sent, motion);
    leaving = [...leaving, ...ahead];
    ahead = made;
    // While nobody can say how the rain moves, it stays: once an older frame is
    // in, the next hour may still be made of this one.
    if (motion !== undefined) sent = undefined;
  }

  return {
    refresh: async (signal) => {
      map ??= await ask(
        { what: 'The map', url: mapUrl(mapBox), read: readMap },
        signal,
      );
      const times = await ask(
        { what: "The radar's times", url: TIMES_URL, read: readTimes },
        signal,
      );
      const loop = pickLoop(times);
      const isInLoop = ({ at }: Frame) => loop.includes(at);
      // Until the next refresh, because the wall's answer can be a minute old
      // and still name them.
      leaving = frames.filter((frame) => !isInLoop(frame));
      frames = frames.filter(isInLoop);
      const kept = frames.map(({ at }) => at);
      for (const at of loop.filter((time) => !kept.includes(time))) {
        const { png, frame } = await ask(
          {
            what: "The radar's picture",
            url: frameUrl(radarBox, at),
            read: (body) => readFrame(at, body),
          },
          signal,
        );
        frames = [...frames, frame].toSorted((a, b) => a.at - b.at);
        if (frames.at(-1) === frame) sent = { at, png };
      }
      await lookAhead();
    },
    list: () => {
      const newest = frames.at(-1);
      if (newest === undefined) return null;
      return {
        map: MAP_NAME,
        frames: frames.map(toListed),
        // A newer frame can be in while the next hour is still made of the one
        // before it, as after a request that failed.
        ahead: ahead.filter(({ at }) => at > newest.at).map(toListed),
      };
    },
    picture: (name) => {
      if (name === MAP_NAME) return map;
      return [...leaving, ...frames, ...ahead].find(
        (picture) => picture.name === name,
      )?.webp;
    },
  };
}

/**
 * The box around the home that a picture of so many pixels each way shows, in
 * whole Web Mercator meters: west, south, east and north.
 */
function boxAround(
  { latitude, longitude }: HomeLocation,
  sizePx: number,
): string {
  const radians = latitude * RADIANS_PER_DEGREE;
  const x = EARTH_RADIUS_M * longitude * RADIANS_PER_DEGREE;
  const y = EARTH_RADIUS_M * Math.log(Math.tan(Math.PI / 4 + radians / 2));
  // The projection stretches the ground, more and more towards the poles.
  const ground = (GROUND_M * sizePx) / PICTURE_PX;
  const half = ground / 2 / Math.cos(radians);
  return [x - half, y - half, x + half, y + half].map(Math.round).join();
}

function mapUrl(box: string): string {
  const size = [PICTURE_PX, PICTURE_PX].join();
  return `${MAP_URL}?bbox=${box}&bboxSR=3857&imageSR=3857&size=${size}&format=png&f=image`;
}

function frameUrl(box: string, at: number): string {
  const size = String(ASKED_PX);
  return `${RADAR_URL}?service=WMS&version=1.1.1&request=GetMap&layers=${RADAR_LAYER}&styles=&srs=EPSG:3857&bbox=${box}&width=${size}&height=${size}&format=image/png&transparent=true&time=${toIso(at)}`;
}

/** Reads the times of NOAA's list, in epoch milliseconds, without those that can't be read. */
function readTimes(capabilities: Buffer): readonly number[] {
  const [, list = ''] = TIME_LIST.exec(capabilities.toString()) ?? [];
  const times = list.split(',').flatMap(readTime);
  if (times.length === 0) throw new Error('It has no time that can be read');
  return times;
}

function readTime(text: string): number | readonly [] {
  try {
    return Temporal.Instant.from(text).epochMilliseconds;
  } catch {
    return [];
  }
}

/**
 * The times that the loop shows, the newest first: the one nearest to each five
 * minutes on the clock of the hour that ends at the newest time. A time that's
 * half-way to the next five minutes would be there twice, so from there on it's
 * near neither, and a gap in the list is a gap in the loop.
 */
function pickLoop(times: readonly number[]): readonly number[] {
  const newest = Math.max(...times);
  // The nearest to the newest time, or of two as near the earlier.
  const last =
    Math.ceil((newest - HALF_OF_FIVE_MINUTES_MS) / FIVE_MINUTES_MS) *
    FIVE_MINUTES_MS;
  return Array.from(
    { length: LOOP_LENGTH },
    (_, index) => last - index * FIVE_MINUTES_MS,
  ).flatMap((mark) => {
    const distanceTo = (time: number) => Math.abs(time - mark);
    const nearest = times.reduce((best, time) =>
      distanceTo(time) < distanceTo(best) ? time : best,
    );
    return distanceTo(nearest) < HALF_OF_FIVE_MINUTES_MS ? nearest : [];
  });
}

/**
 * Opens the PNG that a service sent, once for everything that reads it, which
 * takes a clone. Throws for anything else, and has sharp refuse one with more
 * pixels than a square of this size, by its header (SEC-5).
 */
function openPng(body: Buffer, sizePx: number): Sharp {
  // Before sharp sees it, because it would read an SVG, which can name other
  // files (SEC-5). Both services answer a request that they refuse with a 200
  // and a text.
  if (!body.subarray(0, PNG_START.length).equals(PNG_START)) {
    throw new Error("It isn't a PNG");
  }
  return sharp(body, { limitInputPixels: sizePx * sizePx });
}

/** Makes the copy of the map that the server keeps. */
function readMap(body: Buffer): Promise<Buffer<ArrayBuffer>> {
  return toWebp(openPng(body, PICTURE_PX));
}

/**
 * Makes a frame of a picture of the radar: its middle, which the wall shows, and
 * how strong the echo is in each cell of the whole. Throws for a picture that's
 * smaller than what was asked for.
 */
async function readFrame(at: number, body: Buffer) {
  const png = openPng(body, ASKED_PX);
  const { width, height } = await png.metadata();
  // The middle can still fit then, and the next hour of a fast storm wouldn't.
  if (width < ASKED_PX || height < ASKED_PX) {
    throw new Error('It has no room for its margins');
  }
  const webp = await cutOut(png, { left: MARGIN_PX, top: MARGIN_PX });
  const cells = await png
    .clone()
    // A picture that rain covers whole can come without transparency.
    .ensureAlpha()
    .resize(SKY_CELLS, SKY_CELLS)
    .raw()
    .toBuffer();
  const name = `radar-${String(at)}.webp`;
  const frame: Frame = { at, name, webp, strengths: readStrengths(cells) };
  return { png, frame };
}

/**
 * Makes the pictures of the hour after a frame. Each is cut out of what NOAA
 * sent of it, moved against the rain by as far as the rain gets until then.
 */
async function makeAhead(
  { at: madeOf, png }: SentPicture,
  { right, down }: Motion,
): Promise<readonly Picture[]> {
  const pictures: Picture[] = [];
  // One after another, because all at once take 95 MB more memory.
  for (let step = 1; step <= PICTURES_AHEAD; step += 1) {
    const at = madeOf + step * FIVE_MINUTES_MS;
    const share = step / PICTURES_AHEAD;
    const webp = await cutOut(png, {
      left: MARGIN_PX - Math.round(right * CELL_PX * share),
      top: MARGIN_PX - Math.round(down * CELL_PX * share),
    });
    // A browser keeps a picture for an hour, so its name says what it's made of.
    pictures.push({
      at,
      name: `ahead-${String(madeOf)}-${String(at)}.webp`,
      webp,
    });
  }
  return pictures;
}

/** Cuts what the wall shows out of a picture of the radar. */
function cutOut(
  png: Sharp,
  corner: { readonly left: number; readonly top: number },
): Promise<Buffer<ArrayBuffer>> {
  const size = { width: PICTURE_PX, height: PICTURE_PX };
  return toWebp(png.clone().extract({ ...corner, ...size }));
}

/** The same pixels as WebP, and nothing that came with them (SEC-6). */
function toWebp(png: Sharp): Promise<Buffer<ArrayBuffer>> {
  return png.webp({ lossless: true }).toBuffer();
}

function toListed({ at, name }: Picture): ListedPicture {
  return { at: toIso(at), name };
}

/** An instant as the answers and NOAA's list both spell it. */
function toIso(at: number): string {
  return toWireInstant(Temporal.Instant.fromEpochMilliseconds(at));
}
