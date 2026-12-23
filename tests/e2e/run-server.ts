import { spawn } from 'node:child_process';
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
  /** Kills the server outright, and waits until it has gone. */
  readonly stop: () => Promise<void>;
}

/**
 * Starts the test server with that index, and waits until it logs that it's
 * listening. Not until /api/health answers: a server that an earlier run left
 * on the port would answer too, with that run's database. Rejects with what
 * the server wrote when it exits first, as it does on a taken port, or takes
 * longer than START_TIMEOUT_MS.
 */
export async function startTestServer(index: number): Promise<TestServer> {
  const origin = testServerOrigin(index);
  // No shell, so that the process stop() kills is the server. Nothing writes
  // to its stdin, a pipe that closes when this process ends, and
  // start-server.ts exits then.
  const child = spawn(process.execPath, [LAUNCHER, String(index)], {
    stdio: 'pipe',
  });
  let written = '';
  const listening = Promise.withResolvers<undefined>();
  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding('utf8').on('data', (text: string) => {
      written += text;
      if (written.includes(LISTENING)) listening.resolve(undefined);
    });
  }
  // The close event, not exit: by then all that the server wrote is read too.
  const gone = Promise.withResolvers<number | null>();
  child.once('close', (code) => {
    gone.resolve(code);
  });
  const stop = async () => {
    child.kill('SIGKILL');
    await gone.promise;
  };

  const problem = await Promise.race([
    listening.promise,
    gone.promise.then((code) => `exited with code ${String(code)}`),
    delay(
      START_TIMEOUT_MS,
      `wasn't listening within ${String(START_TIMEOUT_MS / MS_PER_SECOND)} s`,
      // So that a server's start never keeps its worker from exiting.
      { ref: false },
    ),
  ]);
  if (problem === undefined) return { origin, output: () => written, stop };
  await stop();
  throw new Error(`The test server at ${origin} ${problem}:\n${written}`);
}
