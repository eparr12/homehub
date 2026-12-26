import sharp from 'sharp';
import type { HomeLocation } from '../../config.ts';
import { toWireInstant } from '../../wire-instant.ts';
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
// The sphere that Web Mercator takes the earth for.
const EARTH_RADIUS_M = 6_378_137;
const RADIANS_PER_DEGREE = Math.PI / 180;

const FIVE_MINUTES_MS = 300_000;
const HALF_OF_FIVE_MINUTES_MS = FIVE_MINUTES_MS / 2;
// An hour's five minutes on the clock, its first and its last included.
const LOOP_LENGTH = 13;

// The list is a text, so no schema fits it, and only its times are read (TS-5).
const TIME_LIST = /<Dimension name="time"[^>]*>([^<]*)</;

// How every PNG starts.
const PNG_START = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const MAP_NAME = 'map.webp';

/** What a picture can be called, the map or a frame by its epoch milliseconds. */
export const PICTURE_NAME = /^(?:map|radar-\d+)\.webp$/;

/** What the radar has to show, by the names that picture() takes. */
export interface RadarList {
  readonly map: string;
  /** The oldest first. */
  readonly frames: readonly { readonly at: string; readonly name: string }[];
}

/** The last hour of radar around the home, over a map. */
export interface Radar {
  /**
   * Asks for the map until it has it, and for the pictures that the last hour
   * has got since. It rejects at the first request that fails, with an error
   * that never says where the home is, as ask.ts makes them (SEC-7), and keeps
   * what came before it.
   */
  readonly refresh: (signal: AbortSignal) => Promise<void>;
  /** What there is to show, or null until there's a frame. */
  readonly list: () => RadarList | null;
  /** A picture as WebP, or undefined when there's none of this name. */
  readonly picture: (name: string) => Buffer<ArrayBuffer> | undefined;
}

/** A picture of the radar, by its time in epoch milliseconds. */
interface Frame {
  readonly at: number;
  readonly webp: Buffer<ArrayBuffer>;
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
  const box = boxAround(home);
  let map: Buffer<ArrayBuffer> | undefined;
  let frames: readonly Frame[] = [];
  let leaving: readonly Frame[] = [];

  const askForPicture = (what: string, url: string, signal: AbortSignal) =>
    ask({ what, url, read: toWebp }, signal);

  return {
    refresh: async (signal) => {
      map ??= await askForPicture('The map', mapUrl(box), signal);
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
        const url = frameUrl(box, at);
        const webp = await askForPicture("The radar's picture", url, signal);
        frames = [...frames, { at, webp }].toSorted((a, b) => a.at - b.at);
      }
    },
    list: () => {
      if (frames.length === 0) return null;
      return {
        map: MAP_NAME,
        frames: frames.map(({ at }) => ({ at: toIso(at), name: nameOf(at) })),
      };
    },
    picture: (name) => {
      if (name === MAP_NAME) return map;
      return [...leaving, ...frames].find(({ at }) => nameOf(at) === name)
        ?.webp;
    },
  };
}

/** The box around the home, in whole Web Mercator meters: west, south, east and north. */
function boxAround({ latitude, longitude }: HomeLocation): string {
  const radians = latitude * RADIANS_PER_DEGREE;
  const x = EARTH_RADIUS_M * longitude * RADIANS_PER_DEGREE;
  const y = EARTH_RADIUS_M * Math.log(Math.tan(Math.PI / 4 + radians / 2));
  // The projection stretches the ground, more and more towards the poles.
  const half = GROUND_M / 2 / Math.cos(radians);
  return [x - half, y - half, x + half, y + half].map(Math.round).join();
}

function mapUrl(box: string): string {
  const size = [PICTURE_PX, PICTURE_PX].join();
  return `${MAP_URL}?bbox=${box}&bboxSR=3857&imageSR=3857&size=${size}&format=png&f=image`;
}

function frameUrl(box: string, at: number): string {
  const size = String(PICTURE_PX);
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
 * Makes the copy of a picture that the server keeps: the same pixels as WebP,
 * and nothing that came with them (SEC-6). Throws for anything but a PNG of the
 * size that was asked for, or smaller.
 */
function toWebp(png: Buffer): Promise<Buffer<ArrayBuffer>> {
  // Before sharp sees it, because it would read an SVG, which can name other
  // files (SEC-5). Both services answer a request that they refuse with a 200
  // and a text.
  if (!png.subarray(0, PNG_START.length).equals(PNG_START)) {
    throw new Error("It isn't a PNG");
  }
  return sharp(png, { limitInputPixels: PICTURE_PX * PICTURE_PX })
    .webp({ lossless: true })
    .toBuffer();
}

function nameOf(at: number): string {
  return `radar-${String(at)}.webp`;
}

/** An instant as the answers and NOAA's list both spell it. */
function toIso(at: number): string {
  return toWireInstant(Temporal.Instant.fromEpochMilliseconds(at));
}
