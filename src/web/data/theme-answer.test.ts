import type { InferResponseType } from 'hono/client';
import { describe, expect, it } from 'vitest';
import type { ApiClient } from './api-client.ts';
import {
  readActiveThemes,
  readHolidays,
  readThemeQuotes,
  type ThemeAnswer,
  themeAnswerSchema,
} from './theme-answer.ts';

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
  active: ['christmas', 'winter'],
  upcoming: [
    { ...CHRISTMAS, date: '2026-12-25' },
    { ...NEW_YEAR, date: '2027-01-01' },
  ],
  nextChangeAt: '2026-12-24T05:00:00.000Z',
} satisfies ServerAnswer;
const NO_THEME = {
  ...ANSWER,
  theme: null,
  active: [],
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

const VALENTINES_DAY = {
  key: 'valentines',
  name: "Valentine's Day",
  artwork: { type: 'emoji', emoji: '💌' },
  quotes: [],
  date: '2027-02-14',
};
const QUOTE = {
  text: 'I will honour Christmas in my heart, and try to keep it all the year.',
  author: 'Charles Dickens',
};

/** ANSWER with these fields in place of its own, as a device keeps it: once the schema has read it. */
function keptAnswer(fields: object): ThemeAnswer {
  return themeAnswerSchema.parse({ ...ANSWER, ...fields });
}

// One thing missing or wrong in turn, in a holiday or in the theme.
const WITHOUT_QUOTES = [
  {
    case: 'without a quotes key',
    spoil: (value: object) => without(value, 'quotes'),
  },
  {
    case: 'with null for its quotes',
    spoil: (value: object) => ({ ...value, quotes: null }),
  },
  {
    case: 'with text for its quotes',
    spoil: (value: object) => ({ ...value, quotes: QUOTE.text }),
  },
];
const UNUSABLE_QUOTES = [
  { case: 'without a text', quote: without(QUOTE, 'text') },
  { case: 'with an empty text', quote: { ...QUOTE, text: '' } },
  { case: 'with a number for its text', quote: { ...QUOTE, text: 1843 } },
  { case: 'without an author', quote: without(QUOTE, 'author') },
  { case: 'with an empty author', quote: { ...QUOTE, author: '' } },
  { case: 'with null for its author', quote: { ...QUOTE, author: null } },
  { case: "that's only text", quote: QUOTE.text },
  { case: "that's null", quote: null },
];

describe('readHolidays', () => {
  it("reads each holiday's name, date, emoji and quotes from this version's answer", () => {
    expect(readHolidays(keptAnswer(ANSWER))).toEqual([
      {
        name: 'Christmas',
        date: '2026-12-25',
        emoji: '🎄',
        quotes: CHRISTMAS.quotes,
      },
      {
        name: "New Year's",
        date: '2027-01-01',
        emoji: '🎉',
        quotes: NEW_YEAR.quotes,
      },
    ]);
  });

  it("reads a newer server's holiday, with no emoji for its artwork of another type", () => {
    expect(readHolidays(keptAnswer(FROM_A_NEWER_SERVER))).toEqual([
      {
        name: 'Pi Day',
        date: '2027-03-14',
        emoji: undefined,
        quotes: [{ text: 'As easy as pie.', author: 'A saying' }],
      },
    ]);
  });

  it.each([
    { case: 'without a name', holiday: without(VALENTINES_DAY, 'name') },
    { case: 'with an empty name', holiday: { ...VALENTINES_DAY, name: '' } },
    {
      case: 'with a number for its name',
      holiday: { ...VALENTINES_DAY, name: 14 },
    },
    { case: 'without a date', holiday: without(VALENTINES_DAY, 'date') },
    { case: 'on Feb 30', holiday: { ...VALENTINES_DAY, date: '2027-02-30' } },
    {
      case: 'on Feb 29 in a year without one',
      holiday: { ...VALENTINES_DAY, date: '2027-02-29' },
    },
    {
      case: 'with an instant for its date',
      holiday: { ...VALENTINES_DAY, date: '2027-02-14T05:00:00.000Z' },
    },
  ])('leaves out a holiday $case, and keeps the others', ({ holiday }) => {
    const [christmas, newYear] = ANSWER.upcoming;
    const answer = keptAnswer({ upcoming: [christmas, holiday, newYear] });

    const names = readHolidays(answer).map(({ name }) => name);

    expect(names).toEqual(['Christmas', "New Year's"]);
  });

  it.each([
    { case: 'without artwork', holiday: without(VALENTINES_DAY, 'artwork') },
    {
      case: 'with an emoji in artwork of another type',
      holiday: { ...VALENTINES_DAY, artwork: { type: 'image', emoji: '💌' } },
    },
    {
      case: 'with an empty emoji',
      holiday: { ...VALENTINES_DAY, artwork: { type: 'emoji', emoji: '' } },
    },
    {
      case: 'with a number for its emoji',
      holiday: { ...VALENTINES_DAY, artwork: { type: 'emoji', emoji: 14 } },
    },
  ])('keeps a holiday $case, with no emoji', ({ holiday }) => {
    expect(readHolidays(keptAnswer({ upcoming: [holiday] }))).toEqual([
      {
        name: "Valentine's Day",
        date: '2027-02-14',
        emoji: undefined,
        quotes: [],
      },
    ]);
  });

  it.each(WITHOUT_QUOTES)(
    'keeps a holiday $case, with no quotes',
    ({ spoil }) => {
      const answer = keptAnswer({ upcoming: [spoil(VALENTINES_DAY)] });

      expect(readHolidays(answer)).toEqual([
        {
          name: "Valentine's Day",
          date: '2027-02-14',
          emoji: '💌',
          quotes: [],
        },
      ]);
    },
  );

  it.each(UNUSABLE_QUOTES)(
    'leaves out a quote $case, and keeps the others',
    ({ quote }) => {
      const [bless, happy] = CHRISTMAS.quotes;
      const holiday = { ...VALENTINES_DAY, quotes: [bless, quote, happy] };

      const [read] = readHolidays(keptAnswer({ upcoming: [holiday] }));

      expect(read?.quotes).toEqual([bless, happy]);
    },
  );
});

describe('readThemeQuotes', () => {
  it("reads the quotes of the theme that shows from this version's answer", () => {
    expect(readThemeQuotes(keptAnswer(ANSWER))).toEqual(CHRISTMAS.quotes);
  });

  it("reads a newer server's, without their new field", () => {
    expect(readThemeQuotes(keptAnswer(FROM_A_NEWER_SERVER))).toEqual([
      { text: 'As easy as pie.', author: 'A saying' },
    ]);
  });

  it('reads none while no theme shows', () => {
    expect(readThemeQuotes(keptAnswer({ theme: null }))).toEqual([]);
  });

  it.each(WITHOUT_QUOTES)('reads none of a theme $case', ({ spoil }) => {
    const answer = keptAnswer({ theme: spoil(CHRISTMAS) });

    expect(readThemeQuotes(answer)).toEqual([]);
  });

  it.each(UNUSABLE_QUOTES)(
    'leaves out a quote $case, and keeps the others',
    ({ quote }) => {
      const [bless, happy] = CHRISTMAS.quotes;
      const theme = { ...CHRISTMAS, quotes: [bless, quote, happy] };

      expect(readThemeQuotes(keptAnswer({ theme }))).toEqual([bless, happy]);
    },
  );
});

describe('readActiveThemes', () => {
  it("reads the active themes' keys from this version's answer", () => {
    expect(readActiveThemes(keptAnswer(ANSWER))).toEqual([
      'christmas',
      'winter',
    ]);
  });

  it('reads none from an empty list, though a theme shows', () => {
    expect(readActiveThemes(keptAnswer({ active: [] }))).toEqual([]);
  });

  it.each([
    {
      case: "without a list, as an older server's is",
      answer: without(ANSWER, 'active'),
    },
    { case: 'with null for its list', answer: { ...ANSWER, active: null } },
    { case: 'with text for its list', answer: { ...ANSWER, active: 'winter' } },
    {
      case: 'with a list of objects',
      answer: { ...ANSWER, active: [{ key: 'winter' }] },
    },
    {
      case: 'with a number in its list',
      answer: { ...ANSWER, active: ['winter', 4] },
    },
  ])(
    'reads the key of the theme that shows from an answer $case',
    ({ answer }) => {
      expect(readActiveThemes(themeAnswerSchema.parse(answer))).toEqual([
        'christmas',
      ]);
    },
  );

  it('reads none from an answer without a list while no theme shows', () => {
    const answer = themeAnswerSchema.parse(without(NO_THEME, 'active'));

    expect(readActiveThemes(answer)).toEqual([]);
  });
});
