import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import type { AppType } from '../../app.ts';
import {
  ALEX_HEADERS,
  ANY_NUMBER,
  captureLogs,
  createTestApp,
  readProblem,
} from '../../test-support.ts';
import { createAskClaude } from './claude.ts';
import { createReadRecipe, type RecipeResult } from './reader.ts';

const READING_PATH = '/api/recipes/reading';
const NOT_A_PICTURE_FORM =
  "The request's body isn't a form with 1 to 6 files named picture.";
// 50 MB of pictures, and 10 KiB for their form.
const LARGEST_BODY = 52_439_040;

const COST = {
  model: 'claude-made-up-1',
  inputTokens: 5234,
  outputTokens: 1875,
};

// Made up, as every recipe in these tests is.
const INGREDIENT = {
  part: null,
  amount: '2',
  unit: 'cup',
  text: 'vegetable broth',
  buy: 'Vegetable broth',
  category: 'pantry',
  isUsuallyAtHome: false,
} as const;
const RECIPE = {
  title: 'Lantern Soup',
  makes: { amount: '4', unit: 'servings' },
  ingredients: [INGREDIENT],
  steps: ['Warm the broth for 5 minutes.'],
};
const READING = { recipe: RECIPE, unclear: [0] };
const READ: RecipeResult = { ok: true, value: READING, cost: COST };

type Part = readonly [string, File | string];

/** A form's part named picture: a file that holds this text. */
function picturePart(text = 'one'): Part {
  return ['picture', new File([text], 'lantern-soup.jpg')];
}

/** A form with these parts, in order, each a name with a file or text. */
function formOf(...parts: readonly Part[]): FormData {
  const form = new FormData();
  for (const [name, value] of parts) form.append(name, value);
  return form;
}

/**
 * Sends a body to the reading's path as Alex, marked same-origin as our own
 * page's requests are, because csrf checks a form (SEC-4).
 */
async function send(
  app: AppType,
  body: FormData | Buffer<ArrayBuffer> | string,
  headers: Readonly<Record<string, string>> = {},
): Promise<Response> {
  return app.request(READING_PATH, {
    method: 'POST',
    body,
    headers: {
      ...ALEX_HEADERS,
      'Sec-Fetch-Site': 'same-origin',
      ...headers,
    },
  });
}

/**
 * An app whose reader is a stand-in that answers this, the lines that it logs,
 * and the files of each reading, each by the text that it holds.
 */
async function openApp(result: RecipeResult = READ) {
  const { log, lines } = captureLogs('debug');
  const readings: string[][] = [];
  const app = await createTestApp({
    log,
    readRecipe: (files) => {
      readings.push(files.map((file) => Buffer.from(file).toString()));
      return Promise.resolve(result);
    },
  });
  return { app, lines, readings };
}

/** A refusal's status and its Problem Details, raw, once its media type is checked. */
async function readRefusal(response: Response) {
  return { status: response.status, problem: await readProblem(response) };
}

/** The refusal a test expects, with a detail only when one is given. */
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

describe('POST /api/recipes/reading', () => {
  it.each([
    { texts: ['one'] },
    { texts: ['two', 'one'] },
    { texts: ['six', 'five', 'four', 'three', 'two', 'one'] },
  ])(
    'has the pictures $texts read once, in that order, and answers the recipe',
    async ({ texts }) => {
      const { app, readings } = await openApp();

      const response = await send(app, formOf(...texts.map(picturePart)));

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual(READING);
      expect(readings).toEqual([texts]);
    },
  );

  it.each([
    { what: 'with nothing in it', parts: [] },
    {
      what: 'with seven pictures',
      parts: Array.from({ length: 7 }, () => picturePart()),
    },
    {
      what: 'with a text in place of a picture',
      parts: [['picture', 'lantern-soup.jpg']],
    },
    {
      what: 'with a text beside a picture',
      parts: [picturePart(), ['picture', 'lantern-soup.jpg']],
    },
    {
      what: 'with a file under another name',
      parts: [['photo', new File(['one'], 'lantern-soup.jpg')]],
    },
    {
      what: 'with a file under another name beside a picture',
      parts: [picturePart(), ['photo', new File(['two'], 'lantern-soup.jpg')]],
    },
  ] as { what: string; parts: Part[] }[])(
    'answers a form $what with the 400 problem, and reads nothing',
    async ({ parts }) => {
      const { app, readings } = await openApp();

      const response = await send(app, formOf(...parts));

      expect(await readRefusal(response)).toEqual(
        refusal(response, 400, 'Bad Request', NOT_A_PICTURE_FORM),
      );
      expect(readings).toEqual([]);
    },
  );

  it('answers JSON with the 400 problem, and reads nothing', async () => {
    const { app, readings } = await openApp();

    const response = await send(app, '{"picture":"lantern-soup.jpg"}', {
      'Content-Type': 'application/json',
    });

    expect(await readRefusal(response)).toEqual(
      refusal(response, 400, 'Bad Request', NOT_A_PICTURE_FORM),
    );
    expect(readings).toEqual([]);
  });

  // Zeros, which are no form. Hono's validator refuses them before ours can say
  // why, and the limit comes before either.
  it.each([
    { size: LARGEST_BODY, status: 400, title: 'Bad Request' },
    { size: LARGEST_BODY + 1, status: 413, title: 'Payload Too Large' },
  ])(
    "answers a body of $size bytes that can't be read as a form with a $status problem",
    async ({ size, status, title }) => {
      const { app, readings } = await openApp();

      const response = await send(app, Buffer.alloc(size), {
        'Content-Type': 'multipart/form-data; boundary=x',
      });

      expect(await readRefusal(response)).toEqual(
        refusal(response, status, title),
      );
      expect(readings).toEqual([]);
    },
  );

  it.each([
    {
      error: 'too-long',
      status: 413,
      title: 'Payload Too Large',
      detail: 'The pictures are too long. Send the part with the recipe.',
    },
    {
      error: 'not-a-picture',
      status: 415,
      title: 'Unsupported Media Type',
      detail: "A picture isn't a JPG or a PNG that can be read.",
    },
    {
      error: 'no-recipe',
      status: 422,
      title: 'Unprocessable Entity',
      detail: "The pictures don't show a recipe.",
    },
    {
      error: 'try-again',
      status: 502,
      title: 'Bad Gateway',
      detail: "The recipe couldn't be read this time. Try again.",
    },
    {
      error: 'not-for-now',
      status: 503,
      title: 'Service Unavailable',
      detail: "Recipes can't be read for now. The server's log says why.",
    },
  ] as const)(
    'answers $error with the $status problem',
    async ({ error, status, title, detail }) => {
      const { app } = await openApp({ ok: false, error });

      const response = await send(app, formOf(picturePart()));

      expect(await readRefusal(response)).toEqual(
        refusal(response, status, title, detail),
      );
    },
  );

  it('says which setting is missing on a server without a key', async () => {
    const app = await createTestApp();

    const response = await send(app, formOf(picturePart()));

    expect(await readRefusal(response)).toEqual(
      refusal(
        response,
        503,
        'Service Unavailable',
        'Set RECIPE_API_KEY on the server to read recipes from pictures.',
      ),
    );
  });

  // Compared raw, so that a file's name or a word of the recipe would fail
  // (SEC-7).
  it('puts on the request line how many pictures there were and what the answer cost, and logs nothing else', async () => {
    const { app, lines } = await openApp();

    const response = await send(app, formOf(picturePart(), picturePart()));

    expect(lines).toEqual([
      {
        level: 'info',
        requestId: response.headers.get('X-Request-Id'),
        user: 'alex',
        pictures: 2,
        ...COST,
        method: 'POST',
        path: READING_PATH,
        status: 200,
        durationMs: ANY_NUMBER,
        msg: 'request completed',
      },
    ]);
  });

  it('logs an error for the log once, with what the answer cost', async () => {
    const { app, lines } = await openApp({
      ok: false,
      error: 'try-again',
      cause: new Error('Claude stopped with refusal'),
      cost: COST,
    });

    await send(app, formOf(picturePart()));

    expect(lines).toMatchObject([
      {
        level: 'warn',
        user: 'alex',
        pictures: 1,
        ...COST,
        err: { message: 'Claude stopped with refusal' },
        msg: 'recipe not read',
      },
      { level: 'info', pictures: 1, ...COST, status: 502 },
    ]);
    expect(lines).toHaveLength(2);
  });

  it('logs the request line alone for a problem that has no error', async () => {
    const { app, lines } = await openApp({ ok: false, error: 'too-long' });

    const response = await send(app, formOf(picturePart()));

    expect(lines).toEqual([
      {
        level: 'info',
        requestId: response.headers.get('X-Request-Id'),
        user: 'alex',
        pictures: 1,
        method: 'POST',
        path: READING_PATH,
        status: 413,
        durationMs: ANY_NUMBER,
        msg: 'request completed',
      },
    ]);
  });

  it('answers a request without a login with the 401 problem, and reads nothing', async () => {
    const { app, readings } = await openApp();

    const response = await app.request(READING_PATH, {
      method: 'POST',
      body: formOf(picturePart()),
      headers: { 'Sec-Fetch-Site': 'same-origin' },
    });

    expect(await readRefusal(response)).toMatchObject({ status: 401 });
    expect(readings).toEqual([]);
  });

  // Each reading is paid for, so no other site may have one of us send it.
  it.each([
    { what: 'that says nothing of where it comes from', headers: {} },
    {
      what: "from another site's page",
      headers: {
        Origin: 'https://attacker.example',
        'Sec-Fetch-Site': 'cross-site',
      },
    },
  ])(
    'answers a form $what with the 403 problem, and reads nothing',
    async ({ headers }) => {
      const { app, readings } = await openApp();

      const response = await app.request(
        `http://homehub.example.ts.net${READING_PATH}`,
        {
          method: 'POST',
          body: formOf(picturePart()),
          headers: { ...ALEX_HEADERS, ...headers },
        },
      );

      expect(await readRefusal(response)).toEqual(
        refusal(response, 403, 'Forbidden'),
      );
      expect(readings).toEqual([]);
    },
  );

  it('ends the reading when its phone leaves', async () => {
    const phone = new AbortController();
    const signals: AbortSignal[] = [];
    const app = await createTestApp({
      readRecipe: (_files, signal) => {
        signals.push(signal);
        phone.abort();
        return Promise.resolve({ ok: false, error: 'try-again' });
      },
    });

    await app.request(READING_PATH, {
      method: 'POST',
      body: formOf(picturePart()),
      headers: { ...ALEX_HEADERS, 'Sec-Fetch-Site': 'same-origin' },
      signal: phone.signal,
    });

    expect(signals.map(({ aborted }) => aborted)).toEqual([true]);
  });

  it('answers the recipe of a real picture, by way of the real reader', async () => {
    const asked: unknown[] = [];
    const answer = {
      recipe: { ...RECIPE, ingredients: [{ ...INGREDIENT, isUnclear: true }] },
    };
    const askClaude = createAskClaude(
      { apiKey: 'sk-made-up', model: 'claude-made-up' },
      async (input, init) => {
        asked.push(await new Request(input, init).json());
        return Response.json({
          model: COST.model,
          stop_reason: 'end_turn',
          content: [{ type: 'text', text: JSON.stringify(answer) }],
          usage: {
            input_tokens: COST.inputTokens,
            output_tokens: COST.outputTokens,
          },
        });
      },
    );
    const app = await createTestApp({
      readRecipe: createReadRecipe(askClaude),
    });
    const png = await sharp({
      create: { width: 30, height: 20, channels: 3, background: 'white' },
    })
      .png()
      .toBuffer();

    const response = await send(
      app,
      formOf(['picture', new File([Buffer.from(png)], 'card.png')]),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(READING);
    expect(asked).toMatchObject([
      {
        messages: [
          {
            content: [
              { source: { data: expect.stringMatching(/^\/9j\//) as unknown } },
              { text: 'Read the recipe in these pictures.' },
            ],
          },
        ],
      },
    ]);
  });
});
