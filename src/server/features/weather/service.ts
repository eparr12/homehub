import type { Logger } from 'pino';
import type { HomeLocation } from '../../config.ts';
import { toWireInstant } from '../../wire-instant.ts';
import type { Warning } from './forecast.ts';
import type { Forecast, WeatherSource } from './nws.ts';
import { sunTimes } from './sun.ts';

/** How long the server rests between two refreshes. */
export const REFRESH_INTERVAL_MS = 120_000;

/** How old the forecast gets before a refresh asks for another. */
export const FORECAST_MAX_AGE_MS = 1_800_000;

/** A day's light, with null for what the day is without. */
export interface DayLight {
  /** As YYYY-MM-DD in the home's time zone (SRV-5). */
  readonly date: string;
  readonly sunrise: string | null;
  /** Until then the light is golden, and again from eveningGoldStarts on. */
  readonly morningGoldEnds: string | null;
  readonly eveningGoldStarts: string | null;
  readonly sunset: string | null;
}

/** The answer of GET /api/weather. */
export interface CurrentWeather {
  /** False without HOME_LOCATION, and then there's nothing else. */
  readonly isSetUp: boolean;
  /**
   * The last forecast that came, or null before the first. It can start with
   * hours that have passed.
   */
  readonly forecast: (Forecast & { readonly updatedAt: string }) | null;
  /** The warnings in force when they were last asked for, or null before. */
  readonly warnings: {
    readonly checkedAt: string;
    readonly active: readonly Warning[];
  } | null;
  /** Today's and tomorrow's. */
  readonly sun: readonly DayLight[];
}

/** What the weather service needs from its caller (TS-11). */
export interface WeatherServiceDependencies {
  /** Where home is and who knows its weather, or undefined for no weather. */
  readonly home:
    | { readonly location: HomeLocation; readonly source: WeatherSource }
    | undefined;
  readonly clock: () => Temporal.Instant;
  /** The home's time zone, whose dates today and tomorrow are. */
  readonly timeZone: string;
  readonly log: Logger;
}

/** The weather at home, which a job keeps up to date (SRV-7). */
export interface WeatherService {
  /**
   * Asks for the warnings, and for the forecast when the last has got old.
   * What fails is logged, and never rejects.
   */
  readonly refresh: (signal: AbortSignal) => Promise<void>;
  /** The weather as the last refresh left it, and the light by the clock. */
  readonly current: () => CurrentWeather;
}

type Part = 'warnings' | 'forecast';

/**
 * Creates the weather service. It keeps the weather in memory alone, because a
 * server that starts again asks again at once.
 */
export function createWeatherService({
  home,
  clock,
  timeZone,
  log,
}: WeatherServiceDependencies): WeatherService {
  let forecast: CurrentWeather['forecast'] = null;
  let warnings: CurrentWeather['warnings'] = null;
  const failing = new Set<Part>();

  /**
   * Updates a part of the weather, and logs only when it starts to fail and
   * when it works again, so that a night without the internet is a few lines
   * and not hundreds.
   */
  async function update(
    what: Part,
    signal: AbortSignal,
    ask: () => Promise<void>,
  ): Promise<void> {
    try {
      await ask();
    } catch (error) {
      if (signal.aborted || failing.has(what)) return;
      failing.add(what);
      log.warn({ err: error, what }, 'weather not updated');
      return;
    }
    if (signal.aborted || !failing.delete(what)) return;
    log.info({ what }, 'weather updates again');
  }

  return {
    refresh: async (signal) => {
      if (home === undefined) return;
      const { source } = home;
      const now = clock();
      const updates = [
        update('warnings', signal, async () => {
          const { active, unreadable } = await source.warnings(signal, now);
          warnings = { checkedAt: toWireInstant(now), active };
          // Thrown only now, because the others count all the same, and so that
          // it's logged as any failure is: once.
          if (unreadable === undefined) return;
          throw new Error("An alert can't be read", { cause: unreadable });
        }),
      ];
      if (forecast === null || isOld(forecast.updatedAt, now)) {
        updates.push(
          update('forecast', signal, async () => {
            const latest = await source.forecast(signal);
            forecast = { updatedAt: toWireInstant(now), ...latest };
          }),
        );
      }
      await Promise.all(updates);
    },
    current: () => ({
      isSetUp: home !== undefined,
      forecast,
      warnings,
      sun: home === undefined ? [] : listLight(home.location),
    }),
  };

  /** The light of today and tomorrow, by the home's date. */
  function listLight(location: HomeLocation): readonly DayLight[] {
    const today = clock().toZonedDateTimeISO(timeZone).toPlainDate();
    return [today, today.add({ days: 1 })].map((date) => {
      const times = sunTimes(date, location);
      return {
        date: date.toString(),
        sunrise: toWireTime(times.sunrise),
        morningGoldEnds: toWireTime(times.morningGoldEnds),
        eveningGoldStarts: toWireTime(times.eveningGoldStarts),
        sunset: toWireTime(times.sunset),
      };
    });
  }
}

function isOld(updatedAt: string, now: Temporal.Instant): boolean {
  const { epochMilliseconds } = Temporal.Instant.from(updatedAt);
  return now.epochMilliseconds - epochMilliseconds >= FORECAST_MAX_AGE_MS;
}

function toWireTime(time: Temporal.Instant | null): string | null {
  return time === null ? null : toWireInstant(time);
}
