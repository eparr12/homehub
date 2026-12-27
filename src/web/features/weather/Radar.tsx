import { useReducedMotion } from 'motion/react';
import { useEffect, useState } from 'react';
import { BADGE } from '../../components/badge.ts';
import { PANEL } from '../../components/panel.ts';
import type { RadarLoop, RadarPicture } from '../../data/weather-answer.ts';
import { useIsDarkTheme } from './use-is-dark-theme.ts';
import { describeRadarTime } from './weather-view.ts';

/** A picture of the loop, from the last hour or for the next. */
interface LoopPicture extends RadarPicture {
  readonly isAhead: boolean;
}

/**
 * How long the loop shows a picture, and how long it rests on the newest, which
 * is the sky as it is, and on the last.
 */
const PICTURE_MS = 400;
const REST_MS = 2_000;

// Says what the pictures over the map show too, because the loop is too quick
// to name each.
const MAP_ALT = 'Rain and snow within 75 miles of home, on a map';

// The pictures are as wide as the panel is inside its border, so a panel that's
// lower than wide cuts them at the top and the bottom, and scales nothing. Only
// without a forecast is it higher, and then they're scaled up to fill it.
const PICTURE = 'absolute inset-0 size-full object-cover';

// Rain that's still to come is fainter than what the radar saw, because nobody
// has seen it.
const SEEN = 'opacity-85';
const TO_COME = 'opacity-60';
const HIDDEN = 'opacity-0';

// Gray, so that the radar's colors stand out, and light on dark where the
// theme is.
const LIGHT_MAP = 'grayscale';
const DARK_MAP = 'brightness-90 grayscale invert';

interface RadarProps {
  readonly radar: RadarLoop;
}

/**
 * The last hour of radar on the open Weather card and the next one, a loop over
 * a map with the home in its middle. The map and every picture are there from
 * the start, one over the other, so that none is seen loading. Without the map,
 * or any picture of the last hour, there's nothing.
 */
export function Radar({ radar }: RadarProps) {
  const [missing, setMissing] = useState<readonly string[]>([]);
  const isDark = useIsDarkTheme();
  const pictures = listPictures(radar, missing);
  const shown = useLoop(pictures);
  if (shown === undefined) return null;

  const leaveOut = (path: string) => {
    setMissing((others) => [...others, path]);
  };
  const opacity = shown.isAhead ? TO_COME : SEEN;
  return (
    <section
      aria-label="Radar"
      className={`${PANEL} relative w-176 overflow-hidden`}
    >
      <img
        src={radar.mapPath}
        alt={MAP_ALT}
        onError={() => {
          leaveOut(radar.mapPath);
        }}
        className={`${PICTURE} ${isDark ? DARK_MAP : LIGHT_MAP}`}
      />
      {pictures.map(({ path }) => (
        <img
          key={path}
          src={path}
          alt=""
          onError={() => {
            leaveOut(path);
          }}
          // Only the opacity changes from one picture to the next (WEB-8).
          className={`${PICTURE} ${path === shown.path ? opacity : HIDDEN}`}
        />
      ))}
      {/* The home, in two colors, so that it shows on any rain. */}
      <span className="absolute top-1/2 left-1/2 size-5 -translate-1/2 rounded-full border-4 border-text bg-surface" />
      <p className={`${BADGE} absolute bottom-4 left-4 text-2xl`}>
        {describeRadarTime(shown)}
      </p>
    </section>
  );
}

/**
 * The pictures that the loop shows, the oldest first, without those that are
 * missing.
 */
function listPictures(
  { mapPath, frames, ahead = [] }: RadarLoop,
  missing: readonly string[],
): readonly LoopPicture[] {
  const isThere = ({ path }: RadarPicture) => !missing.includes(path);
  const seen = frames.filter(isThere);
  // Without the map, a picture doesn't say where its rain is, and a forecast
  // alone doesn't say what it goes on from.
  if (missing.includes(mapPath) || seen.length === 0) return [];
  return [
    ...seen.map((picture) => ({ ...picture, isAhead: false })),
    ...ahead.filter(isThere).map((picture) => ({ ...picture, isAhead: true })),
  ];
}

/**
 * The picture whose turn it is, from the oldest to the last and round again, or
 * the newest of the last hour alone for anyone who prefers reduced motion.
 * Undefined without any.
 */
function useLoop(pictures: readonly LoopPicture[]): LoopPicture | undefined {
  const [path, setPath] = useState<string>();
  const isStill = useReducedMotion() === true;
  const newest = pictures.findLast(({ isAhead }) => !isAhead);
  // By its path, because a new answer moves each picture's place. The oldest
  // for one that has left, as at the start.
  const place = Math.max(
    pictures.findIndex((picture) => picture.path === path),
    0,
  );
  const current = isStill ? newest : pictures[place];
  const nextPath = (pictures[place + 1] ?? pictures[0])?.path;
  const isAtRest = current === newest || current === pictures.at(-1);
  const duration = isAtRest ? REST_MS : PICTURE_MS;

  useEffect(() => {
    if (isStill || nextPath === undefined) return;
    const turn = setTimeout(() => {
      setPath(nextPath);
    }, duration);
    return () => {
      clearTimeout(turn);
    };
  }, [isStill, nextPath, duration]);

  return current;
}
