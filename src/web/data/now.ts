/**
 * Reads the clock, in milliseconds since the epoch: the one place in src/web
 * that does (TS-8). main.tsx hands it to whatever needs the time, which takes
 * it as a parameter and never imports it, so a test can hand it a clock of
 * its own (TS-11).
 */
export function now(): number {
  return Date.now();
}

/** A clock: now(), or a test's. */
export type Now = typeof now;
