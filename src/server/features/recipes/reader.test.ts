import { pino } from 'pino';
import sharp from 'sharp';
import { assert, describe, expect, it } from 'vitest';
import type { ClaudeAnswer, ClaudeQuestion } from './claude.ts';
import { INSTRUCTIONS } from './instructions.ts';
import { createReadRecipe } from './reader.ts';

const COST = {
  model: 'claude-made-up-1',
  inputTokens: 5234,
  outputTokens: 1875,
};

// Made up, as every recipe in these tests is.
const INGREDIENT = {
  part: 'Soup',
  amount: '2',
  unit: 'cup',
  text: 'vegetable broth',
  buy: 'Vegetable broth',
  category: 'pantry',
  isUsuallyAtHome: false,
  isUnclear: false,
};
const RECIPE = {
  title: 'Lantern Soup',
  makes: { amount: '4', unit: 'servings' },
  ingredients: [INGREDIENT],
  steps: ['Warm the broth for 5 minutes.'],
};

// What a JSON Schema can hold of those that the answer's has.
interface JsonSchema {
  readonly type?: string | readonly string[];
  readonly properties?: Readonly<Record<string, JsonSchema>>;
  readonly required?: readonly string[];
  readonly additionalProperties?: boolean;
  readonly items?: JsonSchema;
  readonly anyOf?: readonly JsonSchema[];
}

/** A small picture's file, this many pixels wide. */
function makeFile(width = 30): Promise<Buffer> {
  return sharp({
    create: { width, height: 20, channels: 3, background: 'white' },
  })
    .png()
    .toBuffer();
}

/**
 * Reads a small picture with a stand-in for Claude. Returns each question that
 * it was asked, with its signal, and what came of them.
 */
async function read(
  answer: ClaudeAnswer,
  files?: readonly Uint8Array[],
  signal = new AbortController().signal,
) {
  const asked: { question: ClaudeQuestion; signal: AbortSignal }[] = [];
  const readRecipe = createReadRecipe((question, handedOn) => {
    asked.push({ question, signal: handedOn });
    return Promise.resolve(answer);
  });
  const result = await readRecipe(files ?? [await makeFile()], signal);
  return { asked, result };
}

/** Reads a recipe that Claude answers with these changes to RECIPE. */
async function readAnswer(change: object) {
  const value = { recipe: { ...RECIPE, ...change } };
  const { result } = await read({ ok: true, value, cost: COST });
  return result;
}

/** What's made of a recipe's one ingredient, with these changes. */
async function readIngredient(change: object) {
  const ingredients = [{ ...INGREDIENT, ...change }];
  const result = await readAnswer({ ingredients });
  assert(result.ok, 'the recipe was not read');
  return result.value.recipe.ingredients[0];
}

/** A JSON Schema and each one inside it. */
function listSchemas(schema: JsonSchema): JsonSchema[] {
  const { properties = {}, items, anyOf = [] } = schema;
  const inside = [...Object.values(properties), ...anyOf];
  if (items !== undefined) inside.push(items);
  return [schema, ...inside.flatMap(listSchemas)];
}

describe('createReadRecipe', () => {
  it('answers a recipe with each amount in one spelling, the lines to check and what it cost', async () => {
    const value = {
      recipe: {
        title: ' Lantern Soup ',
        makes: { amount: '4 to 6', unit: 'servings' },
        ingredients: [
          {
            part: 'Soup',
            amount: '1\u00bd',
            unit: 'cup',
            text: 'broth, plus {2.0 tbsp} to thin it',
            buy: 'Vegetable broth',
            category: 'pantry',
            isUsuallyAtHome: false,
            isUnclear: false,
          },
          {
            part: null,
            amount: '3',
            unit: null,
            text: 'large eggs',
            buy: 'Eggs',
            category: 'dairy',
            isUsuallyAtHome: false,
            isUnclear: true,
          },
          {
            part: null,
            amount: null,
            unit: null,
            text: 'Salt, to taste',
            buy: 'Salt',
            category: 'pantry',
            isUsuallyAtHome: true,
            isUnclear: true,
          },
        ],
        steps: ['Warm {0.5 cup} of the broth.', 'Serve {the rest}.'],
      },
    };

    const { result } = await read({ ok: true, value, cost: COST });

    expect(result).toStrictEqual({
      ok: true,
      value: {
        recipe: {
          title: 'Lantern Soup',
          makes: { amount: '4-6', unit: 'servings' },
          ingredients: [
            {
              part: 'Soup',
              amount: '1 1/2',
              unit: 'cup',
              text: 'broth, plus {2 tbsp} to thin it',
              buy: 'Vegetable broth',
              category: 'pantry',
              isUsuallyAtHome: false,
            },
            {
              part: null,
              amount: '3',
              unit: null,
              text: 'large eggs',
              buy: 'Eggs',
              category: 'dairy',
              isUsuallyAtHome: false,
            },
            {
              part: null,
              amount: null,
              unit: null,
              text: 'Salt, to taste',
              buy: 'Salt',
              category: 'pantry',
              isUsuallyAtHome: true,
            },
          ],
          steps: ['Warm {1/2 cup} of the broth.', 'Serve the rest.'],
        },
        unclear: [1, 2],
      },
      cost: COST,
    });
  });

  it.each([
    {
      what: 'an amount that is no number, with its unit',
      change: { amount: 'a few', unit: 'sprig', text: 'parsley' },
      text: 'a few sprig parsley',
    },
    {
      what: 'an amount that is no number and has no unit',
      change: { amount: 'some', unit: null, text: 'parsley' },
      text: 'some parsley',
    },
    {
      what: 'a unit without an amount',
      change: { amount: null, unit: 'pinch', text: 'of salt' },
      text: 'pinch of salt',
    },
    {
      what: 'a unit with an empty amount',
      change: { amount: ' ', unit: ' pinch ', text: ' of salt ' },
      text: 'pinch of salt',
    },
    {
      what: 'an amount in braces, which still changes with the size',
      change: { amount: '{2.0}', unit: null, text: 'limes' },
      text: '{2} limes',
    },
  ])('puts $what back in front of the text', async ({ change, text }) => {
    expect(await readIngredient(change)).toMatchObject({
      amount: null,
      unit: null,
      text,
    });
  });

  it.each([
    { what: 'an empty part', change: { part: '' }, read: { part: null } },
    { what: 'a part of spaces', change: { part: ' ' }, read: { part: null } },
    {
      what: 'an empty unit beside an amount',
      change: { amount: '3', unit: '', text: 'eggs' },
      read: { amount: '3', unit: null, text: 'eggs' },
    },
    {
      what: 'an empty amount and an empty unit',
      change: { amount: '', unit: '', text: 'salt' },
      read: { amount: null, unit: null, text: 'salt' },
    },
  ])('counts $what as none', async ({ change, read: expected }) => {
    expect(await readIngredient(change)).toMatchObject(expected);
  });

  it.each([
    { what: 'of 80 characters', buy: 'b'.repeat(80), kept: 'b'.repeat(80) },
    { what: 'of 81 characters', buy: 'b'.repeat(81), kept: 'Juice of 1 lemon' },
    { what: 'that is empty', buy: '', kept: 'Juice of 1 lemon' },
    { what: 'of spaces', buy: '  ', kept: 'Juice of 1 lemon' },
  ])('keeps a name to buy $what as $kept', async ({ buy, kept }) => {
    const change = { amount: null, unit: null, text: 'Juice of {1} lemon' };

    expect(await readIngredient({ ...change, buy })).toMatchObject({
      buy: kept,
      text: 'Juice of {1} lemon',
    });
  });

  // By characters, as the limit counts them: one of these is two to JavaScript.
  it('takes the first 80 characters of a longer text for a name to buy that is empty', async () => {
    const text = '\u{1f34b}'.repeat(81);

    expect(await readIngredient({ buy: '', text })).toMatchObject({
      buy: '\u{1f34b}'.repeat(80),
      text,
    });
  });

  it.each([
    { what: 'nothing', makes: null, expected: null },
    {
      what: 'an amount without a unit',
      makes: { amount: '4', unit: null },
      expected: null,
    },
    {
      what: 'an amount of an empty unit',
      makes: { amount: '4', unit: ' ' },
      expected: null,
    },
    {
      what: 'a unit without an amount',
      makes: { amount: null, unit: 'servings' },
      expected: null,
    },
    {
      what: 'an amount that is no number',
      makes: { amount: 'plenty', unit: 'servings' },
      expected: null,
    },
    {
      what: 'both',
      makes: { amount: '24.0', unit: 'cookies' },
      expected: { amount: '24', unit: 'cookies' },
    },
  ])('says what it makes when there is $what', async ({ makes, expected }) => {
    expect(await readAnswer({ makes })).toMatchObject({
      ok: true,
      value: { recipe: { makes: expected } },
    });
  });

  // The API answered a card without a title so, and a reading that's refused
  // for it would be paid for again at each try.
  it.each(['', ' '])(
    'calls a recipe whose title is "%s" an untitled one',
    async (title) => {
      expect(await readAnswer({ title })).toMatchObject({
        ok: true,
        value: { recipe: { title: 'Untitled recipe' } },
      });
    },
  );

  // A gap anywhere else is no reason to refuse a reading either.
  it.each(['', ' ', '{}'])(
    'leaves out the step "%s" between two others',
    async (step) => {
      const steps = ['Warm the broth.', step, 'Serve.'];

      expect(await readAnswer({ steps })).toMatchObject({
        ok: true,
        value: { recipe: { steps: ['Warm the broth.', 'Serve.'] } },
      });
    },
  );

  it.each(['', ' ', '{}'])(
    'writes a question mark for an ingredient whose text is "%s", and keeps the rest of it',
    async (text) => {
      expect(await readIngredient({ text })).toStrictEqual({
        part: 'Soup',
        amount: '2',
        unit: 'cup',
        text: '?',
        buy: 'Vegetable broth',
        category: 'pantry',
        isUsuallyAtHome: false,
      });
    },
  );

  it('writes a question mark for a name to buy too when an ingredient has neither that nor a text', async () => {
    expect(await readIngredient({ text: '', buy: '' })).toMatchObject({
      text: '?',
      buy: '?',
    });
  });

  it('says so when there is no recipe, and what that cost', async () => {
    const { result } = await read({
      ok: true,
      value: { recipe: null },
      cost: COST,
    });

    expect(result).toStrictEqual({ ok: false, error: 'no-recipe', cost: COST });
  });

  // The error as the log would write it, which says where and never what: each
  // of these answers has the word Lantern (SEC-7).
  it.each([
    { what: 'a text', value: 'Lantern', where: 'expected object' },
    {
      what: 'no recipe and no null',
      value: { Lantern: RECIPE },
      where: '"recipe"',
    },
    {
      what: 'a category that we have none of',
      value: {
        recipe: {
          ...RECIPE,
          ingredients: [{ ...INGREDIENT, category: 'Lantern' }],
        },
      },
      where: '"category"',
    },
    {
      what: 'a step that is no text',
      value: { recipe: { ...RECIPE, steps: [{ Lantern: 1 }] } },
      where: '"steps"',
    },
    {
      what: 'a title past the limit',
      value: { recipe: { ...RECIPE, title: 'Lantern'.repeat(30) } },
      where: '"title"',
    },
    {
      what: 'a step past the limit',
      value: { recipe: { ...RECIPE, steps: ['Lantern'.repeat(600)] } },
      where: '"steps"',
    },
    {
      what: 'more ingredients than a recipe can have',
      value: {
        recipe: {
          ...RECIPE,
          ingredients: Array.from({ length: 101 }, () => INGREDIENT),
        },
      },
      where: '"ingredients"',
    },
  ])(
    'says to try again after an answer with $what, and where it fails but not what it says',
    async ({ value, where }) => {
      const { result } = await read({ ok: true, value, cost: COST });

      assert(!result.ok && result.cause !== undefined, 'it has no error');
      const { cause, ...rest } = result;
      expect(rest).toStrictEqual({
        ok: false,
        error: 'try-again',
        cost: COST,
      });
      const logged = JSON.stringify(pino.stdSerializers.err(cause));
      expect(logged).toContain("Claude's answer doesn't fit");
      expect(logged).toContain(where.replaceAll('"', String.raw`\"`));
      expect(logged).not.toContain('Lantern');
    },
  );

  it.each([
    {
      what: 'not-for-now',
      answer: {
        ok: false,
        error: 'not-for-now',
        cause: new Error('Claude answered 401'),
      },
    },
    {
      what: 'try-again, which was paid for',
      answer: {
        ok: false,
        error: 'try-again',
        cause: new Error('Claude stopped with refusal'),
        cost: COST,
      },
    },
  ] as const)("hands on Claude's $what as it is", async ({ answer }) => {
    const { result } = await read(answer);

    expect(result).toStrictEqual(answer);
  });

  it.each([
    {
      what: 'no picture',
      makeFiles: () => [Buffer.from('Soup')],
      result: { ok: false, error: 'not-a-picture' },
    },
    {
      what: 'a page that is too long',
      makeFiles: async () => [
        await sharp({
          create: {
            width: 100,
            height: 3621,
            channels: 3,
            background: 'white',
          },
        })
          .png()
          .toBuffer(),
      ],
      result: { ok: false, error: 'too-long' },
    },
  ])('asks nothing about $what', async ({ makeFiles, result: expected }) => {
    const answer = { ok: true, value: { recipe: RECIPE }, cost: COST } as const;

    const { asked, result } = await read(answer, await makeFiles());

    expect(result).toStrictEqual(expected);
    expect(asked).toEqual([]);
  });

  it('asks once, with the pictures in their order, and hands on the signal', async () => {
    const answer = { ok: true, value: { recipe: RECIPE }, cost: COST } as const;
    const files = [await makeFile(30), await makeFile(40)];
    const { signal } = new AbortController();

    const { asked } = await read(answer, files, signal);

    expect(asked).toEqual([
      {
        question: {
          instructions: INSTRUCTIONS,
          pictures: [expect.any(Buffer), expect.any(Buffer)],
          text: 'Read the recipe in these pictures.',
          answerSchema: expect.any(Object) as unknown,
        },
        signal,
      },
    ]);
    expect(asked[0]?.signal).toBe(signal);
    const pictures = asked[0]?.question.pictures ?? [];
    const sizes = pictures.map(async (picture) => {
      const { format, width } = await sharp(picture).metadata();
      return { format, width };
    });
    expect(await Promise.all(sizes)).toEqual([
      { format: 'jpeg', width: 30 },
      { format: 'jpeg', width: 40 },
    ]);
  });

  // The API answers a schema that it doesn't take with a 400, and no stand-in
  // does that. These are the words that it does take
  // (https://platform.claude.com/docs/en/build-with-claude/structured-outputs/schema-rules).
  it('asks for an answer by a schema that the API takes', async () => {
    const answer = { ok: true, value: { recipe: RECIPE }, cost: COST } as const;

    const { asked } = await read(answer);

    const schemas = listSchemas(asked[0]?.question.answerSchema as JsonSchema);
    const words = new Set(schemas.flatMap((schema) => Object.keys(schema)));
    expect([...words].sort()).toEqual([
      'additionalProperties',
      'anyOf',
      'description',
      'enum',
      'items',
      'properties',
      'required',
      'type',
    ]);
    const objects = schemas.filter(({ type }) => type === 'object');
    expect(objects).toHaveLength(4);
    expect(
      objects.map(({ required, additionalProperties }) => ({
        required,
        additionalProperties,
      })),
    ).toEqual(
      objects.map(({ properties = {} }) => ({
        required: Object.keys(properties),
        additionalProperties: false,
      })),
    );
  });
});
