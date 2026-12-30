import { z } from 'zod';

/**
 * A grocery item as this device reads it from a pull, and keeps it (TS-5).
 *
 * Read loosely and kept whole: a phone keeps its version of the app until
 * Reload is tapped, so after every deploy it meets a newer server's rows. So
 * each of the shared item's fields has a rule for its type and nothing more,
 * with no limit, pattern, trim or coercion, and a field it doesn't know is
 * kept, because the device couldn't get it back once its cursor had moved
 * on. Only a row this version can't use at all is refused, such as one with
 * a third status. Never parse a LocalItem with groceryItemSchema, which would
 * refuse a new category on every pull and drop a new field (SYNC-10).
 */
export const localItemSchema = z.looseObject({
  id: z.string().min(1),
  name: z.string(),
  category: z.string(),
  quantity: z.number(),
  notes: z.string(),
  status: z.enum(['needed', 'purchased']),
  addedBy: z.string(),
  device: z.string(),
  addedAt: z.string(),
  updatedAt: z.string(),
  purchasedAt: z.string().nullable(),
  isDeleted: z.boolean(),
  // Missing for any store, as in every item from before the stores.
  storeId: z.string().optional(),
});

export type LocalItem = z.infer<typeof localItemSchema>;
