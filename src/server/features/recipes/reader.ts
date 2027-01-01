import { z } from 'zod';
import { nameSchema } from '../../../shared/grocery/fields.ts';
import {
  formatAmount,
  normalizeMarks,
  parseAmount,
} from '../../../shared/recipes/amounts.ts';
import {
  type RecipeReading,
  recipeReadingSchema,
} from '../../../shared/recipes/recipe.ts';
import type { AskClaude, ClaudeCost, ClaudeProblem } from './claude.ts';
import {
  answerSchema,
  type IngredientAnswer,
  INSTRUCTIONS,
  type RecipeAnswer,
  REQUEST,
} from './instructions.ts';
import { preparePictures } from './pictures.ts';

// For pictures that show no title, such as many a card's. Claude answers an
// empty one, which a recipe can't have, so a second try would fail as well and
// be paid for again. One of us gives the recipe its name as we check it.
const NO_TITLE = 'Untitled recipe';

// For an ingredient that came back without a text, which would be refused and
// paid for again in the same way. Whoever checks the line sees that a word is
// missing.
const NO_TEXT = '?';

const MAX_NAME_LENGTH = nameSchema.maxLength ?? undefined;

// As the API takes it, which is without the address of JSON Schema's version.
const ANSWER_JSON_SCHEMA = z.toJSONSchema(answerSchema);
delete ANSWER_JSON_SCHEMA.$schema;

/** Why there's no recipe. */
export type RecipeProblem =
  'not-a-picture' | 'too-long' | 'no-recipe' | ClaudeProblem;

/** What came of a recipe's pictures (TS-7). */
export type RecipeResult =
  | {
      readonly ok: true;
      readonly value: RecipeReading;
      readonly cost: ClaudeCost;
    }
  | {
      readonly ok: false;
      readonly error: RecipeProblem;
      /** For the log. It never has a word of what was read (SEC-7). */
      readonly cause?: Error;
      /** When Claude was asked and its answer was paid for. */
      readonly cost?: ClaudeCost;
    };

/** Reads a recipe from its pictures, each a file's bytes. It never rejects. */
export type ReadRecipe = (
  files: readonly Uint8Array[],
  signal: AbortSignal,
) => Promise<RecipeResult>;

/**
 * Creates readRecipe, which has Claude read the pictures, once, and makes its
 * answer what the app can count on: one spelling for each amount, and every
 * value inside its limit (TS-5). Nothing that was read gets lost on the way, so
 * that one of us can check it against the pictures (ADR-0018).
 */
export function createReadRecipe(askClaude: AskClaude): ReadRecipe {
  return async (files, signal) => {
    const prepared = await preparePictures(files);
    if (!prepared.ok) return prepared;
    const answer = await askClaude(
      {
        instructions: INSTRUCTIONS,
        pictures: prepared.value,
        text: REQUEST,
        answerSchema: ANSWER_JSON_SCHEMA,
      },
      signal,
    );
    return answer.ok ? checkAnswer(answer.value, answer.cost) : answer;
  };
}

function checkAnswer(value: unknown, cost: ClaudeCost): RecipeResult {
  // Zod's error says where an answer differs, and never what's there.
  const refuse = (cause: z.ZodError): RecipeResult => ({
    ok: false,
    error: 'try-again',
    cause: new Error("Claude's answer doesn't fit", { cause }),
    cost,
  });
  const answer = answerSchema.safeParse(value);
  if (!answer.success) return refuse(answer.error);
  const { recipe } = answer.data;
  if (recipe === null) return { ok: false, error: 'no-recipe', cost };
  const reading = recipeReadingSchema.safeParse(writeReading(recipe));
  if (!reading.success) return refuse(reading.error);
  return { ok: true, value: reading.data, cost };
}

/** Writes an answer as the app has it, for recipeReadingSchema to check. */
function writeReading({ title, makes, ingredients, steps }: RecipeAnswer) {
  return {
    recipe: {
      title: nullIfBlank(title) ?? NO_TITLE,
      makes: writeMakes(makes),
      ingredients: ingredients.map(writeIngredient),
      // A step without a word says nothing, so it goes.
      steps: steps.map(normalizeMarks).map(nullIfBlank).filter(isText),
    },
    unclear: ingredients.flatMap(({ isUnclear }, index) =>
      isUnclear ? [index] : [],
    ),
  };
}

/** How much a recipe makes needs both, so that it can be made for more. */
function writeMakes(makes: RecipeAnswer['makes']) {
  const amount = writeAmount(makes?.amount ?? null);
  const unit = nullIfBlank(makes?.unit ?? null);
  return amount === null || unit === null ? null : { amount, unit };
}

function writeIngredient(line: IngredientAnswer) {
  const amount = writeAmount(line.amount);
  const unit = nullIfBlank(line.unit);
  // An amount that's no number can't change with the recipe's size, and a unit
  // can't without one. So both go back to where they stood in the line.
  const words = amount === null ? [line.amount, unit, line.text] : [line.text];
  const rest = normalizeMarks(words.map(nullIfBlank).filter(isText).join(' '));
  const text = nullIfBlank(rest) ?? NO_TEXT;
  return {
    part: nullIfBlank(line.part),
    amount,
    unit: amount === null ? null : unit,
    text,
    buy: nameSchema.safeParse(line.buy).success ? line.buy : makeName(text),
    category: line.category,
    isUsuallyAtHome: line.isUsuallyAtHome,
  };
}

/** An amount in its one spelling, or null for one that's no number. */
function writeAmount(text: string | null): string | null {
  const amount = text === null ? undefined : parseAmount(text);
  return amount === undefined ? null : formatAmount(amount);
}

/**
 * A name for the grocery list out of an ingredient's text, without its braces
 * and cut by whole characters, as the limit counts them.
 */
function makeName(text: string): string {
  const plain = text.replaceAll(/[{}]/g, '');
  return Array.from(plain).slice(0, MAX_NAME_LENGTH).join('');
}

function nullIfBlank(text: string | null): string | null {
  const trimmed = text?.trim() ?? '';
  return trimmed === '' ? null : trimmed;
}

function isText(text: string | null): text is string {
  return text !== null;
}
