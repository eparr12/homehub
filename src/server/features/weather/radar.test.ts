import sharp, { type Sharp } from 'sharp';
import { assert, describe, expect, it, vi } from 'vitest';
import type { HomeLocation } from '../../config.ts';
import { createRadar, type Radar } from './radar.ts';

// The Washington Monument stands in for the home (GIT-7).
const MONUMENT: HomeLocation = { latitude: 38.89, longitude: -77.04 };
const MAP_BOX = '-8730225,4551755,-8421882,4860099';
// The same place, with the margins that the next hour's rain is still in.
const RADAR_BOX = '-8897135,4384846,-8254972,5027009';

const MAP_URL = `https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/export?bbox=${MAP_BOX}&bboxSR=3857&imageSR=3857&size=702,702&format=png&f=image`;
const NOAA = 'https://opengeo.ncep.noaa.gov/geoserver/conus/conus_bref_qcd/ows';
const TIMES_URL = `${NOAA}?service=WMS&version=1.3.0&request=GetCapabilities`;

// A made-up hour and a half, 79 to 157 s apart, as the times of NOAA's list
// are.
const LISTED = listTimes(
  '16:29:41 16:31:45 16:33:09 16:35:35 16:38:12 16:39:31 16:41:29 16:43:40',
  '16:45:12 16:47:42 16:49:25 16:51:32 16:53:51 16:55:19 16:57:11 16:59:46',
  '17:01:23 17:03:37 17:05:38 17:06:59 17:09:22 17:11:26 17:12:50 17:15:16',
  '17:17:53 17:19:12 17:21:10 17:23:21 17:24:53 17:27:23 17:29:06 17:31:13',
  '17:33:32 17:35:00 17:36:52 17:39:27 17:41:04 17:43:18 17:45:19 17:46:40',
  '17:49:03 17:51:07 17:52:31 17:54:57 17:57:34 17:58:53 18:00:51',
);
// The nearest of them to 17:00, to 17:05 and so on to 18:00.
const LOOP = listTimes(
  '16:59:46 17:05:38 17:09:22 17:15:16 17:19:12 17:24:53 17:29:06',
  '17:35:00 17:39:27 17:45:19 17:49:03 17:54:57 18:00:51',
);
const OLDEST = at('16:59:46');
const NEWEST = at('18:00:51');

// The list five minutes later, whose newest time is a little before 18:05.
const LISTED_LATER = [...LISTED.slice(3), ...listTimes('18:03:02 18:04:34')];
const NEXT_NEWEST = at('18:04:34');
const LOOP_LATER = [...LOOP.slice(1), NEXT_NEWEST];

// Of the loop's, enough to see how the rain moves, for the tests that draw it.
const FEW = listTimes('17:29:06 17:39:27 17:49:03 18:00:51');

const MAP_COLOR = [200, 210, 190];

// What the server hands out, and what it asks for of the radar.
const PICTURE_PX = 702;
const MARGIN_PX = 380;
const ASKED_PX = 1462;
const KM_PER_PX = 240 / 702;
const EARTH_RADIUS_KM = 6378.137;

const FIVE_MINUTES_MS = 300_000;
const AN_HOUR_MS = 3_600_000;

/** A time of Dec 24, 2026, as NOAA's list has it. */
function at(time: string): string {
  return `2026-12-24T${time.padEnd(12, '.000')}Z`;
}

function listTimes(...lines: readonly string[]): readonly string[] {
  return lines.flatMap((line) => line.split(' ')).map(at);
}

/** Where the radar's picture of a time is. */
function frameUrl(time: string): string {
  return `${NOAA}?service=WMS&version=1.1.1&request=GetMap&layers=conus_bref_qcd&styles=&srs=EPSG:3857&bbox=${RADAR_BOX}&width=1462&height=1462&format=image/png&transparent=true&time=${time}`;
}

/** The name of a time's picture. */
function nameOf(time: string): string {
  return `radar-${String(Date.parse(time))}.webp`;
}

/** The next hour's pictures as the radar lists them, made of a time's. */
function listAhead(newest: string) {
  const madeOf = Date.parse(newest);
  return Array.from({ length: 12 }, (_, index) => {
    const ms = madeOf + (index + 1) * FIVE_MINUTES_MS;
    return {
      at: new Date(ms).toISOString(),
      name: `ahead-${String(madeOf)}-${String(ms)}.webp`,
    };
  });
}

/** What the radar lists when it has the pictures of these times, and by default twelve of the newest. */
function listing(
  times: readonly string[],
  ahead = listAhead(times.at(-1) ?? ''),
) {
  const frames = times.map((time) => ({ at: time, name: nameOf(time) }));
  return { map: 'map.webp', frames, ahead };
}

type Answer = (request: Request) => Response | Promise<Response>;

/**
 * Answers as the map's service and NOAA do, with these times in the list, and a
 * picture of one color for each unless the test draws them.
 */
function answerWith(
  times: readonly string[],
  drawRadar = (time: string) => makePng(colorOf(time), ASKED_PX),
): Answer {
  return async ({ url }) => {
    if (url === TIMES_URL) return new Response(capabilities(times.join()));
    const time = new URL(url).searchParams.get('time');
    return new Response(
      await (time === null ? makePng(MAP_COLOR, PICTURE_PX) : drawRadar(time)),
    );
  };
}

/** How many pixels wide and high a request asks its picture to be. */
function askedPx(url: string): number {
  const { searchParams } = new URL(url);
  return parseInt(searchParams.get('width') ?? searchParams.get('size') ?? '');
}

/** Answers as answerWith(LISTED) does, but for one address. */
function answerAllBut(url: string, answer: Answer): Answer {
  const answerRest = answerWith(LISTED);
  return (request) =>
    request.url === url ? answer(request) : answerRest(request);
}

/** An answer without a body. */
function status(code: number): Answer {
  return () => new Response(null, { status: code });
}

/** Never answers, and rejects as fetch does once the request's signal aborts. */
function hang({ signal }: Request): Promise<Response> {
  return new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => {
      reject(signal.reason as Error);
    });
  });
}

/** What NOAA says of its radar, cut down to what's around the list, with a list of another kind before it. */
function capabilities(list: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?><WMS_Capabilities version="1.3.0"><Capability><Layer queryable="1" opaque="0"><Name>conus_bref_qcd</Name><Dimension name="elevation" units="m">0,500</Dimension><Dimension name="time" default="2026-12-24T18:09:00Z" units="ISO8601" nearestValue="1">${list}</Dimension></Layer></Capability></WMS_Capabilities>`;
}

/** The color of a time's picture, which no other time of the lists has. */
function colorOf(time: string): readonly number[] {
  const date = new Date(time);
  return [date.getUTCHours(), date.getUTCMinutes(), date.getUTCSeconds()];
}

// Each picture that a test has made, because they're as large as what the radar
// asks for, and making them again would take most of this file's time.
const made = new Map<string, Promise<Buffer<ArrayBuffer>>>();

/** A picture of one color, as high as it's wide unless the test says otherwise. */
function makePng(
  color: readonly number[],
  width: number,
  height = width,
): Promise<Buffer<ArrayBuffer>> {
  const key = [color, width, height].join();
  const [r = 0, g = 0, b = 0] = color;
  const png =
    made.get(key) ??
    sharp({ create: { width, height, channels: 3, background: { r, g, b } } })
      .png()
      .toBuffer();
  made.set(key, png);
  return png;
}

/** A kept picture's one color, or undefined for no picture. */
async function readColor(
  webp: Buffer | undefined,
): Promise<readonly number[] | undefined> {
  if (webp === undefined) return undefined;
  return [...(await sharp(webp).raw().toBuffer()).subarray(0, 3)];
}

/**
 * A picture as large as the radar asks for, with a copyright and a place in its
 * EXIF. Its pixels are transparent, solid and half of each in turn, and few
 * have the color of the one before.
 */
function drawPicture(): Promise<Buffer<ArrayBuffer>> {
  const pixels = Buffer.alloc(ASKED_PX * ASKED_PX * 4);
  for (let pixel = 0; pixel < ASKED_PX * ASKED_PX; pixel += 1) {
    const alpha = [0, 255, 128][pixel % 3] ?? 0;
    pixels.set([pixel % 251, pixel % 241, pixel % 239, alpha], pixel * 4);
  }
  return sharp(pixels, {
    raw: { width: ASKED_PX, height: ASKED_PX, channels: 4 },
  })
    .withExif({
      IFD0: { Copyright: 'Made up' },
      IFD3: { GPSLatitude: '10/1 0/1 0/1', GPSLatitudeRef: 'N' },
    })
    .png()
    .toBuffer();
}

/**
 * What one sees of a picture: its pixels over a gray ground. A pixel that's
 * wholly transparent may have another color in a copy, which nobody sees.
 */
function readPixels(picture: Buffer | Sharp): Promise<Buffer> {
  return (Buffer.isBuffer(picture) ? sharp(picture) : picture)
    .flatten({ background: '#808080' })
    .raw()
    .toBuffer();
}

/** So many km from the home, to the right and down, or less than 0 to the left and up. */
interface Place {
  readonly right: number;
  readonly down: number;
}

/** A round storm, in km. */
interface Storm {
  /** Its middle on the newest picture. */
  readonly at: Place;
  /** How far it gets in an hour. */
  readonly speed: Place;
  readonly radius: number;
}

/** Where a storm's middle is at a time. */
function locate({ at: { right, down }, speed }: Storm, time: string): Place {
  const hours = (Date.parse(time) - Date.parse(NEWEST)) / AN_HOUR_MS;
  return {
    right: right + speed.right * hours,
    down: down + speed.down * hours,
  };
}

/**
 * NOAA's picture of a time with these storms on it, in its color of 40 dBZ. The
 * rest is transparent, or gray on a picture without transparency.
 */
function drawStorms(
  storms: readonly Storm[],
  time: string,
  { isOpaque = false } = {},
): Promise<Buffer<ArrayBuffer>> {
  const toPx = (km: number) => String(km / KM_PER_PX);
  const size = String(ASKED_PX);
  const middle = String(ASKED_PX / 2);
  const circles = storms.map((storm) => {
    const { right, down } = locate(storm, time);
    return `<circle cx="${toPx(right)}" cy="${toPx(down)}" r="${toPx(storm.radius)}" fill="#fdde05" />`;
  });
  const picture = sharp(
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><g transform="translate(${middle} ${middle})">${circles.join('')}</g></svg>`,
    ),
  );
  return (isOpaque ? picture.flatten({ background: '#808080' }) : picture)
    .png()
    .toBuffer();
}

/** The middle of the rain on a picture that the server hands out, or undefined when it's dry. */
async function findRain(webp: Buffer | undefined): Promise<Place | undefined> {
  if (webp === undefined) throw new Error("There's no such picture");
  const pixels = await readPixels(webp);
  let count = 0;
  let columns = 0;
  let rows = 0;
  for (let pixel = 0; pixel < PICTURE_PX * PICTURE_PX; pixel += 1) {
    // Half-way between the gray's blue and the storm's.
    if ((pixels[pixel * 3 + 2] ?? 0) >= 66) continue;
    count += 1;
    columns += pixel % PICTURE_PX;
    rows += Math.floor(pixel / PICTURE_PX);
  }
  if (count === 0) return undefined;
  const toKm = (sum: number) => (sum / count - PICTURE_PX / 2) * KM_PER_PX;
  return { right: toKm(columns), down: toKm(rows) };
}

/** How many km lie between two places, or NaN when it's dry. */
function countKm(from: Place | undefined, to: Place): number {
  if (from === undefined) return NaN;
  return Math.hypot(from.right - to.right, from.down - to.down);
}

/**
 * The middle of a box and how much ground it shows each way, on the sphere that
 * Web Mercator takes the earth for.
 */
function measure(box: string) {
  const [west = 0, south = 0, east = 0, north = 0] = box
    .split(',')
    .map((meters) => Number(meters) / (EARTH_RADIUS_KM * 1000));
  const toLatitude = (y: number) => 2 * Math.atan(Math.exp(y)) - Math.PI / 2;
  const latitude = toLatitude((south + north) / 2);
  const width = (east - west) * Math.cos(latitude);
  const height = toLatitude(north) - toLatitude(south);
  return {
    latitude: toDegrees(latitude),
    longitude: toDegrees((west + east) / 2),
    widthKm: Math.round(width * EARTH_RADIUS_KM),
    heightKm: Math.round(height * EARTH_RADIUS_KM),
  };
}

/** An angle in degrees, to a ten-thousandth, which is some ten meters of ground. */
function toDegrees(radians: number): number {
  return Number(((radians * 180) / Math.PI).toFixed(4));
}

/** A signal that never aborts. */
function neverAborts(): AbortSignal {
  return new AbortController().signal;
}

/**
 * The radar of a home at the Monument, unless the test puts it elsewhere, over
 * a stand-in for fetch, which answers as answerWith(LISTED) does until the test
 * says otherwise and keeps every request.
 */
function setUp({
  answer = answerWith(LISTED),
  location = MONUMENT,
}: { readonly answer?: Answer; readonly location?: HomeLocation } = {}) {
  let answerNow = answer;
  const requests: Request[] = [];
  const radar = createRadar(location, async (input, init) => {
    const request = new Request(input, init);
    requests.push(request);
    return answerNow(request);
  });
  return {
    radar,
    requests,
    /** The addresses asked since the last look, in their order. */
    takeAsked: () => requests.splice(0).map(({ url }) => url),
    answerFromNow: (next: Answer) => {
      answerNow = next;
    },
  };
}

/** What a refresh that fails says, and why. */
async function explain(refresh: Promise<void>) {
  const error: unknown = await refresh.catch((reason: unknown) => reason);
  assert(error instanceof Error, "the refresh didn't fail");
  const { message, cause } = error;
  return { message, cause: cause instanceof Error ? cause.message : cause };
}

describe('the radar', () => {
  it('has nothing before its first refresh', () => {
    const { radar } = setUp();

    expect([radar.list(), radar.picture('map.webp')]).toEqual([
      null,
      undefined,
    ]);
  });

  it("asks for the map, for the times, and for the picture nearest to each five minutes of the clock's last hour, the newest first", async () => {
    const { radar, takeAsked } = setUp();

    await radar.refresh(neverAborts());

    expect(takeAsked()).toEqual([
      MAP_URL,
      TIMES_URL,
      ...LOOP.toReversed().map(frameUrl),
    ]);
  });

  it('names HomeHub in every request, and follows no redirect', async () => {
    const { radar, requests } = setUp();

    await radar.refresh(neverAborts());

    expect(
      requests.map(({ redirect, headers }) => ({
        redirect,
        ...Object.fromEntries(headers),
      })),
    ).toEqual(
      Array(15).fill({
        redirect: 'manual',
        'user-agent': 'HomeHub family dashboard',
      }),
    );
  });

  // The two ends of the lower 48 states, where the projection stretches the
  // ground by 1.10 and by 1.52.
  it.each([
    { latitude: 25, longitude: -81 },
    { latitude: 49, longitude: -123 },
  ])(
    "asks for 240 km of ground each way for the map and 500 for the radar's pictures at $latitude degrees north, with the home in the middle",
    async (location) => {
      const { radar, takeAsked } = setUp({ location });

      await radar.refresh(neverAborts());

      const boxes = takeAsked().flatMap(
        (url) => new URL(url).searchParams.get('bbox') ?? [],
      );
      expect(boxes.map(measure)).toEqual([
        { ...location, widthKm: 240, heightKm: 240 },
        ...LOOP.map(() => ({ ...location, widthKm: 500, heightKm: 500 })),
      ]);
    },
  );

  it("lists the map, the last hour's pictures and the next hour's, each with its own time, the oldest first", async () => {
    const { radar } = setUp();

    await radar.refresh(neverAborts());

    expect(radar.list()).toEqual(listing(LOOP));
  });

  it('has each picture under its name, and none under the name of a time that it left out', async () => {
    const { radar } = setUp();

    await radar.refresh(neverAborts());

    const names = [
      'map.webp',
      ...LOOP.map(nameOf),
      ...listAhead(NEWEST).map(({ name }) => name),
      nameOf(at('17:01:23')),
    ];
    expect(
      await Promise.all(names.map((name) => readColor(radar.picture(name)))),
    ).toEqual([
      MAP_COLOR,
      ...LOOP.map(colorOf),
      ...listAhead(NEWEST).map(() => colorOf(NEWEST)),
      undefined,
    ]);
  });

  // The oldest picture, because twelve more are made of the newest.
  it('keeps the middle of a picture as WebP, the same pixel for pixel, without the EXIF that came with it', async () => {
    const sent = await drawPicture();
    const { radar } = setUp({
      answer: answerAllBut(frameUrl(OLDEST), () => new Response(sent)),
    });

    await radar.refresh(neverAborts());

    const kept = radar.picture(nameOf(OLDEST));
    assert(kept !== undefined, 'the picture was refused');
    const before = await sharp(sent).metadata();
    const { format, width, height, exif } = await sharp(kept).metadata();
    const middle = sharp(sent).extract({
      left: MARGIN_PX,
      top: MARGIN_PX,
      width: PICTURE_PX,
      height: PICTURE_PX,
    });
    // By equals(), because a comparison that lists the differences between two
    // million numbers never ends.
    const [sentPixels, pixels] = await Promise.all(
      [middle, kept].map(readPixels),
    );
    expect({
      hadExif: before.exif !== undefined,
      format,
      width,
      height,
      exif,
      isSame: sentPixels?.equals(pixels ?? Buffer.of()),
    }).toEqual({
      hadExif: true,
      format: 'webp',
      width: PICTURE_PX,
      height: PICTURE_PX,
      exif: undefined,
      isSame: true,
    });
  });
});

describe("the radar's loop", () => {
  it('goes on without the five minutes that no picture is near', async () => {
    const hasGap = (time: string) =>
      time > at('17:28:00') && time < at('17:33:00');
    const { radar } = setUp({
      answer: answerWith(LISTED.filter((time) => !hasGap(time))),
    });

    await radar.refresh(neverAborts());

    expect(radar.list()).toEqual(
      listing(LOOP.filter((time) => time !== at('17:29:06'))),
    );
  });

  // At 17:07:30, a picture is as near to 17:05 as to 17:10, and would be there
  // twice.
  it('has a picture 149.999 s from its five minutes, on either side, and none that is 150 s away', async () => {
    const { radar } = setUp({
      answer: answerWith(
        listTimes('17:00:00 17:07:30 17:17:29.999 17:32:30.001 18:00:00'),
      ),
    });

    await radar.refresh(neverAborts());

    expect(radar.list()).toEqual(
      listing(listTimes('17:00:00 17:17:29.999 17:32:30.001 18:00:00')),
    );
  });

  it('has 13 pictures, too, when the newest time is half-way between two five minutes', async () => {
    const { radar } = setUp({
      answer: answerWith([...LISTED, at('18:02:30')]),
    });

    await radar.refresh(neverAborts());

    expect(radar.list()).toEqual(listing(LOOP));
  });

  it('has the same pictures when the newest time comes first', async () => {
    const { radar } = setUp({ answer: answerWith(LISTED.toReversed()) });

    await radar.refresh(neverAborts());

    expect(radar.list()).toEqual(listing(LOOP));
  });

  it("leaves out a time that it can't read", async () => {
    const { radar } = setUp({
      answer: answerWith(['soon', ...LISTED, at('24:61:00'), '']),
    });

    await radar.refresh(neverAborts());

    expect(radar.list()).toEqual(listing(LOOP));
  });
});

describe('the radar, at its next refresh', () => {
  it('asks for the times and for the one new picture', async () => {
    const { radar, takeAsked, answerFromNow } = setUp();
    await radar.refresh(neverAborts());
    takeAsked();

    answerFromNow(answerWith(LISTED_LATER));
    await radar.refresh(neverAborts());

    expect(takeAsked()).toEqual([TIMES_URL, frameUrl(NEXT_NEWEST)]);
    expect(radar.list()).toEqual(listing(LOOP_LATER));
  });

  it('has a nearer picture for the last five minutes once the list has one', async () => {
    const until = LISTED.indexOf(at('17:57:34')) + 1;
    const { radar, takeAsked, answerFromNow } = setUp({
      answer: answerWith(LISTED.slice(0, until)),
    });
    await radar.refresh(neverAborts());
    const before = radar.list();
    takeAsked();

    answerFromNow(answerWith(LISTED));
    await radar.refresh(neverAborts());

    expect(before).toEqual(listing([...LOOP.slice(0, -1), at('17:57:34')]));
    expect(takeAsked()).toEqual([TIMES_URL, frameUrl(NEWEST)]);
    expect(radar.list()).toEqual(listing(LOOP));
  });

  // The wall's answer can be a minute old, and still name it.
  it('has a picture that has left the loop once more, and no longer', async () => {
    const { radar, answerFromNow } = setUp();
    await radar.refresh(neverAborts());
    answerFromNow(answerWith(LISTED_LATER));

    const colors: unknown[] = [];
    for (let run = 1; run <= 2; run += 1) {
      await radar.refresh(neverAborts());
      colors.push(await readColor(radar.picture(nameOf(OLDEST))));
    }

    expect(colors).toEqual([colorOf(OLDEST), undefined]);
  });
});

describe("the radar's next hour", () => {
  /** Where the rain is on each of its pictures, beside the time that it shows. */
  async function followRain(radar: Radar) {
    const { ahead } = radar.list() ?? { ahead: [] };
    return Promise.all(
      ahead.map(async ({ at: time, name }) => ({
        time,
        rain: await findRain(radar.picture(name)),
      })),
    );
  }

  // It gets 105 km in an hour, and stays on the picture.
  const STORM: Storm = {
    at: { right: -45, down: 35 },
    speed: { right: 80, down: -68 },
    radius: 15,
  };

  it.each([
    { kind: 'with transparency', isOpaque: false },
    { kind: 'without transparency', isOpaque: true },
  ])(
    'has a storm within 7 km of where it gets to on each of its twelve pictures, by pictures $kind',
    async ({ isOpaque }) => {
      const { radar } = setUp({
        answer: answerWith(FEW, (time) =>
          drawStorms([STORM], time, { isOpaque }),
        ),
      });

      await radar.refresh(neverAborts());

      const distances = (await followRain(radar)).map(({ time, rain }) =>
        countKm(rain, locate(STORM, time)),
      );
      expect(distances).toHaveLength(12);
      expect(Math.max(...distances)).toBeLessThan(7);
    },
  );

  // A cell is 6 km wide, and each of these 4.
  it('goes by showers that are smaller than a cell of the sky', async () => {
    const showers: readonly Storm[] = [
      { right: -97, down: 88 },
      { right: -71, down: 23 },
      { right: -58, down: 61 },
      { right: -35, down: -12 },
      { right: -22, down: 94 },
      { right: -6, down: 37 },
      { right: 9, down: -27 },
      { right: 17, down: 72 },
    ].map((place) => ({ at: place, speed: STORM.speed, radius: 2 }));
    const { radar } = setUp({
      answer: answerWith(FEW, (time) => drawStorms(showers, time)),
    });

    await radar.refresh(neverAborts());

    // Their middle, half-way through the hour and at its end.
    const rains = (await followRain(radar)).map(({ rain }) => rain);
    const distances = [
      countKm(rains[5], { right: 7.1, down: 8 }),
      countKm(rains[11], { right: 47.1, down: -26 }),
    ];
    expect(Math.max(...distances)).toBeLessThan(7);
  });

  it('has a storm come in from outside that no picture has shown yet', async () => {
    const storm: Storm = {
      at: { right: -190, down: -20 },
      speed: { right: 110, down: 0 },
      radius: 15,
    };
    const { radar } = setUp({
      answer: answerWith(FEW, (time) => drawStorms([storm], time)),
    });

    await radar.refresh(neverAborts());

    const shown = await Promise.all(
      FEW.map((time) => findRain(radar.picture(nameOf(time)))),
    );
    const last = (await followRain(radar)).at(-1);
    expect(shown).toEqual(FEW.map(() => undefined));
    expect(countKm(last?.rain, { right: -80, down: -20 })).toBeLessThan(7);
  });

  // It gets 150 km to the right and as many up, and the margins are 130 wide.
  it('has a storm that is faster than its margins about as far as they go', async () => {
    const storm: Storm = {
      at: { right: -100, down: 100 },
      speed: { right: 150, down: -150 },
      radius: 60,
    };
    const { radar } = setUp({
      answer: answerWith(FEW, (time) => drawStorms([storm], time)),
    });

    await radar.refresh(neverAborts());

    const last = (await followRain(radar)).at(-1);
    expect(countKm(last?.rain, { right: 27, down: -27 })).toBeLessThan(7);
  });

  it('has twelve pictures without rain when the sky is empty', async () => {
    const { radar } = setUp({
      answer: answerWith(FEW, (time) => drawStorms([], time)),
    });

    await radar.refresh(neverAborts());

    expect(radar.list()).toEqual(listing(FEW));
    expect((await followRain(radar)).map(({ rain }) => rain)).toEqual(
      FEW.concat(FEW, FEW).map(() => undefined),
    );
  });

  it("has no picture when the rain doesn't move as one", async () => {
    const storms: readonly Storm[] = [
      { right: 100, down: 0 },
      { right: -50, down: 87 },
      { right: -50, down: -87 },
    ].map((speed) => ({
      at: { right: speed.right * 0.7, down: speed.down * 0.7 },
      speed,
      radius: 8,
    }));
    const { radar } = setUp({
      answer: answerWith(FEW, (time) => drawStorms(storms, time)),
    });

    await radar.refresh(neverAborts());

    expect(radar.list()).toEqual(listing(FEW, []));
  });

  it('has no picture without an older one to go by, and twelve once there are some', async () => {
    const { radar, answerFromNow } = setUp({ answer: answerWith([NEWEST]) });

    await radar.refresh(neverAborts());
    const before = radar.list();
    answerFromNow(answerWith(LISTED));
    await radar.refresh(neverAborts());

    expect(before).toEqual(listing([NEWEST], []));
    expect(radar.list()).toEqual(listing(LOOP));
  });

  it('has twelve of a newer picture when nobody could say how the rain moved before it', async () => {
    const { radar, answerFromNow } = setUp({ answer: answerWith([NEWEST]) });
    await radar.refresh(neverAborts());

    answerFromNow(answerWith(LISTED_LATER));
    await radar.refresh(neverAborts());

    expect(radar.list()).toEqual(listing(LOOP_LATER));
  });

  it('has no picture any more once a newer one says nothing of how the rain moves', async () => {
    const { radar, answerFromNow } = setUp();
    await radar.refresh(neverAborts());

    // One storm, where it rained everywhere before.
    answerFromNow(
      answerWith(LISTED_LATER, (time) => drawStorms([STORM], time)),
    );
    await radar.refresh(neverAborts());

    expect(radar.list()).toEqual(listing(LOOP_LATER, []));
  });

  // The wall's answer can be a minute old, and still name them.
  it("has the last refresh's pictures once more, and no longer", async () => {
    const { radar, answerFromNow } = setUp();
    await radar.refresh(neverAborts());
    answerFromNow(answerWith(LISTED_LATER));

    const colors: unknown[] = [];
    for (let run = 1; run <= 2; run += 1) {
      await radar.refresh(neverAborts());
      const pictures = listAhead(NEWEST).map(({ name }) => radar.picture(name));
      colors.push(await Promise.all(pictures.map(readColor)));
    }

    expect(colors).toEqual([
      listAhead(NEWEST).map(() => colorOf(NEWEST)),
      listAhead(NEWEST).map(() => undefined),
    ]);
  });

  it("has the very same pictures two refreshes later while there's no newer one", async () => {
    const { radar } = setUp();
    const listPictures = () =>
      radar.list()?.ahead.map(({ name }) => radar.picture(name)) ?? [];
    await radar.refresh(neverAborts());
    const before = listPictures();

    await radar.refresh(neverAborts());
    await radar.refresh(neverAborts());

    const after = listPictures();
    expect(before).toHaveLength(12);
    expect(after.map((webp, index) => webp === before[index])).toEqual(
      before.map(() => true),
    );
  });

  it('has twelve of the newest after a refresh that failed on its way', async () => {
    const { radar, answerFromNow } = setUp({
      answer: answerAllBut(frameUrl(at('17:49:03')), status(503)),
    });
    await explain(radar.refresh(neverAborts()));

    answerFromNow(answerWith(LISTED));
    await radar.refresh(neverAborts());

    const pictures = radar.list()?.ahead.map(({ name }) => radar.picture(name));
    expect(await Promise.all((pictures ?? []).map(readColor))).toEqual(
      listAhead(NEWEST).map(() => colorOf(NEWEST)),
    );
  });

  // The first of them is for 18:05:51, and the second for the newer one's own
  // time.
  it('lists only those later than a newer picture that came before a request that failed', async () => {
    const newer = at('18:10:51');
    const { radar, answerFromNow } = setUp();
    await radar.refresh(neverAborts());

    const answerRest = answerWith([...LISTED_LATER, newer]);
    answerFromNow((request) =>
      request.url === frameUrl(NEXT_NEWEST)
        ? new Response(null, { status: 503 })
        : answerRest(request),
    );
    await explain(radar.refresh(neverAborts()));

    expect(radar.list()).toEqual(
      listing([...LOOP.slice(2), newer], listAhead(NEWEST).slice(2)),
    );
  });
});

describe('the radar, when a request fails', () => {
  interface Failure {
    readonly given: string;
    readonly answer: Answer;
    /** What the message says after what was asked. */
    readonly says: string;
    readonly cause: unknown;
  }

  const NO_ANSWERS: readonly Failure[] = [
    {
      given: 'a 503',
      answer: status(503),
      says: 'answered 503',
      cause: undefined,
    },
    {
      given: 'a redirect',
      answer: () => Response.redirect('https://example.com/', 302),
      says: 'answered 302',
      cause: undefined,
    },
    {
      given: 'no answer',
      answer: () => Promise.reject(new TypeError('fetch failed')),
      says: "didn't answer",
      cause: 'fetch failed',
    },
  ];
  const NO_PICTURES: readonly Failure[] = [
    {
      given: 'a text with a 200, as both services refuse a request',
      answer: () => new Response('<ServiceException>38.89</ServiceException>'),
      says: "can't be read",
      cause: "It isn't a PNG",
    },
    // sharp would read it, and an SVG can name other files.
    {
      given: 'an SVG',
      answer: () =>
        new Response(
          '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>',
        ),
      says: "can't be read",
      cause: "It isn't a PNG",
    },
    {
      given: "a file that has a PNG's first seven bytes",
      answer: async ({ url }) => {
        const almost = Buffer.from(await makePng(MAP_COLOR, askedPx(url)));
        almost[7] = 0;
        return new Response(almost);
      },
      says: "can't be read",
      cause: "It isn't a PNG",
    },
    {
      given: 'a PNG that ends early',
      answer: async ({ url }) => {
        const whole = await makePng(MAP_COLOR, askedPx(url));
        return new Response(whole.subarray(0, whole.length / 2));
      },
      says: "can't be read",
      cause: expect.stringContaining('read error'),
    },
    {
      given: 'a picture one pixel wider than it asked for',
      answer: async ({ url }) => {
        const px = askedPx(url);
        return new Response(await makePng(MAP_COLOR, px + 1, px));
      },
      says: "can't be read",
      cause: 'Input image exceeds pixel limit',
    },
  ];
  // The middle would still fit, but not every picture of the next hour.
  const NO_MARGINS: readonly Failure[] = [
    { given: 'a picture one pixel narrower', width: 1461, height: 1462 },
    { given: 'a picture one pixel lower', width: 1462, height: 1461 },
    { given: 'a picture as large as the map', width: 702, height: 702 },
  ].map(({ given, width, height }) => ({
    given,
    answer: async () => new Response(await makePng(MAP_COLOR, width, height)),
    says: "can't be read",
    cause: 'It has no room for its margins',
  }));
  const NO_TIMES: readonly Failure[] = [
    {
      given: 'a text without a list',
      answer: () => new Response('<ServiceExceptionReport/>'),
      says: "can't be read",
      cause: 'It has no time that can be read',
    },
    {
      given: 'a list without a time that it can read',
      answer: () => new Response(capabilities('soon,later')),
      says: "can't be read",
      cause: 'It has no time that can be read',
    },
  ];

  const REQUESTS = [
    {
      what: 'The map',
      url: MAP_URL,
      asked: [MAP_URL],
      failures: [...NO_ANSWERS, ...NO_PICTURES],
    },
    {
      what: "The radar's times",
      url: TIMES_URL,
      asked: [MAP_URL, TIMES_URL],
      failures: [...NO_ANSWERS, ...NO_TIMES],
    },
    {
      what: "The radar's picture",
      url: frameUrl(NEWEST),
      asked: [MAP_URL, TIMES_URL, frameUrl(NEWEST)],
      failures: [...NO_ANSWERS, ...NO_PICTURES, ...NO_MARGINS],
    },
  ];

  it.each(
    REQUESTS.flatMap(({ failures, ...request }) =>
      failures.map((failure) => ({ ...request, ...failure })),
    ),
  )(
    'ends with "$what $says" after $given, and asks for nothing more',
    async ({ what, url, asked, answer, says, cause }) => {
      const { radar, takeAsked } = setUp({ answer: answerAllBut(url, answer) });

      const failure = await explain(radar.refresh(neverAborts()));

      expect(failure).toEqual({ message: `${what} ${says}`, cause });
      expect(takeAsked()).toEqual(asked);
      expect(radar.list()).toBeNull();
    },
  );

  it('asks for the map again at the next refresh after one without it', async () => {
    const { radar, takeAsked, answerFromNow } = setUp({
      answer: answerAllBut(MAP_URL, status(503)),
    });
    await explain(radar.refresh(neverAborts()));
    takeAsked();

    answerFromNow(answerWith(LISTED));
    await radar.refresh(neverAborts());

    expect(takeAsked().slice(0, 3)).toEqual([
      MAP_URL,
      TIMES_URL,
      frameUrl(NEWEST),
    ]);
    expect(radar.list()).toEqual(listing(LOOP));
  });

  it.each([
    { given: 'a 503', answer: status(503) },
    {
      given: 'a list without a time that it can read',
      answer: () => new Response(capabilities('soon')),
    },
  ])(
    'keeps every picture when the next times are $given',
    async ({ answer }) => {
      const { radar, answerFromNow } = setUp();
      await radar.refresh(neverAborts());

      answerFromNow(answerAllBut(TIMES_URL, answer));
      await explain(radar.refresh(neverAborts()));

      expect(radar.list()).toEqual(listing(LOOP));
      expect(await readColor(radar.picture(nameOf(OLDEST)))).toEqual(
        colorOf(OLDEST),
      );
    },
  );

  it('keeps the pictures that came before the one that failed, and asks for the rest at the next refresh', async () => {
    const { radar, takeAsked, answerFromNow } = setUp({
      answer: answerAllBut(frameUrl(at('17:49:03')), status(503)),
    });

    await explain(radar.refresh(neverAborts()));
    const kept = radar.list();
    takeAsked();
    answerFromNow(answerWith(LISTED));
    await radar.refresh(neverAborts());

    expect(kept).toEqual(listing(LOOP.slice(-2), []));
    expect(takeAsked()).toEqual([
      TIMES_URL,
      ...LOOP.slice(0, -2).toReversed().map(frameUrl),
    ]);
    expect(radar.list()).toEqual(listing(LOOP));
  });
});

describe('the radar, when the jobs stop', () => {
  it('ends the request under way, and asks for nothing more', async () => {
    const { radar, requests } = setUp({
      answer: answerAllBut(frameUrl(NEWEST), hang),
    });
    const jobs = new AbortController();

    const failed = explain(radar.refresh(jobs.signal));
    await vi.waitFor(() => {
      expect(requests).toHaveLength(3);
    });
    jobs.abort(new Error('The jobs stop'));

    expect(await failed).toEqual({
      message: "The radar's picture didn't answer",
      cause: 'The jobs stop',
    });
    expect(requests).toHaveLength(3);
  });
});
