import type { HomeLocation } from '../../config.ts';

// The sun's center as its upper edge touches the horizon: half its width, and
// what the air bends its light by.
const HORIZON_ALTITUDE = -0.833;
// Below this the light is warm and soft, a photographer's golden hour.
const GOLD_ALTITUDE = 6;

// The equations' first instant, noon on Jan 1, 2000, and their unit of time.
const EPOCH = Temporal.Instant.from('2000-01-01T12:00:00Z');
const MS_PER_CENTURY = 36_525 * 86_400_000;
const MS_PER_MINUTE = 60_000;
const NOON_IN_MINUTES = 720;
// The earth turns by a degree in four minutes.
const MINUTES_PER_DEGREE = 4;
const RADIANS_PER_DEGREE = Math.PI / 180;

/** When the sun rises and sets, and when its light is golden. */
export interface SunTimes {
  readonly sunrise: Temporal.Instant | null;
  readonly morningGoldEnds: Temporal.Instant | null;
  readonly eveningGoldStarts: Temporal.Instant | null;
  readonly sunset: Temporal.Instant | null;
}

type Direction = 'rising' | 'setting';

/**
 * Works out a day's light at a place, from NOAA's equations, which it says are
 * good to a minute between 72 degrees north and south
 * (https://gml.noaa.gov/grad/solcalc/calcdetails.html). A time is null on a day
 * without it, as the far north has in summer and in winter.
 */
export function sunTimes(
  date: Temporal.PlainDate,
  location: HomeLocation,
): SunTimes {
  const find = (altitude: number, direction: Direction) =>
    findCrossing(date, location, altitude, direction);
  return {
    sunrise: find(HORIZON_ALTITUDE, 'rising'),
    morningGoldEnds: find(GOLD_ALTITUDE, 'rising'),
    eveningGoldStarts: find(GOLD_ALTITUDE, 'setting'),
    sunset: find(HORIZON_ALTITUDE, 'setting'),
  };
}

/** When the sun stands at an altitude that day, on its way up or down. */
function findCrossing(
  date: Temporal.PlainDate,
  { latitude, longitude }: HomeLocation,
  altitude: number,
  direction: Direction,
): Temporal.Instant | null {
  const midnight = date.toZonedDateTime('UTC').epochMilliseconds;
  const noon = NOON_IN_MINUTES - MINUTES_PER_DEGREE * longitude;

  /** The crossing, were the sun to stand all day where it stands then. */
  function estimate(epochMilliseconds: number) {
    const { declination, equationOfTime } = locateSun(epochMilliseconds);
    const cosine =
      (sin(altitude) - sin(latitude) * sin(declination)) /
      (cos(latitude) * cos(declination));
    // How far the earth still has to turn, or has turned, at noon. Past 1 or
    // -1 the sun never gets there, and is closest at noon or at midnight.
    const hourAngle =
      Math.acos(Math.min(1, Math.max(-1, cosine))) / RADIANS_PER_DEGREE;
    const minutes =
      noon -
      equationOfTime +
      (direction === 'rising' ? -1 : 1) * MINUTES_PER_DEGREE * hourAngle;
    return {
      time: midnight + minutes * MS_PER_MINUTE,
      isReached: Math.abs(cosine) <= 1,
    };
  }

  // Twice, because the sun moves on between noon and the crossing: its place
  // at noon is up to a minute off, and its place at that first guess isn't.
  const guess = estimate(midnight + noon * MS_PER_MINUTE);
  const { time, isReached } = estimate(guess.time);
  if (!isReached) return null;
  // To the second, which is already finer than the equations are.
  return Temporal.Instant.fromEpochMilliseconds(Math.round(time)).round(
    'second',
  );
}

/**
 * Where the sun is at an instant: its declination, the latitude in degrees that
 * it stands straight above, and the equation of time, the minutes that a
 * sundial is ahead of a clock. The numbers are those of NOAA's spreadsheet,
 * which has them from Jean Meeus's Astronomical Algorithms.
 */
function locateSun(epochMilliseconds: number) {
  const t = (epochMilliseconds - EPOCH.epochMilliseconds) / MS_PER_CENTURY;
  const meanLongitude = 280.46646 + t * (36000.76983 + t * 0.0003032);
  const meanAnomaly = 357.52911 + t * (35999.05029 - t * 0.0001537);
  const eccentricity = 0.016708634 - t * (0.000042037 + t * 0.0000001267);
  const center =
    sin(meanAnomaly) * (1.914602 - t * (0.004817 + t * 0.000014)) +
    sin(2 * meanAnomaly) * (0.019993 - t * 0.000101) +
    sin(3 * meanAnomaly) * 0.000289;
  const moonNode = 125.04 - t * 1934.136;
  const longitude = meanLongitude + center - 0.00569 - 0.00478 * sin(moonNode);
  const arcseconds = 21.448 - t * (46.815 + t * (0.00059 - t * 0.001813));
  const obliquity = 23 + (26 + arcseconds / 60) / 60 + 0.00256 * cos(moonNode);
  const y = Math.tan((obliquity / 2) * RADIANS_PER_DEGREE) ** 2;
  const equationOfTime =
    y * sin(2 * meanLongitude) -
    2 * eccentricity * sin(meanAnomaly) +
    4 * eccentricity * y * sin(meanAnomaly) * cos(2 * meanLongitude) -
    0.5 * y ** 2 * sin(4 * meanLongitude) -
    1.25 * eccentricity ** 2 * sin(2 * meanAnomaly);
  return {
    declination:
      Math.asin(sin(obliquity) * sin(longitude)) / RADIANS_PER_DEGREE,
    equationOfTime: (MINUTES_PER_DEGREE * equationOfTime) / RADIANS_PER_DEGREE,
  };
}

function sin(degrees: number): number {
  return Math.sin(degrees * RADIANS_PER_DEGREE);
}

function cos(degrees: number): number {
  return Math.cos(degrees * RADIANS_PER_DEGREE);
}
