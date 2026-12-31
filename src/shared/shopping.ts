import { z } from 'zod';
import { deviceSchema, idSchema } from './grocery/fields.ts';

/**
 * What POST /api/shopping/start takes. The phone makes the session's ID (TS-9),
 * so that it can end a session whose start it never got an answer to. Nothing
 * in it says who shops: the server takes that from the request's identity
 * (SEC-3). A field it doesn't know is dropped (SYNC-10).
 */
export const startShoppingSchema = z
  .object({
    id: idSchema,
    /** The store, which the server may not have heard of yet. */
    storeId: idSchema,
    device: deviceSchema,
  })
  .readonly();

export type StartShopping = z.infer<typeof startShoppingSchema>;

/**
 * What POST /api/shopping/end takes: the session's ID, so that an end that
 * comes late never ends a later session. A field it doesn't know is dropped.
 */
export const endShoppingSchema = z.object({ id: idSchema }).readonly();

/**
 * The shopping session that's on, as a pull carries it. It says where, and
 * neither who nor on which phone.
 */
export interface ShoppingSession {
  readonly id: string;
  readonly storeId: string;
  /**
   * When it runs out, as an instant, unless it's ended before or its phone's
   * next push renews it.
   */
  readonly expiresAt: string;
}
