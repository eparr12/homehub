// Runs as one test's server (TEST-8): the real server in production mode, with
// only the test login allowed, on the port of the index that it's given and
// with a data folder of its own. run-server.ts starts it.
import { mkdirSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import {
  E2E_DATA_DIR,
  TEST_LOGIN,
  TEST_SHORT_NAME,
  testServerPort,
} from './test-server.ts';

const DIGITS = /^\d+$/;

// The one argument picks the port and nothing else. Digits alone, because
// Number() reads '' as 0, which would take the first server's port.
const [index = '', ...others] = process.argv.slice(2);
if (!DIGITS.test(index) || others.length > 0) {
  throw new Error(
    "start-server.ts takes one argument, the server's index, in digits",
  );
}

mkdirSync(E2E_DATA_DIR, { recursive: true });

process.env.NODE_ENV = 'production';
// A new folder at every start, so no server finds what another one left.
// Nothing here deletes one: Windows can still hold a file of a server that
// was just killed, so global-setup.ts deletes them all as the next run
// starts.
process.env.DATA_DIR = mkdtempSync(join(E2E_DATA_DIR, 'server-'));
process.env.PORT = String(testServerPort(Number(index)));
process.env.ALLOWED_USERS = `${TEST_LOGIN}=${TEST_SHORT_NAME}`;
// Whatever the shell holds, no request gets in without the login header
// (SEC-3), the server keeps its loopback default (SEC-2), and it reports
// version dev. With these three gone, the launcher decides every variable
// that config.ts reads.
delete process.env.DEV_USER;
delete process.env.HOST;
delete process.env.GIT_SHA;

// The test's worker holds the other end of stdin and writes nothing to it, so
// stdin ends when the worker does, however that ends. A server that lived on
// would keep the port from the next run.
process.stdin.on('end', () => {
  process.exit();
});
process.stdin.resume();

// Only now, because main.ts reads process.env as it loads.
await import('../../src/server/main.ts');
