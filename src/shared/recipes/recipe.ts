import { z } from 'zod';
import { categorySchema, nameSchema } from '../grocery/fields.ts';
import { formatAmount, parseAmount } from './amounts.ts';

// A limit can widen but never narrow, as an item's can (grocery/fields.ts).
const MAX_TITLE_LENGTH = 200;
const MAX_PART_LENGTH = 200;
const MAX_UNIT_LENGTH = 200;
const MAX_INGREDIENT_LENGTH = 500;
const MAX_STEP_LENGTH = 4000;
const MAX_INGREDIENTS = 100;
const MAX_STEPS = 100;

/** How many pictures a recipe can be read from at once. */
export const MAX_RECIPE_PICTURES = 6;

/** How large those pictures can be, all together. */
export const MAX_RECIPE_PICTURES_MB = 50;

/** A text, trimmed, and never empty. */
function textUpTo(maxLength: number) {
  return z.string().trim().min(1).max(maxLength);
}

// One spelling, so that equal amounts are equal texts.
const amountSchema = z.string().refine((text) => {
  const amount = parseAmount(text);
  return amount !== undefined && formatAmount(amount) === text;
});

/** A line of a recipe's ingredients, taken apart. */
export const ingredientSchema = z.object({
  /** The heading that it stands under, such as Sauce, or null. */
  part: textUpTo(MAX_PART_LENGTH).nullable(),
  /** How much, in its one spelling (amounts.ts), or null. */
  amount: amountSchema.nullable(),
  /** What's counted or measured, in the singular, such as cup, or null. */
  unit: textUpTo(MAX_UNIT_LENGTH).nullable(),
  /** The rest of the line, with any more amounts in braces (amounts.ts). */
  text: textUpTo(MAX_INGREDIENT_LENGTH),
  /** What it's called on the grocery list. */
  buy: nameSchema,
  category: categorySchema,
  isUsuallyAtHome: z.boolean(),
});

export type Ingredient = z.infer<typeof ingredientSchema>;

/** A recipe, with every amount where the app can find it. */
export const recipeSchema = z.object({
  title: textUpTo(MAX_TITLE_LENGTH),
  /** How much it makes, such as 4-6 servings, or null. */
  makes: z
    .object({ amount: amountSchema, unit: textUpTo(MAX_UNIT_LENGTH) })
    .nullable(),
  ingredients: z.array(ingredientSchema).max(MAX_INGREDIENTS),
  /** The method, with the amounts in braces (amounts.ts). */
  steps: z.array(textUpTo(MAX_STEP_LENGTH)).max(MAX_STEPS),
});

export type Recipe = z.infer<typeof recipeSchema>;

/**
 * The answer of POST /api/recipes/reading: the recipe as it was read, for one
 * of us to check.
 */
export const recipeReadingSchema = z.object({
  recipe: recipeSchema,
  /**
   * The lines that were hard to read, by their places in the ingredients,
   * counted from 0.
   */
  unclear: z.array(z.int().min(0)),
});

export type RecipeReading = z.infer<typeof recipeReadingSchema>;
