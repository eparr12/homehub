import { z } from 'zod';

/**
 * The shopping session that's on, as this device reads it from a pull, and
 * keeps it (TS-5): each field read by its type alone, for the reasons that
 * local-item.ts gives. A field it doesn't know is dropped, where a row's is
 * kept, because every pull brings the session whole again (ADR-0017), and so
 * brings the field to the version that knows it.
 */
export const localSessionSchema = z.object({
  id: z.string().min(1),
  storeId: z.string(),
  expiresAt: z.string(),
});

export type LocalSession = z.infer<typeof localSessionSchema>;
