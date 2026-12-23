import type { Page } from '@playwright/test';
import { expect, type OpenDevice, test } from './fixtures.ts';
import { WALL_DEVICE } from './wall-device.ts';

// Tests the guard in fixtures.ts, which every other test rests on (TEST-2).
// The guard asserts as each test ends, on the app's page under the server's
// real Content Security Policy.

// Late enough to miss a guard that compares as the test ends, and well inside
// the guard's wait.
const LATE_PROBLEM_MS = 300;
// For the test whose expected problem never happens, which waits the whole
// time in each project.
const SHORT_PROBLEM_WAIT_MS = 200;

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('navigation', { name: 'Views' })).toBeVisible();
});

test('fails a test whose page logs a console error it did not expect', async ({
  page,
}) => {
  // Passes only if the test fails, which only the guard can make it do. The
  // list reporter still prints a cross beside it when it fails as expected.
  test.fail();

  await page.evaluate(() => {
    console.error('on purpose');
  });
});

test('records a console error, an uncaught error and a policy violation that a test expects', async ({
  page,
  expectProblem,
}) => {
  expectProblem(/^console error.*: on purpose$/);
  expectProblem(/^uncaught error: on purpose$/);
  expectProblem(/^policy violation: script-src-elem blocked inline$/);
  // The browser's own report of the blocked script, in every engine's words.
  expectProblem(/^console error.*Content Security Policy/);

  await causeEachProblem(page);
});

test('passes a test with one expected problem at once and one after its last line', async ({
  page,
  expectProblem,
}) => {
  // One problem is in when the test ends and one is late, as when WebKit
  // reports its JSON view's console error at once and the violation after the
  // navigation: the guard waits until every expected problem is in.
  expectProblem(/^console error.*: at once on purpose$/);
  expectProblem(/^console error.*: late on purpose$/);

  await page.evaluate((delay) => {
    console.error('at once on purpose');
    setTimeout(() => {
      console.error('late on purpose');
    }, delay);
  }, LATE_PROBLEM_MS);
});

test.describe('with the wait cut short', () => {
  test.use({ expectedProblemWait: SHORT_PROBLEM_WAIT_MS });

  test('fails a test whose expected problem never happens', ({
    expectProblem,
  }) => {
    // Passes only if the test fails, which only the guard can make it do.
    test.fail();

    expectProblem(/^console error.*: never on purpose$/);
  });
});

// The same guard over a second device, the wall beside the test's page, as the
// offline scenarios open it (offline-phone.spec.ts).

test('fails a test whose second device logs a console error it did not expect', async ({
  openDevice,
}) => {
  // Passes only if the test fails, which only the guard can make it do.
  test.fail();
  const wall = await openWall(openDevice);

  await wall.evaluate(() => {
    console.error('on purpose');
  });
});

test("records a second device's console error, uncaught error and policy violation under its name", async ({
  openDevice,
  expectProblem,
}) => {
  expectProblem(/^wall: console error.*: on purpose$/);
  expectProblem(/^wall: uncaught error: on purpose$/);
  expectProblem(/^wall: policy violation: script-src-elem blocked inline$/);
  // The browser's own report of the blocked script, in every engine's words.
  expectProblem(/^wall: console error.*Content Security Policy/);
  const wall = await openWall(openDevice);

  await causeEachProblem(wall);
});

test("passes a test whose second device logs its expected problem after the test's last line", async ({
  openDevice,
  expectProblem,
}) => {
  // Only while the device is still open can the problem come, so the guard
  // closes the devices once it has compared.
  expectProblem(/^wall: console error.*: late on purpose$/);
  const wall = await openWall(openDevice);

  await wall.evaluate((delay) => {
    setTimeout(() => {
      console.error('late on purpose');
    }, delay);
  }, LATE_PROBLEM_MS);
});

test("opens a second device on the test's server with the test's login, a screen of its own and nothing the test's page has stored", async ({
  page,
  server,
  openDevice,
}) => {
  await page.evaluate(() => {
    localStorage.setItem('whose', "the test's page");
  });

  const wall = await openWall(openDevice);

  const me = await wall.request.get('/api/me');
  const stored = await wall.evaluate(() => localStorage.getItem('whose'));
  expect({
    origin: new URL(wall.url()).origin,
    me: me.status(),
    viewport: wall.viewportSize(),
    stored,
  }).toEqual({
    origin: server.origin,
    me: 200,
    viewport: { width: 1920, height: 1080 },
    stored: null,
  });
});

/** Opens the wall as the test's second device, and waits until it shows. */
async function openWall(openDevice: OpenDevice): Promise<Page> {
  const wall = await openDevice('wall', WALL_DEVICE);
  await wall.goto('/wall');
  await expect(wall.getByRole('region', { name: 'Groceries' })).toBeVisible();
  return wall;
}

/**
 * Has the page log a console error, throw an uncaught error and break the
 * security policy with an inline script, one after another, each on purpose
 * and in before the next.
 */
async function causeEachProblem(page: Page): Promise<void> {
  await page.evaluate(() => {
    console.error('on purpose');
  });
  const thrown = page.waitForEvent('pageerror');
  await page.evaluate(() => {
    setTimeout(() => {
      throw new Error('on purpose');
    });
  });
  await thrown;
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        document.addEventListener(
          'securitypolicyviolation',
          () => {
            resolve();
          },
          { once: true },
        );
        const script = document.createElement('script');
        script.textContent = 'void 0';
        document.head.append(script);
      }),
  );
}
