import sharp from 'sharp';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { captureLogs, TEST_HOME_TIME_ZONE } from '../../test-support.ts';
import { createWeatherSource } from './nws.ts';
import { createRadar } from './radar.ts';
import {
  createWeatherService,
  FORECAST_MAX_AGE_MS,
  RADAR_INTERVAL_MS,
  REFRESH_INTERVAL_MS,
} from './service.ts';

// The Washington Monument stands in for the home (GIT-7), and its grid is
// where the Weather Service keeps its forecast.
const MONUMENT = { latitude: 38.89, longitude: -77.04 };
const GRID = 'https://api.weather.gov/gridpoints/LWX/96,71';

const ALERTS_URL =
  'https://api.weather.gov/alerts/active?status=actual&point=38.89,-77.04';
const POINT_URL = 'https://api.weather.gov/points/38.89,-77.04';
const HOURLY_URL = `${GRID}/forecast/hourly`;
const WEEK_URL = `${GRID}/forecast`;

// How each is asked: a redirect would lead to an address that nobody checked.
const ASKED = {
  redirect: 'manual',
  accept: 'application/geo+json',
  'user-agent': 'HomeHub family dashboard',
};

// 8 PM on Dec 24 in New York, when it's already Dec 25 in UTC.
const CHRISTMAS_EVE = '2026-12-25T01:00:00.537Z';

const LIGHT = [
  {
    date: '2026-12-24',
    sunrise: '2026-12-24T12:24:32.000Z',
    morningGoldEnds: '2026-12-24T13:06:34.000Z',
    eveningGoldStarts: '2026-12-24T21:09:07.000Z',
    sunset: '2026-12-24T21:51:10.000Z',
  },
  {
    date: '2026-12-25',
    sunrise: '2026-12-25T12:24:56.000Z',
    morningGoldEnds: '2026-12-25T13:06:57.000Z',
    eveningGoldStarts: '2026-12-25T21:09:45.000Z',
    sunset: '2026-12-25T21:51:46.000Z',
  },
];

const SENT_HOUR = {
  startTime: '2026-12-24T20:00:00-05:00',
  isDaytime: false,
  temperature: 30,
  probabilityOfPrecipitation: { unitCode: 'wmoUnit:percent', value: 80 },
  shortForecast: 'Light Snow Likely',
};
const SENT_PERIOD = {
  ...SENT_HOUR,
  name: 'Tonight',
  endTime: '2026-12-25T06:00:00-05:00',
  temperature: 24,
};
const SENT_ALERT = {
  event: 'Winter Weather Advisory',
  severity: 'Moderate',
  expires: '2026-12-25T03:00:00-05:00',
  ends: '2026-12-25T07:00:00-05:00',
  instruction: null,
};

const FORECAST = {
  updatedAt: CHRISTMAS_EVE,
  hours: [
    {
      startsAt: '2026-12-25T01:00:00.000Z',
      temperature: 30,
      precipitationChance: 80,
      condition: 'snow',
      text: 'Light Snow Likely',
      isDay: false,
    },
  ],
  periods: [
    {
      name: 'Tonight',
      startsAt: '2026-12-25T01:00:00.000Z',
      endsAt: '2026-12-25T11:00:00.000Z',
      temperature: 24,
      precipitationChance: 80,
      condition: 'snow',
      text: 'Light Snow Likely',
      isDay: false,
    },
  ],
};
const WARNINGS = {
  checkedAt: CHRISTMAS_EVE,
  active: [
    {
      event: 'Winter Weather Advisory',
      endsAt: '2026-12-25T12:00:00.000Z',
      instruction: null,
    },
  ],
};

/** What the Weather Service sends for each address. */
const SENT: Readonly<Record<string, unknown>> = {
  [ALERTS_URL]: { features: [{ properties: SENT_ALERT }] },
  [POINT_URL]: {
    properties: { forecastHourly: HOURLY_URL, forecast: WEEK_URL },
  },
  [HOURLY_URL]: { properties: { periods: [SENT_HOUR] } },
  [WEEK_URL]: { properties: { periods: [SENT_PERIOD] } },
};

// NOAA's list, cut down to the two times that it has here.
const RADAR_TIMES =
  '<Dimension name="time">2026-12-25T00:55:12.000Z,2026-12-25T00:59:48.000Z</Dimension>';
const RADAR = {
  mapPath: '/media/weather/map.webp',
  frames: [
    {
      at: '2026-12-25T00:55:12.000Z',
      path: '/media/weather/radar-1798160112000.webp',
    },
    {
      at: '2026-12-25T00:59:48.000Z',
      path: '/media/weather/radar-1798160388000.webp',
    },
  ],
  // Made of the newest, one for each five minutes after it.
  ahead: [
    ['2026-12-25T01:04:48.000Z', '1798160688000'],
    ['2026-12-25T01:09:48.000Z', '1798160988000'],
    ['2026-12-25T01:14:48.000Z', '1798161288000'],
    ['2026-12-25T01:19:48.000Z', '1798161588000'],
    ['2026-12-25T01:24:48.000Z', '1798161888000'],
    ['2026-12-25T01:29:48.000Z', '1798162188000'],
    ['2026-12-25T01:34:48.000Z', '1798162488000'],
    ['2026-12-25T01:39:48.000Z', '1798162788000'],
    ['2026-12-25T01:44:48.000Z', '1798163088000'],
    ['2026-12-25T01:49:48.000Z', '1798163388000'],
    ['2026-12-25T01:54:48.000Z', '1798163688000'],
    ['2026-12-25T01:59:48.000Z', '1798163988000'],
  ].map(([at = '', ms = '']) => ({
    at,
    path: `/media/weather/ahead-1798160388000-${ms}.webp`,
  })),
};
// The edges of the boxes that the map and NOAA's pictures show, which both have
// the home in their middle.
const MAP_BOX = /8730225|4551755|8421882|4860099/;
const RADAR_BOX = /8897135|4384846|8254972|5027009/;

type Answer = (request: Request) => Response | Promise<Response>;

/** Answers as the Weather Service does. */
function answerAll({ url }: Request): Response {
  return Response.json(SENT[url]);
}

/** Answers as answerAll does, but for one address. */
function answerAllBut(url: string, answer: Answer): Answer {
  return (request) =>
    request.url === url ? answer(request) : answerAll(request);
}

/** Never answers, and rejects as fetch does once the request's signal aborts. */
function hang({ signal }: Request): Promise<Response> {
  return new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => {
      reject(signal.reason as Error);
    });
  });
}

/** Answers nothing but where the forecast is, so that every other request hangs. */
const hangAllButThePoint: Answer = (request) =>
  request.url === POINT_URL ? answerAll(request) : hang(request);

/** An answer without a body. */
function status(code: number): Answer {
  return () => new Response(null, { status: code });
}

/** A list of alerts, one for each of these changes. */
function alerts(...changes: readonly object[]): Answer {
  const features = changes.map((change) => ({
    properties: { ...SENT_ALERT, ...change },
  }));
  return () => Response.json({ features });
}

/** A signal that never aborts. */
function neverAborts(): AbortSignal {
  return new AbortController().signal;
}

/** The line that a failure logs, with its error's whole message. */
function notUpdated(what: string, message: unknown): unknown {
  const stack: unknown = expect.any(String);
  const err = { type: 'Error', message, stack };
  return { level: 'warn', what, err, msg: 'weather not updated' };
}

/** The line that says that it works again. */
function updatesAgain(what: string): unknown {
  return { level: 'info', what, msg: 'weather updates again' };
}

/** Answers as the map's service and NOAA do, with a list of two times. */
const answerRadar: Answer = async ({ url }) => {
  if (url.endsWith('GetCapabilities')) return new Response(RADAR_TIMES);
  return new Response(await makePng(MAP_BOX.test(url) ? 702 : 1462));
};

/** A picture of so many pixels each way, in a gray, which is no rain. */
function makePng(px: number): Promise<Buffer<ArrayBuffer>> {
  return sharp({
    create: { width: px, height: px, channels: 3, background: '#808080' },
  })
    .png()
    .toBuffer();
}

/**
 * The service at home at the Monument, over a stand-in for fetch, which
 * answers as answerAll does until the test says otherwise and keeps every
 * request, with a clock that stands still until the test moves it on.
 */
function setUp(answer: Answer = answerAll) {
  let now = Temporal.Instant.from(CHRISTMAS_EVE);
  let answerNow = answer;
  const requests: Request[] = [];
  const { log, lines, texts } = captureLogs('debug');
  const ask: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    requests.push(request);
    return answerNow(request);
  };
  const service = createWeatherService({
    home: {
      location: MONUMENT,
      source: createWeatherSource(MONUMENT, ask),
      radar: createRadar(MONUMENT, ask),
    },
    clock: () => now,
    timeZone: TEST_HOME_TIME_ZONE,
    log,
  });
  return {
    service,
    lines,
    texts,
    requests,
    /** The addresses asked since the last look, in their order. */
    takeAsked: () => requests.splice(0).map(({ url }) => url),
    answerFromNow: (next: Answer) => {
      answerNow = next;
    },
    moveOn: (time: Temporal.DurationLike) => {
      now = now.add(time);
    },
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the weather service', () => {
  it('asks for the warnings every 2 minutes, for a forecast after 30, and for the radar every 5', () => {
    expect([
      REFRESH_INTERVAL_MS,
      FORECAST_MAX_AGE_MS,
      RADAR_INTERVAL_MS,
    ]).toEqual([120_000, 1_800_000, 300_000]);
  });

  // By UTC's date, today would be the 25th.
  it("answers with the light of today and tomorrow, by the home's date, before the first refresh", () => {
    const { service } = setUp();

    expect(service.current()).toEqual({
      isSetUp: true,
      forecast: null,
      warnings: null,
      radar: null,
      sun: LIGHT,
    });
  });

  it('answers with everything after a refresh', async () => {
    const { service, lines } = setUp();

    await service.refresh(neverAborts());

    expect(service.current()).toEqual({
      isSetUp: true,
      forecast: FORECAST,
      warnings: WARNINGS,
      radar: null,
      sun: LIGHT,
    });
    expect(lines).toEqual([]);
  });

  it('answers with null for the light that a day is without', () => {
    const { log } = captureLogs();
    const location = { latitude: 71.29, longitude: -156.79 };
    const service = createWeatherService({
      home: {
        location,
        source: createWeatherSource(location, vi.fn()),
        radar: createRadar(location, vi.fn()),
      },
      clock: () => Temporal.Instant.from('2026-12-23T21:00:00Z'),
      timeZone: 'America/Anchorage',
      log,
    });

    expect(service.current().sun[0]).toEqual({
      date: '2026-12-23',
      sunrise: null,
      morningGoldEnds: null,
      eveningGoldStarts: null,
      sunset: null,
    });
  });

  it('names HomeHub in every request, and follows no redirect', async () => {
    const { service, requests } = setUp();

    await service.refresh(neverAborts());

    expect(
      requests.map(({ url, redirect, headers }) => ({
        url,
        redirect,
        ...Object.fromEntries(headers),
      })),
    ).toEqual([
      { url: ALERTS_URL, ...ASKED },
      { url: POINT_URL, ...ASKED },
      { url: HOURLY_URL, ...ASKED },
      { url: WEEK_URL, ...ASKED },
    ]);
  });

  it('asks for the warnings at each refresh, and for the forecast once the last is 30 minutes old', async () => {
    const { service, takeAsked, moveOn } = setUp();
    await service.refresh(neverAborts());
    takeAsked();

    moveOn({ minutes: 29, seconds: 59, milliseconds: 999 });
    await service.refresh(neverAborts());
    const justBefore = takeAsked();
    moveOn({ milliseconds: 1 });
    await service.refresh(neverAborts());
    const atThirty = takeAsked();

    expect(justBefore).toEqual([ALERTS_URL]);
    expect(atThirty).toEqual([ALERTS_URL, POINT_URL, HOURLY_URL, WEEK_URL]);
    expect(service.current()).toMatchObject({
      forecast: { updatedAt: '2026-12-25T01:30:00.537Z' },
      warnings: { checkedAt: '2026-12-25T01:30:00.537Z' },
    });
  });

  it('asks nothing, logs nothing and has no weather without a location', async () => {
    const { log, lines } = captureLogs('debug');
    const service = createWeatherService({
      home: undefined,
      clock: () => Temporal.Instant.from(CHRISTMAS_EVE),
      timeZone: TEST_HOME_TIME_ZONE,
      log,
    });

    await service.refresh(neverAborts());

    expect(service.current()).toEqual({
      isSetUp: false,
      forecast: null,
      warnings: null,
      radar: null,
      sun: [],
    });
    expect(lines).toEqual([]);
  });
});

describe('the weather service, when a refresh fails', () => {
  it('keeps the last answer, and logs when it starts to fail and when it works again', async () => {
    const { service, lines, answerFromNow, moveOn } = setUp();
    await service.refresh(neverAborts());
    const before = service.current();

    answerFromNow(status(503));
    moveOn({ minutes: 30 });
    for (let run = 1; run <= 3; run += 1) await service.refresh(neverAborts());
    const during = service.current();
    answerFromNow(answerAll);
    await service.refresh(neverAborts());

    expect(during).toEqual(before);
    expect(service.current()).toMatchObject({
      forecast: { updatedAt: '2026-12-25T01:30:00.537Z' },
      warnings: { checkedAt: '2026-12-25T01:30:00.537Z' },
    });
    expect(lines).toEqual([
      notUpdated('warnings', 'The alerts answered 503'),
      notUpdated('forecast', 'The point answered 503'),
      updatesAgain('warnings'),
      updatesAgain('forecast'),
    ]);
  });

  it('logs a second failure after it worked in between', async () => {
    const { service, lines, answerFromNow } = setUp();

    for (const answer of [status(503), answerAll, status(503)]) {
      answerFromNow(answerAllBut(ALERTS_URL, answer));
      await service.refresh(neverAborts());
    }

    expect(lines).toEqual([
      notUpdated('warnings', 'The alerts answered 503'),
      updatesAgain('warnings'),
      notUpdated('warnings', 'The alerts answered 503'),
    ]);
  });

  it("keeps the warnings that can be read beside one that can't be, and logs that once", async () => {
    const { service, lines, texts, answerFromNow } = setUp(
      answerAllBut(ALERTS_URL, alerts({ ends: 'Soon, in Columbia' }, {})),
    );

    for (let run = 1; run <= 2; run += 1) await service.refresh(neverAborts());
    const during = service.current().warnings;
    answerFromNow(answerAll);
    await service.refresh(neverAborts());

    expect(during).toEqual(WARNINGS);
    expect(lines).toEqual([
      notUpdated(
        'warnings',
        expect.stringMatching(/^An alert can't be read: .+"Not an instant"/s),
      ),
      updatesAgain('warnings'),
    ]);
    // What came can say where the home is, so the reason never quotes it.
    expect(texts.join('')).not.toContain('Columbia');
  });

  it('keeps the last warnings when none of the alerts can be read', async () => {
    const { service, lines, answerFromNow, moveOn } = setUp();
    await service.refresh(neverAborts());

    answerFromNow(answerAllBut(ALERTS_URL, alerts({ ends: 'soon' })));
    moveOn({ minutes: 2 });
    await service.refresh(neverAborts());

    expect(service.current().warnings).toEqual(WARNINGS);
    expect(lines).toEqual([
      notUpdated(
        'warnings',
        expect.stringMatching(/^The alerts can't be read: .+"Not an instant"/s),
      ),
    ]);
  });

  it('has the forecast when the warnings fail', async () => {
    const { service, lines } = setUp(answerAllBut(ALERTS_URL, status(500)));

    await service.refresh(neverAborts());

    expect(service.current()).toMatchObject({
      forecast: FORECAST,
      warnings: null,
    });
    expect(lines).toEqual([notUpdated('warnings', 'The alerts answered 500')]);
  });

  it.each([
    { url: POINT_URL, message: 'The point answered 500' },
    { url: HOURLY_URL, message: 'The hourly forecast answered 500' },
    { url: WEEK_URL, message: "The week's forecast answered 500" },
  ])('has the warnings when $url fails', async ({ url, message }) => {
    const { service, lines } = setUp(answerAllBut(url, status(500)));

    await service.refresh(neverAborts());

    expect(service.current()).toMatchObject({
      forecast: null,
      warnings: WARNINGS,
    });
    expect(lines).toEqual([notUpdated('forecast', message)]);
  });

  // Each answer says where the home is, by its point or its grid.
  it.each<{ what: string; answer: Answer; message: unknown }>([
    {
      what: 'a refusal',
      answer: () =>
        Response.json({ detail: 'No data for 38.89,-77.04' }, { status: 404 }),
      message: 'The point answered 404',
    },
    {
      what: 'a redirect',
      answer: () =>
        new Response(null, { status: 301, headers: { Location: WEEK_URL } }),
      message: 'The point answered 301',
    },
    {
      what: "a body that isn't JSON",
      answer: () => new Response('38.89,-77.04 is down'),
      message: "The point can't be read: It isn't JSON",
    },
    {
      what: 'a body without the addresses',
      answer: () => Response.json({ properties: { id: POINT_URL } }),
      message: expect.stringMatching(/^The point can't be read: .+"forecast"/s),
    },
    {
      what: 'a failed connection',
      answer: () =>
        Promise.reject(
          new TypeError('fetch failed', { cause: new Error('ENOTFOUND') }),
        ),
      message: "The point didn't answer: fetch failed: ENOTFOUND",
    },
  ])(
    'logs what went wrong with $what, and never where the home is',
    async ({ answer, message }) => {
      const { service, lines, texts } = setUp(answerAllBut(POINT_URL, answer));

      await service.refresh(neverAborts());

      expect(lines).toMatchObject([{ what: 'forecast', err: { message } }]);
      expect(texts.join('')).not.toMatch(/38\.89|77\.04|LWX|96,71/);
    },
  );

  // The first is another host, the second one that only starts as the right
  // one does, the third has no TLS, and the fourth isn't a grid's.
  it.each([
    'https://example.com/gridpoints/LWX/96,71/forecast',
    'https://api.weather.gov.example.com/gridpoints/LWX/96,71/forecast',
    'http://api.weather.gov/gridpoints/LWX/96,71/forecast',
    'https://api.weather.gov/points/38.89,-77.04/forecast',
  ])('never asks %s, wherever the point names it', async (address) => {
    for (const properties of [
      { forecastHourly: address, forecast: WEEK_URL },
      { forecastHourly: HOURLY_URL, forecast: address },
    ]) {
      const { service, lines, texts, takeAsked } = setUp(
        answerAllBut(POINT_URL, () => Response.json({ properties })),
      );

      await service.refresh(neverAborts());

      expect(takeAsked()).toEqual([ALERTS_URL, POINT_URL]);
      expect(lines).toMatchObject([
        { what: 'forecast', msg: 'weather not updated' },
      ]);
      expect(texts.join('')).not.toContain('96,71');
    }
  });

  it('gives up on a request after 20 seconds', async () => {
    const timer = new AbortController();
    const timeout = vi
      .spyOn(AbortSignal, 'timeout')
      .mockReturnValue(timer.signal);
    const { service, lines, requests } = setUp(hangAllButThePoint);

    const refreshed = service.refresh(neverAborts());
    await vi.waitFor(() => {
      expect(requests).toHaveLength(4);
    });
    timer.abort(new DOMException('Too slow', 'TimeoutError'));
    await refreshed;

    expect(timeout.mock.calls.flat()).toEqual(Array(4).fill(20_000));
    expect(lines).toEqual([
      notUpdated('warnings', "The alerts didn't answer: Too slow"),
      notUpdated('forecast', "The hourly forecast didn't answer: Too slow"),
    ]);
  });
});

describe('the weather service, when the jobs stop', () => {
  it('ends every request and logs nothing', async () => {
    const { service, lines, requests } = setUp(hangAllButThePoint);
    const jobs = new AbortController();

    const refreshed = service.refresh(jobs.signal);
    await vi.waitFor(() => {
      expect(requests).toHaveLength(4);
    });
    jobs.abort();
    await refreshed;

    expect(requests.every(({ signal }) => signal.aborted)).toBe(true);
    expect(lines).toEqual([]);
  });

  it('logs nothing about an answer that still came', async () => {
    const { service, lines, answerFromNow } = setUp(status(503));
    await service.refresh(neverAborts());
    const jobs = new AbortController();
    answerFromNow((request) => {
      jobs.abort();
      return answerAll(request);
    });

    await service.refresh(jobs.signal);

    expect(lines).toEqual([
      notUpdated('warnings', 'The alerts answered 503'),
      notUpdated('forecast', 'The point answered 503'),
    ]);
  });
});

describe("the weather service's radar", () => {
  it('is in the answer after a refresh of its own, with the path of each picture, the oldest first', async () => {
    const { service, lines } = setUp(answerRadar);

    await service.refreshRadar(neverAborts());

    expect(service.current()).toEqual({
      isSetUp: true,
      forecast: null,
      warnings: null,
      radar: RADAR,
      sun: LIGHT,
    });
    expect(lines).toEqual([]);
  });

  it('has a picture by its name, and none before the first refresh or by another name', async () => {
    const { service } = setUp(answerRadar);
    const readFormat = async (name: string) => {
      const picture = service.picture(name);
      return picture && (await sharp(picture).metadata()).format;
    };

    const before = await readFormat('map.webp');
    await service.refreshRadar(neverAborts());

    expect([
      before,
      await readFormat('map.webp'),
      await readFormat('radar-1798160112000.webp'),
      await readFormat('radar-1798160112001.webp'),
    ]).toEqual([undefined, 'webp', 'webp', undefined]);
  });

  it('asks nothing, logs nothing and has nothing without a location', async () => {
    const { log, lines } = captureLogs('debug');
    const service = createWeatherService({
      home: undefined,
      clock: () => Temporal.Instant.from(CHRISTMAS_EVE),
      timeZone: TEST_HOME_TIME_ZONE,
      log,
    });

    await service.refreshRadar(neverAborts());

    expect([
      service.current().radar,
      service.picture('map.webp'),
      lines,
    ]).toEqual([null, undefined, []]);
  });

  it('logs when it starts to fail and when it works again, apart from the forecast and the warnings', async () => {
    const { service, lines, answerFromNow } = setUp(status(503));

    for (let run = 1; run <= 2; run += 1) {
      await service.refreshRadar(neverAborts());
    }
    await service.refresh(neverAborts());
    answerFromNow(answerRadar);
    await service.refreshRadar(neverAborts());

    expect(service.current().radar).toEqual(RADAR);
    expect(lines).toEqual([
      notUpdated('radar', 'The map answered 503'),
      notUpdated('warnings', 'The alerts answered 503'),
      notUpdated('forecast', 'The point answered 503'),
      updatesAgain('radar'),
    ]);
  });

  // Each request says where the home is but the one for the times, and a
  // service can repeat it in its answer.
  const FAILURES: readonly { what: string; answer: Answer; says: string }[] = [
    {
      what: 'a refusal',
      answer: ({ url }) => new Response(url, { status: 400 }),
      says: 'answered 400',
    },
    {
      what: 'a text in place of a picture',
      answer: ({ url }) => new Response(url),
      says: "can't be read: It isn't a PNG",
    },
    {
      what: 'a failed connection',
      answer: () => Promise.reject(new TypeError('fetch failed')),
      says: "didn't answer: fetch failed",
    },
  ];

  it.each(
    [
      { asked: 'The map', box: MAP_BOX },
      { asked: "The radar's picture", box: RADAR_BOX },
    ].flatMap((request) =>
      FAILURES.map((failure) => ({ ...request, ...failure })),
    ),
  )(
    'logs "$asked $says" after $what, and never where the home is',
    async ({ asked, box, answer, says }) => {
      const { service, lines, texts, requests } = setUp((request) =>
        box.test(request.url) ? answer(request) : answerRadar(request),
      );

      await service.refreshRadar(neverAborts());

      expect(requests.at(-1)?.url).toMatch(box);
      expect(lines).toEqual([notUpdated('radar', `${asked} ${says}`)]);
      expect(texts.join('')).not.toMatch(MAP_BOX);
      expect(texts.join('')).not.toMatch(RADAR_BOX);
    },
  );

  it('ends its request and logs nothing when the jobs stop', async () => {
    const { service, lines, requests } = setUp(hang);
    const jobs = new AbortController();

    const refreshed = service.refreshRadar(jobs.signal);
    await vi.waitFor(() => {
      expect(requests).toHaveLength(1);
    });
    jobs.abort();
    await refreshed;

    expect(requests[0]?.signal.aborted).toBe(true);
    expect(lines).toEqual([]);
  });
});
