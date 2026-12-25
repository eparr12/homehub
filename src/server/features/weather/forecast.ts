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
  readonly endsAt: string;
  /** What to do, or null when the Weather Service doesn't say. */
  readonly instruction: string | null;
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

const forecastSchema = z.object({
  properties: z.object({ periods: z.array(z.unknown()).min(1) }),
});

const alertsSchema = z.object({ features: z.array(z.unknown()) });

const alertSchema = z.object({
  properties: z
    .object({
      event: z.string(),
      severity: z.string(),
      // When the message is out of date, which can be long before the event
      // ends.
      expires: instantSchema,
      // The API's schema says of no field that it's always there, and a
      // warning counts without these two.
      ends: instantSchema.nullish(),
      instruction: z.string().nullish(),
    })
    .transform((alert) => ({ ...alert, endsAt: alert.ends ?? alert.expires })),
});

type Alert = z.infer<typeof alertSchema>['properties'];

/** Reads the hours to come. Throws on a body that isn't an hourly forecast. */
export function readHours(body: unknown): readonly ForecastHour[] {
  return listPeriods(body, MAX_HOURS).map((period) =>
    toHour(hourSchema.parse(period)),
  );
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
 * Reads the warnings in force, the most severe first, and of two alike the one
 * that ends first. An alert that can't be read is left out, so that it doesn't
 * hide the others, but a body that isn't a list of alerts throws, because it
 * doesn't say that there are none.
 */
export function readWarnings(
  body: unknown,
  now: Temporal.Instant,
): readonly Warning[] {
  return alertsSchema
    .parse(body)
    .features.flatMap(readAlert)
    .filter((alert) => isWarning(alert) && isInForce(alert, now))
    .toSorted(compareAlerts)
    .map(({ event, endsAt, instruction }) => ({
      event,
      endsAt: toWireInstant(endsAt),
      instruction: instruction ?? null,
    }));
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

/** The alert in a list of its own, or none when it can't be read. */
function readAlert(feature: unknown): readonly Alert[] {
  const alert = alertSchema.safeParse(feature);
  return alert.success ? [alert.data.properties] : [];
}

function isWarning({ event, severity }: Alert): boolean {
  return WARNING_SEVERITIES.includes(severity) && !event.endsWith(STATEMENT);
}

/**
 * Whether an alert still counts. A message that a newer one has replaced can
 * stay in the list, with its expiry past and the event's end still to come.
 */
function isInForce({ expires, endsAt }: Alert, now: Temporal.Instant): boolean {
  return [expires, endsAt].every(
    (time) => Temporal.Instant.compare(time, now) > 0,
  );
}

function compareAlerts(a: Alert, b: Alert): number {
  const bySeverity =
    WARNING_SEVERITIES.indexOf(a.severity) -
    WARNING_SEVERITIES.indexOf(b.severity);
  return bySeverity || Temporal.Instant.compare(a.endsAt, b.endsAt);
}
