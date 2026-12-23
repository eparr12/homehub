import { defineConfig, devices } from '@playwright/test';
import { TEST_LOGIN_HEADERS } from './tests/e2e/test-server.ts';

// A spec runs in every project unless its name ends in wall.spec.ts, which
// only the wall runs, or phone.spec.ts, which only the phones run. A new spec
// can't miss every project by being left out of a list.
const WALL_SPECS = /wall\.spec\.ts$/;
const PHONE_SPECS = /phone\.spec\.ts$/;
// A broken build can fail every test at its 30 s timeout, and the e2e job has
// to end as failed, with its report, inside its limit (ci.yml).
const MAX_FAILURES_IN_CI = 10;
const NO_LIMIT = 0;

export default defineConfig({
  testDir: 'tests/e2e',
  // Builds the app, once, before any test. No webServer: each test starts a
  // server of its own, whose origin is its baseURL (tests/e2e/fixtures.ts).
  globalSetup: './tests/e2e/global-setup.ts',
  // Every test gets a server and a browser context of its own, so any two can
  // run at once (TEST-8).
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  maxFailures: process.env.CI ? MAX_FAILURES_IN_CI : NO_LIMIT,
  // A flaky test is fixed or quarantined, never retried until it passes
  // (TEST-9).
  retries: 0,
  // The HTML report never opens by itself, so `npm run e2e` always ends.
  reporter: [
    ['list'],
    ['html', { outputFolder: 'playwright-report', open: 'never' }],
  ],
  use: {
    extraHTTPHeaders: TEST_LOGIN_HEADERS,
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'wall',
      testIgnore: PHONE_SPECS,
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1920, height: 1080 },
        hasTouch: true,
      },
    },
    {
      name: 'iphone',
      testIgnore: WALL_SPECS,
      use: devices['iPhone 17'],
    },
    {
      name: 'android',
      testIgnore: WALL_SPECS,
      use: devices['Pixel 10'],
    },
  ],
});
