import { defineConfig, devices } from '@playwright/test';
import { TEST_LOGIN_HEADERS } from './tests/e2e/test-server.ts';
import { WALL_DEVICE } from './tests/e2e/wall-device.ts';

// A spec runs in every project unless its name ends in wall.spec.ts, which
// only the wall runs, phone.spec.ts, which only the phones run, or
// android.spec.ts, which only android runs. A new spec can't miss every project
// by being left out of a list.
const WALL_SPECS = /wall\.spec\.ts$/;
const PHONE_SPECS = /phone\.spec\.ts$/;
const ANDROID_SPECS = /android\.spec\.ts$/;
// A broken build can fail every test at its timeout, and the e2e job has to end
// as failed, with its report, inside its limit (ci.yml).
const MAX_FAILURES_IN_CI = 10;
const NO_LIMIT = 0;
// How far apart two pixels' colors may be and still pass for one, from 0, the
// same, to 1, black beside white. Playwright's own 0.2 misses most of what a
// theme can lose: with it, the wall passed in every theme once its cards had
// lost their background. The closest two colors that touch, the default's page
// and card, are 0.038 apart, and 0.01 lets a rounding of 2 in 255 through.
const SCREENSHOT_THRESHOLD = 0.01;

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
  // Only CI takes and compares screenshots, because the fonts of another
  // system draw another picture. Anywhere else toHaveScreenshot passes without
  // taking one, and the rest of the test still runs.
  ignoreSnapshots: !process.env.CI,
  // A screenshot that changed is written over the committed one and its test
  // passes, so that one run brings all of the new ones, where failing tests
  // would stop at maxFailures. The e2e job's next step then fails (ci.yml).
  updateSnapshots: 'changed',
  // PNGs, because GitHub can show two versions of one side by side.
  snapshotPathTemplate: '{testDir}/screenshots/{projectName}/{arg}{ext}',
  expect: { toHaveScreenshot: { threshold: SCREENSHOT_THRESHOLD } },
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
      testIgnore: [PHONE_SPECS, ANDROID_SPECS],
      use: WALL_DEVICE,
    },
    {
      name: 'iphone',
      testIgnore: [WALL_SPECS, ANDROID_SPECS],
      use: devices['iPhone 17'],
    },
    {
      name: 'android',
      testIgnore: WALL_SPECS,
      use: devices['Pixel 10'],
    },
  ],
});
