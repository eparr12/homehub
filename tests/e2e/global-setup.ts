import { execSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { E2E_DATA_DIR } from './test-server.ts';

const REPO_DIR = fileURLToPath(new URL('../..', import.meta.url));
// Windows can still hold a file of a server that was just killed, and rmSync
// retries that with a linear backoff of 100 ms.
const DELETE_RETRIES = 5;

/**
 * What a run of the end-to-end tests does once, before its first test: it
 * deletes the data folders of the last run's servers, then builds the app
 * that every server of this run serves. A default export, because Playwright
 * takes no other (TS-10).
 */
export default function globalSetup(): void {
  rmSync(E2E_DATA_DIR, {
    recursive: true,
    force: true,
    maxRetries: DELETE_RETRIES,
  });
  // Vite lists what it built on stdout, and writes an error to stderr.
  execSync('npm run build', {
    cwd: REPO_DIR,
    stdio: ['ignore', 'ignore', 'inherit'],
  });
}
