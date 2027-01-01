import { z } from 'zod';

const MESSAGES_URL = 'https://api.anthropic.com/v1/messages';
const API_VERSION = '2026-10-21';
// Several times what the longest recipe takes, with what Claude thinks first.
const MAX_ANSWER_TOKENS = 16_000;
const ANSWER_TIMEOUT_MS = 120_000;
// Enough for what the API says is wrong.
const MAX_LOGGED_LENGTH = 300;
const KEY_IN_THE_LOG = '[the key]';

const HTTP_OK = 200;
const HTTP_INTERNAL_SERVER_ERROR = 500;
// Of the statuses below 500, the ones that the same request can get past later:
// a timeout, a conflict and a rate limit.
const PASSING_STATUSES: readonly number[] = [408, 409, 429];

/** What createAskClaude needs from its caller (TS-11). */
export interface ClaudeAccess {
  readonly apiKey: string;
  readonly model: string;
}

/** One question for Claude. */
export interface ClaudeQuestion {
  /** What Claude does, and how: the system prompt. */
  readonly instructions: string;
  /** JPEGs, in their order. */
  readonly pictures: readonly Buffer[];
  /** What stands after the pictures. */
  readonly text: string;
  /** The JSON Schema that the answer has to fit. */
  readonly answerSchema: object;
}

/** What an answer cost. */
export interface ClaudeCost {
  readonly model: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
}

/**
 * Why there's no answer: the same question can get one in a moment, or it can't
 * before someone changes something, such as the key.
 */
export type ClaudeProblem = 'try-again' | 'not-for-now';

/** What came of a question (TS-7). */
export type ClaudeAnswer =
  | {
      readonly ok: true;
      /** The answer's JSON, which the caller checks (TS-5). */
      readonly value: unknown;
      readonly cost: ClaudeCost;
    }
  | {
      readonly ok: false;
      readonly error: ClaudeProblem;
      /** For the log. It never has a word of the answer or the key (SEC-7). */
      readonly cause: Error;
      /** When the answer that's of no use was paid for. */
      readonly cost?: ClaudeCost;
    };

/** Asks Claude one question, once. It never rejects. */
export type AskClaude = (
  question: ClaudeQuestion,
  signal: AbortSignal,
) => Promise<ClaudeAnswer>;

// As much of the API's message as is read. A field that it doesn't know is
// dropped, because the API can add one at any time.
const messageSchema = z.object({
  model: z.string(),
  stop_reason: z.string().nullable(),
  content: z.array(z.object({ type: z.string(), text: z.string().optional() })),
  usage: z.object({ input_tokens: z.int(), output_tokens: z.int() }),
});

const refusalSchema = z.object({
  error: z.object({ type: z.string(), message: z.string() }),
});

/**
 * Creates askClaude over Claude's Messages API
 * (https://platform.claude.com/docs/en/api/messages), by plain fetch (ADR-0018).
 */
export function createAskClaude(
  { apiKey, model }: ClaudeAccess,
  fetch: typeof globalThis.fetch,
): AskClaude {
  async function request(question: ClaudeQuestion, signal: AbortSignal) {
    const response = await fetch(MESSAGES_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'anthropic-version': API_VERSION,
        'content-type': 'application/json',
      },
      body: JSON.stringify(writeRequest(model, question)),
      // A redirect would take the key and the pictures to another address.
      redirect: 'manual',
      signal: AbortSignal.any([signal, AbortSignal.timeout(ANSWER_TIMEOUT_MS)]),
    });
    return { status: response.status, body: await response.text() };
  }

  return async (question, signal) => {
    try {
      const { status, body } = await request(question, signal);
      if (status === HTTP_OK) return readAnswer(body);
      return {
        ok: false,
        error: canPass(status) ? 'try-again' : 'not-for-now',
        cause: new Error(
          `Claude answered ${String(status)}${describeRefusal(body, apiKey)}`,
        ),
      };
    } catch (error) {
      return {
        ok: false,
        error: 'try-again',
        cause: new Error("Claude didn't answer", { cause: toError(error) }),
      };
    }
  };
}

/**
 * The body of the request. It has no field more, such as an effort, because
 * not every model takes each.
 */
function writeRequest(
  model: string,
  { instructions, pictures, text, answerSchema }: ClaudeQuestion,
) {
  return {
    model,
    max_tokens: MAX_ANSWER_TOKENS,
    system: instructions,
    messages: [
      {
        role: 'user',
        content: [
          ...pictures.map((picture) => ({
            type: 'image',
            source: {
              type: 'base64',
              media_type: 'image/jpeg',
              data: picture.toString('base64'),
            },
          })),
          { type: 'text', text },
        ],
      },
    ],
    output_config: { format: { type: 'json_schema', schema: answerSchema } },
  };
}

/** Takes the answer's JSON out of a message, unless it isn't whole. */
function readAnswer(body: string): ClaudeAnswer {
  const message = messageSchema.safeParse(parseJson(body));
  if (!message.success) {
    return {
      ok: false,
      error: 'try-again',
      // Zod's error says where the message differs, and never what's there.
      cause: new Error("Claude's answer is no message", {
        cause: message.error,
      }),
    };
  }
  const { stop_reason: stopReason, content, usage } = message.data;
  const cost = {
    model: message.data.model,
    inputTokens: usage.input_tokens,
    outputTokens: usage.output_tokens,
  };
  const failed = (problem: string): ClaudeAnswer => ({
    ok: false,
    error: 'try-again',
    cause: new Error(problem),
    cost,
  });
  if (stopReason !== 'end_turn') {
    return failed(`Claude stopped with ${String(stopReason)}`);
  }
  // It can stand after a thinking block.
  const text = content.find(({ type }) => type === 'text')?.text;
  if (text === undefined) return failed("Claude's answer has no text");
  const value = parseJson(text);
  if (value === undefined) return failed("Claude's answer isn't JSON");
  return { ok: true, value, cost };
}

function canPass(status: number): boolean {
  return (
    PASSING_STATUSES.includes(status) || status >= HTTP_INTERNAL_SERVER_ERROR
  );
}

/** What the API says is wrong, or nothing when the body isn't the API's. */
function describeRefusal(body: string, apiKey: string): string {
  const refusal = refusalSchema.safeParse(parseJson(body));
  if (!refusal.success) return '';
  const { type, message } = refusal.data.error;
  // The key goes first, so that the cut leaves no part of it.
  const logged = message
    .replaceAll(apiKey, KEY_IN_THE_LOG)
    .slice(0, MAX_LOGGED_LENGTH);
  return `: ${type}, ${logged}`;
}

/** Reads JSON, or answers undefined, which no JSON is. */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // Without the parser's message, which quotes the text (SEC-7).
    return undefined;
  }
}

/**
 * An error for the log, which writes no cause that isn't one. A request whose
 * phone has left is aborted with a text.
 */
function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}
