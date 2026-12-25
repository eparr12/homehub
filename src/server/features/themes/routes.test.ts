import type Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { AppType } from '../../app.ts';
import type { Birthday } from '../../config.ts';
import {
  ALEX_HEADERS,
  ANY_NUMBER,
  captureLogs,
  createTestApp,
  openMigratedDatabase,
  readProblem,
} from '../../test-support.ts';

const CURRENT_PATH = '/api/themes/current';

// Identity's one fixed sentence.
const NO_IDENTITY =
  'The request has no Tailscale identity on the allowed list.';

// 9 PM on Oct 31 in New York, when it's already Nov 1 in UTC.
const HALLOWEEN_NIGHT = Temporal.Instant.from('2026-11-01T01:00:00Z');

// Made up, on the day that a test app's clock reads.
const SAM: Birthday = { name: 'Sam', month: 11, day: 28 };

// A quote that the schema refuses, for an author of 88 characters.
const QUOTE = 'Bring a blanket.';
const LONG_AUTHOR = 'A. Example '.repeat(8);
// What the log says of it: the rule's key, then where in the row it's wrong.
const REFUSED: unknown = expect.stringMatching(
  /^theme rule "summer" is invalid: .*"quotes",\s*0,\s*"author"/s,
);

// The answer, read only as far as a test needs it.
const answerSchema = z.object({
  theme: z.object({ key: z.string() }).nullable(),
  nextChangeAt: z.string(),
});

const ruleSchema = z.object({
  name: z.string(),
  artwork: z.string(),
  quotes: z.string(),
});

/** Asks for the current theme as Alex, with a query such as ?date=2026-07-04. */
async function getCurrent(app: AppType, query = ''): Promise<Response> {
  return app.request(`${CURRENT_PATH}${query}`, { headers: ALEX_HEADERS });
}

/** A response's status and its body, raw, so that an extra field shows. */
async function readAnswer(
  response: Response,
): Promise<{ readonly status: number; readonly body: unknown }> {
  const body: unknown = await response.json();
  return { status: response.status, body };
}

/** A refusal's status and its Problem Details, raw, once its media type is checked. */
async function readRefusal(
  response: Response,
): Promise<{ readonly status: number; readonly problem: unknown }> {
  return { status: response.status, problem: await readProblem(response) };
}

/**
 * The refusal a test expects: a problem with no type of its own, the
 * request's ID, and a detail only when one is given, since toEqual takes an
 * undefined detail as none.
 */
function refusal(
  response: Response,
  status: number,
  title: string,
  detail?: string,
): unknown {
  return {
    status,
    problem: {
      type: 'about:blank',
      title,
      status,
      detail,
      requestId: response.headers.get('X-Request-Id'),
    },
  };
}

/** What the screens show of a rule, straight from its row. */
function themeOf(db: Database.Database, key: string): object {
  const { name, artwork, quotes } = ruleSchema.parse(
    db
      .prepare('SELECT name, artwork, quotes FROM theme_rules WHERE key = ?')
      .get(key),
  );
  return {
    key,
    name,
    artwork: JSON.parse(artwork) as unknown,
    quotes: JSON.parse(quotes) as unknown,
  };
}

/** Every string in a value, at any depth. */
function stringsIn(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (typeof value !== 'object' || value === null) return [];
  return Object.values(value).flatMap(stringsIn);
}

describe('GET /api/themes/current', () => {
  // Compared raw, so that a field more, such as a rule's priority, fails.
  it("answers 200 with the theme, the active themes, the next three holidays and the next midnight at the app's clock", async () => {
    const db = await openMigratedDatabase();
    const app = await createTestApp({ db });

    const response = await getCurrent(app);

    expect(await readAnswer(response)).toEqual({
      status: 200,
      body: {
        theme: themeOf(db, 'fall'),
        active: ['fall'],
        upcoming: [
          { ...themeOf(db, 'christmas'), date: '2026-12-25' },
          { ...themeOf(db, 'newyear'), date: '2027-01-01' },
          { ...themeOf(db, 'valentines'), date: '2027-02-14' },
        ],
        nextChangeAt: '2026-11-29T05:00:00.000Z',
      },
    });
  });

  it.each([
    {
      homeTimeZone: 'America/New_York',
      theme: 'halloween',
      nextChangeAt: '2026-11-01T04:00:00.000Z',
    },
    {
      homeTimeZone: 'UTC',
      theme: 'fall',
      nextChangeAt: '2026-11-02T00:00:00.000Z',
    },
  ])(
    'shows $theme at 9 PM on Halloween in New York when the home is in $homeTimeZone',
    async ({ homeTimeZone, theme, nextChangeAt }) => {
      const app = await createTestApp({
        clock: () => HALLOWEEN_NIGHT,
        homeTimeZone,
      });

      const response = await getCurrent(app);

      expect(answerSchema.parse(await response.json())).toEqual({
        theme: { key: theme },
        nextChangeAt,
      });
    },
  );

  it('answers with whose birthday it is, under the key that every birthday shares', async () => {
    const app = await createTestApp({ birthdays: [SAM] });

    const response = await getCurrent(app);

    expect(await readAnswer(response)).toMatchObject({
      status: 200,
      body: { theme: { key: 'birthday', name: "Sam's birthday" } },
    });
  });

  it('answers a null theme when no rule is on', async () => {
    const db = await openMigratedDatabase();
    db.exec('UPDATE theme_rules SET enabled = 0');
    const app = await createTestApp({ db });

    const response = await getCurrent(app);

    expect(await readAnswer(response)).toEqual({
      status: 200,
      body: {
        theme: null,
        active: [],
        upcoming: [],
        nextChangeAt: '2026-11-29T05:00:00.000Z',
      },
    });
  });

  it('reads nothing from the query', async () => {
    const app = await createTestApp();
    const plain = await readAnswer(await getCurrent(app));

    const response = await getCurrent(
      app,
      '?date=2026-07-04&timeZone=Asia/Kolkata&theme=july4',
    );

    expect(await readAnswer(response)).toEqual(plain);
  });

  it('answers 401 without an identity', async () => {
    const app = await createTestApp();

    const response = await app.request(CURRENT_PATH);

    expect(await readRefusal(response)).toEqual(
      refusal(response, 401, 'Unauthorized', NO_IDENTITY),
    );
  });

  // Marked same-origin, so that csrf passes each one on (SEC-4).
  it.each(['POST', 'PUT', 'DELETE'])(
    'answers a %s with 404',
    async (method) => {
      const app = await createTestApp();

      const response = await app.request(CURRENT_PATH, {
        method,
        headers: { ...ALEX_HEADERS, 'Sec-Fetch-Site': 'same-origin' },
      });

      expect(await readRefusal(response)).toEqual(
        refusal(response, 404, 'Not Found'),
      );
    },
  );
});

describe('GET /api/themes/current, in the log', () => {
  it("puts the theme's key on the request line, and logs nothing else", async () => {
    const { log, lines } = captureLogs('debug');
    const app = await createTestApp({ log });

    const response = await getCurrent(app);

    expect(lines).toEqual([
      {
        level: 'info',
        requestId: response.headers.get('X-Request-Id'),
        user: 'alex',
        theme: 'fall',
        method: 'GET',
        path: CURRENT_PATH,
        status: 200,
        durationMs: ANY_NUMBER,
        msg: 'request completed',
      },
    ]);
  });

  // So the log never says whose day it is (SEC-7).
  it("puts birthday on the request line on someone's birthday, and the name on no line", async () => {
    const { log, lines, texts } = captureLogs('debug');
    const app = await createTestApp({ log, birthdays: [SAM] });

    await getCurrent(app);

    expect(lines).toMatchObject([{ theme: 'birthday', status: 200 }]);
    expect(texts.join('')).not.toContain(SAM.name);
  });

  // Null, and not left out: no theme is an answer, where a request line
  // without the field is a request that failed.
  it('puts null on the request line when no theme shows', async () => {
    const db = await openMigratedDatabase();
    db.exec('UPDATE theme_rules SET enabled = 0');
    const { log, lines } = captureLogs();
    const app = await createTestApp({ db, log });

    await getCurrent(app);

    expect(lines).toMatchObject([{ theme: null, status: 200 }]);
  });

  it("logs no other text from the answer: no name, quote, date or holiday's key", async () => {
    const { log, texts } = captureLogs('debug');
    const app = await createTestApp({ log });

    const response = await getCurrent(app);

    const logged = texts.join('');
    const answered = stringsIn(await response.json());
    // The theme's key, and the same key among the active themes'.
    expect(answered.filter((text) => logged.includes(text))).toEqual([
      'fall',
      'fall',
    ]);
  });
});

// A bug, since only a migration writes the table. The devices keep their last
// theme, and everything but this route goes on.
describe('GET /api/themes/current, when the schema refuses a rule', () => {
  async function createRefusingApp(): Promise<{
    readonly app: AppType;
    readonly lines: readonly unknown[];
    readonly texts: readonly string[];
  }> {
    const db = await openMigratedDatabase();
    db.prepare("UPDATE theme_rules SET quotes = ? WHERE key = 'summer'").run(
      JSON.stringify([{ text: QUOTE, author: LONG_AUTHOR }]),
    );
    const { log, lines, texts } = captureLogs();
    return { app: await createTestApp({ db, log }), lines, texts };
  }

  it('answers a 500 problem that names no rule', async () => {
    const { app } = await createRefusingApp();

    const response = await getCurrent(app);

    expect(await readRefusal(response)).toEqual(
      refusal(response, 500, 'Internal Server Error'),
    );
  });

  it("logs the failure once, with the rule's key, and no theme on the request line", async () => {
    const { app, lines } = await createRefusingApp();

    await getCurrent(app);

    expect(lines).toMatchObject([
      { level: 'error', msg: 'request failed', err: { message: REFUSED } },
      { msg: 'request completed', status: 500 },
    ]);
    expect(lines[1]).not.toHaveProperty('theme');
  });

  it("logs none of the rule's own words", async () => {
    const { app, texts } = await createRefusingApp();

    await getCurrent(app);

    const logged = texts.join('');
    expect(
      ['Summer', QUOTE, LONG_AUTHOR].filter((text) => logged.includes(text)),
    ).toEqual([]);
  });

  it.each(['/api/me', '/api/grocery/sync/pull?since=0'])(
    'still answers %s with 200',
    async (path) => {
      const { app } = await createRefusingApp();
      await getCurrent(app);

      const response = await app.request(path, { headers: ALEX_HEADERS });

      expect(response.status).toBe(200);
    },
  );
});
