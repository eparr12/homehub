import { pino } from 'pino';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type ClaudeQuestion, createAskClaude } from './claude.ts';

// Made up, and nobody's.
const API_KEY = 'sk-made-up-0123456789';

const QUESTION: ClaudeQuestion = {
  instructions: 'You read labels.',
  pictures: [Buffer.from([0xff, 0xd8, 0xff]), Buffer.from([0, 1])],
  text: 'Read these.',
  answerSchema: { type: 'object', properties: {} },
};

// As the API answers, with more than is read of it.
const MESSAGE = {
  id: 'msg_made_up',
  type: 'message',
  role: 'assistant',
  model: 'claude-made-up-1',
  content: [{ type: 'text', text: '{"label":"Plum jam"}' }],
  stop_reason: 'end_turn',
  stop_sequence: null,
  usage: {
    input_tokens: 5234,
    output_tokens: 1875,
    cache_read_input_tokens: 0,
  },
};
const COST = {
  model: 'claude-made-up-1',
  inputTokens: 5234,
  outputTokens: 1875,
};

type Answer = (request: Request) => Response | Promise<Response>;

/** Answers with a message that differs from MESSAGE by this. */
function message(change: object = {}): Answer {
  return () => Response.json({ ...MESSAGE, ...change });
}

/** Answers with an error as the API writes one. */
function refusal(status: number, type: string, text: string): Answer {
  return () =>
    Response.json(
      { type: 'error', error: { type, message: text }, request_id: 'req_402' },
      { status },
    );
}

/** Never answers, and rejects as fetch does once the request's signal aborts. */
function hang({ signal }: Request): Promise<Response> {
  return new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => {
      reject(signal.reason as Error);
    });
  });
}

/**
 * Asks QUESTION of a stand-in for the API. Returns each request that it got,
 * and what came of the question, with the error as the log would write it: its
 * message, then that of each cause.
 */
async function ask(
  answer: Answer,
  signal: AbortSignal = new AbortController().signal,
) {
  const requests: Request[] = [];
  const askClaude = createAskClaude(
    { apiKey: API_KEY, model: 'claude-made-up' },
    async (input, init) => {
      const request = new Request(input, init);
      requests.push(request);
      return answer(request);
    },
  );
  const result = await askClaude(QUESTION, signal);
  if (result.ok) return { requests, result };
  const cause = pino.stdSerializers.err(result.cause).message;
  return { requests, result: { ...result, cause } };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('createAskClaude', () => {
  // Compared whole, because a field more, such as an effort, is one that some
  // model refuses, and because no login or name may be in it.
  it('sends the instructions, the pictures in their order with the text after them, and the schema, and nothing else', async () => {
    const { requests } = await ask(message());

    const sent = await Promise.all(
      requests.map(async (request) => ({
        method: request.method,
        url: request.url,
        redirect: request.redirect,
        headers: Object.fromEntries(request.headers),
        body: await request.json(),
      })),
    );
    expect(sent).toEqual([
      {
        method: 'POST',
        url: 'https://api.anthropic.com/v1/messages',
        redirect: 'manual',
        headers: {
          authorization: 'Bearer sk-made-up-0123456789',
          'anthropic-version': '2026-10-21',
          'content-type': 'application/json',
        },
        body: {
          model: 'claude-made-up',
          max_tokens: 16000,
          system: 'You read labels.',
          messages: [
            {
              role: 'user',
              content: [
                {
                  type: 'image',
                  source: {
                    type: 'base64',
                    media_type: 'image/jpeg',
                    data: '/9j/',
                  },
                },
                {
                  type: 'image',
                  source: {
                    type: 'base64',
                    media_type: 'image/jpeg',
                    data: 'AAE=',
                  },
                },
                { type: 'text', text: 'Read these.' },
              ],
            },
          ],
          output_config: {
            format: {
              type: 'json_schema',
              schema: { type: 'object', properties: {} },
            },
          },
        },
      },
    ]);
  });

  it.each([
    { what: 'alone', content: MESSAGE.content },
    {
      what: 'after a thinking block',
      content: [
        { type: 'thinking', thinking: '', signature: 'c2lnbmVk' },
        ...MESSAGE.content,
      ],
    },
  ])(
    'answers with the JSON of a text block that stands $what, and with what it cost',
    async ({ content }) => {
      const { result } = await ask(message({ content }));

      expect(result).toEqual({
        ok: true,
        value: { label: 'Plum jam' },
        cost: COST,
      });
    },
  );

  // The answer can be whole even so, but nothing says that it is.
  it.each([
    'max_tokens',
    'stop_sequence',
    'tool_use',
    'pause_turn',
    'refusal',
    'model_context_window_exceeded',
    'schema_enforcement_failed',
    'server_timeout',
    'a_new_reason',
    null,
  ])(
    'says to try again after an answer that stopped with %s, which was paid for',
    async (stopReason) => {
      const { result } = await ask(message({ stop_reason: stopReason }));

      expect(result).toEqual({
        ok: false,
        error: 'try-again',
        cause: `Claude stopped with ${String(stopReason)}`,
        cost: COST,
      });
    },
  );

  // The error's whole text, so that a word of the answer fails (SEC-7).
  it.each([
    {
      what: 'text that is cut short',
      content: [{ type: 'text', text: '{"label":"Plum' }],
      cause: "Claude's answer isn't JSON",
    },
    {
      what: 'text that is no JSON',
      content: [{ type: 'text', text: 'Plum jam' }],
      cause: "Claude's answer isn't JSON",
    },
    {
      what: 'no text',
      content: [{ type: 'thinking', thinking: 'Plum', signature: 'c2lnbmVk' }],
      cause: "Claude's answer has no text",
    },
    { what: 'nothing', content: [], cause: "Claude's answer has no text" },
  ])(
    'says to try again after an answer with $what, which was paid for, and never quotes it',
    async ({ content, cause }) => {
      const { result } = await ask(message({ content }));

      expect(result).toEqual({
        ok: false,
        error: 'try-again',
        cause,
        cost: COST,
      });
    },
  );

  it.each([
    { what: 'a page', body: '<p>Plum jam</p>' },
    { what: 'nothing', body: '' },
    { what: 'JSON of another kind', body: '{"label":"Plum jam"}' },
  ])(
    'says to try again after a 200 with $what in place of a message, and never quotes it',
    async ({ body }) => {
      const { result } = await ask(() => new Response(body));

      expect(result).toEqual({
        ok: false,
        error: 'try-again',
        cause: expect.stringMatching(
          /^Claude's answer is no message: (?!.*Plum)/s,
        ) as unknown,
      });
    },
  );

  it.each([
    { status: 408, type: 'timeout_error', error: 'try-again' },
    { status: 409, type: 'conflict_error', error: 'try-again' },
    { status: 429, type: 'rate_limit_error', error: 'try-again' },
    { status: 500, type: 'api_error', error: 'try-again' },
    { status: 502, type: 'api_error', error: 'try-again' },
    { status: 504, type: 'timeout_error', error: 'try-again' },
    { status: 529, type: 'overloaded_error', error: 'try-again' },
    { status: 400, type: 'invalid_request_error', error: 'not-for-now' },
    { status: 401, type: 'authentication_error', error: 'not-for-now' },
    { status: 402, type: 'billing_error', error: 'not-for-now' },
    { status: 403, type: 'permission_error', error: 'not-for-now' },
    { status: 404, type: 'not_found_error', error: 'not-for-now' },
    { status: 413, type: 'request_too_large', error: 'not-for-now' },
    { status: 499, type: 'a_new_error', error: 'not-for-now' },
  ])(
    'says $error after a $status, asks no second time, and gives its words to the log',
    async ({ status, type, error }) => {
      const { requests, result } = await ask(
        refusal(status, type, 'Something is wrong.'),
      );

      expect(result).toEqual({
        ok: false,
        error,
        cause: `Claude answered ${String(status)}: ${type}, Something is wrong.`,
      });
      expect(requests).toHaveLength(1);
    },
  );

  it.each([
    {
      what: 'a redirect',
      answer: () =>
        new Response(null, {
          status: 307,
          headers: { Location: 'https://attacker.example' },
        }),
      error: 'not-for-now',
      cause: 'Claude answered 307',
    },
    {
      what: 'a 201, though it has a message',
      answer: () => Response.json(MESSAGE, { status: 201 }),
      error: 'not-for-now',
      cause: 'Claude answered 201',
    },
    {
      what: 'a 502 with a page for its body',
      answer: () => new Response('<p>Bad gateway</p>', { status: 502 }),
      error: 'try-again',
      cause: 'Claude answered 502',
    },
    {
      what: 'a 503 with nothing for its body',
      answer: () => new Response(null, { status: 503 }),
      error: 'try-again',
      cause: 'Claude answered 503',
    },
  ])(
    'says $error after $what, by its status alone',
    async ({ answer, error, cause }) => {
      const { result } = await ask(answer);

      expect(result).toEqual({ ok: false, error, cause });
    },
  );

  it("cuts the API's message at 300 characters", async () => {
    const { result } = await ask(
      refusal(400, 'invalid_request_error', `${'a'.repeat(300)}b`),
    );

    expect(result).toMatchObject({
      cause: `Claude answered 400: invalid_request_error, ${'a'.repeat(300)}`,
    });
  });

  // In the second one the cut would go through the key and leave its start.
  it.each([
    {
      where: 'twice',
      text: `${API_KEY} is no key, so send another than ${API_KEY}.`,
      logged: '[the key] is no key, so send another than [the key].',
    },
    {
      where: 'where the message is cut',
      text: `${'a'.repeat(290)}${API_KEY}`,
      logged: `${'a'.repeat(290)}[the key]`,
    },
  ])(
    "takes the key out of the API's message when it's there $where",
    async ({ text, logged }) => {
      const { result } = await ask(refusal(401, 'authentication_error', text));

      expect(result).toMatchObject({
        cause: `Claude answered 401: authentication_error, ${logged}`,
      });
    },
  );

  it.each([
    {
      what: 'there is no connection',
      answer: () =>
        Promise.reject(
          new TypeError('fetch failed', { cause: new Error('ECONNREFUSED') }),
        ),
      cause: "Claude didn't answer: fetch failed: ECONNREFUSED",
    },
    {
      what: 'the answer is cut short',
      answer: () => {
        const body = new ReadableStream({
          start: (controller) => {
            controller.error(new TypeError('terminated'));
          },
        });
        return new Response(body);
      },
      cause: "Claude didn't answer: terminated",
    },
  ])('says to try again when $what', async ({ answer, cause }) => {
    const { result } = await ask(answer);

    expect(result).toEqual({ ok: false, error: 'try-again', cause });
  });

  // No timer of Vitest's moves AbortSignal.timeout().
  it('says to try again when no answer has come after two minutes', async () => {
    const timer = new AbortController();
    const startTimer = vi
      .spyOn(AbortSignal, 'timeout')
      .mockReturnValue(timer.signal);

    const asking = ask(hang);
    timer.abort(new DOMException('It took too long', 'TimeoutError'));
    const { result } = await asking;

    expect(startTimer.mock.calls).toEqual([[120_000]]);
    expect(result).toEqual({
      ok: false,
      error: 'try-again',
      cause: "Claude didn't answer: It took too long",
    });
  });

  // @hono/node-server gives a request's signal a text for its reason, which is
  // no Error, and pino writes no cause that isn't one.
  it('ends the request when its phone leaves, and says so to the log', async () => {
    const phone = new AbortController();

    const asking = ask(hang, phone.signal);
    phone.abort('Client connection prematurely closed.');
    const { requests, result } = await asking;

    expect(requests.map(({ signal }) => signal.aborted)).toEqual([true]);
    expect(result).toEqual({
      ok: false,
      error: 'try-again',
      cause: "Claude didn't answer: Client connection prematurely closed.",
    });
  });
});
