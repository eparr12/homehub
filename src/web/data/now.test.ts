import { afterEach, describe, expect, it, vi } from 'vitest';
import { now } from './now.ts';

afterEach(() => {
  vi.useRealTimers();
});

describe('now', () => {
  it('reads the clock in milliseconds', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-28T16:10:02.537Z'));

    const time = now();

    expect(time).toBe(1_795_882_202_537);
  });
});
