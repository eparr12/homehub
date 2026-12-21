import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GroceryActionResult } from '../../data/grocery-actions.ts';
import { useActionRunner } from './use-action-runner.ts';

const NOT_SAVED = "That change couldn't be saved on this device. Try again.";

afterEach(() => {
  vi.restoreAllMocks();
});

/** Runs the action through a new runner, and reads what it answered and kept. */
async function runOnce(action: () => Promise<GroceryActionResult>) {
  const { result } = renderHook(useActionRunner);
  const wentThrough = await act(() => result.current.run(action));
  return { wentThrough, problem: result.current.problem };
}

describe('useActionRunner', () => {
  it('answers true, and keeps no problem, after an action that went through', async () => {
    const answer = await runOnce(() => Promise.resolve({ ok: true }));

    expect(answer).toEqual({ wentThrough: true, problem: undefined });
  });

  it('answers false, and keeps why, after an action the list turned down', async () => {
    const answer = await runOnce(() =>
      Promise.resolve({ ok: false, reason: 'item-exists' }),
    );

    expect(answer).toEqual({
      wentThrough: false,
      problem: 'That item is already on the list.',
    });
  });

  it("answers false, keeps that the change couldn't be saved and logs it once, after an action that rejected", async () => {
    const logError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    const diskFull = new Error('The disk is full');

    const answer = await runOnce(() => Promise.reject(diskFull));

    expect({ ...answer, logged: logError.mock.calls }).toEqual({
      wentThrough: false,
      problem: NOT_SAVED,
      logged: [['grocery change failed', diskFull]],
    });
  });
});
