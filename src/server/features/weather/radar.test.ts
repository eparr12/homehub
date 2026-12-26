import sharp from 'sharp';
import { assert, describe, expect, it, vi } from 'vitest';
import type { HomeLocation } from '../../config.ts';
import { createRadar } from './radar.ts';

// The Washington Monument stands in for the home (GIT-7).
const MONUMENT: HomeLocation = { latitude: 38.89, longitude: -77.04 };
const BOX = '-8730225,4551755,-8421882,4860099';

const MAP_URL = `https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/export?bbox=${BOX}&bboxSR=3857&imageSR=3857&size=702,702&format=png&f=image`;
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

const MAP_COLOR = [200, 210, 190];

const PICTURE_PX = 702;
const EARTH_RADIUS_KM = 6378.137;

/** A time of Dec 24, 2026, as NOAA's list has it. */
function at(time: string): string {
  return `2026-12-24T${time.padEnd(12, '.000')}Z`;
}

function listTimes(...lines: readonly string[]): readonly string[] {
  return lines.flatMap((line) => line.split(' ')).map(at);
}

/** Where the radar's picture of a time is. */
function frameUrl(time: string): string {
  return `${NOAA}?service=WMS&version=1.1.1&request=GetMap&layers=conus_bref_qcd&styles=&srs=EPSG:3857&bbox=${BOX}&width=702&height=702&format=image/png&transparent=true&time=${time}`;
}

/** The name of a time's picture. */
function nameOf(time: string): string {
  return `radar-${String(Date.parse(time))}.webp`;
}

/** What the radar lists when it has the pictures of these times. */
function listing(times: readonly string[]) {
  const frames = times.map((time) => ({ at: time, name: nameOf(time) }));
  return { map: 'map.webp', frames };
}

type Answer = (request: Request) => Response | Promise<Response>;

/** Answers as the map's service and NOAA do, with these times in the list. */
function answerWith(times: readonly string[]): Answer {
  return async ({ url }) => {
    if (url === TIMES_URL) return new Response(capabilities(times.join()));
    const time = new URL(url).searchParams.get('time');
    const color = time === null ? MAP_COLOR : colorOf(time);
    return new Response(await makePng({ color }));
  };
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

/** A picture of one color, tiny unless the test gives it a size. */
function makePng({
  color: [r = 0, g = 0, b = 0],
  width = 2,
  height = 2,
}: {
  readonly color: readonly number[];
  readonly width?: number;
  readonly height?: number;
}): Promise<Buffer<ArrayBuffer>> {
  return sharp({
    create: { width, height, channels: 3, background: { r, g, b } },
  })
    .png()
    .toBuffer();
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
  const pixels = Buffer.alloc(PICTURE_PX * PICTURE_PX * 4);
  for (let pixel = 0; pixel < PICTURE_PX * PICTURE_PX; pixel += 1) {
    const alpha = [0, 255, 128][pixel % 3] ?? 0;
    pixels.set([pixel % 251, pixel % 241, pixel % 239, alpha], pixel * 4);
  }
  return sharp(pixels, {
    raw: { width: PICTURE_PX, height: PICTURE_PX, channels: 4 },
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
function readPixels(picture: Buffer): Promise<Buffer> {
  return sharp(picture).flatten({ background: '#808080' }).raw().toBuffer();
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
    'asks for 240 km of ground each way at $latitude degrees north, with the home in the middle',
    async (location) => {
      const { radar, takeAsked } = setUp({ location });

      await radar.refresh(neverAborts());

      const boxes = takeAsked().flatMap(
        (url) => new URL(url).searchParams.get('bbox') ?? [],
      );
      expect(boxes.map(measure)).toEqual(
        Array(14).fill({ ...location, widthKm: 240, heightKm: 240 }),
      );
    },
  );

  it('lists the map and the pictures, each with its own time, the oldest first', async () => {
    const { radar } = setUp();

    await radar.refresh(neverAborts());

    expect(radar.list()).toEqual(listing(LOOP));
  });

  it('has each picture under its name, and none under the name of a time that it left out', async () => {
    const { radar } = setUp();

    await radar.refresh(neverAborts());

    const names = ['map.webp', ...LOOP.map(nameOf), nameOf(at('17:01:23'))];
    expect(
      await Promise.all(names.map((name) => readColor(radar.picture(name)))),
    ).toEqual([MAP_COLOR, ...LOOP.map(colorOf), undefined]);
  });

  it('keeps a picture as WebP, the same pixel for pixel, without the EXIF that came with it', async () => {
    const sent = await drawPicture();
    const { radar } = setUp({
      answer: answerAllBut(frameUrl(NEWEST), () => new Response(sent)),
    });

    await radar.refresh(neverAborts());

    const kept = radar.picture(nameOf(NEWEST));
    assert(kept !== undefined, 'the picture was refused');
    const before = await sharp(sent).metadata();
    const { format, width, height, exif } = await sharp(kept).metadata();
    // By equals(), because a comparison that lists the differences between two
    // million numbers never ends.
    const [sentPixels, pixels] = await Promise.all(
      [sent, kept].map(readPixels),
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

describe('the radar, when a request fails', () => {
  const REQUESTS = [
    { what: 'The map', url: MAP_URL, asked: [MAP_URL] },
    {
      what: "The radar's times",
      url: TIMES_URL,
      asked: [MAP_URL, TIMES_URL],
    },
    {
      what: "The radar's picture",
      url: frameUrl(NEWEST),
      asked: [MAP_URL, TIMES_URL, frameUrl(NEWEST)],
    },
  ];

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
      answer: async () => {
        const almost = await makePng({ color: MAP_COLOR });
        almost[7] = 0;
        return new Response(almost);
      },
      says: "can't be read",
      cause: "It isn't a PNG",
    },
    {
      given: 'a PNG that ends early',
      answer: async () => {
        const whole = await makePng({
          color: MAP_COLOR,
          width: 99,
          height: 99,
        });
        return new Response(whole.subarray(0, whole.length / 2));
      },
      says: "can't be read",
      cause: expect.stringContaining('read error'),
    },
    {
      given: 'a picture one pixel wider than it asked for',
      answer: async () =>
        new Response(
          await makePng({ color: MAP_COLOR, width: 703, height: 702 }),
        ),
      says: "can't be read",
      cause: 'Input image exceeds pixel limit',
    },
  ];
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

  it.each(
    REQUESTS.flatMap((request) =>
      [
        ...NO_ANSWERS,
        ...(request.url === TIMES_URL ? NO_TIMES : NO_PICTURES),
      ].map((failure) => ({ ...request, ...failure })),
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

    expect(kept).toEqual(listing(LOOP.slice(-2)));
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
