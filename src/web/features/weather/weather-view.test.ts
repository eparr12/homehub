import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  DayLight,
  ForecastHour,
  ForecastPeriod,
  Warning,
  WeatherAnswer,
} from '../../data/weather-answer.ts';
import {
  daysFrom,
  describeAge,
  describeChance,
  describeDay,
  describeHighAndLow,
  describeLight,
  describeMoment,
  describePrecipitation,
  describeRadarTime,
  describeTime,
  describeWarning,
  findThisHour,
  listWarnings,
  pickEmoji,
  readFreshForecast,
  readFreshRadar,
} from './weather-view.ts';

const AN_HOUR_MS = 3_600_000;
const A_MINUTE_MS = 60_000;
const THE_LAST_MS = 1;

/** A time on Dec 23, 2026, a Wednesday, at home in New York. */
function wednesday(time: string): string {
  return `2026-12-23T${time}-05:00`;
}

/** A time on the day after. */
function thursday(time: string): string {
  return `2026-12-24T${time}-05:00`;
}

// The hour that goes on is the one from 2 PM.
const NOW = Date.parse(wednesday('14:20'));

const DRY = 'No rain or snow in the next 12 hours';

/**
 * An hour of the forecast for each chance, one after another from that time
 * on. They're of snow, but for the first ones, whose conditions a test names.
 */
function hoursFrom(
  start: string,
  chances: readonly number[],
  conditions: readonly string[] = [],
): ForecastHour[] {
  return chances.map((precipitationChance, index) => ({
    startsAt: new Date(Date.parse(start) + index * AN_HOUR_MS).toISOString(),
    temperature: 20,
    precipitationChance,
    condition: conditions[index] ?? 'snow',
    text: 'Made up',
    isDay: true,
  }));
}

/** The same chance, or the same condition, for that many hours. */
function hoursOf<Thing>(count: number, thing: Thing): Thing[] {
  return Array.from({ length: count }, () => thing);
}

// As the server sends them, each with words, a picture and a chance of its own.
const WEDNESDAY: ForecastPeriod = {
  name: 'Today',
  text: 'Mostly Sunny',
  condition: 'partly-cloudy',
  precipitationChance: 5,
  startsAt: wednesday('06:00'),
  endsAt: wednesday('18:00'),
  temperature: 31,
  isDay: true,
};
const WEDNESDAY_NIGHT: ForecastPeriod = {
  name: 'Tonight',
  text: 'Freezing Rain Likely',
  condition: 'ice',
  precipitationChance: 65,
  startsAt: wednesday('18:00'),
  endsAt: thursday('06:00'),
  temperature: 12,
  isDay: false,
};
const THURSDAY: ForecastPeriod = {
  name: 'Christmas Eve',
  text: 'Heavy Snow',
  condition: 'snow',
  precipitationChance: 90,
  startsAt: thursday('06:00'),
  endsAt: thursday('18:00'),
  temperature: 18,
  isDay: true,
};
const THURSDAY_NIGHT: ForecastPeriod = {
  name: 'Thursday Night',
  text: 'Mostly Clear',
  condition: 'clear',
  precipitationChance: 20,
  startsAt: thursday('18:00'),
  endsAt: '2026-12-25T06:00-05:00',
  temperature: -7,
  isDay: false,
};
const PERIODS = [WEDNESDAY, WEDNESDAY_NIGHT, THURSDAY, THURSDAY_NIGHT];

// No minute of one day is the other's, so that the wrong day's light shows.
const SUN: readonly DayLight[] = [
  {
    sunrise: wednesday('07:49:12'),
    morningGoldEnds: wednesday('08:37:40'),
    eveningGoldStarts: wednesday('15:54:05'),
    sunset: wednesday('16:41:33'),
  },
  {
    sunrise: thursday('07:51:30'),
    morningGoldEnds: thursday('08:39:02'),
    eveningGoldStarts: thursday('15:56:20'),
    sunset: thursday('16:43:48'),
  },
];
const NO_LIGHT: DayLight = {
  sunrise: null,
  morningGoldEnds: null,
  eveningGoldStarts: null,
  sunset: null,
};

/** An answer that came at NOW, but for these fields. */
function answerWith(changes: Partial<WeatherAnswer> = {}): WeatherAnswer {
  return {
    isSetUp: true,
    forecast: forecastOf(0),
    warnings: warningsOf(0),
    radar: null,
    sun: [],
    ...changes,
  };
}

/** That many minutes before NOW. */
function minutesAgo(minutes: number): string {
  return new Date(NOW - minutes * A_MINUTE_MS).toISOString();
}

/** A forecast that's that many minutes old. */
function forecastOf(minutes: number) {
  return { updatedAt: minutesAgo(minutes), hours: [], periods: PERIODS };
}

/** Warnings that were asked for that many minutes ago. */
function warningsOf(minutes: number, active: Warning[] = []) {
  return { checkedAt: minutesAgo(minutes), active };
}

// The zone of every test that names no other. On Windows, Node keeps the last
// zone once TZ is removed, so a test can't count on the machine's.
beforeEach(() => {
  vi.stubEnv('TZ', 'America/New_York');
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('describeTime and describeDay', () => {
  // The first two are one instant, on which it's already Thursday in Auckland.
  it.each([
    {
      zone: 'America/New_York',
      at: wednesday('22:40'),
      time: '10:40 PM',
      day: 'Wednesday, Dec 23',
    },
    {
      zone: 'Pacific/Auckland',
      at: wednesday('22:40'),
      time: '4:40 PM',
      day: 'Thursday, Dec 24',
    },
    {
      zone: 'America/New_York',
      at: '2027-01-01T09:05-05:00',
      time: '9:05 AM',
      day: 'Friday, Jan 1',
    },
  ])("say $time and $day on a device's own clock in $zone", (expected) => {
    const { zone, at, time, day } = expected;
    vi.stubEnv('TZ', zone);
    const now = Date.parse(at);

    expect({ time: describeTime(now), day: describeDay(now) }).toEqual({
      time,
      day,
    });
  });

  it('say 12:00 AM and the next day from midnight on', () => {
    const midnight = Date.parse(thursday('00:00'));

    const said = [midnight - THE_LAST_MS, midnight].map((now) => [
      describeTime(now),
      describeDay(now),
    ]);

    expect(said).toEqual([
      ['11:59 PM', 'Wednesday, Dec 23'],
      ['12:00 AM', 'Thursday, Dec 24'],
    ]);
  });
});

describe('describeRadarTime', () => {
  it.each([
    { picture: 'the radar saw', isAhead: false, said: '10:05 PM' },
    { picture: 'is still to come', isAhead: true, said: '10:05 PM · forecast' },
  ])('says $said for a picture that $picture', ({ isAhead, said }) => {
    const at = wednesday('22:05:27');

    expect(describeRadarTime({ at, isAhead })).toBe(said);
  });
});

describe('describeMoment', () => {
  it.each([
    { is: 'on the hour', moment: wednesday('17:00'), said: '5 PM' },
    { is: 'off the hour', moment: wednesday('17:45'), said: '5:45 PM' },
    { is: 'ten past ten', moment: wednesday('22:10'), said: '10:10 PM' },
    {
      is: "in today's last minute",
      moment: wednesday('23:59:59'),
      said: '11:59 PM',
    },
    { is: 'at midnight', moment: thursday('00:00'), said: '12 AM Thu' },
    { is: 'past midnight', moment: thursday('06:00'), said: '6 AM Thu' },
    {
      is: 'off the hour past midnight',
      moment: thursday('06:30'),
      said: '6:30 AM Thu',
    },
    {
      is: 'before today',
      moment: '2026-12-22T21:50-05:00',
      said: '9:50 PM Tue',
    },
    {
      is: 'six days from today, at 11:59 PM',
      moment: '2026-12-29T23:59-05:00',
      said: '11:59 PM Tue',
    },
    {
      is: 'seven days from today, at midnight',
      moment: '2026-12-30T00:00-05:00',
      said: '12 AM Dec 30',
    },
    {
      is: 'a week from today',
      moment: '2026-12-30T17:00-05:00',
      said: '5 PM Dec 30',
    },
    {
      is: 'six days before today, at midnight',
      moment: '2026-12-17T00:00-05:00',
      said: '12 AM Thu',
    },
    {
      is: 'seven days before today, at 11:59 PM',
      moment: '2026-12-16T23:59-05:00',
      said: '11:59 PM Dec 16',
    },
    {
      is: "on today's date a month from now",
      moment: '2027-01-23T17:00-05:00',
      said: '5 PM Jan 23',
    },
  ])('says $said for one that is $is', ({ moment, said }) => {
    expect(describeMoment(Date.parse(moment), NOW)).toBe(said);
  });

  // The clocks go forward on Mar 14, so these seven days are an hour short.
  it.each([
    { on: 'sixth', moment: '2027-03-16T23:30-04:00', said: '11:30 PM Tue' },
    { on: 'seventh', moment: '2027-03-17T00:00-04:00', said: '12 AM Mar 17' },
  ])(
    'says $said for one on the $on day of a week in which the clocks go forward',
    ({ moment, said }) => {
      const noon = Date.parse('2027-03-10T12:00-05:00');

      expect(describeMoment(Date.parse(moment), noon)).toBe(said);
    },
  );
});

describe('describeHighAndLow', () => {
  it.each([
    { at: 'by day', now: wednesday('14:20'), said: 'High 31° · Low 12°' },
    {
      at: "in the day's last second",
      now: wednesday('17:59:59'),
      said: 'High 31° · Low 12°',
    },
    {
      at: 'from 6 PM on',
      now: wednesday('18:00'),
      said: 'Low 12° · Tomorrow 18°',
    },
    {
      at: 'at 2 AM',
      now: thursday('02:00'),
      said: 'Low 12° · High 18°',
    },
    {
      at: 'from 6 AM on, with a low below zero',
      now: thursday('06:00'),
      said: 'High 18° · Low -7°',
    },
    {
      at: 'once only the last night is left',
      now: thursday('20:00'),
      said: 'Low -7°',
    },
  ])('says "$said" $at', ({ now, said }) => {
    expect(describeHighAndLow(PERIODS, Date.parse(now))).toBe(said);
  });
});

describe('daysFrom', () => {
  // Its night's chance is the higher, and tomorrow's own is.
  const TODAY = { ...WEDNESDAY, precipitationChance: 65, high: 31, low: 12 };
  const TONIGHT = { ...WEDNESDAY_NIGHT, high: undefined, low: 12 };
  const TOMORROW = { ...THURSDAY, high: 18, low: -7 };

  it.each([
    {
      given: "today first, until the day's last second",
      now: wednesday('17:59:59'),
      periods: PERIODS,
      days: [TODAY, TOMORROW],
    },
    {
      given: 'tonight alone at the top, from 6 PM on',
      now: wednesday('18:00'),
      periods: PERIODS,
      days: [TONIGHT, TOMORROW],
    },
    {
      given: "no low for a day whose night isn't in the forecast",
      now: wednesday('14:20'),
      periods: [WEDNESDAY, THURSDAY],
      days: [
        { ...WEDNESDAY, high: 31, low: undefined },
        { ...TOMORROW, low: undefined },
      ],
    },
  ])('has $given', ({ now, periods, days }) => {
    expect(daysFrom(periods, Date.parse(now))).toEqual(days);
  });

  it("has seven of 20 half-days' days, and tonight as one of the seven", () => {
    const halfDays = Array.from({ length: 10 }, (_, index) => [
      { ...WEDNESDAY, name: `Day ${String(index + 1)}` },
      WEDNESDAY_NIGHT,
    ]).flat();

    const names = [halfDays, halfDays.slice(1)].map((periods) =>
      daysFrom(periods, NOW).map(({ name }) => name),
    );

    const next = ['Day 2', 'Day 3', 'Day 4', 'Day 5', 'Day 6', 'Day 7'];
    expect(names).toEqual([
      ['Day 1', ...next],
      ['Tonight', ...next],
    ]);
  });
});

describe('describeChance', () => {
  it('says 10% or more, and nothing below', () => {
    expect([100, 40, 10, 9, 0].map((chance) => describeChance(chance))).toEqual(
      ['100%', '40%', '10%', undefined, undefined],
    );
  });
});

describe('describePrecipitation', () => {
  it.each([
    {
      given: 'hours of 29% alone',
      hours: hoursFrom(wednesday('14:00'), hoursOf(36, 29)),
      said: DRY,
    },
    {
      given:
        'a stretch that goes on, by its highest chance, until the first hour below 30%',
      hours: hoursFrom(wednesday('14:00'), [40, 85, 30, 29, 95]),
      said: 'Snow until 5 PM · 85%',
    },
    {
      given: 'a stretch with three dry hours between it and the next one',
      hours: hoursFrom(wednesday('14:00'), [40, 0, 0, 0, 90, 0]),
      said: 'Snow until 3 PM · 40%',
    },
    {
      given: 'a stretch that goes on past midnight',
      hours: hoursFrom(wednesday('14:00'), [...hoursOf(16, 35), 0]),
      said: 'Snow until 6 AM Thu · 35%',
    },
    {
      given:
        'a stretch still to come, by its own highest chance and its own words',
      hours: hoursFrom(
        wednesday('14:00'),
        [0, 10, 20, 45, 60, 0, 90],
        ['storm', 'ice', 'snow', 'rain', 'rain', 'snow', 'storm'],
      ),
      said: 'Rain from 5 PM · 60%',
    },
    {
      given: 'the twelfth hour',
      hours: hoursFrom(wednesday('14:00'), [...hoursOf(11, 0), 30, 0]),
      said: 'Snow from 1 AM Thu · 30%',
    },
    {
      given: 'the thirteenth hour alone',
      hours: hoursFrom(wednesday('14:00'), [...hoursOf(12, 0), 100, 0]),
      said: DRY,
    },
    {
      given: 'every hour of the forecast',
      hours: hoursFrom(wednesday('14:00'), hoursOf(36, 70)),
      said: 'Snow for the next day · 70%',
    },
    {
      given: 'every hour from the next one on',
      hours: hoursFrom(wednesday('14:00'), [0, ...hoursOf(35, 70)]),
      said: 'Snow from 3 PM · 70%',
    },
    {
      given: 'rain that turns to snow',
      hours: hoursFrom(
        wednesday('14:00'),
        [50, 60, 60, 0],
        ['rain', 'cloudy', 'snow'],
      ),
      said: 'Rain and snow until 5 PM · 60%',
    },
    {
      given: 'ice among snow and rain',
      hours: hoursFrom(
        wednesday('14:00'),
        [50, 60, 60, 0],
        ['snow', 'ice', 'rain'],
      ),
      said: 'Ice until 5 PM · 60%',
    },
    {
      given: 'storms among rain, snow and ice',
      hours: hoursFrom(
        wednesday('14:00'),
        [50, 60, 60, 60, 0],
        ['ice', 'rain', 'snow', 'storm'],
      ),
      said: 'Storms until 6 PM · 60%',
    },
    {
      given: "hours whose words don't say what falls",
      hours: hoursFrom(
        wednesday('14:00'),
        [50, 50, 0],
        ['cloudy', 'unknown', 'snow'],
      ),
      said: 'Rain until 4 PM · 50%',
    },
    {
      given:
        'hours that have passed since the forecast, before a stretch still to come',
      hours: hoursFrom(wednesday('11:00'), [95, 95, 95, 20, 35, 0]),
      said: 'Snow from 3 PM · 35%',
    },
    {
      given: 'a stretch that began before this hour',
      hours: hoursFrom(
        wednesday('11:00'),
        [95, 95, 95, 40, 35, 0],
        ['storm', 'storm', 'storm'],
      ),
      said: 'Snow until 4 PM · 40%',
    },
    // The server leaves out an hour that the Weather Service has no data on.
    {
      given: 'the thirteenth hour, second in a list with a gap',
      hours: [
        ...hoursFrom(wednesday('14:00'), [0]),
        ...hoursFrom(thursday('02:00'), [100, 0]),
      ],
      said: DRY,
    },
    {
      given: 'a stretch with a gap in it',
      hours: [
        ...hoursFrom(wednesday('14:00'), [40]),
        ...hoursFrom(wednesday('16:00'), [50, 0]),
      ],
      said: 'Snow until 5 PM · 50%',
    },
    { given: 'no hour at all', hours: [], said: DRY },
  ])('says "$said" for $given', ({ hours, said }) => {
    expect(describePrecipitation(hours, NOW)).toBe(said);
  });
});

describe('describeLight', () => {
  it.each([
    {
      from: 'midnight until the sun rises',
      first: wednesday('00:00'),
      last: wednesday('07:49:11'),
      said: 'Sunrise 7:49 AM · golden until 8:37 AM',
    },
    {
      from: 'sunrise until the gold ends',
      first: wednesday('07:49:12'),
      last: wednesday('08:37:39'),
      said: 'Golden hour until 8:37 AM',
    },
    {
      from: 'then until the evening gold',
      first: wednesday('08:37:40'),
      last: wednesday('15:54:04'),
      said: 'Golden hour 3:54 PM · sunset 4:41 PM',
    },
    {
      from: 'then until the sun sets',
      first: wednesday('15:54:05'),
      last: wednesday('16:41:32'),
      said: 'Golden hour now · sunset 4:41 PM',
    },
    {
      from: 'sunset until the next sunrise',
      first: wednesday('16:41:33'),
      last: thursday('07:51:29'),
      said: 'Sunrise 7:51 AM · golden until 8:39 AM',
    },
    {
      from: "the answer's last sunset on",
      first: thursday('16:43:48'),
      last: '2026-12-25T12:00-05:00',
      said: undefined,
    },
  ])('says "$said" from $from', ({ first, last, said }) => {
    const lines = [first, last].map((now) =>
      describeLight(SUN, Date.parse(now)),
    );

    expect(lines).toEqual([said, said]);
  });

  // As in the far north, whose sun can stay up, stay down or stay low.
  it.each([
    {
      day: 'without any light',
      light: NO_LIGHT,
      said: 'Sunrise 7:51 AM · golden until 8:39 AM',
    },
    {
      day: 'whose sun never sets',
      light: { ...SUN[0], sunrise: null, sunset: null },
      said: 'Sunrise 7:51 AM · golden until 8:39 AM',
    },
    {
      day: 'whose sun stays low',
      light: { ...SUN[0], morningGoldEnds: null, eveningGoldStarts: null },
      said: 'Sunrise 7:51 AM · golden until 8:39 AM',
    },
    {
      day: 'with an evening alone',
      light: { ...SUN[0], sunrise: null },
      said: 'Golden hour 3:54 PM · sunset 4:41 PM',
    },
    {
      day: 'whose morning begins and ends in the first minute of an hour',
      light: {
        sunrise: wednesday('07:00:12'),
        morningGoldEnds: wednesday('08:00:59'),
      },
      said: 'Sunrise 7 AM · golden until 8 AM',
    },
    {
      day: 'whose evening does',
      light: {
        eveningGoldStarts: wednesday('16:00:59'),
        sunset: wednesday('17:00:12'),
      },
      said: 'Golden hour 4 PM · sunset 5 PM',
    },
  ])('says "$said" before a day $day', ({ light, said }) => {
    const sun = [{ ...NO_LIGHT, ...light }, ...SUN.slice(1)];

    expect(describeLight(sun, Date.parse(wednesday('05:00')))).toBe(said);
  });
});

describe('describeAge', () => {
  it.each([
    {
      given: 'an answer of 59 minutes ago',
      answer: { forecast: forecastOf(59), warnings: warningsOf(59) },
      said: undefined,
    },
    {
      given: 'a forecast of an hour ago',
      answer: { forecast: forecastOf(60), warnings: warningsOf(0) },
      said: 'Last updated 1:20 PM',
    },
    {
      given: 'older warnings beside it',
      answer: { forecast: forecastOf(60), warnings: warningsOf(90) },
      said: 'Last updated 12:50 PM',
    },
    {
      given: 'warnings of an hour ago beside a new forecast',
      answer: { forecast: forecastOf(0), warnings: warningsOf(60) },
      said: 'Last updated 1:20 PM',
    },
    {
      given: 'warnings of seven hours ago beside a new forecast',
      answer: { forecast: forecastOf(0), warnings: warningsOf(420) },
      said: 'Last updated 7:20 AM',
    },
    {
      given: 'warnings of an hour ago and no forecast',
      answer: { forecast: null, warnings: warningsOf(60) },
      said: 'Last updated 1:20 PM',
    },
    {
      given: 'a forecast of an hour ago and no warnings yet',
      answer: { forecast: forecastOf(60), warnings: null },
      said: 'Last updated 1:20 PM',
    },
    {
      given: 'neither',
      answer: { forecast: null, warnings: null },
      said: undefined,
    },
    {
      given: 'a forecast of 359 minutes ago',
      answer: { forecast: forecastOf(359) },
      said: 'Last updated 8:21 AM',
    },
    {
      given: 'a forecast of six hours ago, and older warnings',
      answer: { forecast: forecastOf(360), warnings: warningsOf(400) },
      said: 'No forecast since 8:20 AM',
    },
    {
      given: "yesterday's forecast",
      answer: { forecast: forecastOf(1_000) },
      said: 'No forecast since 9:40 PM Tue',
    },
  ])('says "$said" for $given', ({ answer, said }) => {
    expect(describeAge(answerWith(answer), NOW)).toBe(said);
  });
});

describe('readFreshForecast', () => {
  it('has the forecast until it is six hours old, and none before the first', () => {
    const forecasts = [forecastOf(0), forecastOf(359), forecastOf(360), null];

    const fresh = forecasts.map((forecast) =>
      readFreshForecast(answerWith({ forecast }), NOW),
    );

    expect(fresh).toEqual([forecasts[0], forecasts[1], null, null]);
  });
});

describe('readFreshRadar', () => {
  /** A radar with a picture for each of these ages, in minutes. */
  function radarOf(...ages: readonly number[]) {
    return {
      mapPath: '/media/weather/map.webp',
      frames: ages.map((minutes) => ({
        at: minutesAgo(minutes),
        path: `/media/weather/${String(minutes)}.webp`,
      })),
    };
  }

  it('has the radar until its newest picture is an hour old, and none without a picture', () => {
    const radars = [radarOf(64, 59), radarOf(65, 60), radarOf(), null];

    const fresh = radars.map((radar) =>
      readFreshRadar(answerWith({ radar }), NOW),
    );

    expect(fresh).toEqual([radars[0], null, null, null]);
  });

  // No schema has read it since, so nothing has given it the field.
  it('has none in an answer that the wall kept before there was a radar', () => {
    const { radar, ...kept } = answerWith();

    expect(radar).toBeNull();
    expect(readFreshRadar(kept as WeatherAnswer, NOW)).toBeNull();
  });
});

describe('listWarnings and describeWarning', () => {
  const BLIZZARD: Warning = {
    event: 'Blizzard Warning',
    endsAt: thursday('06:00'),
    instruction: null,
  };
  const WIND: Warning = {
    event: 'Wind Advisory',
    endsAt: wednesday('14:20'),
    instruction: null,
  };
  const FLOOD: Warning = {
    event: 'Flood Warning',
    endsAt: null,
    instruction: null,
  };

  // Not the order in which they end.
  it('list each warning until its end, in the order of the answer', () => {
    const answer = answerWith({ warnings: warningsOf(0, [BLIZZARD, WIND]) });

    const listed = [NOW - THE_LAST_MS, NOW].map((now) =>
      listWarnings(answer, now),
    );

    expect(listed).toEqual([[BLIZZARD, WIND], [BLIZZARD]]);
  });

  // By then it could be over, and one with an end says itself when it is.
  it('list one without an end until the warnings are six hours old', () => {
    const answer = answerWith({
      warnings: warningsOf(360, [FLOOD, BLIZZARD]),
    });

    const listed = [NOW - THE_LAST_MS, NOW].map((now) =>
      listWarnings(answer, now),
    );

    expect(listed).toEqual([[FLOOD, BLIZZARD], [BLIZZARD]]);
  });

  it('list none before the first answer that has any', () => {
    expect(listWarnings(answerWith({ warnings: null }), NOW)).toEqual([]);
  });

  it.each([
    { warning: BLIZZARD, said: 'Blizzard Warning until 6 AM Thu' },
    { warning: FLOOD, said: 'Flood Warning until further notice' },
  ])('say "$said"', ({ warning, said }) => {
    expect(describeWarning(warning, NOW)).toBe(said);
  });
});

describe('findThisHour', () => {
  it('finds the hour that goes on, which at 11:00 sharp is the one from 11', () => {
    const [ten, eleven, twelve] = hoursFrom(wednesday('10:00'), [0, 0, 0]);
    const hours = [ten, eleven, twelve].flatMap((hour) => hour ?? []);
    const eleven00 = Date.parse(wednesday('11:00'));

    const found = [
      eleven00 - AN_HOUR_MS - THE_LAST_MS,
      eleven00 - THE_LAST_MS,
      eleven00,
    ].map((now) => findThisHour(hours, now));

    expect(found).toEqual([undefined, ten, eleven]);
  });

  it('finds none when the list has a gap there', () => {
    const hours = [
      ...hoursFrom(wednesday('13:00'), [0]),
      ...hoursFrom(wednesday('15:00'), [0]),
    ];

    expect(findThisHour(hours, NOW)).toBeUndefined();
  });
});

describe('pickEmoji', () => {
  // As code points, because the mark that asks for a picture can't be seen.
  it.each([
    { condition: 'clear', day: '\u{2600}\u{FE0F}', night: '\u{1F319}' },
    { condition: 'partly-cloudy', day: '\u{26C5}', night: '\u{1F319}' },
    {
      condition: 'cloudy',
      day: '\u{2601}\u{FE0F}',
      night: '\u{2601}\u{FE0F}',
    },
    { condition: 'fog', day: '\u{1F32B}\u{FE0F}', night: '\u{1F32B}\u{FE0F}' },
    { condition: 'wind', day: '\u{1F4A8}', night: '\u{1F4A8}' },
    { condition: 'rain', day: '\u{1F327}\u{FE0F}', night: '\u{1F327}\u{FE0F}' },
    { condition: 'snow', day: '\u{1F328}\u{FE0F}', night: '\u{1F328}\u{FE0F}' },
    { condition: 'ice', day: '\u{1F9CA}', night: '\u{1F9CA}' },
    {
      condition: 'storm',
      day: '\u{26C8}\u{FE0F}',
      night: '\u{26C8}\u{FE0F}',
    },
    { condition: 'unknown', day: undefined, night: undefined },
    // A newer server's.
    { condition: 'aurora', day: undefined, night: undefined },
  ])('is $day by day and $night by night when it is $condition', (weather) => {
    const { condition } = weather;

    expect({
      day: pickEmoji({ condition, isDay: true }),
      night: pickEmoji({ condition, isDay: false }),
    }).toEqual({ day: weather.day, night: weather.night });
  });
});
