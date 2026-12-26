import { PANEL } from '../../components/panel.ts';
import type { ForecastHour } from '../../data/weather-answer.ts';
import { PICTURE_EDGE } from './picture-edge.ts';
import {
  describeChance,
  describeHour,
  listNextHours,
  pickEmoji,
  readWords,
} from './weather-view.ts';

interface HoursProps {
  readonly hours: readonly ForecastHour[];
  readonly nowMs: number;
}

/**
 * The next 24 hours on the open Weather card, a column for each: its time, its
 * picture, its temperature and its chance of rain or snow. A column has no room
 * for the Weather Service's words, which are its picture's name for screen
 * readers.
 */
export function Hours({ hours, nowMs }: HoursProps) {
  return (
    <section aria-label="Next 24 hours" className={`${PANEL} p-6`}>
      <ol className="grid grid-cols-24">
        {listNextHours(hours, nowMs).map((hour) => (
          <li
            key={hour.startsAt}
            className="flex flex-col items-center gap-1 whitespace-nowrap"
          >
            <p className="text-xl">{describeHour(hour, nowMs)}</p>
            {/* As high without a picture as with one, so that the temperatures
                stay in line. */}
            <p
              role="img"
              aria-label={readWords(hour)}
              className={`h-10 text-4xl ${PICTURE_EDGE}`}
            >
              {pickEmoji(hour)}
            </p>
            <p className="text-2xl font-semibold">{hour.temperature}°</p>
            <p className="text-xl">
              {describeChance(hour.precipitationChance)}
            </p>
          </li>
        ))}
      </ol>
    </section>
  );
}
