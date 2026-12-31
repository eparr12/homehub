import { useAppData } from './app-data.ts';
import type { TellOfTrip } from './shopping-session.ts';

/** Tells the server of the trip that this device has just started, so that the wall says so. */
export function useTellOfTrip(): TellOfTrip {
  return useAppData().tellOfTrip;
}
