import { z } from 'zod';
import {
  categorySchema,
  deviceSchema,
  idSchema,
  instantSchema,
  nameSchema,
  notesSchema,
  quantitySchema,
} from './fields.ts';

// What every intent carries. None says who made it: the reducer takes that
// from its caller, and the server passes the short name from the request's
// identity (SEC-3).
const commonFields = {
  // Made by the client; the server applies each one at most once (SYNC-4).
  mutationId: idSchema,
  // The item's ID, or the staple's in an intent for a staple.
  itemId: idSchema,
  occurredAt: instantSchema,
  device: deviceSchema,
};

/**
 * One change to the grocery list or to a staple, as the outbox holds it and
 * the server applies it: an intent, never a whole row (SYNC-2). A field it
 * doesn't know is dropped, not refused, so an older server can take an intent
 * from a newer app (SYNC-10).
 */
export const groceryIntentSchema = z
  .discriminatedUnion('intent', [
    z.object({
      intent: z.literal('AddItem'),
      ...commonFields,
      name: nameSchema,
      category: categorySchema,
      quantity: quantitySchema,
      notes: notesSchema,
    }),
    z.object({ intent: z.literal('MarkPurchased'), ...commonFields }),
    z.object({ intent: z.literal('NeedAgain'), ...commonFields }),
    z.object({
      intent: z.literal('SetQuantity'),
      ...commonFields,
      quantity: quantitySchema,
    }),
    z.object({
      intent: z.literal('EditNotes'),
      ...commonFields,
      notes: notesSchema,
    }),
    z.object({ intent: z.literal('DeleteItem'), ...commonFields }),
    // Last, so that AddItem stays first: sync.test.ts sizes the largest
    // mutation from it.
    z.object({
      intent: z.literal('RenameItem'),
      ...commonFields,
      name: nameSchema,
    }),
    z.object({
      intent: z.literal('SetCategory'),
      ...commonFields,
      category: categorySchema,
    }),
    // For a staple, with its ID in itemId and in no field of its own: an app
    // from before these, which a rollback brings back, looks every entry in
    // its outbox up by its itemId, and one without would fail its every sync.
    z.object({ intent: z.literal('PinStaple'), ...commonFields }),
    z.object({ intent: z.literal('HideStaple'), ...commonFields }),
    z.object({ intent: z.literal('RankStaple'), ...commonFields }),
  ])
  .readonly();

export type GroceryIntent = z.infer<typeof groceryIntentSchema>;

/** An intent for a staple, whose itemId is the staple's ID. */
export type StapleIntent = Extract<
  GroceryIntent,
  { intent: 'PinStaple' | 'HideStaple' | 'RankStaple' }
>;

/** An intent for an item on the list: any that isn't for a staple. */
export type ItemIntent = Exclude<GroceryIntent, StapleIntent>;
