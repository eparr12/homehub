import type { Page } from '@playwright/test';
import { z } from 'zod';
import { expect, test } from './fixtures.ts';
import { TEST_SHORT_NAME } from './test-server.ts';

const THEME_PATH = '/api/themes/current';
// What the theme's test reads of the server's answer. Some theme shows on any
// day, because the seasons cover the year.
const themeAnswerSchema = z.object({ theme: z.object({ key: z.string() }) });

test("answers /api/me with the test login's short name", async ({ page }) => {
  const response = await page.request.get('/api/me');
  const body: unknown = await response.json();

  expect(response.status()).toBe(200);
  // Compared raw, so a leaked login or any other extra field fails.
  expect(body).toEqual({
    shortName: TEST_SHORT_NAME,
    displayName: TEST_SHORT_NAME,
  });
});

test('answers 401 to a request without a Tailscale login', async ({
  playwright,
}) => {
  // A new request context takes the config's options, extraHTTPHeaders
  // among them, unless it names its own.
  const anonymous = await playwright.request.newContext({
    extraHTTPHeaders: {},
  });
  try {
    const response = await anonymous.get('/api/me');

    expect(response.status()).toBe(401);
  } finally {
    await anonymous.dispose();
  }
});

// The server reads the real clock, so the test takes the theme from the answer
// that this very page got, whatever the day (TEST-7).
test("puts the theme that the server answers on the page's html element", async ({
  page,
}) => {
  const key = await openForItsTheme(page, '/');

  await expect(page.locator('html')).toHaveAttribute('data-theme', key);
  // What index.html starts with, which would pass without any answer.
  expect(key).not.toBe('default');
});

// The preview of a theme is for development, and this is the production build.
// No rule has the key pi-day, so the server never answers it.
test('shows the theme that the server answers, not the one that ?theme= names', async ({
  page,
}) => {
  const key = await openForItsTheme(page, '/?theme=pi-day');

  await expect(page.locator('html')).toHaveAttribute('data-theme', key);
});

test('shows "Page not found" for a path with no view', async ({ page }) => {
  // Not /api: the match is per segment, so this path is the app's.
  await page.goto('/apiary');

  await expect(
    page.getByRole('heading', { level: 1, name: 'Page not found' }),
  ).toBeVisible();
});

/** Opens the path, and returns the key of the theme that the server answers that very page. */
async function openForItsTheme(page: Page, path: string): Promise<string> {
  const answered = page.waitForResponse(
    (response) => new URL(response.url()).pathname === THEME_PATH,
  );
  await page.goto(path);
  const answer: unknown = await (await answered).json();
  return themeAnswerSchema.parse(answer).theme.key;
}
