import { useState } from 'react';
import type { GroceryActionResult } from '../../data/grocery-actions.ts';
import { describeRefusal } from './describe.ts';

const NOT_SAVED = "That change couldn't be saved on this device. Try again.";
const CHANGE_FAILED = 'grocery change failed';

/** A screen's way to run the actions, and why the last one didn't go through. */
export interface ActionRunner {
  /**
   * Undefined after an action that went through; why the list turned the
   * last one down; or that the device couldn't save it.
   */
  readonly problem: string | undefined;
  /** Runs one action and answers whether it went through. Never rejects. */
  readonly run: (
    action: () => Promise<GroceryActionResult>,
  ) => Promise<boolean>;
}

/**
 * Runs a screen's actions and keeps what to say about the last one to finish.
 * An action rejects only when the device's database fails, as a full disk
 * would, which this logs once, here, where it's handled (OBS-3).
 */
export function useActionRunner(): ActionRunner {
  const [problem, setProblem] = useState<string>();
  const run = async (
    action: () => Promise<GroceryActionResult>,
  ): Promise<boolean> => {
    try {
      const result = await action();
      setProblem(result.ok ? undefined : describeRefusal(result.reason));
      return result.ok;
    } catch (error) {
      console.error(CHANGE_FAILED, error);
      setProblem(NOT_SAVED);
      return false;
    }
  };
  return { problem, run };
}
