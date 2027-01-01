import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { validator } from 'hono/validator';
import { z } from 'zod';
import {
  MAX_RECIPE_PICTURES,
  MAX_RECIPE_PICTURES_MB,
} from '../../../shared/recipes/recipe.ts';
import { problem } from '../../middleware/errors.ts';
import type { IdentifiedEnv } from '../../middleware/identity.ts';
import type { ReadRecipe, RecipeProblem } from './reader.ts';

const HTTP_OK = 200;
const HTTP_BAD_REQUEST = 400;
const HTTP_SERVICE_UNAVAILABLE = 503;

// The form around the pictures: its boundaries, and the files' names.
const MAX_FORM_BYTES = 10 * 1024;
const BODY_LIMIT_BYTES = MAX_RECIPE_PICTURES_MB * 1024 * 1024 + MAX_FORM_BYTES;

// One fixed sentence each, which echoes nothing from the request or from
// Claude.
const NOT_A_PICTURE_FORM = `The request's body isn't a form with 1 to ${String(MAX_RECIPE_PICTURES)} files named picture.`;
const NO_KEY =
  'Set RECIPE_API_KEY on the server to read recipes from pictures.';
const PROBLEMS: Readonly<
  Record<
    RecipeProblem,
    { readonly status: ContentfulStatusCode; readonly detail: string }
  >
> = {
  'too-long': {
    status: 413,
    detail: 'The pictures are too long. Send the part with the recipe.',
  },
  'not-a-picture': {
    status: 415,
    detail: "A picture isn't a JPG or a PNG that can be read.",
  },
  'no-recipe': { status: 422, detail: "The pictures don't show a recipe." },
  'try-again': {
    status: 502,
    detail: "The recipe couldn't be read this time. Try again.",
  },
  'not-for-now': {
    status: 503,
    detail: "Recipes can't be read for now. The server's log says why.",
  },
};

// Hono gives one file as it is and several as an array. Strict, so that a file
// under another name is refused and never lost without a word.
const pictureFormSchema = z.strictObject({
  picture: z.preprocess(
    (value) => [value].flat(),
    z.array(z.file()).min(1).max(MAX_RECIPE_PICTURES),
  ),
});

/**
 * The route that reads a recipe from its pictures, for app.ts to mount at
 * /api/recipes below identity, so that only one of us can spend what a reading
 * costs (SEC-3), and above the body limit of the other routes, because it has
 * its own (SEC-5). Without `readRecipe`, which needs a key, it says so.
 *
 * The request waits for Claude, which is SRV-7's one exception (ADR-0018). It
 * keeps nothing: no picture, and no recipe that nobody has checked.
 */
export function createRecipeReadingRoutes(readRecipe: ReadRecipe | undefined) {
  return new Hono<IdentifiedEnv>().post(
    '/reading',
    bodyLimit({ maxSize: BODY_LIMIT_BYTES }),
    // The validator hands over an empty object for a body that's no form, and
    // throws a 400 for a form that can't be read. A file without a name comes
    // as text.
    validator('form', (form, c) => {
      const pictures = pictureFormSchema.safeParse(form);
      if (pictures.success) return pictures.data;
      return problem(c, HTTP_BAD_REQUEST, NOT_A_PICTURE_FORM);
    }),
    async (c) => {
      const { picture: files } = c.req.valid('form');
      // How many and never their names (SEC-7), and before they're read, so
      // that a request that fails shows it too (OBS-7).
      c.set('log', c.get('log').child({ pictures: files.length }));
      if (readRecipe === undefined) {
        return problem(c, HTTP_SERVICE_UNAVAILABLE, NO_KEY);
      }
      const result = await readRecipe(
        await Promise.all(files.map((file) => file.bytes())),
        // Aborts when the phone leaves, so that nobody pays for an answer that
        // nobody gets.
        c.req.raw.signal,
      );
      if (result.cost !== undefined) {
        c.set('log', c.get('log').child(result.cost));
      }
      if (result.ok) return c.json(result.value, HTTP_OK);
      if (result.cause !== undefined) {
        c.get('log').warn({ err: result.cause }, 'recipe not read');
      }
      const { status, detail } = PROBLEMS[result.error];
      return problem(c, status, detail);
    },
  );
}
