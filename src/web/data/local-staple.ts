import { z } from 'zod';

/**
 * A staple as this device reads it from a pull, and keeps it (TS-5): each
 * field read by its type alone, and the whole of it kept, for the reasons
 * that local-item.ts gives. The placement is text, because a newer server may
 * send one that this version doesn't know, which rankStaples ranks by its
 * score.
 */
export const localStapleSchema = z.looseObject({
  id: z.string().min(1),
  name: z.string(),
  category: z.string(),
  purchaseCount: z.number(),
  lastPurchasedAt: z.string().nullable(),
  placement: z.string(),
});

export type LocalStaple = z.infer<typeof localStapleSchema>;
