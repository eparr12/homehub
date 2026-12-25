import { describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import { type Condition, readCondition } from './conditions.ts';
import { readHours, readPeriods, readWarnings } from './forecast.ts';

/** An hour as the Weather Service sends it, but for what nobody here reads. */
const SENT_HOUR = {
  name: '',
  startTime: '2026-12-24T13:00:00-05:00',
  endTime: '2026-12-24T14:00:00-05:00',
  isDaytime: true,
  temperature: 34,
  temperatureUnit: 'F',
  probabilityOfPrecipitation: { unitCode: 'wmoUnit:percent', value: 40 },
  icon: 'https://api.weather.gov/icons/land/day/snow,40?size=small',
  shortForecast: 'Chance Light Snow',
};

/** A half-day as the Weather Service sends it. */
const SENT_PERIOD = {
  ...SENT_HOUR,
  name: 'Tonight',
  startTime: '2026-12-24T18:00:00-05:00',
  endTime: '2026-12-25T06:00:00-05:00',
  isDaytime: false,
  temperature: 21,
  shortForecast: 'Mostly Clear',
};

/** An alert as the Weather Service sends it. */
const SENT_ALERT = {
  event: 'Winter Storm Warning',
  severity: 'Severe',
  expires: '2026-12-24T20:00:00-05:00',
  ends: '2026-12-25T07:00:00-05:00',
  instruction: 'Stay off the roads.',
  parameters: { VTEC: [codeOf('CON')] },
};

const NOW = Temporal.Instant.from('2026-12-24T18:00:00Z');

/** An event's code, from an office that does this with the event. */
function codeOf(action: string): string {
  return `/O.${action}.KLWX.WS.W.0009.261225T0000Z-261225T1200Z/`;
}

/** A forecast's body, with these periods. */
function forecastOf(...periods: readonly object[]): unknown {
  return { type: 'Feature', properties: { units: 'us', periods } };
}

/** The first hour of a forecast whose one period has these changes. */
function readHour(changes: object) {
  return readHours(forecastOf({ ...SENT_HOUR, ...changes }))[0];
}

/** An alerts' body, with one alert for each of these changes. */
function alertsOf(...alerts: readonly object[]): unknown {
  return {
    type: 'FeatureCollection',
    features: alerts.map((changes) => ({
      type: 'Feature',
      properties: { ...SENT_ALERT, ...changes },
    })),
  };
}

/** The names of the warnings in a body, in their order. */
function listEvents(body: unknown): readonly string[] {
  return readWarnings(body, NOW).active.map(({ event }) => event);
}

describe('readCondition', () => {
  // Every word that a condition is known by, in texts that the Weather Service
  // writes, or that its list of the weather allows.
  it.each<[string, Condition]>([
    ['Showers And Thunderstorms Likely', 'storm'],
    ['Isolated Waterspouts', 'storm'],
    ['Isolated Water Spouts', 'storm'],
    ['Tornado', 'storm'],
    ['Hurricane Conditions Expected', 'storm'],
    ['Tropical Storm Conditions Possible', 'storm'],
    ['Chance Rain Showers And Hail', 'storm'],
    ['Slight Chance Sleet', 'ice'],
    ['Wintry Mix', 'ice'],
    ['Chance Freezing Rain', 'ice'],
    ['Patchy Freezing Drizzle', 'ice'],
    ['Freezing Spray', 'ice'],
    ['Areas Of Ice Crystals', 'ice'],
    ['Chance Light Snow', 'snow'],
    ['Areas Of Blowing Snow', 'snow'],
    ['Scattered Flurries', 'snow'],
    ['Blizzard', 'snow'],
    ['Light Rain', 'rain'],
    ['Scattered Showers', 'rain'],
    ['Patchy Drizzle', 'rain'],
    ['Isolated Sprinkles', 'rain'],
    ['Patchy Fog', 'fog'],
    ['Freezing Fog', 'fog'],
    ['Areas Of Ice Fog', 'fog'],
    ['Mist', 'fog'],
    ['Haze', 'fog'],
    ['Areas Of Smoke', 'fog'],
    ['Patchy Blowing Dust', 'fog'],
    ['Patchy Blowing Sand', 'fog'],
    ['Volcanic Ash', 'fog'],
    ['Mostly Sunny', 'partly-cloudy'],
    ['Mostly Clear', 'partly-cloudy'],
    ['Partly Sunny', 'partly-cloudy'],
    ['Partly Cloudy', 'partly-cloudy'],
    ['A Few Clouds', 'partly-cloudy'],
    ['Mostly Cloudy', 'cloudy'],
    ['Cloudy', 'cloudy'],
    ['Increasing Clouds', 'cloudy'],
    ['Overcast', 'cloudy'],
    ['Sunny', 'clear'],
    ['Clear', 'clear'],
    ['Fair', 'clear'],
    ['Patchy Frost', 'clear'],
    ['Windy', 'wind'],
    ['Breezy', 'wind'],
    ['Blustery', 'wind'],
    ['Something New', 'unknown'],
    ['', 'unknown'],
  ])('reads %j as %s', (text, condition) => {
    expect(readCondition(text)).toBe(condition);
  });

  // Each text names two neighbors in the order, the later one first.
  it.each<[string, Condition]>([
    ['Sleet then Showers And Thunderstorms', 'storm'],
    ['Snow then Slight Chance Sleet', 'ice'],
    ['Rain And Snow Showers then Partly Sunny', 'snow'],
    ['Patchy Fog then Chance Light Rain', 'rain'],
    ['Mostly Clear then Patchy Fog', 'fog'],
    ['Mostly Cloudy then Mostly Sunny', 'partly-cloudy'],
    ['Sunny then Mostly Cloudy', 'cloudy'],
    ['Windy And Clear', 'clear'],
    ['SHOWERS AND THUNDERSTORMS', 'storm'],
  ])('reads %j, which names several, as %s', (text, condition) => {
    expect(readCondition(text)).toBe(condition);
  });
});

describe('readHours', () => {
  // Compared whole, so that a field more fails.
  it('reads an hour, with its time in UTC', () => {
    expect(readHours(forecastOf(SENT_HOUR))).toEqual([
      {
        startsAt: '2026-12-24T18:00:00.000Z',
        temperature: 34,
        precipitationChance: 40,
        condition: 'snow',
        text: 'Chance Light Snow',
        isDay: true,
      },
    ]);
  });

  // A bare number is Fahrenheit. The API's docs say that a later version sends
  // each temperature with its unit.
  it.each([
    { sent: 16 },
    { sent: { unitCode: 'wmoUnit:degC', value: -8.88888888888889 } },
    { sent: { unitCode: 'wmoUnit:degF', value: 16 } },
    // 15.8 and 16.16 in Fahrenheit.
    { sent: { unitCode: 'wmoUnit:degC', value: -9 } },
    { sent: { unitCode: 'wmoUnit:degC', value: -8.8 } },
  ])('reads 16 degrees from $sent', ({ sent }) => {
    expect(readHour({ temperature: sent })).toMatchObject({ temperature: 16 });
  });

  it("reads a chance of rain that's null as 0", () => {
    const probabilityOfPrecipitation = {
      unitCode: 'wmoUnit:percent',
      value: null,
    };

    expect(readHour({ probabilityOfPrecipitation })).toMatchObject({
      precipitationChance: 0,
    });
  });

  it('reads the first 36 of 156 hours', () => {
    const sent = Array.from({ length: 156 }, (_, index) => ({
      ...SENT_HOUR,
      temperature: index,
    }));

    const hours = readHours(forecastOf(...sent));

    expect(hours.map(({ temperature }) => temperature)).toEqual(
      Array.from({ length: 36 }, (_, index) => index),
    );
  });

  // The Weather Service sends null for what it has no data on.
  it.each([
    { what: 'temperature is null', changes: { temperature: null } },
    {
      what: 'temperature is null with a unit',
      changes: { temperature: { unitCode: 'wmoUnit:degC', value: null } },
    },
    { what: 'words are null', changes: { shortForecast: null } },
  ])('leaves out an hour whose $what, and keeps the others', ({ changes }) => {
    const sent = Array.from({ length: 37 }, (_, index) => ({
      ...SENT_HOUR,
      temperature: index,
      ...(index === 1 && changes),
    }));

    const hours = readHours(forecastOf(...sent));

    // The 37th hour doesn't move up.
    expect(hours.map(({ temperature }) => temperature)).toEqual(
      Array.from({ length: 36 }, (_, index) => index).filter(
        (index) => index !== 1,
      ),
    );
  });
});

describe('readPeriods', () => {
  it('reads a half-day, with its name and its end', () => {
    expect(readPeriods(forecastOf(SENT_PERIOD))).toEqual([
      {
        name: 'Tonight',
        startsAt: '2026-12-24T23:00:00.000Z',
        endsAt: '2026-12-25T11:00:00.000Z',
        temperature: 21,
        precipitationChance: 40,
        condition: 'partly-cloudy',
        text: 'Mostly Clear',
        isDay: false,
      },
    ]);
  });

  it('reads the first 14 of 15 half-days', () => {
    const sent = Array.from({ length: 15 }, (_, index) => ({
      ...SENT_PERIOD,
      name: `Half-day ${String(index)}`,
    }));

    const periods = readPeriods(forecastOf(...sent));

    expect(periods.map(({ name }) => name)).toEqual(
      Array.from({ length: 14 }, (_, index) => `Half-day ${String(index)}`),
    );
  });
});

describe.each([
  { reader: 'readHours', read: readHours, sent: SENT_HOUR },
  { reader: 'readPeriods', read: readPeriods, sent: SENT_PERIOD },
])("$reader, of a body that isn't a forecast", ({ read, sent }) => {
  it.each([
    { what: 'no periods', body: forecastOf() },
    {
      what: 'a period without a time',
      body: forecastOf({ ...sent, startTime: undefined }),
    },
    {
      what: "a period whose time isn't one",
      body: forecastOf({ ...sent, startTime: 'noon' }),
    },
    {
      what: "a temperature that's null in the only period",
      body: forecastOf({ ...sent, temperature: null }),
    },
    {
      what: 'a temperature in a unit that nobody here knows',
      body: forecastOf({
        ...sent,
        temperature: { unitCode: 'wmoUnit:K', value: 264 },
      }),
    },
    {
      what: 'a problem',
      body: { title: 'Unexpected Problem', status: 500, detail: 'Try again.' },
    },
    { what: 'null', body: null },
  ])('throws on $what', ({ body }) => {
    expect(() => read(body)).toThrow(ZodError);
  });
});

describe('readWarnings', () => {
  it('reads a warning, with its end in UTC', () => {
    expect(readWarnings(alertsOf({}), NOW)).toEqual({
      active: [
        {
          event: 'Winter Storm Warning',
          endsAt: '2026-12-25T12:00:00.000Z',
          instruction: 'Stay off the roads.',
        },
      ],
      unreadable: undefined,
    });
  });

  // Such as a flood that lasts until further notice.
  it.each([
    { what: 'null', value: null },
    { what: 'missing', value: undefined },
  ])('reads null for an end and an instruction that are $what', ({ value }) => {
    const body = alertsOf({ ends: value, instruction: value });

    expect(readWarnings(body, NOW).active).toEqual([
      { event: 'Winter Storm Warning', endsAt: null, instruction: null },
    ]);
  });

  it.each([
    'Flood Watch',
    'Wind Advisory',
    'Evacuation - Immediate',
    'Extreme Fire Danger',
  ])('reads a moderate %s', (event) => {
    expect(listEvents(alertsOf({ event, severity: 'Moderate' }))).toEqual([
      event,
    ]);
  });

  // A long event outlives its messages, and its office can be late with the
  // next one.
  it.each([
    {
      what: 'an expired message whose event goes on',
      changes: { expires: '2026-12-24T12:59:59-05:00' },
    },
    {
      what: 'an expired message without an end',
      changes: { expires: '2026-12-24T12:59:59-05:00', ends: null },
    },
    { what: 'a message that never expires', changes: { expires: undefined } },
    { what: 'one without parameters', changes: { parameters: undefined } },
    { what: 'one whose parameters are null', changes: { parameters: null } },
    { what: 'one without a code', changes: { parameters: {} } },
    { what: 'one whose code is null', changes: { parameters: { VTEC: null } } },
    {
      what: 'one with no code in its list',
      changes: { parameters: { VTEC: [] } },
    },
    {
      what: 'one with a code that goes on beside an upgraded one',
      changes: { parameters: { VTEC: [codeOf('UPG'), codeOf('NEW')] } },
    },
  ])('reads $what', ({ changes }) => {
    expect(listEvents(alertsOf(changes))).toEqual(['Winter Storm Warning']);
  });

  it.each(['NEW', 'CON', 'EXA', 'EXT', 'EXB', 'COR', 'EXP'])(
    'reads one whose code says %s',
    (action) => {
      const body = alertsOf({ parameters: { VTEC: [codeOf(action)] } });

      expect(listEvents(body)).toEqual(['Winter Storm Warning']);
    },
  );

  it.each([
    { what: 'a minor one', changes: { severity: 'Minor' } },
    { what: 'one of unknown severity', changes: { severity: 'Unknown' } },
    {
      what: 'a Special Weather Statement',
      changes: { event: 'Special Weather Statement', severity: 'Moderate' },
    },
    {
      what: 'one that ended a second ago',
      changes: { ends: '2026-12-24T12:59:59-05:00' },
    },
    {
      what: 'one that ends now',
      changes: { ends: '2026-12-24T13:00:00-05:00' },
    },
    // Though its own message still runs, beside the one in its place.
    {
      what: 'one that its office has upgraded',
      changes: { parameters: { VTEC: [codeOf('UPG')] } },
    },
    {
      what: 'one that its office has cancelled',
      changes: { parameters: { VTEC: [codeOf('CAN')] } },
    },
  ])('leaves out $what', ({ changes }) => {
    expect(listEvents(alertsOf(changes))).toEqual([]);
  });

  it('sorts by severity, then by which ends first, with one without an end last', () => {
    const alerts = [
      { event: 'Wind Advisory', severity: 'Moderate' },
      { event: 'Lakeshore Flood Warning', ends: null },
      { event: 'Flood Warning', ends: '2026-12-25T09:00:00-05:00' },
      // Before the flood's in time, and after it as text.
      { event: 'Blizzard Warning', ends: '2026-12-25T13:00:00Z' },
      {
        event: 'Tornado Warning',
        severity: 'Extreme',
        ends: '2026-12-26T09:00:00-05:00',
      },
    ];

    // Both ways round, so that each of two is the first compared once.
    const lists = [alerts, alerts.toReversed()].map((sent) =>
      listEvents(alertsOf(...sent)),
    );

    const sorted = [
      'Tornado Warning',
      'Blizzard Warning',
      'Flood Warning',
      'Lakeshore Flood Warning',
      'Wind Advisory',
    ];
    expect(lists).toEqual([sorted, sorted]);
  });

  it('keeps two without an end in the order that they came in', () => {
    const body = alertsOf(
      { event: 'Flood Warning', ends: null },
      { event: 'Coastal Flood Warning', ends: null },
    );

    expect(listEvents(body)).toEqual([
      'Flood Warning',
      'Coastal Flood Warning',
    ]);
  });

  it.each([
    { what: "one whose time isn't one", changes: { ends: 'soon' } },
    { what: 'one without a name', changes: { event: undefined } },
    { what: 'one without a severity', changes: { severity: undefined } },
    {
      what: "one whose code isn't in a list",
      changes: { parameters: { VTEC: codeOf('CON') } },
    },
  ])(
    "leaves out $what, which doesn't hide the other, and says why",
    ({ changes }) => {
      const body = alertsOf(changes, { event: 'Tornado Warning' });

      const { active, unreadable } = readWarnings(body, NOW);

      expect(active).toMatchObject([{ event: 'Tornado Warning' }]);
      expect(unreadable).toBeInstanceOf(ZodError);
    },
  );

  it("reads no warnings from a minor alert beside one that can't be read", () => {
    const body = alertsOf({ severity: 'Minor' }, { ends: 'soon' });

    expect(listEvents(body)).toEqual([]);
  });

  it('reads no warnings from an empty list', () => {
    expect(listEvents(alertsOf())).toEqual([]);
  });

  // Read as no warnings, it would say that all is well.
  it.each([
    { what: 'a problem', body: { title: 'Invalid Parameter', status: 400 } },
    { what: 'null', body: null },
    {
      what: 'a list of which none can be read',
      body: alertsOf({ ends: 'soon' }, { event: undefined }),
    },
  ])('throws on $what', ({ body }) => {
    expect(() => readWarnings(body, NOW)).toThrow(ZodError);
  });
});
