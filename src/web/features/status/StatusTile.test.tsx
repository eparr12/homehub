import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HealthResponse, PhotoScan } from '../../../shared/health.ts';
import type { Problem } from '../../../shared/problem.ts';
import { ApiClientContext, createApiClient } from '../../data/api-client.ts';
import { HEALTH_REFRESH_MS } from '../../data/use-server-health.ts';
import { StatusTile } from './StatusTile.tsx';

const TEST_ORIGIN = 'http://homehub.test';
const HTTP_INTERNAL_SERVER_ERROR = 500;
const HTTP_BAD_GATEWAY = 502;
const HTTP_SERVICE_UNAVAILABLE = 503;
const HEALTHY: HealthResponse = {
  status: 'ok',
  database: 'ok',
  version: 'dev',
};
const DATABASE_FAILED: HealthResponse = {
  status: 'error',
  database: 'error',
  version: 'dev',
};
// What an image reports: the commit it was built from.
const FROM_IMAGE: HealthResponse = {
  ...HEALTHY,
  version: '0123456789abcdef0123456789abcdef01234567',
};
const NO_VERSION: Omit<HealthResponse, 'version'> = {
  status: 'ok',
  database: 'ok',
};
// 7:45 PM of a Wednesday in New York.
const PHOTO_SCAN: PhotoScan = {
  finishedAt: '2026-12-24T00:45:07.250Z',
  failedFiles: 0,
};
// What app.onError answers: JSON, but not a health report.
const SERVER_PROBLEM: Problem = {
  type: 'about:blank',
  title: 'Internal Server Error',
  status: HTTP_INTERNAL_SERVER_ERROR,
  requestId: 'request-1',
};
const CHECKING_TEXT = 'Checking the server…';
const OK_TEXT = 'Server and database OK';
const DATABASE_FAILED_TEXT = 'Server is up, but its database check failed';
const UNREACHABLE_TEXT = "Can't reach the server";
const IMAGE_VERSION_TEXT = 'Version 0123456';
const DEV_VERSION_TEXT = 'Version dev';

const answerHealthy: typeof fetch = () =>
  Promise.resolve(Response.json(HEALTHY));
const answerFromImage: typeof fetch = () =>
  Promise.resolve(Response.json(FROM_IMAGE));
const answerNoVersion: typeof fetch = () =>
  Promise.resolve(Response.json(NO_VERSION));
const answerDatabaseFailed: typeof fetch = () =>
  Promise.resolve(
    Response.json(DATABASE_FAILED, { status: HTTP_SERVICE_UNAVAILABLE }),
  );
/** A healthy server that has scanned for photos, with this in place. */
const answerScanned =
  (change: Partial<PhotoScan> = {}): typeof fetch =>
  () =>
    Promise.resolve(
      Response.json({ ...HEALTHY, photoScan: { ...PHOTO_SCAN, ...change } }),
    );
const neverAnswer: typeof fetch = () => new Promise<Response>(() => undefined);
const noAnswer: typeof fetch = () =>
  Promise.reject(new TypeError('Failed to fetch'));
const proxyErrorPage: typeof fetch = () =>
  Promise.resolve(
    new Response('<h1>502 Bad Gateway</h1>', {
      status: HTTP_BAD_GATEWAY,
      headers: { 'Content-Type': 'text/html' },
    }),
  );
const answerProblem: typeof fetch = () =>
  Promise.resolve(
    Response.json(SERVER_PROBLEM, {
      status: HTTP_INTERNAL_SERVER_ERROR,
      headers: { 'Content-Type': 'application/problem+json' },
    }),
  );

function renderTile(network: typeof fetch) {
  return render(
    <ApiClientContext value={createApiClient(TEST_ORIGIN, network)}>
      <StatusTile />
    </ApiClientContext>,
  );
}

/** Lets pending requests answer and timers due within `ms` fire. */
async function advance(ms = 0): Promise<void> {
  await act(() => vi.advanceTimersByTimeAsync(ms));
}

const statusText = () => screen.getByRole('status').textContent;
const versionText = () => screen.queryByText(/^Version /)?.textContent ?? null;
/** Each line that the tile has about photos, from the top. */
const photoTexts = () =>
  screen.queryAllByText(/photo/i).map((line) => line.textContent);

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('StatusTile', () => {
  it('says it is checking until the server answers', async () => {
    renderTile(neverAnswer);

    await advance();

    expect(statusText()).toBe(CHECKING_TEXT);
  });

  it('shows the server and database OK', async () => {
    renderTile(answerHealthy);

    await advance();

    expect(statusText()).toBe(OK_TEXT);
  });

  it('shows a failed database check when the server answers 503', async () => {
    renderTile(answerDatabaseFailed);

    await advance();

    expect(statusText()).toBe(DATABASE_FAILED_TEXT);
  });

  it.each([
    { case: 'the request gets no answer', network: noAnswer },
    { case: 'a proxy answers with its error page', network: proxyErrorPage },
    { case: 'the server answers with a problem', network: answerProblem },
    { case: 'the answer has no version', network: answerNoVersion },
  ])("says it can't reach the server when $case", async ({ network }) => {
    renderTile(network);

    await advance();

    expect(statusText()).toBe(UNREACHABLE_TEXT);
  });

  it('shows the first 7 characters of the version the server reports', async () => {
    renderTile(answerFromImage);

    await advance();

    expect(versionText()).toBe(IMAGE_VERSION_TEXT);
  });

  it('shows the version when the server answers 503', async () => {
    renderTile(answerDatabaseFailed);

    await advance();

    expect(versionText()).toBe(DEV_VERSION_TEXT);
  });

  it('shows no version until the server answers', async () => {
    renderTile(neverAnswer);

    await advance();

    expect(versionText()).toBeNull();
  });

  it.each([
    { zone: 'America/New_York', text: 'Photos checked Wed 7:45 PM' },
    { zone: 'Pacific/Auckland', text: 'Photos checked Thu 1:45 PM' },
  ])(
    "shows when the photos were last checked, on a device's own clock in $zone",
    async ({ zone, text }) => {
      vi.stubEnv('TZ', zone);
      renderTile(answerScanned());

      await advance();

      expect(photoTexts()).toEqual([text]);
    },
  );

  it.each([
    { failedFiles: 1, text: "1 photo couldn't be used" },
    { failedFiles: 12, text: "12 photos couldn't be used" },
  ])(
    'says under it how many photos failed, for $failedFiles',
    async ({ failedFiles, text }) => {
      renderTile(answerScanned({ failedFiles }));

      await advance();

      expect(photoTexts()).toEqual([
        expect.stringMatching(/^Photos checked /),
        text,
      ]);
    },
  );

  it("says that the photos haven't been checked while the server has no scan", async () => {
    renderTile(answerHealthy);

    await advance();

    expect(photoTexts()).toEqual(['Photos not checked yet']);
  });

  it('says nothing about photos until the server answers', async () => {
    renderTile(neverAnswer);

    await advance();

    expect(photoTexts()).toEqual([]);
  });

  it('reads /api/health again 60 seconds after each answer', async () => {
    let network = answerHealthy;
    renderTile((input, init) => network(input, init));
    await advance();
    network = answerDatabaseFailed;

    await advance(HEALTH_REFRESH_MS - 1);
    const beforeRefresh = statusText();
    await advance(1);

    expect([beforeRefresh, statusText()]).toEqual([
      OK_TEXT,
      DATABASE_FAILED_TEXT,
    ]);
  });

  it('stops reading /api/health when it unmounts during a request', async () => {
    const network = vi.fn(answerHealthy);
    const { unmount } = renderTile(network);

    unmount();
    await advance(HEALTH_REFRESH_MS);

    expect(network).toHaveBeenCalledTimes(1);
  });

  it('stops reading /api/health when it unmounts between reads', async () => {
    const network = vi.fn(answerHealthy);
    const { unmount } = renderTile(network);
    await advance();

    unmount();
    await advance(HEALTH_REFRESH_MS);

    expect(network).toHaveBeenCalledTimes(1);
  });
});
