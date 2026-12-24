import { describe, expect, it } from 'vitest';
import { healthResponseSchema } from './health.ts';

const HEALTHY = { status: 'ok', database: 'ok', version: 'dev' };
const PHOTO_SCAN = { finishedAt: '2026-12-24T15:02:07.250Z', failedFiles: 0 };

describe('healthResponseSchema', () => {
  it('reads an answer with the last photo scan, and one without', () => {
    const withScan = { ...HEALTHY, photoScan: PHOTO_SCAN };

    expect(healthResponseSchema.parse(withScan)).toEqual(withScan);
    expect(healthResponseSchema.parse(HEALTHY)).toEqual(HEALTHY);
  });

  it.each([
    { what: 'a time in words', change: { finishedAt: 'Wed 7:45 PM' } },
    { what: 'a count below 0', change: { failedFiles: -1 } },
    { what: "a count that isn't whole", change: { failedFiles: 1.5 } },
  ])('refuses a photo scan with $what', ({ change }) => {
    const answer = { ...HEALTHY, photoScan: { ...PHOTO_SCAN, ...change } };

    expect(healthResponseSchema.safeParse(answer).success).toBe(false);
  });
});
