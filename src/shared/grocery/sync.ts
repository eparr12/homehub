import { z } from 'zod';
import { groceryIntentSchema } from './intents.ts';

/**
 * The most mutations one push carries. The server caps an /api body at
 * 100 KiB, and 25 of the largest mutation the intent schema returns take
 * 94,915 bytes as JSON, so no batch is too big to send, and a client can
 * always send its oldest 25 entries. It can grow, once the batch is worked
 * out again, but never shrink, because a client may already send 25.
 */
export const MAX_PUSH_MUTATIONS = 25;

/**
 * The reason a push gives an entry the intent schema can't read, such as a
 * newer app's intent that an older server meets after a rollback. It isn't one
 * of REJECTION_REASONS, which lists what the reducers return.
 */
export const INVALID_MUTATION_REASON = 'invalid-mutation';

// Digits alone, with no sign, space, fraction, exponent or leading zero.
// z.coerce.number() would read '' and ' ' as 0, which would turn a client's
// bug into a pull of everything, and Number() reads '1.0' as 1 and '0x10' as
// 16. No multiline flag, which would let $ match before a line break.
const VERSION_DIGITS = /^(?:0|[1-9]\d*)$/;

// Each entry is read by itself, and one the intent schema refuses becomes
// null in its place, where the array would otherwise refuse the whole batch:
// SYNC-9 never retries a 4xx, so one unreadable entry would strand every other
// change in a phone's outbox. catch() takes only what the schema returns, so
// nullable() is there for null's type.
const pushEntrySchema = groceryIntentSchema.nullable().catch(null);

/**
 * What a push sends: 1 to MAX_PUSH_MUTATIONS entries, in the order the outbox
 * holds them, each an intent, or null where the intent schema can't read one,
 * which the push answers as rejected with INVALID_MUTATION_REASON. The cap
 * counts every entry, readable or not. A body that isn't a batch at all is
 * refused whole, and a field it doesn't know is dropped (SYNC-10).
 */
export const pushRequestSchema = z
  .object({
    mutations: z
      .array(pushEntrySchema)
      .min(1)
      .max(MAX_PUSH_MUTATIONS)
      .readonly(),
  })
  .readonly();

export type PushRequest = z.infer<typeof pushRequestSchema>;

// A query string is text, so a version arrives as digits and comes out as a
// number, no larger than Number.MAX_SAFE_INTEGER. One that's given twice is
// refused, because Hono's validator hands it over as an array.
const versionSchema = z
  .string()
  .regex(VERSION_DIGITS)
  .transform(Number)
  .pipe(z.int());

/**
 * What a pull sends: since, the version the client has every change of an
 * item up to, and catalogSince and storesSince, the same for the staples and
 * for the stores, from a client that asks for them too. A missing since is
 * refused. A missing one of the others stays missing, and never reads as 0,
 * because a client that sends none is an app from before them, which can't
 * read one. A field it doesn't know is dropped.
 */
export const pullQuerySchema = z
  .object({
    since: versionSchema,
    catalogSince: versionSchema.optional(),
    storesSince: versionSchema.optional(),
  })
  .readonly();
