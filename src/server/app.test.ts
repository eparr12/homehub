import { describe, expect, it } from 'vitest';
import {
  HEALTH_PATH,
  healthResponseSchema,
  type PhotoScan,
} from '../shared/health.ts';
import { createApp } from './app.ts';
import { createChangeNotifier } from './features/events/notifier.ts';
import {
  ALEX_HEADERS,
  ALLOWED_USERS,
  captureLogs,
  countIds,
  createTestApp,
  NO_WEATHER,
  openMigratedDatabase,
  TEST_HOME_TIME_ZONE,
  TEST_INSTANT,
  TEST_VERSION,
} from './test-support.ts';

// Hono's method for middleware added with use() and handlers added with all().
const ANY_METHOD = 'ALL';
// Its path for a use() that names none.
const ANY_PATH = '/*';
// Never read or made: no request in these tests asks for a photo or sends one.
const NO_PHOTOS_DIR = 'no-photos';
// Route parameters and wildcards, replaced so that a request matches its route.
const PATH_PATTERN_PARTS = /:[^/]+|\*/g;

describe('GET /api/health', () => {
  it('reports its version and that the server and its database are ok', async () => {
    const app = createApp({
      db: await openMigratedDatabase(),
      log: captureLogs().log,
      clock: () => TEST_INSTANT,
      newId: countIds(),
      homeTimeZone: TEST_HOME_TIME_ZONE,
      birthdays: [],
      allowedUsers: ALLOWED_USERS,
      version: TEST_VERSION,
      photoScan: () => undefined,
      photosInboxDir: NO_PHOTOS_DIR,
      photosWebDir: NO_PHOTOS_DIR,
      weather: NO_WEATHER,
      readRecipe: undefined,
      notifier: createChangeNotifier(),
    });

    const response = await app.request('/api/health');

    expect(response.status).toBe(200);
    expect(healthResponseSchema.parse(await response.json())).toEqual({
      status: 'ok',
      database: 'ok',
      version: TEST_VERSION,
    });
  });

  it('answers 503 with only the status fields and its version when the database fails', async () => {
    const db = await openMigratedDatabase();
    const app = createApp({
      db,
      log: captureLogs().log,
      clock: () => TEST_INSTANT,
      newId: countIds(),
      homeTimeZone: TEST_HOME_TIME_ZONE,
      birthdays: [],
      allowedUsers: ALLOWED_USERS,
      version: TEST_VERSION,
      photoScan: () => undefined,
      photosInboxDir: NO_PHOTOS_DIR,
      photosWebDir: NO_PHOTOS_DIR,
      weather: NO_WEATHER,
      readRecipe: undefined,
      notifier: createChangeNotifier(),
    });
    db.close();

    const response = await app.request('/api/health');

    expect(response.status).toBe(503);
    // Compared raw: parsing with the schema would drop any extra field, such
    // as leaked error text or a file path (SRV-6).
    expect(await response.json()).toEqual({
      status: 'error',
      database: 'error',
      version: TEST_VERSION,
    });
  });

  it('reports the last photo scan as it is at each request, and stays ok with photos that failed', async () => {
    let photoScan: PhotoScan | undefined;
    const app = await createTestApp({ photoScan: () => photoScan });

    const beforeTheFirst = await app.request('/api/health');
    photoScan = { finishedAt: '2026-12-24T15:02:07.250Z', failedFiles: 0 };
    const afterOne = await app.request('/api/health');
    photoScan = { finishedAt: '2026-12-24T15:03:07.880Z', failedFiles: 3 };
    const afterTwo = await app.request('/api/health');

    const ok = { status: 'ok', database: 'ok', version: TEST_VERSION };
    expect(await beforeTheFirst.json()).toEqual(ok);
    expect(await afterOne.json()).toEqual({
      ...ok,
      photoScan: { finishedAt: '2026-12-24T15:02:07.250Z', failedFiles: 0 },
    });
    expect(await afterTwo.json()).toEqual({
      ...ok,
      photoScan: { finishedAt: '2026-12-24T15:03:07.880Z', failedFiles: 3 },
    });
    expect([beforeTheFirst.status, afterOne.status, afterTwo.status]).toEqual([
      200, 200, 200,
    ]);
  });

  it('reports the last photo scan in its 503 too', async () => {
    const db = await openMigratedDatabase();
    const photoScan = {
      finishedAt: '2026-12-24T15:02:07.250Z',
      failedFiles: 0,
    };
    const app = await createTestApp({ db, photoScan: () => photoScan });
    db.close();

    const response = await app.request('/api/health');

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      status: 'error',
      database: 'error',
      version: TEST_VERSION,
      photoScan,
    });
  });

  it('logs a failed database check once', async () => {
    const db = await openMigratedDatabase();
    const { log, lines } = captureLogs();
    const app = createApp({
      db,
      log,
      clock: () => TEST_INSTANT,
      newId: countIds(),
      homeTimeZone: TEST_HOME_TIME_ZONE,
      birthdays: [],
      allowedUsers: ALLOWED_USERS,
      version: TEST_VERSION,
      photoScan: () => undefined,
      photosInboxDir: NO_PHOTOS_DIR,
      photosWebDir: NO_PHOTOS_DIR,
      weather: NO_WEATHER,
      readRecipe: undefined,
      notifier: createChangeNotifier(),
    });
    db.close();

    await app.request('/api/health');

    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      level: 'error',
      msg: 'database check failed',
      err: { message: 'The database connection is not open' },
    });
  });

  it('logs a failed database check with the request ID', async () => {
    const db = await openMigratedDatabase();
    const { log, lines } = captureLogs();
    const app = await createTestApp({ db, log });
    db.close();

    const response = await app.request('/api/health');

    expect(lines[0]).toMatchObject({
      msg: 'database check failed',
      requestId: response.headers.get('X-Request-Id'),
    });
  });
});

describe('GET /api/me', () => {
  it('answers an allowed login with its short name and display name', async () => {
    const app = await createTestApp();

    const response = await app.request('/api/me', { headers: ALEX_HEADERS });

    expect(response.status).toBe(200);
    // Compared raw, so a leaked login or any other extra field fails.
    expect(await response.json()).toEqual({
      shortName: 'alex',
      displayName: 'Alex Example',
    });
  });
});

describe('route registration', () => {
  // A route registered above the identity middleware would skip it, because
  // Hono runs handlers in the order they were added (SRV-6). Left out are only
  // the health check and what runs for every path: the middleware above the
  // routes, and below them the web app's files, which are open.
  it('answers 401 without an identity on every route but GET /api/health', async () => {
    const app = await createTestApp();
    const guarded = app.routes.filter(
      ({ method, path }) =>
        !(method === ANY_METHOD && path === ANY_PATH) &&
        !(method === 'GET' && path === HEALTH_PATH),
    );

    const answers = await Promise.all(
      guarded.map(async ({ method, path }) => {
        const response = await app.request(
          path.replaceAll(PATH_PATTERN_PARTS, 'x'),
          {
            // POST for middleware, because GET /api/health is open. Marked
            // same-origin, like the app's own requests, so csrf passes it on.
            method: method === ANY_METHOD ? 'POST' : method,
            headers: { 'Sec-Fetch-Site': 'same-origin' },
          },
        );
        return `${method} ${path} ${String(response.status)}`;
      }),
    );

    expect(answers).toContain('GET /api/me 401');
    expect(answers).toContain('POST /api/grocery/sync/push 401');
    expect(answers).toContain('GET /api/grocery/sync/pull 401');
    expect(answers).toContain('POST /api/shopping/start 401');
    expect(answers).toContain('POST /api/shopping/end 401');
    expect(answers).toContain('GET /api/events 401');
    expect(answers).toContain('GET /api/themes/current 401');
    expect(answers).toContain('GET /api/photos 401');
    expect(answers).toContain('PATCH /api/photos/:id 401');
    expect(answers).toContain('POST /api/photos/upload 401');
    expect(answers).toContain('POST /api/recipes/reading 401');
    expect(answers).toContain('GET /media/photos/:id/:file 401');
    expect(answers).toContain('GET /api/weather 401');
    expect(answers).toContain('GET /media/weather/:name 401');
    expect(answers).toEqual(
      guarded.map(({ method, path }) => `${method} ${path} 401`),
    );
  });
});
