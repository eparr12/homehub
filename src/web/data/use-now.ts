import { useEffect, useState } from 'react';
import { useAppData } from './app-data.ts';

/**
 * The time on the data layer's clock, in milliseconds since the epoch, as the
 * component mounts and again every refreshMs until it unmounts, so that an
 * age on the screen moves on (TS-8).
 */
export function useNow(refreshMs: number): number {
  const { now } = useAppData();
  const [time, setTime] = useState(() => now());
  useEffect(() => {
    const timer = setInterval(() => {
      setTime(now());
    }, refreshMs);
    return () => {
      clearInterval(timer);
    };
  }, [now, refreshMs]);
  return time;
}
