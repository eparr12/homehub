// A service can ask each client for a User-Agent of its own, as the National
// Weather Service does, and it can be anything. Ours has no link, because each
// address says where the home is, and nobody outside should see that beside
// this public repo (GIT-7).
const USER_AGENT = 'HomeHub family dashboard';

const REQUEST_TIMEOUT_MS = 20_000;

/** A request to a service outside, and how to read its answer. */
export interface Question<T> {
  /** What it asks for, as an error calls it, such as The alerts. */
  readonly what: string;
  readonly url: string;
  /** The media type to ask for, or undefined to take what comes. */
  readonly accept?: string;
  /** Makes what was asked for of the answer's body, or throws. */
  readonly read: (body: Buffer) => T | Promise<T>;
}

/**
 * Asks a service outside. It rejects when the answer can't be had or read, with
 * an error that says what was asked and never where, because that's where the
 * home is and the error goes to the log (SEC-7).
 */
export type Ask = <T>(question: Question<T>, signal: AbortSignal) => Promise<T>;

/** Creates the one way that the weather's sources ask their services. */
export function createAsk(fetch: typeof globalThis.fetch): Ask {
  async function request(
    url: string,
    accept: string | undefined,
    signal: AbortSignal,
  ) {
    const response = await fetch(url, {
      headers: {
        'User-Agent': USER_AGENT,
        ...(accept !== undefined && { Accept: accept }),
      },
      // A redirect would lead to an address that nobody checked. Unfollowed,
      // it's an answer that isn't a 2xx.
      redirect: 'manual',
      signal: AbortSignal.any([
        signal,
        AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      ]),
    });
    const { ok: isOk, status } = response;
    return { isOk, status, body: Buffer.from(await response.arrayBuffer()) };
  }

  return async ({ what, url, accept, read }, signal) => {
    const { isOk, status, body } = await request(url, accept, signal).catch(
      (error: unknown) => {
        throw new Error(`${what} didn't answer`, { cause: error });
      },
    );
    if (!isOk) throw new Error(`${what} answered ${String(status)}`);
    try {
      return await read(body);
    } catch (error) {
      throw new Error(`${what} can't be read`, { cause: error });
    }
  };
}
