import { useLiveQuery } from 'dexie-react-hooks';
import { useAppData } from './app-data.ts';
import type { LocalStaple } from './local-staple.ts';
import { currentStaples } from './replay.ts';

/**
 * Every staple as this device has it, the hidden ones too, with its unsent
 * pins, hidings and rankings applied, or undefined until it's first read.
 * They come in no order to show: rankStaples, in
 * src/shared/grocery/staples.ts, gives the order and leaves out the ones not
 * to offer.
 */
export function useStaples(): LocalStaple[] | undefined {
  const { db } = useAppData();
  return useLiveQuery(() => currentStaples(db), [db]);
}
