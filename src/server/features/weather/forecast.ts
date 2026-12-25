import { z } from 'zod';
import { toWireInstant } from '../../wire-instant.ts';
import { type Condition, readCondition } from './conditions.ts';

const MAX_HOURS = 36;
// Seven days and their nights.
const MAX_HALF_DAYS = 14;

// The most severe first. What's Minor or Unknown isn't worth a warning.
const WARNING_SEVERITIES: readonly string[] = ['Extreme', 'Severe', 'Moderate'];
// Nor is a Special Weather Statement or its like, whatever its severity.
const STATEMENT = 'Statement';
// An alert's code, such as /O.UPG.KLWX.WW.Y.0031.261224T1200Z-261226T0000Z/,
// says second what the office does with the event. Two end it early: UPG, as a
// more severe one takes its place, and CAN, as it's cancelled.
const CALLED_OFF = /^\/.\.(UPG|CAN)\./;

/** An hour of the forecast. */
export interface ForecastHour {
  readonly startsAt: string;
  /** In whole degrees Fahrenheit. */
  readonly temperature: number;
  /** In percent. */
  readonly precipitationChance: number;
  readonly condition: Condition;
  /** The Weather Service's own words, such as Chance Light Snow. */
  readonly text: string;
  readonly isDay: boolean;
}

/** A day or a night of the week, whose temperature is its high or its low. */
export interface ForecastPeriod extends ForecastHour {
  /** Such as Tonight, Saturday or Christmas Day. */
  readonly name: string;
  readonly endsAt: string;
}

/** A warning, a watch or an advisory that's in force. */
export interface Warning {
  /** Its name, such as Winter Storm Warning. */
  readonly event: string;
  /** Null while no end is known, as for a flood until further notice. */
  readonly endsAt: string | null;
  /** What to do, or null when the Weather Service doesn't say. */
  readonly instruction: string | null;
}

/** What a list of alerts says. */
export interface WarningList {
  /**
   * The most severe first, and of two alike the one that ends first, with one
   * without an end last.
   */
  readonly active: readonly Warning[];
  /** Why an alert in the list can't be read, or undefined when each can. */
  readonly unreadable: Error | undefined;
}

// The API writes local times with their offset. Only trying a text tells
// whether Temporal takes it.
const instantSchema = z.string().transform((text, ctx) => {
  try {
    return Temporal.Instant.from(text);
  } catch {
    ctx.addIssue('Not an instant');
    return z.NEVER;
  }
});

// A bare number is Fahrenheit, because we never ask for other units. By the
// API's docs a later version sends a value with its unit instead, in Celsius.
const temperatureSchema = z
  .union([
    z.number(),
    z
      .object({ unitCode: z.literal('wmoUnit:degF'), value: z.number() })
      .transform(({ value }) => value),
    z
      .object({ unitCode: z.literal('wmoUnit:degC'), value: z.number() })
      .transform(({ value }) => value * 1.8 + 32),
  ])
  .transform((fahrenheit) => Math.round(fahrenheit));

const hourSchema = z.object({
  startTime: instantSchema,
  isDaytime: z.boolean(),
  temperature: temperatureSchema,
  probabilityOfPrecipitation: z.object({ value: z.number().nullable() }),
  shortForecast: z.string(),
});

const periodSchema = hourSchema.extend({
  name: z.string(),
  endTime: instantSchema,
});

// The hourly forecast has null for what the Weather Service has no data on
// (its notice SCN 25-44, item 6).
const missingHourSchema = z.union([
  z.object({ temperature: z.null() }),
  z.object({ temperature: z.object({ value: z.null() }) }),
  z.object({ shortForecast: z.null() }),
]);

// Without a period, it isn't a forecast.
const periodsSchema = z.array(z.unknown()).min(1);

const forecastSchema = z.object({
  properties: z.object({ periods: periodsSchema }),
});

const alertsSchema = z.object({ features: z.array(z.unknown()) });

const alertSchema = z.object({
  properties: z.object({
    event: z.string(),
    severity: z.string(),
    // The API's schema says of no field that it's always there, and a warning
    // counts without these.
    ends: instantSchema.nullish(),
    instruction: z.string().nullish(),
    parameters: z.object({ VTEC: z.array(z.string()).nullish() }).nullish(),
  }),
});

type Alert = z.infer<typeof alertSchema>['properties'];

/**
 * Reads the hours to come, without those that the Weather Service has no data
 * on. Throws on a body that isn't an hourly forecast, or that has no hour left.
 */
export function readHours(body: unknown): readonly ForecastHour[] {
  const hours = listPeriods(body, MAX_HOURS).filter(
    (hour) => !missingHourSchema.safeParse(hour).success,
  );
  return periodsSchema
    .parse(hours)
    .map((hour) => toHour(hourSchema.parse(hour)));
}

/** Reads the week's days and nights. Throws on a body that isn't a week. */
export function readPeriods(body: unknown): readonly ForecastPeriod[] {
  return listPeriods(body, MAX_HALF_DAYS).map((sent) => {
    const period = periodSchema.parse(sent);
    return {
      name: period.name,
      ...toHour(period),
      endsAt: toWireInstant(period.endTime),
    };
  });
}

/**
 * Reads the warnings in force. An alert that can't be read is left out, so that
 * it doesn't hide the others, and the list says why. Throws on a body that
 * isn't a list of alerts, and when none of its alerts can be read, because
 * neither says that there are no warnings.
 */
export function readWarnings(
  body: unknown,
  now: Temporal.Instant,
): WarningList {
  const results = alertsSchema
    .parse(body)
    .features.map((feature) => alertSchema.safeParse(feature));
  const alerts = results.flatMap(({ data }) => (data ? [data.properties] : []));
  const unreadable = results.find(({ success }) => !success)?.error;
  if (unreadable && alerts.length === 0) throw unreadable;
  return {
    active: alerts
      .filter((alert) => isWarning(alert) && isInForce(alert, now))
      .toSorted(compareAlerts)
      .map(({ event, ends, instruction }) => ({
        event,
        endsAt: ends ? toWireInstant(ends) : null,
        instruction: instruction ?? null,
      })),
    unreadable,
  };
}

/** The first periods of a forecast, not yet read. */
function listPeriods(body: unknown, max: number): readonly unknown[] {
  return forecastSchema.parse(body).properties.periods.slice(0, max);
}

function toHour(period: z.infer<typeof hourSchema>): ForecastHour {
  return {
    startsAt: toWireInstant(period.startTime),
    temperature: period.temperature,
    precipitationChance: period.probabilityOfPrecipitation.value ?? 0,
    condition: readCondition(period.shortForecast),
    text: period.shortForecast,
    isDay: period.isDaytime,
  };
}

function isWarning({ event, severity }: Alert): boolean {
  return WARNING_SEVERITIES.includes(severity) && !event.endsWith(STATEMENT);
}

/**
 * Whether an alert's event goes on. When its message expires says nothing about
 * that: a long event outlives its messages, and it's still valid while its
 * office is late with the next one (the Weather Service's directive NWSI
 * 10-1703, section 1.7).
 */
function isInForce(
  { ends, parameters }: Alert,
  now: Temporal.Instant,
): boolean {
  if (ends && Temporal.Instant.compare(ends, now) <= 0) return false;
  // An alert without a code counts, and so does one with several of which one
  // goes on, because that can be the event in the other's place.
  const codes = parameters?.VTEC ?? [];
  return codes.length === 0 || codes.some((code) => !CALLED_OFF.test(code));
}

function compareAlerts(a: Alert, b: Alert): number {
  const bySeverity =
    WARNING_SEVERITIES.indexOf(a.severity) -
    WARNING_SEVERITIES.indexOf(b.severity);
  return bySeverity || compareEnds(a.ends, b.ends);
}

/** The earlier end first, and none last. */
function compareEnds(a: Alert['ends'], b: Alert['ends']): number {
  if (!a) return b ? 1 : 0;
  return b ? Temporal.Instant.compare(a, b) : -1;
}
