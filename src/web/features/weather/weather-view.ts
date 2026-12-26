import { z } from 'zod';
import type {
  DayLight,
  Forecast,
  ForecastHour,
  ForecastPeriod,
  Warning,
  WeatherAnswer,
} from '../../data/weather-answer.ts';

const AN_HOUR_MS = 3_600_000;
const A_DAY_MS = 24 * AN_HOUR_MS;
const DAYS_IN_A_WEEK = 7;

/** From here on the Weather Service's own words start to say "chance", in percent. */
const LIKELY_CHANCE = 30;

/** How far ahead the card looks for rain or snow: a day out of the house. */
const HOURS_AHEAD = 12;

/** How many hours the open card shows. */
const HOURS_SHOWN = 24;

/** Below this chance, in percent, an hour or a day says nothing of rain or snow. */
const LOWEST_CHANCE_SAID = 10;

/** From this age on the card says how old the weather is. */
const OLD_MS = AN_HOUR_MS;

/**
 * From this age on a forecast isn't shown, because a wrong one is worse than
 * none, and neither is a warning without an end, because it could be over.
 */
const TOO_OLD_MS = 6 * AN_HOUR_MS;

// U+00B7, with a space on each side.
const DOT = ' · ';

const MOON = '🌙';
const EMOJIS: ReadonlyMap<string, string> = new Map([
  ['clear', '☀️'],
  ['partly-cloudy', '⛅'],
  ['cloudy', '☁️'],
  ['fog', '🌫️'],
  ['wind', '💨'],
  ['rain', '🌧️'],
  ['snow', '🌨️'],
  ['ice', '🧊'],
  ['storm', '⛈️'],
]);
const SEEN_AS_THE_MOON: readonly string[] = ['clear', 'partly-cloudy'];

// What the open card alone shows of an hour, a half-day and a warning.
// weather-answer.ts keeps these as they came, without a rule.
const wordsSchema = z.string();
const halfDaySchema = z.object({
  /** The Weather Service's own, such as Tonight, Saturday or Christmas Day. */
  name: z.string(),
  text: z.string(),
  condition: z.string(),
  precipitationChance: z.number(),
});

type HalfDay = ForecastPeriod & z.infer<typeof halfDaySchema>;

/** A day of the open card's week, with the higher of its chance and its night's. */
export type ForecastDay = HalfDay & {
  /** Undefined for a night whose day is over. */
  readonly high: number | undefined;
  /** Undefined for a last day whose night the forecast doesn't have. */
  readonly low: number | undefined;
};

/** The time on the device's clock, as 10:40 PM. */
export function describeTime(nowMs: number): string {
  return new Date(nowMs).toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  });
}

/** The day by the device's clock, as Wednesday, Dec 23. */
export function describeDay(nowMs: number): string {
  return new Date(nowMs).toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  });
}

/**
 * A moment, as 5:45 PM, or 5 PM on the hour. When it isn't today it has its
 * weekday, as 6 AM Thu, and from a week away on its date, as 6 AM Dec 31,
 * because by then the weekday is also a nearer day's.
 */
export function describeMoment(momentMs: number, nowMs: number): string {
  const time = describeShortTime(momentMs);
  if (isSameDay(momentMs, nowMs)) return time;
  const isWithinAWeek = countDaysApart(momentMs, nowMs) < DAYS_IN_A_WEEK;
  const day = new Date(momentMs).toLocaleDateString(
    'en-US',
    isWithinAWeek ? { weekday: 'short' } : { month: 'short', day: 'numeric' },
  );
  return `${time} ${day}`;
}

/** The answer's forecast until it's TOO_OLD_MS old, and null from then on or without one. */
export function readFreshForecast(
  { forecast }: WeatherAnswer,
  nowMs: number,
): Forecast | null {
  if (forecast === null) return null;
  return isTooOld(forecast.updatedAt, nowMs) ? null : forecast;
}

/** The hour that goes on, or undefined when the forecast has none for it. */
export function findThisHour(
  hours: readonly ForecastHour[],
  nowMs: number,
): ForecastHour | undefined {
  return listHoursToCome(hours, nowMs).find((hour) => hasBegun(hour, nowMs));
}

/** The next HOURS_SHOWN hours, the one that goes on first. */
export function listNextHours(
  hours: readonly ForecastHour[],
  nowMs: number,
): readonly ForecastHour[] {
  return listHoursToCome(hours, nowMs).filter((hour) =>
    isWithin(HOURS_SHOWN, hour, nowMs),
  );
}

/** Now for the hour that goes on, and the time for any other, as 5 PM. */
export function describeHour(hour: ForecastHour, nowMs: number): string {
  return hasBegun(hour, nowMs)
    ? 'Now'
    : describeShortTime(Date.parse(hour.startsAt));
}

/** The Weather Service's words for an hour, or undefined when there are none to read. */
export function readWords({ text }: ForecastHour): string | undefined {
  return wordsSchema.safeParse(text).data;
}

/** The picture of an hour's weather, or undefined for a condition this version doesn't know. */
export function pickEmoji({
  condition,
  isDay,
}: Pick<ForecastHour, 'condition' | 'isDay'>): string | undefined {
  if (!isDay && SEEN_AS_THE_MOON.includes(condition)) return MOON;
  return EMOJIS.get(condition);
}

/**
 * The next high and low, from the two half-days that end next. The Weather
 * Service's days end at 6 PM, so from then on the high is tomorrow's.
 */
export function describeHighAndLow(
  periods: readonly ForecastPeriod[],
  nowMs: number,
): string {
  return periods
    .filter(({ endsAt }) => Date.parse(endsAt) > nowMs)
    .slice(0, 2)
    .map((period) => {
      const name = nameTemperature(period, nowMs);
      return `${name} ${String(period.temperature)}°`;
    })
    .join(DOT);
}

/**
 * The days ahead, this one first, DAYS_IN_A_WEEK at most. A day has its own
 * night's low and the higher chance of the two, and a night whose day is over,
 * such as Tonight, is a day of its own.
 */
export function daysFrom(
  periods: readonly ForecastPeriod[],
  nowMs: number,
): readonly ForecastDay[] {
  const halfDays = periods
    .filter(({ endsAt }) => Date.parse(endsAt) > nowMs)
    .flatMap(readHalfDay);
  return halfDays
    .flatMap((halfDay, index) => {
      const { isDay, temperature, precipitationChance } = halfDay;
      // A night is in its day's row, and one whose day is over has its own.
      if (!isDay && halfDays[index - 1]?.isDay) return [];
      if (!isDay) return { ...halfDay, high: undefined, low: temperature };
      const next = halfDays[index + 1];
      const night = next?.isDay ? undefined : next;
      const chances = [precipitationChance, night?.precipitationChance ?? 0];
      return {
        ...halfDay,
        precipitationChance: Math.max(...chances),
        high: temperature,
        low: night?.temperature,
      };
    })
    .slice(0, DAYS_IN_A_WEEK);
}

/** A chance of rain or snow, as 40%, or undefined for one that's too low to say. */
export function describeChance(chance: number): string | undefined {
  return chance < LOWEST_CHANCE_SAID ? undefined : `${String(chance)}%`;
}

/**
 * What falls next, and when: the first hour of the next HOURS_AHEAD, this one
 * included, with LIKELY_CHANCE or more, and the hours after it until one has
 * less, by their highest chance.
 */
export function describePrecipitation(
  hours: readonly ForecastHour[],
  nowMs: number,
): string {
  const toCome = listHoursToCome(hours, nowMs);
  const start = toCome.findIndex(isWet);
  const first = toCome[start];
  if (first === undefined || !isWithin(HOURS_AHEAD, first, nowMs)) {
    return `No rain or snow in the next ${String(HOURS_AHEAD)} hours`;
  }
  const firstDry = toCome.slice(start).find((hour) => !isWet(hour));
  // To the forecast's end when no hour after it is dry.
  const wet = toCome.slice(start, firstDry && toCome.indexOf(firstDry));
  const chance = Math.max(...wet.map((hour) => hour.precipitationChance));
  const when = describeStretch(first, firstDry, nowMs);
  return `${nameWhatFalls(wet)} ${when}${DOT}${String(chance)}%`;
}

/** The next golden light, in the morning or in the evening, or undefined when the answer has none left. */
export function describeLight(
  sun: readonly DayLight[],
  nowMs: number,
): string | undefined {
  return sun
    .flatMap((day) => [
      describeMorningLight(day, nowMs),
      describeEveningLight(day, nowMs),
    ])
    .find((light) => light !== undefined);
}

/**
 * The warnings that still count, the most serious first: each until its end,
 * and one without an end until the answer's warnings are TOO_OLD_MS old.
 */
export function listWarnings(
  { warnings }: WeatherAnswer,
  nowMs: number,
): readonly Warning[] {
  if (warnings === null) return [];
  const { checkedAt, active } = warnings;
  return active.filter(({ endsAt }) =>
    endsAt === null ? !isTooOld(checkedAt, nowMs) : Date.parse(endsAt) > nowMs,
  );
}

/** A warning and its end, as Blizzard Warning until 6 AM Thu. */
export function describeWarning(
  { event, endsAt }: Warning,
  nowMs: number,
): string {
  const end =
    endsAt === null
      ? 'further notice'
      : describeMoment(Date.parse(endsAt), nowMs);
  return `${event} until ${end}`;
}

/** What a warning says to do, or undefined when the Weather Service doesn't say. */
export function readInstruction({ instruction }: Warning): string | undefined {
  return wordsSchema.safeParse(instruction).data;
}

/**
 * Since when the weather is as it is, by the older of the forecast and the
 * warnings, or undefined while neither is OLD_MS old. Once the forecast is too
 * old to show, since when there is none.
 */
export function describeAge(
  { forecast, warnings }: WeatherAnswer,
  nowMs: number,
): string | undefined {
  if (forecast !== null && isTooOld(forecast.updatedAt, nowMs)) {
    const since = Date.parse(forecast.updatedAt);
    return `No forecast since ${describeMoment(since, nowMs)}`;
  }
  // Infinity, which is never old, for what isn't there.
  const oldest = Math.min(
    forecast === null ? Infinity : Date.parse(forecast.updatedAt),
    warnings === null ? Infinity : Date.parse(warnings.checkedAt),
  );
  if (nowMs - oldest < OLD_MS) return undefined;
  return `Last updated ${describeMoment(oldest, nowMs)}`;
}

/** A time as 5:45 PM, or 5 PM on the hour. */
function describeShortTime(momentMs: number): string {
  return describeTime(momentMs).replace(':00', '');
}

function isSameDay(aMs: number, bMs: number): boolean {
  return new Date(aMs).toDateString() === new Date(bMs).toDateString();
}

/** How many days lie between two moments' dates on the device's calendar, whichever comes first. */
function countDaysApart(aMs: number, bMs: number): number {
  return Math.abs(readDateInUtc(aMs) - readDateInUtc(bMs)) / A_DAY_MS;
}

/** A moment's date on the device's calendar, as that date's midnight UTC, where every day has 24 hours. */
function readDateInUtc(momentMs: number): number {
  const moment = new Date(momentMs);
  return Date.UTC(moment.getFullYear(), moment.getMonth(), moment.getDate());
}

function isTooOld(instant: string, nowMs: number): boolean {
  return nowMs - Date.parse(instant) >= TOO_OLD_MS;
}

/** What a half-day's temperature is: the night's low, today's high or tomorrow's. */
function nameTemperature(
  { isDay, startsAt }: ForecastPeriod,
  nowMs: number,
): string {
  if (!isDay) return 'Low';
  return isSameDay(Date.parse(startsAt), nowMs) ? 'High' : 'Tomorrow';
}

/** A half-day with what the week shows of it, or none for one that doesn't say. */
function readHalfDay(period: ForecastPeriod): HalfDay[] {
  const { data } = halfDaySchema.safeParse(period);
  return data ? [{ ...period, ...data }] : [];
}

/** The hours that aren't over, this one first. */
function listHoursToCome(
  hours: readonly ForecastHour[],
  nowMs: number,
): readonly ForecastHour[] {
  return hours.filter(
    ({ startsAt }) => Date.parse(startsAt) + AN_HOUR_MS > nowMs,
  );
}

function hasBegun({ startsAt }: ForecastHour, nowMs: number): boolean {
  return Date.parse(startsAt) <= nowMs;
}

function isWet({ precipitationChance }: ForecastHour): boolean {
  return precipitationChance >= LIKELY_CHANCE;
}

/** Whether an hour is one of the next so many, this one included, counted by the clock, because the list can have gaps. */
function isWithin(
  count: number,
  { startsAt }: ForecastHour,
  nowMs: number,
): boolean {
  const thisHourMs = nowMs - (nowMs % AN_HOUR_MS);
  return Date.parse(startsAt) < thisHourMs + count * AN_HOUR_MS;
}

/** When a wet stretch starts or, once it has, when it ends, unless it outlasts the forecast and has no first dry hour. */
function describeStretch(
  first: ForecastHour,
  firstDry: ForecastHour | undefined,
  nowMs: number,
): string {
  if (!hasBegun(first, nowMs)) {
    return `from ${describeMoment(Date.parse(first.startsAt), nowMs)}`;
  }
  if (firstDry === undefined) return 'for the next day';
  return `until ${describeMoment(Date.parse(firstDry.startsAt), nowMs)}`;
}

/** What falls in these hours, the most serious of it, and rain when their conditions don't say. */
function nameWhatFalls(hours: readonly ForecastHour[]): string {
  const has = (sought: string) =>
    hours.some(({ condition }) => condition === sought);
  if (has('storm')) return 'Storms';
  if (has('ice')) return 'Ice';
  if (has('snow')) return has('rain') ? 'Rain and snow' : 'Snow';
  return 'Rain';
}

/** A day's light from sunrise on, or undefined once it's over and on a day without it. */
function describeMorningLight(
  { sunrise, morningGoldEnds }: DayLight,
  nowMs: number,
): string | undefined {
  if (sunrise === null || morningGoldEnds === null) return undefined;
  const riseMs = Date.parse(sunrise);
  const endMs = Date.parse(morningGoldEnds);
  if (endMs <= nowMs) return undefined;
  const end = describeShortTime(endMs);
  return riseMs <= nowMs
    ? `Golden hour until ${end}`
    : `Sunrise ${describeShortTime(riseMs)}${DOT}golden until ${end}`;
}

/** A day's light until sunset, as describeMorningLight says its morning's. */
function describeEveningLight(
  { eveningGoldStarts, sunset }: DayLight,
  nowMs: number,
): string | undefined {
  if (eveningGoldStarts === null || sunset === null) return undefined;
  const startMs = Date.parse(eveningGoldStarts);
  const setMs = Date.parse(sunset);
  if (setMs <= nowMs) return undefined;
  const start = startMs <= nowMs ? 'now' : describeShortTime(startMs);
  return `Golden hour ${start}${DOT}sunset ${describeShortTime(setMs)}`;
}
