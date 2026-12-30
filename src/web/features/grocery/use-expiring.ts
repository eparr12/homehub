import { useEffect, useState } from 'react';

/**
 * A value that goes by itself after forMs, and a way to set another. It's
 * undefined until one is set and once it has gone. Each one is kept in an
 * object of its own, so that the same value set again stays for the whole time
 * too.
 */
export function useExpiring<Value>(
  forMs: number,
): readonly [Value | undefined, (value: Value) => void] {
  const [current, setCurrent] = useState<{ readonly value: Value }>();
  useEffect(() => {
    if (current === undefined) return;
    const end = setTimeout(() => {
      setCurrent(undefined);
    }, forMs);
    return () => {
      clearTimeout(end);
    };
  }, [current, forMs]);
  const set = (value: Value) => {
    setCurrent({ value });
  };
  return [current?.value, set];
}
