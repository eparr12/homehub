import { useAppData } from './app-data.ts';

/**
 * Try again, for the button beside why the sync has stopped: it clears the
 * stop, starts the waits over and syncs at once (SYNC-9).
 */
export function useTryAgain(): () => void {
  return useAppData().sync.tryAgain;
}
