import { describe, expect, it } from 'vitest';
import { sunTimes } from './sun.ts';

const MS_PER_SECOND = 1_000;

/** Each time, in the order of the day. */
function listTimes(date: string, latitude: number, longitude: number) {
  const { sunrise, morningGoldEnds, eveningGoldStarts, sunset } = sunTimes(
    Temporal.PlainDate.from(date),
    { latitude, longitude },
  );
  return [sunrise, morningGoldEnds, eveningGoldStarts, sunset];
}

/**
 * How many seconds a time is from the one expected, or null when there's none
 * and none was expected.
 */
function secondsOff(
  time: Temporal.Instant | null | undefined,
  expected: string | null,
): number | null {
  if (time == null && expected === null) return null;
  if (time == null || expected === null) return Infinity;
  const { epochMilliseconds } = Temporal.Instant.from(expected);
  return Math.abs(time.epochMilliseconds - epochMilliseconds) / MS_PER_SECOND;
}

describe('sunTimes', () => {
  // Its own, from the astronomicalData of api.weather.gov/points.
  it.each([
    {
      latitude: 39.7456,
      longitude: -97.0892,
      date: '2026-12-23',
      sunrise: '2026-12-23T13:46:50Z',
      sunset: '2026-12-23T23:08:15Z',
    },
    {
      latitude: 44.1636,
      longitude: -93.9994,
      date: '2026-12-24',
      sunrise: '2026-12-24T13:49:25Z',
      sunset: '2026-12-24T22:41:56Z',
    },
  ])(
    "is within 30 s of the Weather Service's sunrise and sunset at $latitude,$longitude on $date",
    ({ latitude, longitude, date, sunrise, sunset }) => {
      const times = listTimes(date, latitude, longitude);

      expect(secondsOff(times[0], sunrise)).toBeLessThan(30);
      expect(secondsOff(times[3], sunset)).toBeLessThan(30);
    },
  );

  // PyEphem's four, with the sun at -0.833 and at 6 degrees. The second is a
  // day on which the sun moves fast, and whose evening is the next day in UTC.
  it.each([
    {
      latitude: 38.89,
      longitude: -77.04,
      date: '2026-12-24',
      expected: [
        '2026-12-24T12:24:32Z',
        '2026-12-24T13:06:34Z',
        '2026-12-24T21:09:05Z',
        '2026-12-24T21:51:08Z',
      ],
    },
    {
      latitude: 60,
      longitude: -150,
      date: '2026-03-20',
      expected: [
        '2026-03-20T16:00:36Z',
        '2026-03-20T16:55:24Z',
        '2026-03-21T03:20:25Z',
        '2026-03-21T04:15:25Z',
      ],
    },
  ])(
    "is within 10 s of PyEphem's four times at $latitude,$longitude on $date",
    ({ latitude, longitude, date, expected }) => {
      const times = listTimes(date, latitude, longitude);

      expect(times).toHaveLength(expected.length);
      for (const [index, time] of expected.entries()) {
        expect(secondsOff(times[index], time)).toBeLessThan(10);
      }
    },
  );

  it('has golden light, and no sunrise or sunset, on a day when the sun never sets', () => {
    const [sunrise, morningGoldEnds, eveningGoldStarts, sunset] = listTimes(
      '2026-06-21',
      70,
      25,
    );

    expect([sunrise, sunset]).toEqual([null, null]);
    expect(secondsOff(morningGoldEnds, '2026-06-21T00:25:24Z')).toBeLessThan(
      10,
    );
    expect(secondsOff(eveningGoldStarts, '2026-06-21T20:18:10Z')).toBeLessThan(
      10,
    );
  });

  // At noon the sun is still too far north for one. By another model, the
  // Astronomical Almanac's, it comes at 22:06:23, as slow as a sunset can be.
  it("finds the first sunset after the northern summer, though the sun's place at noon has none", () => {
    const [sunrise, , , sunset] = listTimes('2027-07-27', 70, 25);

    expect(sunrise).toBeNull();
    expect(secondsOff(sunset, '2027-07-27T22:06:23Z')).toBeLessThan(60);
  });

  it('has none of the four on a day when the sun never rises', () => {
    expect(listTimes('2026-12-23', 71.29, -156.79)).toEqual([
      null,
      null,
      null,
      null,
    ]);
  });
});
