import type { Logger } from 'pino';

/** Work that the server does again and again, beside the requests (SRV-10). */
export interface Job {
  /** What its log lines call it. */
  readonly name: string;
  /** How long it rests after each run. */
  readonly intervalMs: number;
  /** One run, which ends early, where it can, once the signal aborts. */
  readonly run: (signal: AbortSignal) => Promise<void>;
}

/** Jobs that have been started. */
export interface RunningJobs {
  /**
   * Starts no more runs, aborts those under way, and resolves once they have
   * ended.
   */
  readonly stop: () => Promise<void>;
}

/**
 * Runs each job at once, and again its interval after each of its runs has
 * ended, so that no job ever overlaps itself. A run that fails is logged, and
 * the next one comes all the same.
 */
export function startJobs(jobs: readonly Job[], log: Logger): RunningJobs {
  const controller = new AbortController();
  const started = jobs.map((job) => startJob(job, controller.signal, log));
  return {
    stop: async () => {
      controller.abort();
      await Promise.all(started.map((job) => job.stop()));
    },
  };
}

/** Starts one job, which stop() leaves without a next run once it's aborted. */
function startJob(
  { name, intervalMs, run }: Job,
  signal: AbortSignal,
  log: Logger,
): RunningJobs {
  let nextRun: ReturnType<typeof setTimeout> | undefined;
  let lastRun = runOnce();

  async function runOnce(): Promise<void> {
    log.debug({ job: name }, 'job started');
    try {
      await run(signal);
      log.debug({ job: name }, 'job finished');
    } catch (error) {
      log.error({ err: error, job: name }, 'job failed');
    }
    // Only now that the run has ended, and never once the jobs have stopped.
    if (signal.aborted) return;
    nextRun = setTimeout(() => {
      lastRun = runOnce();
    }, intervalMs);
  }

  return {
    stop: () => {
      clearTimeout(nextRun);
      return lastRun;
    },
  };
}
