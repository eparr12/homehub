import { PANEL } from '../../components/panel.ts';
import type { ForecastPeriod } from '../../data/weather-answer.ts';
import { PICTURE_EDGE } from './picture-edge.ts';
import {
  daysFrom,
  describeChance,
  type ForecastDay,
  pickEmoji,
} from './weather-view.ts';

interface WeekProps {
  readonly periods: readonly ForecastPeriod[];
  readonly nowMs: number;
}

/**
 * The next 7 days on the open Weather card, in the height that the rest leaves:
 * a row for each, all of one height, whose columns line up.
 */
export function Week({ periods, nowMs }: WeekProps) {
  return (
    <section
      aria-label="Next 7 days"
      className={`${PANEL} flex min-h-0 flex-1 flex-col px-8 py-2`}
    >
      <ol className="grid flex-1 auto-rows-fr grid-cols-[auto_auto_minmax(0,1fr)_auto_auto_auto] gap-x-8 divide-y divide-border">
        {daysFrom(periods, nowMs).map((day) => (
          <DayRow key={day.startsAt} day={day} />
        ))}
      </ol>
    </section>
  );
}

/** A day's row. A high that isn't there leaves its place empty, so that the lows stay in line. */
function DayRow({ day }: { readonly day: ForecastDay }) {
  return (
    <li className="col-span-full grid grid-cols-subgrid items-center">
      <p className="text-3xl font-semibold">{day.name}</p>
      {/* The words beside it say what it shows. */}
      <p aria-hidden="true" className={`text-4xl ${PICTURE_EDGE}`}>
        {pickEmoji(day)}
      </p>
      <p className="line-clamp-2 text-2xl">{day.text}</p>
      <p className="text-right text-2xl">
        {describeChance(day.precipitationChance)}
      </p>
      <p className="text-right text-3xl font-semibold">
        {describeDegrees(day.high)}
      </p>
      <p className="text-right text-3xl text-text-muted">
        {describeDegrees(day.low)}
      </p>
    </li>
  );
}

function describeDegrees(temperature: number | undefined): string | undefined {
  return temperature === undefined ? undefined : `${String(temperature)}°`;
}
