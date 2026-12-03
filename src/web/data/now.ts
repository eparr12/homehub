/**
 * Reads the clock, in milliseconds since the epoch: web code's one read of it
 * (TS-8). Code that needs the time takes a Now as a parameter and never
 * imports this, so a test can pass a clock of its own, and only main.tsx may
 * pass this one (TS-11).
 */
export function now(): number {
  return Date.now();
}

/** A clock: now(), or a test's. */
export type Now = typeof now;
