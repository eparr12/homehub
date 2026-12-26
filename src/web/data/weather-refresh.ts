import { useEffect } from 'react';
import { type ApiClient, useApiClient } from './api-client.ts';
import { useAppData } from './app-data.ts';
import { type GroceryDb, readMeta } from './grocery-db.ts';
import { settle, SYNC_REQUEST_TIMEOUT_MS } from './sync-api.ts';
import { type WeatherAnswer, weatherAnswerSchema } from './weather-answer.ts';

/** How long after each answer the wall asks again. The server looks for warnings every two minutes. */
const WEATHER_REFRESH_MS = 60_000;

const REFRESH_FAILED = 'weather refresh failed';

/**
 * Asks for the weather as the component mounts and WEATHER_REFRESH_MS after
 * each answer until it unmounts, and keeps what comes for useWeatherAnswer.
 *
 * Only WallPage uses it, so that no phone asks. That's why it has a timer of
 * its own: createRefresher's runs on every device and never stops.
 */
export function useWeatherRefresh(): void {
  const client = useApiClient();
  const { db } = useAppData();

  useEffect(() => {
    let hasUnmounted = false;
    let nextRequest: ReturnType<typeof setTimeout> | undefined;

    async function refreshAndReschedule(): Promise<void> {
      await refresh(client, db);
      if (hasUnmounted) return;
      nextRequest = setTimeout(() => {
        void refreshAndReschedule();
      }, WEATHER_REFRESH_MS);
    }

    // Voided because neither an effect nor a timer can await;
    // refreshAndReschedule never rejects.
    void refreshAndReschedule();
    return () => {
      hasUnmounted = true;
      clearTimeout(nextRequest);
    };
  }, [client, db]);
}

/**
 * Asks once, and keeps an answer that this version can read. After anything
 * else the last one stays, and the card says how old it is.
 */
async function refresh(client: ApiClient, db: GroceryDb): Promise<void> {
  try {
    const answer = await settle(
      (init) => client.api.weather.$get(undefined, { init }),
      weatherAnswerSchema,
      SYNC_REQUEST_TIMEOUT_MS,
    );
    if (answer.kind !== 'ok') return;
    const last = await readMeta(db, 'weatherAnswer');
    const value = fillFromLast(answer.body, last);
    await db.meta.put({ key: 'weatherAnswer', value });
  } catch (error) {
    // The database's alone: a request that fails is an answer too.
    console.error(REFRESH_FAILED, error);
  }
}

/**
 * The answer, with the last forecast and the last warnings in the place of
 * those that a server which has just started has yet to get, but not the last
 * radar, whose pictures went with the server that had them. One without a
 * location never gets any, so nothing old stays with it.
 */
function fillFromLast(
  answer: WeatherAnswer,
  last: WeatherAnswer | undefined,
): WeatherAnswer {
  if (!answer.isSetUp) return answer;
  return {
    ...answer,
    forecast: answer.forecast ?? last?.forecast ?? null,
    warnings: answer.warnings ?? last?.warnings ?? null,
  };
}
