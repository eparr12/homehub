import { z } from 'zod';

/**
 * A store as this device reads it from a pull, and keeps it (TS-5): each field
 * read by its type alone, and the whole of it kept, for the reasons that
 * local-item.ts gives. The aisles are text, because a newer server may send one
 * that this version doesn't know.
 */
export const localStoreSchema = z.looseObject({
  id: z.string().min(1),
  name: z.string(),
  aisleOrder: z.array(z.string()).readonly(),
  isDeleted: z.boolean(),
});

export type LocalStore = z.infer<typeof localStoreSchema>;
