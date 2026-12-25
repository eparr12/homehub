import { expect, test } from './fixtures.ts';
import { pushItems } from './grocery-list.ts';
import { startTestServer } from './run-server.ts';

// Tests what every other test rests on (TEST-2): the server fixture, which
// gives each test a server and a database of its own, empty but for the photos
// that the test asks for, and a server's start and stop, which fail out loud.

const PULL_EVERYTHING_PATH = '/api/grocery/sync/pull?since=0';
// What each of the two tests in a row pushes.
const ITEM = { name: 'Oat milk' };
// What the first push to a new database answers.
const FIRST_PUSH = { syncVersion: 1, results: [{ status: 'applied' }] };
// In every line that the server logs, as pino writes it.
const SERVER_PID = /"pid":(\d+)/;
// What Node says of a process that another one killed. Windows has no signals,
// so there process.kill() ends it with an exit code, 1.
const KILLED_BY_ANOTHER =
  process.platform === 'win32'
    ? 'exit code 1 and signal null'
    : 'exit code null and signal SIGKILL';

test.describe('two tests in a row', () => {
  // Serial, so that one worker runs the second right after the first. This is
  // the one place where a test counts on another (TEST-8): a server that
  // outlived its test, or a database that two servers share, is only found
  // out by the next test in that worker.
  test.describe.configure({ mode: 'serial' });

  test("makes the first test's push version 1", async ({ request }) => {
    expect(await pushItems(request, [ITEM])).toMatchObject(FIRST_PUSH);
  });

  test('starts the second test with an empty list, and makes its push version 1 again', async ({
    request,
  }) => {
    const pulled = await request.get(PULL_EVERYTHING_PATH);
    const list: unknown = await pulled.json();

    expect(list).toEqual({ items: [], cursor: 0, hasMore: false });
    expect(await pushItems(request, [ITEM])).toMatchObject(FIRST_PUSH);
  });
});

test("refuses to start a second server on a test's port, and says which origin, the exit code and why", async ({
  server,
}, testInfo) => {
  const secondStart = startTestServer(testInfo.parallelIndex);

  await expect(secondStart).rejects.toThrow(
    new RegExp(
      `${RegExp.escape(server.origin)} exited with code 1:.*EADDRINUSE`,
      's',
    ),
  );
});

test('refuses to stop a server that has already ended, and says which origin, the exit code and signal, and what the server wrote', async ({}, testInfo) => {
  // An index that no worker has, and that no two workers share.
  const server = await startTestServer(
    testInfo.config.workers + testInfo.parallelIndex,
  );
  const pid = Number(SERVER_PID.exec(server.output())?.[1]);
  // The signal that stop() sends, so that only who sent it tells them apart.
  process.kill(pid, 'SIGKILL');
  await expect.poll(() => isRunning(pid)).toBe(false);

  await expect(server.stop()).rejects.toThrow(
    new RegExp(
      `${RegExp.escape(server.origin)} ended before it was stopped, with ${KILLED_BY_ANOTHER}:.*"msg":"server listening"`,
      's',
    ),
  );
});

/** Whether there's a process with that ID: signal 0 only asks, and throws when there's none. */
function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
