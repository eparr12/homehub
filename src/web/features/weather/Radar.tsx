import { useReducedMotion } from 'motion/react';
import { useEffect, useState } from 'react';
import { BADGE } from '../../components/badge.ts';
import { PANEL } from '../../components/panel.ts';
import type { RadarLoop } from '../../data/weather-answer.ts';
import { useIsDarkTheme } from './use-is-dark-theme.ts';
import { describeTime } from './weather-view.ts';

type Frame = RadarLoop['frames'][number];

/** How long the loop shows a picture, and the newest, which is the sky as it is. */
const PICTURE_MS = 400;
const NEWEST_MS = 2_000;

// Says what the pictures over the map show too, because the loop is too quick
// to name each.
const MAP_ALT = 'Rain and snow within 75 miles of home, on a map';

// The pictures are as wide as the panel is inside its border, so a panel that's
// lower than wide cuts them at the top and the bottom, and scales nothing. Only
// without a forecast is it higher, and then they're scaled up to fill it.
const PICTURE = 'absolute inset-0 size-full object-cover';

// Gray, so that the radar's colors stand out, and light on dark where the
// theme is.
const LIGHT_MAP = 'grayscale';
const DARK_MAP = 'brightness-90 grayscale invert';

interface RadarProps {
  readonly radar: RadarLoop;
}

/**
 * The last hour of radar on the open Weather card, a loop over a map with the
 * home in its middle. The map and every picture are there from the start, one
 * over the other, so that none is seen loading. Without the map, or any
 * picture, there's nothing.
 */
export function Radar({ radar }: RadarProps) {
  const [missing, setMissing] = useState<readonly string[]>([]);
  const isDark = useIsDarkTheme();
  // Without the map, a picture doesn't say where its rain is.
  const frames = missing.includes(radar.mapPath)
    ? []
    : radar.frames.filter(({ path }) => !missing.includes(path));
  const shown = useLoop(frames);
  if (shown === undefined) return null;

  const leaveOut = (path: string) => {
    setMissing((others) => [...others, path]);
  };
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
      {frames.map(({ path }) => (
        <img
          key={path}
          src={path}
          alt=""
          onError={() => {
            leaveOut(path);
          }}
          // Only the opacity changes from one picture to the next (WEB-8).
          className={`${PICTURE} ${path === shown.path ? 'opacity-85' : 'opacity-0'}`}
        />
      ))}
      {/* The home, in two colors, so that it shows on any rain. */}
      <span className="absolute top-1/2 left-1/2 size-5 -translate-1/2 rounded-full border-4 border-text bg-surface" />
      <p className={`${BADGE} absolute bottom-4 left-4 text-2xl`}>
        {describeTime(Date.parse(shown.at))}
      </p>
    </section>
  );
}

/**
 * The picture whose turn it is, from the oldest to the newest and round again,
 * or the newest alone for anyone who prefers reduced motion. Undefined without
 * any.
 */
function useLoop(frames: readonly Frame[]): Frame | undefined {
  const [path, setPath] = useState<string>();
  const isStill = useReducedMotion() === true;
  const newest = frames.at(-1);
  // By its path, because a new answer moves each picture's place. The oldest
  // for one that has left, as at the start.
  const place = Math.max(
    frames.findIndex((frame) => frame.path === path),
    0,
  );
  const current = isStill ? newest : frames[place];
  const nextPath = (frames[place + 1] ?? frames[0])?.path;
  const duration = current === newest ? NEWEST_MS : PICTURE_MS;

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
