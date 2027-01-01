import { describe, expect, it } from 'vitest';
import {
  ingredientSchema,
  recipeReadingSchema,
  recipeSchema,
} from './recipe.ts';

// Made up, as every recipe in these tests is.
const INGREDIENT = {
  part: 'Soup',
  amount: '1 1/2',
  unit: 'cup',
  text: 'broth, plus {2 tbsp} to thin it',
  buy: 'Vegetable broth',
  category: 'pantry',
  isUsuallyAtHome: false,
};
const RECIPE = {
  title: 'Lantern Soup',
  makes: { amount: '4-6', unit: 'servings' },
  ingredients: [INGREDIENT],
  steps: ['Warm {1 cup} of the broth for 5 minutes.'],
};

/** As many letters as this. */
function letters(count: number): string {
  return 'a'.repeat(count);
}

describe('ingredientSchema', () => {
  it("reads an ingredient, and drops a field that it doesn't know", () => {
    const ingredient = { ...INGREDIENT, aisle: 4 };

    expect(ingredientSchema.parse(ingredient)).toStrictEqual(INGREDIENT);
  });

  it('reads one without a part, an amount and a unit', () => {
    const ingredient = { ...INGREDIENT, part: null, amount: null, unit: null };

    expect(ingredientSchema.parse(ingredient)).toStrictEqual(ingredient);
  });

  it('trims its texts', () => {
    const ingredient = {
      ...INGREDIENT,
      part: ' Soup ',
      unit: ' cup ',
      text: ' broth ',
      buy: ' Broth ',
    };

    expect(ingredientSchema.parse(ingredient)).toStrictEqual({
      ...INGREDIENT,
      text: 'broth',
      buy: 'Broth',
    });
  });

  it.each([
    { what: 'a part of 200 characters', change: { part: letters(200) } },
    { what: 'a unit of 200 characters', change: { unit: letters(200) } },
    { what: 'a text of 500 characters', change: { text: letters(500) } },
    { what: 'a name to buy of 80 characters', change: { buy: letters(80) } },
    { what: 'an amount of one number', change: { amount: '10000' } },
    { what: 'an amount that is a range', change: { amount: '1/2-3/4' } },
  ])('takes $what', ({ change }) => {
    const ingredient = { ...INGREDIENT, ...change };

    expect(ingredientSchema.parse(ingredient)).toStrictEqual(ingredient);
  });

  it.each([
    { what: 'a part of 201 characters', change: { part: letters(201) } },
    { what: 'an empty part', change: { part: '' } },
    { what: 'a unit of 201 characters', change: { unit: letters(201) } },
    { what: 'an empty unit', change: { unit: '' } },
    { what: 'a text of 501 characters', change: { text: letters(501) } },
    { what: 'an empty text', change: { text: '' } },
    { what: 'a text of spaces', change: { text: '  ' } },
    { what: 'no text', change: { text: null } },
    { what: 'a name to buy of 81 characters', change: { buy: letters(81) } },
    { what: 'an empty name to buy', change: { buy: '' } },
    { what: 'an amount with a sign', change: { amount: '1\u00bd' } },
    { what: 'an amount with a decimal', change: { amount: '0.5' } },
    { what: 'an amount with spaces around it', change: { amount: ' 2 ' } },
    { what: 'a range with "to"', change: { amount: '2 to 3' } },
    { what: 'a fraction that can be reduced', change: { amount: '2/4' } },
    { what: 'an amount that is a word', change: { amount: 'some' } },
    { what: 'an empty amount', change: { amount: '' } },
    { what: 'an amount that is no text', change: { amount: 2 } },
    { what: 'a category that we have none of', change: { category: 'spices' } },
    { what: 'no category', change: { category: null } },
    { what: 'a text for a yes', change: { isUsuallyAtHome: 'true' } },
    { what: 'a part that is missing', change: { part: undefined } },
  ])('refuses $what', ({ change }) => {
    const ingredient = { ...INGREDIENT, ...change };

    expect(ingredientSchema.safeParse(ingredient).success).toBe(false);
  });
});

describe('recipeSchema', () => {
  it("reads a recipe, and drops a field that it doesn't know", () => {
    const recipe = { ...RECIPE, author: 'Sam' };

    expect(recipeSchema.parse(recipe)).toStrictEqual(RECIPE);
  });

  it.each([
    { what: 'without what it makes', change: { makes: null } },
    { what: 'without ingredients', change: { ingredients: [] } },
    { what: 'without steps', change: { steps: [] } },
    {
      what: 'with a title of 200 characters',
      change: { title: letters(200) },
    },
    {
      what: 'that makes something whose unit has 200 characters',
      change: { makes: { amount: '24', unit: letters(200) } },
    },
    {
      what: 'with a step of 4,000 characters',
      change: { steps: [letters(4000)] },
    },
    {
      what: 'with 100 ingredients',
      change: { ingredients: Array.from({ length: 100 }, () => INGREDIENT) },
    },
    {
      what: 'with 100 steps',
      change: { steps: Array.from({ length: 100 }, () => 'Stir.') },
    },
  ])('takes a recipe $what', ({ change }) => {
    const recipe = { ...RECIPE, ...change };

    expect(recipeSchema.parse(recipe)).toStrictEqual(recipe);
  });

  it.each([
    { what: 'without a title', change: { title: '' } },
    { what: 'with a title of spaces', change: { title: '  ' } },
    {
      what: 'with a title of 201 characters',
      change: { title: letters(201) },
    },
    {
      what: 'that makes an amount of nothing',
      change: { makes: { amount: '4', unit: '' } },
    },
    {
      what: 'that makes something, and no amount of it',
      change: { makes: { amount: null, unit: 'servings' } },
    },
    {
      what: 'that makes an amount in another spelling',
      change: { makes: { amount: '4 to 6', unit: 'servings' } },
    },
    {
      what: 'that makes something whose unit has 201 characters',
      change: { makes: { amount: '24', unit: letters(201) } },
    },
    { what: 'with an empty step', change: { steps: ['Stir.', ''] } },
    {
      what: 'with a step of 4,001 characters',
      change: { steps: [letters(4001)] },
    },
    {
      what: 'with 101 ingredients',
      change: { ingredients: Array.from({ length: 101 }, () => INGREDIENT) },
    },
    {
      what: 'with 101 steps',
      change: { steps: Array.from({ length: 101 }, () => 'Stir.') },
    },
  ])('refuses a recipe $what', ({ change }) => {
    expect(recipeSchema.safeParse({ ...RECIPE, ...change }).success).toBe(
      false,
    );
  });
});

describe('recipeReadingSchema', () => {
  it.each([{ unclear: [] }, { unclear: [0] }, { unclear: [0, 99] }])(
    'reads a recipe whose lines at $unclear were hard to read',
    ({ unclear }) => {
      const reading = { recipe: RECIPE, unclear };

      expect(recipeReadingSchema.parse(reading)).toStrictEqual(reading);
    },
  );

  it.each([
    { what: 'without a recipe', reading: { recipe: null, unclear: [] } },
    { what: 'without the unclear lines', reading: { recipe: RECIPE } },
    {
      what: 'with a line before the first',
      reading: { recipe: RECIPE, unclear: [-1] },
    },
    {
      what: 'with a line between two',
      reading: { recipe: RECIPE, unclear: [0.5] },
    },
    {
      what: 'with a line by its text',
      reading: { recipe: RECIPE, unclear: ['broth'] },
    },
  ])('refuses a reading $what', ({ reading }) => {
    expect(recipeReadingSchema.safeParse(reading).success).toBe(false);
  });
});
