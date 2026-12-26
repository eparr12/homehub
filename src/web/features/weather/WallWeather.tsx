import { BADGE } from '../../components/badge.ts';
import { useClockStep } from '../../data/use-clock-step.ts';
import { useWeatherAnswer } from '../../data/use-weather-answer.ts';
import type {
  Forecast,
  Warning,
  WeatherAnswer,
} from '../../data/weather-answer.ts';
import { Hours } from './Hours.tsx';
import { PICTURE_EDGE } from './picture-edge.ts';
import { Radar } from './Radar.tsx';
import {
  describeAge,
  describeDay,
  describeHighAndLow,
  describeLight,
  describePrecipitation,
  describeTime,
  describeWarning,
  findThisHour,
  listWarnings,
  pickEmoji,
  readFreshForecast,
  readFreshRadar,
} from './weather-view.ts';
import { Week } from './Week.tsx';

/** How often the card moves on, open or not: its time counts in minutes. */
const STEP_MS = 60_000;

const LOADING = 'Loading the weather…';
const NOT_HERE_YET = 'The weather appears once the server has it.';
const NOT_SET_UP = 'Set HOME_LOCATION on the server to see the weather here.';
const NO_FORECAST = 'No forecast right now.';

/** How many warnings the open card has room for. The card on the grid says how many there are. */
const MAX_OPEN_WARNINGS = 2;

/**
 * What the wall's Weather card shows: the time and the day, whatever happens,
 * because they come from the wall's own clock, with this hour's weather beside
 * them, and at the bottom the most serious warning and the lines. A line that
 * has nothing to say isn't there.
 */
export function WallWeatherTile() {
  const answer = useWeatherAnswer();
  const nowMs = useClockStep(STEP_MS);
  const forecast = answer ? readFreshForecast(answer, nowMs) : null;
  return (
    <div className="flex flex-1 flex-col justify-between">
      <div className="flex justify-between">
        <div>
          <p className="text-6xl font-semibold text-accent">
            {describeTime(nowMs)}
          </p>
          <p className="text-2xl">{describeDay(nowMs)}</p>
        </div>
        {forecast !== null && <WeatherNow forecast={forecast} nowMs={nowMs} />}
      </div>
      <div className="flex flex-col gap-2">
        {/* In the page from the start, because a screen reader reads out what
            fills a live region that's already there. */}
        <div role="status">
          {answer && (
            <WarningPill warnings={listWarnings(answer, nowMs)} nowMs={nowMs} />
          )}
        </div>
        <WeatherLines answer={answer} forecast={forecast} nowMs={nowMs} />
      </div>
    </div>
  );
}

/**
 * What the open Weather card shows: the most serious warnings, each with what
 * to do about it, the next hours, and under them the next days, how old it all
 * is, and beside them the radar. It only shows, so there's nothing to tap.
 */
export function WallWeather() {
  const answer = useWeatherAnswer();
  const nowMs = useClockStep(STEP_MS);
  if (!answer?.isSetUp) {
    return <p className="text-3xl">{explainNoWeather(answer)}</p>;
  }
  const forecast = readFreshForecast(answer, nowMs);
  // From another service than the forecast, so it can be there without one.
  const radar = readFreshRadar(answer, nowMs);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-6">
      <OpenWarnings warnings={listWarnings(answer, nowMs)} nowMs={nowMs} />
      {forecast && <Hours hours={forecast.hours} nowMs={nowMs} />}
      <div className="flex min-h-0 flex-1 gap-6">
        <div className="flex flex-1 flex-col gap-2">
          <OpenDays answer={answer} forecast={forecast} nowMs={nowMs} />
        </div>
        {radar && <Radar radar={radar} />}
      </div>
    </div>
  );
}

interface WeatherNowProps {
  readonly forecast: Forecast;
  readonly nowMs: number;
}

/** This hour's picture and temperature, above the next high and low. */
function WeatherNow({ forecast, nowMs }: WeatherNowProps) {
  const hour = findThisHour(forecast.hours, nowMs);
  return (
    <div className="flex flex-col items-end">
      {hour !== undefined && (
        <p className="flex items-center gap-4">
          <span className={`text-5xl ${PICTURE_EDGE}`}>{pickEmoji(hour)}</span>
          <span className="text-6xl font-semibold">{hour.temperature}°</span>
        </p>
      )}
      <p className="text-xl text-text-muted">
        {describeHighAndLow(forecast.periods, nowMs)}
      </p>
    </div>
  );
}

interface WarningsProps {
  /** The most serious first. */
  readonly warnings: readonly Warning[];
  readonly nowMs: number;
}

/** The most serious warning, and how many more there are, or nothing without one. */
function WarningPill({ warnings, nowMs }: WarningsProps) {
  const [first, ...others] = warnings;
  if (first === undefined) return null;
  return (
    <p className="flex items-center gap-3 text-xl font-semibold">
      <span className={`${BADGE} truncate`}>
        {describeWarning(first, nowMs)}
      </span>
      {others.length > 0 && <span>+{others.length}</span>}
    </p>
  );
}

/** The most serious warnings, one above the other, each with what to do beside it, or nothing without any. */
function OpenWarnings({ warnings, nowMs }: WarningsProps) {
  if (warnings.length === 0) return null;
  return (
    <ul
      aria-label="Warnings"
      className="grid grid-cols-[fit-content(60%)_minmax(0,1fr)] gap-x-8 gap-y-4"
    >
      {warnings.slice(0, MAX_OPEN_WARNINGS).map((warning, place) => (
        <li
          // Not its words: two can be alike in all of them, as the floods of
          // two rivers are.
          key={place}
          className="col-span-full grid grid-cols-subgrid items-center"
        >
          <p
            className={`${BADGE} max-w-full justify-self-start truncate text-3xl`}
          >
            {describeWarning(warning, nowMs)}
          </p>
          <p className="line-clamp-2 text-2xl">{warning.instruction}</p>
        </li>
      ))}
    </ul>
  );
}

interface OpenDaysProps {
  readonly answer: WeatherAnswer;
  /** The answer's forecast, or null when there's none to show. */
  readonly forecast: Forecast | null;
  readonly nowMs: number;
}

/**
 * The next days, or that there's no forecast, and under them how old the
 * weather is, once it's old. A forecast too old to show leaves only since when
 * there's none.
 */
function OpenDays({ answer, forecast, nowMs }: OpenDaysProps) {
  const age = describeAge(answer, nowMs);
  if (answer.forecast !== null && forecast === null) {
    return <p className="text-3xl">{age}</p>;
  }
  return (
    <>
      {forecast ? (
        <Week periods={forecast.periods} nowMs={nowMs} />
      ) : (
        <p className="text-3xl">{NO_FORECAST}</p>
      )}
      {age !== undefined && <p className="text-xl text-text-muted">{age}</p>}
    </>
  );
}

interface WeatherLinesProps {
  /** The kept answer: null for none, and undefined until it's read. */
  readonly answer: WeatherAnswer | null | undefined;
  /** The answer's forecast, or null when there's none to show. */
  readonly forecast: Forecast | null;
  readonly nowMs: number;
}

/**
 * What falls, the next golden light and how old the weather is, each on one
 * line, or in their place why there are none.
 */
function WeatherLines({ answer, forecast, nowMs }: WeatherLinesProps) {
  if (!answer?.isSetUp) return <Message text={explainNoWeather(answer)} />;
  if (answer.forecast === null && answer.warnings === null) {
    return <Message text={NOT_HERE_YET} />;
  }
  const light = describeLight(answer.sun, nowMs);
  const age = describeAge(answer, nowMs);
  return (
    <>
      {answer.forecast === null && <Message text={NOT_HERE_YET} />}
      {forecast !== null && (
        <p className="truncate text-2xl">
          {describePrecipitation(forecast.hours, nowMs)}
        </p>
      )}
      {light !== undefined && <p className="truncate text-2xl">{light}</p>}
      {age !== undefined && (
        <p className="truncate text-xl text-text-muted">{age}</p>
      )}
    </>
  );
}

/** A sentence in the lines' place, which can be longer than one of them. */
function Message({ text }: { readonly text: string }) {
  return <p className="text-2xl">{text}</p>;
}

/** Why there's no weather at all: it loads, none has come yet, or the server doesn't know where home is. */
function explainNoWeather(answer: WeatherAnswer | null | undefined): string {
  if (answer === undefined) return LOADING;
  return answer === null ? NOT_HERE_YET : NOT_SET_UP;
}
