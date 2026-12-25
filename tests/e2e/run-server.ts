import { type ChildProcess, spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { testServerOrigin } from './test-server.ts';

const LAUNCHER = fileURLToPath(new URL('start-server.ts', import.meta.url));
// What main.ts logs once it has its port, as pino writes it.
const LISTENING = '"msg":"server listening"';
const START_TIMEOUT_MS = 15_000;
const MS_PER_SECOND = 1_000;

/** A test server that is listening. */
export interface TestServer {
  readonly origin: string;
  /** Everything the server has written so far, its log and any warnings. */
  readonly output: () => string;
  /**
   * Kills the server outright, and waits until it has gone. Rejects, with what
   * the server wrote, when it ended in any other way, as it does on an
   * unhandled error (OBS-4). Called again on a server that it killed, it does
   * nothing more.
   */
  readonly stop: () => Promise<void>;
}

/** How a server's process ended: with an exit code, or by a signal. */
interface Ending {
  readonly code: number | null;
  readonly signal: NodeJS.Signals | null;
}

/**
 * Starts the test server with that index, and with that many made-up photos,
 * and waits until it logs that it's listening. Not until /api/health answers: a
 * server that an earlier run left on the port would answer too, with that run's
 * database. Rejects with what the server wrote when it exits first, as it does
 * on a taken port, or takes longer than START_TIMEOUT_MS.
 */
export async function startTestServer(
  index: number,
  photos = 0,
): Promise<TestServer> {
  const origin = testServerOrigin(index);
  // No shell, so that the process stop() kills is the server. Nothing writes
  // to its stdin, a pipe that closes when this process ends, and
  // start-server.ts exits then.
  const child = spawn(
    process.execPath,
    [LAUNCHER, String(index), String(photos)],
    { stdio: 'pipe' },
  );
  let written = '';
  const listening = Promise.withResolvers<undefined>();
  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding('utf8').on('data', (text: string) => {
      written += text;
      if (written.includes(LISTENING)) listening.resolve(undefined);
    });
  }
  // The close event, not exit: by then all that the server wrote is read too.
  const gone = Promise.withResolvers<Ending>();
  child.once('close', (code, signal) => {
    gone.resolve({ code, signal });
  });
  const kill = async () => {
    child.kill('SIGKILL');
    return gone.promise;
  };
  const failure = (problem: string) =>
    new Error(`The test server at ${origin} ${problem}:\n${written}`);

  const problem = await Promise.race([
    listening.promise,
    gone.promise.then(({ code }) => `exited with code ${String(code)}`),
    delay(
      START_TIMEOUT_MS,
      `wasn't listening within ${String(START_TIMEOUT_MS / MS_PER_SECOND)} s`,
      // So that a server's start never keeps its worker from exiting.
      { ref: false },
    ),
  ]);
  if (problem !== undefined) {
    await kill();
    throw failure(problem);
  }
  return {
    origin,
    output: () => written,
    stop: async () => {
      const ending = await kill();
      if (isOurKill(child, ending)) return;
      throw failure(
        `ended before it was stopped, with exit code ${String(ending.code)} and signal ${String(ending.signal)}`,
      );
    },
  };
}

/**
 * Whether a kill of ours is what ended the server. killed says that one
 * reached it: a SIGKILL from elsewhere, such as the kernel's when memory runs
 * out, leaves it false. The signal says that the kill ended it: Linux also
 * takes a kill for a process that has exited, until Node hears of the exit,
 * and then the exit code is the server's own.
 */
function isOurKill(child: ChildProcess, { signal }: Ending): boolean {
  return child.killed && signal === 'SIGKILL';
}
