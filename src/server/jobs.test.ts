import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Job, startJobs } from './jobs.ts';
import { captureLogs } from './test-support.ts';

const A_SECOND_MS = 1_000;
const A_MINUTE_MS = 60_000;
const TEN_MINUTES_MS = 600_000;

beforeEach(() => {
  vi.useFakeTimers();
});

// The timers of a job that a test leaves running go with the fake clock.
afterEach(() => {
  vi.useRealTimers();
});

/** A job named scan, with a minute between its runs, that does this at each. */
function scanJob(run: Job['run'] = () => Promise.resolve()) {
  return { name: 'scan', intervalMs: A_MINUTE_MS, run: vi.fn(run) };
}

/** A run that goes on until the test ends it. */
function openRun() {
  const { promise, resolve } = Promise.withResolvers<undefined>();
  return {
    run: async () => {
      await promise;
    },
    end: () => {
      resolve(undefined);
    },
  };
}

/** Whether a promise has settled by now. */
function hasSettled(promise: Promise<void>): Promise<boolean> {
  return Promise.race([
    promise.then(() => true),
    vi.advanceTimersByTimeAsync(0).then(() => false),
  ]);
}

describe('startJobs', () => {
  it('runs a job at once, and again a minute after each run', async () => {
    const job = scanJob();

    startJobs([job], captureLogs().log);
    const runs = [job.run.mock.calls.length];
    for (const ms of [A_MINUTE_MS - 1, 1, A_MINUTE_MS - 1, 1]) {
      await vi.advanceTimersByTimeAsync(ms);
      runs.push(job.run.mock.calls.length);
    }

    expect(runs).toEqual([1, 1, 2, 2, 3]);
  });

  it('starts nothing beside a run of ten minutes, and the next one a whole minute after it', async () => {
    const start = Date.now();
    const startedAfter: number[] = [];
    const job = scanJob(async () => {
      startedAfter.push(Date.now() - start);
      await new Promise((resolve) => setTimeout(resolve, TEN_MINUTES_MS));
    });

    startJobs([job], captureLogs().log);
    await vi.advanceTimersByTimeAsync(2 * TEN_MINUTES_MS + 2 * A_MINUTE_MS);

    expect(startedAfter).toEqual([0, 660_000, 1_320_000]);
  });

  it.each([
    { how: 'rejects', fail: () => Promise.reject(new Error('no folder')) },
    {
      how: 'throws',
      fail: () => {
        throw new Error('no folder');
      },
    },
  ])(
    'logs a run that $how once, as an error, and runs the job again a minute later all the same',
    async ({ fail }) => {
      const { log, lines } = captureLogs('debug');
      const job = scanJob();
      job.run.mockImplementationOnce(fail);

      startJobs([job], log);
      await vi.advanceTimersByTimeAsync(A_MINUTE_MS);

      expect(job.run).toHaveBeenCalledTimes(2);
      expect(lines).toMatchObject([
        { msg: 'job started' },
        {
          level: 'error',
          msg: 'job failed',
          job: 'scan',
          err: { message: 'no folder' },
        },
        { msg: 'job started' },
        { msg: 'job finished' },
      ]);
    },
  );

  it('runs three jobs each at its own interval, though one of them never ends', async () => {
    const endless = scanJob(openRun().run);
    const everySecond = { ...scanJob(), intervalMs: A_SECOND_MS };
    const everyMinute = scanJob();

    startJobs([endless, everySecond, everyMinute], captureLogs().log);
    await vi.advanceTimersByTimeAsync(2 * A_MINUTE_MS);

    const runs = [endless, everySecond, everyMinute].map(
      (job) => job.run.mock.calls.length,
    );
    expect(runs).toEqual([1, 121, 3]);
  });

  it('logs the start and the finish of a run at debug, and nothing at info', async () => {
    const atDebug = captureLogs('debug');
    const atInfo = captureLogs('info');

    startJobs([scanJob()], atDebug.log);
    startJobs([scanJob()], atInfo.log);
    await vi.advanceTimersByTimeAsync(0);

    expect(atDebug.lines).toEqual([
      { level: 'debug', job: 'scan', msg: 'job started' },
      { level: 'debug', job: 'scan', msg: 'job finished' },
    ]);
    expect(atInfo.lines).toEqual([]);
  });
});

describe('stop', () => {
  it('starts no more runs', async () => {
    const job = scanJob();
    const jobs = startJobs([job], captureLogs().log);
    await vi.advanceTimersByTimeAsync(A_MINUTE_MS);

    await jobs.stop();
    await vi.advanceTimersByTimeAsync(TEN_MINUTES_MS);

    expect(job.run).toHaveBeenCalledTimes(2);
  });

  // The second run, because a server is hardly ever stopped in its first.
  it('aborts the run under way, waits until it has ended, and starts none after it', async () => {
    const { run, end } = openRun();
    const job = scanJob(run);
    job.run.mockResolvedValueOnce();
    const jobs = startJobs([job], captureLogs().log);
    await vi.advanceTimersByTimeAsync(A_MINUTE_MS);
    const signal = job.run.mock.calls[1]?.[0];
    const isAbortedBefore = signal?.aborted;

    const stopping = jobs.stop();
    const isAborted = signal?.aborted;
    const hasStopped = await hasSettled(stopping);
    end();
    await stopping;
    await vi.advanceTimersByTimeAsync(TEN_MINUTES_MS);

    expect({ isAbortedBefore, isAborted, hasStopped }).toEqual({
      isAbortedBefore: false,
      isAborted: true,
      hasStopped: false,
    });
    expect(job.run).toHaveBeenCalledTimes(2);
  });

  // Both orders, because a stop() that waits for one job alone passes in one.
  it.each([
    { last: 'first', order: [1, 0] },
    { last: 'second', order: [0, 1] },
  ])(
    'waits for the run of every job when the $last is the last to end',
    async ({ order }) => {
      const runs = [openRun(), openRun()];
      const jobs = startJobs(
        runs.map(({ run }) => scanJob(run)),
        captureLogs().log,
      );

      const stopping = jobs.stop();
      const hasStopped: boolean[] = [];
      for (const index of order) {
        runs[index]?.end();
        hasStopped.push(await hasSettled(stopping));
      }

      expect(hasStopped).toEqual([false, true]);
    },
  );
});
