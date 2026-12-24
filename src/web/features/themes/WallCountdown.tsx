import { Countdown } from './Countdown.tsx';

/** What the wall's Countdown card shows, with a long name or quote cut to fit. */
export function WallCountdownTile() {
  return <Countdown place="card" />;
}

/** What the open Countdown card shows: the same, larger and whole. */
export function WallCountdown() {
  return <Countdown place="openCard" />;
}
