import { describe, expect, it } from 'vitest';
import { testId } from '../../data/test-support.ts';
import { photo, portrait } from './test-support.ts';
import { takeTurn, type Turn, type TurnInput, type Waits } from './turns.ts';

// Every wait below is a sum of halves, quarters and eighths, which a number
// holds exactly, so that what a turn leaves can be compared as it is.
const HALF_BY_CHANCE = () => 0.5;

const TURNS = 20_000;
const PHOTOS_OF_A_KIND = 25;

/** The waits of photos by their number, such as { 1: 0.5 }. */
function waitsOf(waits: Readonly<Record<number, number>>): Waits {
  return new Map(
    Object.entries(waits).map(([n, wait]) => [testId(Number(n)), wait]),
  );
}

/** The IDs of these photos by their number. */
function idsOf(...numbers: number[]): ReadonlySet<string> {
  return new Set(numbers.map(testId));
}

/**
 * Takes a turn over these photos. Unless the test says otherwise, no theme is
 * active, nothing is on the wall or passed over, and chance is always a half.
 */
function turnOver(
  photos: TurnInput['photos'],
  rest: Partial<Omit<TurnInput, 'photos'>>,
): Turn | undefined {
  return takeTurn({
    photos,
    activeThemes: [],
    waits: undefined,
    onTheWall: new Set(),
    passedOver: new Set(),
    random: HALF_BY_CHANCE,
    ...rest,
  });
}

/** The IDs of the slide's photos, from the left. */
function slideOf(turn: Turn | undefined): readonly string[] | undefined {
  return turn?.slide.map(({ id }) => id);
}

/** Chance that's made up, and the same in every run: the draws in turn, then an error. */
function draws(...numbers: number[]): () => number {
  const left = numbers[Symbol.iterator]();
  return () => {
    const { value, done } = left.next();
    if (done === true) throw new Error('No draw is left');
    return value;
  };
}

/** Chance for as many draws as a test needs: Lehmer's generator, as C++ has it in minstd_rand. */
function createChance(): () => number {
  let state = 1;
  return () => {
    state = (state * 48_271) % 2_147_483_647;
    return state / 2_147_483_647;
  };
}

describe('takeTurn, by the waits', () => {
  it('shows the photo whose wait is over first, and runs the time until then off the others', () => {
    const photos = [photo(1), photo(2), photo(3)];
    const waits = waitsOf({ 1: 0.75, 2: 0.25, 3: 0.5 });

    const turn = turnOver(photos, { waits, random: draws(0.125) });

    expect(turn).toEqual({
      slide: [photo(2)],
      waits: waitsOf({ 1: 0.5, 2: 0.625, 3: 0.25 }),
    });
  });

  it("runs the time off each wait as fast as its photo's weight", () => {
    const photos = [
      photo(1),
      photo(2),
      photo(3, { themes: ['winter'] }),
      photo(4, { isFavorite: true }),
      photo(5, { themes: ['winter'], isFavorite: true }),
    ];
    const waits = waitsOf({ 1: 0.25, 2: 1, 3: 3, 4: 1, 5: 3 });

    const turn = turnOver(photos, { waits, activeThemes: ['winter'] });

    expect(turn?.waits).toEqual(waitsOf({ 1: 1, 2: 0.75, 3: 2, 4: 0.5, 5: 1 }));
  });

  it.each([
    { draw: 0, wait: 0.5 },
    { draw: 0.875, wait: 1.375 },
  ])(
    'gives the photo that shows a new wait of $wait at a draw of $draw',
    ({ draw, wait }) => {
      const turn = turnOver([photo(1), photo(2)], {
        waits: waitsOf({ 1: 0.25, 2: 1 }),
        random: draws(draw),
      });

      expect(turn?.waits.get(testId(1))).toBe(wait);
    },
  );

  // As one is that was passed over for a while.
  it('shows an overdue photo first, counts what it was late toward its new wait, and moves no other wait', () => {
    const photos = [photo(1), photo(2), photo(3)];
    const waits = waitsOf({ 1: 0.25, 2: -0.75, 3: -0.5 });

    const turn = turnOver(photos, { waits });

    expect(turn).toEqual({
      slide: [photo(2)],
      waits: waitsOf({ 1: 0.25, 2: 0.25, 3: -0.5 }),
    });
  });

  it('starts each photo somewhere in its wait, by chance, on the first turn', () => {
    const photos = [photo(1), photo(2), photo(3)];

    const turn = turnOver(photos, { random: draws(0.75, 0.25, 0.5, 0.125) });

    expect(turn).toEqual({
      slide: [photo(2)],
      waits: waitsOf({ 1: 0.5, 2: 0.625, 3: 0.25 }),
    });
  });

  it('forgets the wait of a photo that has left the list, and never waits for it', () => {
    const waits = waitsOf({ 1: 0.75, 2: 0.25, 3: 1 });

    const turn = turnOver([photo(1), photo(3)], { waits });

    expect(turn).toEqual({
      slide: [photo(1)],
      waits: waitsOf({ 1: 1, 3: 0.25 }),
    });
  });

  it('answers nothing for an empty list', () => {
    expect(turnOver([], {})).toBeUndefined();
  });
});

describe('takeTurn, with a photo that joined since the last turn', () => {
  it('shows it next, before one that is overdue, and moves no other wait', () => {
    const photos = [photo(1), photo(2), photo(3)];
    const waits = waitsOf({ 1: -0.5, 2: 0 });

    const turn = turnOver(photos, { waits });

    expect(turn).toEqual({
      slide: [photo(3)],
      waits: waitsOf({ 1: -0.5, 2: 0, 3: 1 }),
    });
  });

  it('shows two of them one after the other, the older one first', () => {
    const photos = [photo(1), photo(2), photo(3)];

    const first = turnOver(photos, { waits: waitsOf({ 1: -0.5 }) });
    const second = turnOver(photos, {
      waits: first?.waits,
      onTheWall: idsOf(2),
    });

    expect([slideOf(first), slideOf(second)]).toEqual([
      [testId(2)],
      [testId(3)],
    ]);
  });
});

describe('takeTurn, by the weights', () => {
  // The plain photo, number 2, is due in 0.25. Another whose wait runs down
  // four times as fast is due then too when it has four times as long.
  it.each([
    {
      case: 'a photo of the active theme',
      fields: { themes: ['winter'] },
      sooner: 0.99,
      later: 1.01,
    },
    {
      case: 'a photo of both active themes',
      fields: { themes: ['christmas', 'winter'] },
      sooner: 0.99,
      later: 1.01,
    },
    {
      case: 'a favorite',
      fields: { isFavorite: true },
      sooner: 0.49,
      later: 0.51,
    },
    {
      case: 'a favorite of the active theme',
      fields: { themes: ['fall', 'winter'], isFavorite: true },
      sooner: 1.99,
      later: 2.01,
    },
    {
      case: 'a photo of a theme that is not active',
      fields: { themes: ['fall'] },
      sooner: 0.24,
      later: 0.26,
    },
  ])(
    'shows $case before a plain one that is due in 0.25 when its own wait is $sooner, and after it when it is $later',
    ({ fields, sooner, later }) => {
      const slides = [sooner, later].map((wait) => {
        const turn = turnOver([photo(1, fields), photo(2)], {
          activeThemes: ['christmas', 'winter'],
          waits: waitsOf({ 1: wait, 2: 0.25 }),
        });
        return slideOf(turn);
      });

      expect(slides).toEqual([[testId(1)], [testId(2)]]);
    },
  );

  // Every other photo is a portrait, so that one that's taken along as a
  // partner, before its wait is over, counts too.
  it('shows a photo of the active theme 4 times as often as a plain one, a favorite twice and one that is both 8 times, over 20,000 turns', () => {
    const kinds = [
      {},
      { themes: ['winter'] },
      { isFavorite: true },
      { themes: ['winter'], isFavorite: true },
    ];
    const photos = kinds.flatMap((fields, kind) =>
      Array.from({ length: PHOTOS_OF_A_KIND }, (_, i) => {
        const n = kind * PHOTOS_OF_A_KIND + i;
        return n % 2 === 0 ? photo(n, fields) : portrait(n, fields);
      }),
    );
    const random = createChance();
    const shownByKind = kinds.map(() => 0);
    let turn: Turn | undefined;

    for (let count = 0; count < TURNS; count += 1) {
      turn = turnOver(photos, {
        activeThemes: ['winter'],
        waits: turn?.waits,
        onTheWall: new Set(slideOf(turn)),
        random,
      });
      for (const shown of turn?.slide ?? []) {
        const kind = Math.floor(photos.indexOf(shown) / PHOTOS_OF_A_KIND);
        shownByKind[kind] = (shownByKind[kind] ?? 0) + 1;
      }
    }

    // Each count over what the plain photos' makes it at its weight, which is
    // 1.0 from 0.95 up to 1.05.
    const [plain = 0, active = 0, favorite = 0, both = 0] = shownByKind;
    const asExpected = [
      active / (plain * 4),
      favorite / (plain * 2),
      both / (plain * 8),
    ];
    expect(asExpected.map((share) => share.toFixed(1))).toEqual([
      '1.0',
      '1.0',
      '1.0',
    ]);
  });
});

describe('takeTurn, with portraits', () => {
  it.each([
    {
      case: 'that shares a theme with it',
      others: [
        portrait(2, { themes: ['summer'] }),
        portrait(3, { themes: ['fall', 'christmas'] }),
        portrait(4, { themes: ['winter'] }),
      ],
      partner: 3,
    },
    {
      case: 'that shares a keyword in any letter case',
      others: [
        portrait(2, { keywords: ['Beach'] }),
        portrait(3, { keywords: ['Snow', 'LAKE'] }),
        portrait(4, { keywords: ['Lake'] }),
      ],
      partner: 3,
    },
    {
      case: 'when none shares anything with it',
      others: [
        portrait(2, { themes: ['summer'], keywords: ['Beach'] }),
        portrait(3),
      ],
      partner: 2,
    },
    {
      case: 'though a landscape shares more with it',
      others: [
        photo(2, { themes: ['christmas', 'winter'], keywords: ['Lake'] }),
        portrait(3),
      ],
      partner: 3,
    },
  ])(
    'shows a portrait beside the first other one $case',
    ({ others, partner }) => {
      const first = portrait(1, {
        themes: ['christmas', 'winter'],
        keywords: ['lake'],
      });

      const turn = turnOver([first, ...others], {
        waits: waitsOf({ 1: 0.25, 2: 0.5, 3: 0.75, 4: 1 }),
      });

      expect(slideOf(turn)).toEqual([testId(1), testId(partner)]);
    },
  );

  // The queue goes by when a photo is due, so the newest can be the first in it.
  it('takes the partner that is due first, though the list has another before it', () => {
    const turn = turnOver([portrait(1), portrait(2), portrait(3)], {
      waits: waitsOf({ 1: 0.25, 2: 1, 3: 0.5 }),
    });

    expect(slideOf(turn)).toEqual([testId(1), testId(3)]);
  });

  it.each([
    { case: 'the older one', waits: { 1: 0.25, 2: 0.5 } },
    { case: 'the newer one', waits: { 1: 0.5, 2: 0.25 } },
  ])(
    'has the older of two portraits on the left when $case is due first',
    ({ waits }) => {
      const turn = turnOver([portrait(1), portrait(2)], {
        waits: waitsOf(waits),
      });

      expect(slideOf(turn)).toEqual([testId(1), testId(2)]);
    },
  );

  it('gives both portraits a new wait, on top of what the partner had left', () => {
    const photos = [portrait(1), portrait(2), portrait(3)];
    const waits = waitsOf({ 1: 0.75, 2: 0.25, 3: 2 });

    const turn = turnOver(photos, { waits, random: draws(0.25, 0.125) });

    expect(turn?.waits).toEqual(waitsOf({ 1: 1.25, 2: 0.625, 3: 1.75 }));
  });

  // Photos 3 and 4 are past the limit too, one on either side, but don't show.
  // The portraits are favorites, so that a limit that goes by the weight shows.
  it('counts what a partner had left, and how late a photo was, toward its new wait by at most one wait, and moves no other wait', () => {
    const photos = [
      portrait(1, { isFavorite: true }),
      portrait(2, { isFavorite: true }),
      photo(3),
      photo(4),
    ];
    const waits = waitsOf({ 1: -5, 2: 5, 3: -2, 4: 5 });

    const turn = turnOver(photos, { waits });

    expect(turn).toEqual({
      slide: [photos[0], photos[1]],
      waits: waitsOf({ 1: 0, 2: 2, 3: -2, 4: 5 }),
    });
  });

  it('shows the only portrait alone', () => {
    const turn = turnOver([photo(1), portrait(2), photo(3)], {
      waits: waitsOf({ 1: 0.5, 2: 0.25, 3: 0.75 }),
    });

    expect(slideOf(turn)).toEqual([testId(2)]);
  });

  it('shows a landscape alone, though a portrait that shares a theme with it waits', () => {
    const themes = ['winter'];
    const photos = [photo(1, { themes }), portrait(2, { themes })];

    const turn = turnOver(photos, { waits: waitsOf({ 1: 0.25, 2: 0.5 }) });

    expect(slideOf(turn)).toEqual([testId(1)]);
  });
});

describe('takeTurn, with a photo on the wall', () => {
  it('shows any other photo first, however overdue the one on the wall is', () => {
    const turn = turnOver([photo(1), photo(2)], {
      waits: waitsOf({ 1: -2, 2: 5 }),
      onTheWall: idsOf(1),
    });

    expect(slideOf(turn)).toEqual([testId(2)]);
  });

  it('shows it again when there is no other', () => {
    const turn = turnOver([photo(1)], {
      waits: waitsOf({ 1: 0.5 }),
      onTheWall: idsOf(1),
    });

    expect(slideOf(turn)).toEqual([testId(1)]);
  });

  it.each([
    {
      taken: 'another portrait',
      when: 'that one shares something too',
      keywordsOf3: ['lake'],
      partner: 3,
    },
    {
      taken: 'the one on the wall',
      when: 'it alone shares something',
      keywordsOf3: ['beach'],
      partner: 1,
    },
  ])('takes $taken as the partner when $when', ({ keywordsOf3, partner }) => {
    const photos = [
      portrait(1, { keywords: ['lake'] }),
      portrait(2, { keywords: ['lake'] }),
      portrait(3, { keywords: keywordsOf3 }),
    ];

    const turn = turnOver(photos, {
      waits: waitsOf({ 1: 0.5, 2: 0.25, 3: 5 }),
      onTheWall: idsOf(1),
    });

    expect(slideOf(turn)).toEqual([2, partner].toSorted().map(testId));
  });
});

describe('takeTurn, with a photo that is passed over', () => {
  it('shows the one after it, and runs its wait down all the same', () => {
    const turn = turnOver([photo(1), photo(2)], {
      waits: waitsOf({ 1: 0.25, 2: 0.75 }),
      passedOver: idsOf(1),
    });

    expect(turn).toEqual({
      slide: [photo(2)],
      waits: waitsOf({ 1: -0.5, 2: 1 }),
    });
  });

  it('never takes it as a partner', () => {
    const keywords = ['lake'];
    const photos = [
      portrait(1, { keywords }),
      portrait(2, { keywords }),
      portrait(3),
    ];

    const turn = turnOver(photos, {
      waits: waitsOf({ 1: 0.25, 2: 0.5, 3: 1 }),
      passedOver: idsOf(2),
    });

    expect(slideOf(turn)).toEqual([testId(1), testId(3)]);
  });

  it('answers nothing when every photo is', () => {
    const turn = turnOver([photo(1), portrait(2)], {
      waits: waitsOf({ 1: 0.25, 2: 0.5 }),
      passedOver: idsOf(1, 2),
    });

    expect(turn).toBeUndefined();
  });
});
