import type { InferResponseType } from 'hono/client';
import { describe, expect, it } from 'vitest';
import type { ApiClient } from './api-client.ts';
import { themeAnswerSchema } from './theme-answer.ts';

/** What the route's types say the server answers, so that the samples keep to it. */
type ServerAnswer = InferResponseType<
  ApiClient['api']['themes']['current']['$get']
>;

// The answer as this version's server builds it on Dec 23, 2026, cut down to
// two holidays and fewer quotes.
const CHRISTMAS = {
  key: 'christmas',
  name: 'Christmas',
  artwork: { type: 'emoji', emoji: '🎄' },
  quotes: [
    { text: 'God bless us every one!', author: 'Charles Dickens' },
    {
      text: 'Happy Christmas to all, and to all a good night!',
      author: 'Clement Clarke Moore',
    },
  ],
} satisfies ServerAnswer['theme'];
const NEW_YEAR = {
  key: 'newyear',
  name: "New Year's",
  artwork: { type: 'emoji', emoji: '🎉' },
  quotes: [
    {
      text: 'Should auld acquaintance be forgot, and never brought to mind?',
      author: 'Robert Burns',
    },
  ],
} satisfies ServerAnswer['theme'];
const ANSWER = {
  theme: CHRISTMAS,
  upcoming: [
    { ...CHRISTMAS, date: '2026-12-25' },
    { ...NEW_YEAR, date: '2027-01-01' },
  ],
  nextChangeAt: '2026-12-24T05:00:00.000Z',
} satisfies ServerAnswer;
const NO_THEME = {
  ...ANSWER,
  theme: null,
  upcoming: [],
} satisfies ServerAnswer;

// What only a newer server sends: a holiday nobody here has heard of, artwork
// of another type, and a new field at each level.
const PI_DAY = {
  key: 'pi-day',
  name: 'Pi Day',
  artwork: { type: 'image', path: '/media/art/pie.webp', alt: 'A pie' },
  quotes: [{ text: 'As easy as pie.', author: 'A saying', year: 1886 }],
  accent: 'cherry',
};
const FROM_A_NEWER_SERVER = {
  theme: PI_DAY,
  upcoming: [{ ...PI_DAY, date: '2027-03-14', isObserved: true }],
  nextChangeAt: '2027-03-15T04:00:00.000Z',
  calendar: { source: 'rules', version: 2 },
};

const READ = [
  { case: "this version's answer", answer: ANSWER },
  { case: 'one with no theme and nothing upcoming', answer: NO_THEME },
  {
    case: 'one from a newer server, with a key it has never heard of, artwork of another type and a new field at each level',
    answer: FROM_A_NEWER_SERVER,
  },
  {
    case: 'an instant with no fraction',
    answer: { ...ANSWER, nextChangeAt: '2026-12-24T05:00:00Z' },
  },
  {
    case: 'an instant with an offset',
    answer: { ...ANSWER, nextChangeAt: '2026-12-24T00:00:00.000-05:00' },
  },
];

/** A copy of value with one field left out. */
function without(value: object, field: string): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(value).filter(([key]) => key !== field),
  );
}

// One thing missing or wrong in turn.
const REFUSED = [
  {
    case: 'an answer without nextChangeAt',
    answer: without(ANSWER, 'nextChangeAt'),
  },
  {
    case: "a nextChangeAt that's no instant",
    answer: { ...ANSWER, nextChangeAt: 'soon' },
  },
  { case: 'an empty nextChangeAt', answer: { ...ANSWER, nextChangeAt: '' } },
  {
    case: 'a nextChangeAt in milliseconds',
    answer: { ...ANSWER, nextChangeAt: 1_798_088_400_000 },
  },
  { case: 'an answer without theme', answer: without(ANSWER, 'theme') },
  {
    case: 'a theme without a key',
    answer: { ...ANSWER, theme: without(CHRISTMAS, 'key') },
  },
  {
    case: 'a theme with an empty key',
    answer: { ...ANSWER, theme: { ...CHRISTMAS, key: '' } },
  },
  {
    case: 'a theme with a number for a key',
    answer: { ...ANSWER, theme: { ...CHRISTMAS, key: 25 } },
  },
  {
    case: "a theme that's only text",
    answer: { ...ANSWER, theme: 'christmas' },
  },
  { case: 'an answer without upcoming', answer: without(ANSWER, 'upcoming') },
  {
    case: "an upcoming that's no list",
    answer: { ...ANSWER, upcoming: { ...CHRISTMAS, date: '2026-12-25' } },
  },
  {
    case: "an upcoming with an entry that's text",
    answer: { ...ANSWER, upcoming: [...ANSWER.upcoming, 'july4'] },
  },
  { case: 'a list in place of the answer', answer: [ANSWER] },
  { case: 'null in place of the answer', answer: null },
];

describe('themeAnswerSchema', () => {
  it.each(READ)('reads and keeps all of $case', ({ answer }) => {
    expect(themeAnswerSchema.parse(answer)).toEqual(answer);
  });

  it.each(REFUSED)('refuses $case', ({ answer }) => {
    expect(themeAnswerSchema.safeParse(answer).success).toBe(false);
  });
});

// The browser runs Zod with jitless set, because the security policy blocks
// eval (src/web/zod-config.ts), while these tests run Node's compiled parsers.
// Nothing in this schema makes the two differ: this is here for Zod updates,
// as it is for local-item.ts's.
describe('themeAnswerSchema without compiled parsers', () => {
  it.each([...READ, ...REFUSED])(
    'gives $case the same answer',
    ({ answer }) => {
      const compiled = themeAnswerSchema.safeParse(answer);
      const interpreted = themeAnswerSchema.safeParse(answer, {
        jitless: true,
      });

      expect([interpreted.success, interpreted.data]).toEqual([
        compiled.success,
        compiled.data,
      ]);
    },
  );
});
