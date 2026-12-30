import { describe, expect, it } from 'vitest';
import { GROCERY_CATEGORIES } from './fields.ts';
import { groceryIntentSchema } from './intents.ts';
import { REJECTION_REASONS } from './reducer.ts';
import {
  INVALID_MUTATION_REASON,
  MAX_PUSH_MUTATIONS,
  pullQuerySchema,
  pushRequestSchema,
} from './sync.ts';

// The wire format: what a client sends to push and to pull, written out as
// literals that no helper builds. Add a case when the format gains one, and
// never edit one: a phone may hold unsent entries from an older version of
// the app, and the server must still take them (SYNC-10).

const ADD_ITEM = {
  intent: 'AddItem',
  mutationId: '01a222a4-4f0c-7b1e-8f3a-6c2d9e0b4a71',
  itemId: '01a222a4-4f0c-7e2a-9c41-b8f05d3e7a26',
  occurredAt: '2026-11-28T14:52:03.212Z',
  device: 'wall',
  name: 'Eggs',
  category: 'dairy',
  quantity: 1,
  notes: '',
} as const;
const MARK_PURCHASED = {
  intent: 'MarkPurchased',
  mutationId: '01a222eb-abc0-7d58-a2e7-4f19c6b03d8e',
  itemId: '01a21eea-76cd-7a64-b0d2-5e8c47f19a3b',
  occurredAt: '2026-11-28T16:10:00.000Z',
  device: 'alex-phone',
} as const;
const NEED_AGAIN = {
  intent: 'NeedAgain',
  mutationId: '01a22376-59d2-7f41-8b6e-d3a9c20e5f17',
  itemId: '01a21eea-76cd-7a64-b0d2-5e8c47f19a3b',
  occurredAt: '2026-11-28T18:41:27.530Z',
  device: 'wall',
} as const;
const SET_QUANTITY = {
  intent: 'SetQuantity',
  mutationId: '01a222b0-c990-7c25-9a8f-17e4b6d0c3a2',
  itemId: '01a222a4-4f0c-7e2a-9c41-b8f05d3e7a26',
  occurredAt: '2026-11-28T15:05:41.008Z',
  device: 'sam-phone',
  quantity: 2,
} as const;
const EDIT_NOTES = {
  intent: 'EditNotes',
  mutationId: '01a222b1-1e93-7a0d-b5c8-2f6e9d14a7b3',
  itemId: '01a222a4-4f0c-7e2a-9c41-b8f05d3e7a26',
  occurredAt: '2026-11-28T15:06:02.771Z',
  device: 'sam-phone',
  notes: 'Brown, a dozen',
} as const;
const DELETE_ITEM = {
  intent: 'DeleteItem',
  mutationId: '01a222be-8895-7e6c-8d2b-a5f03c9e1b74',
  itemId: '01a1f3c8-0b5e-7d93-a4f1-6b2c8e7d05f9',
  occurredAt: '2026-11-28T15:20:41.877Z',
  device: 'wall',
} as const;
const RENAME_ITEM = {
  intent: 'RenameItem',
  mutationId: '01a222b2-5c71-7f3e-a0d4-8e1b6c9f2a57',
  itemId: '01a222a4-4f0c-7e2a-9c41-b8f05d3e7a26',
  occurredAt: '2026-11-28T15:07:19.340Z',
  device: 'sam-phone',
  name: 'Free-range eggs',
} as const;
const SET_CATEGORY = {
  intent: 'SetCategory',
  mutationId: '01a222b3-0e28-7b94-8c6f-3d7a2e5b1c08',
  itemId: '01a222a4-4f0c-7e2a-9c41-b8f05d3e7a26',
  occurredAt: '2026-11-28T15:07:44.615Z',
  device: 'sam-phone',
  category: 'pantry',
} as const;
const PIN_STAPLE = {
  intent: 'PinStaple',
  mutationId: '01a222b4-7d3f-7a1c-9b5e-6f0d8c2a4e19',
  itemId: '01a21b57-2e90-7c4d-a18f-3b6e5d7f0c82',
  occurredAt: '2026-11-28T15:09:02.486Z',
  device: 'wall',
} as const;
const HIDE_STAPLE = {
  intent: 'HideStaple',
  mutationId: '01a222b4-c8a2-7e60-8d17-1a9f4b3c7e52',
  itemId: '01a1e0d4-93bf-7f28-b6c5-8d2a7e1f4c60',
  occurredAt: '2026-11-28T15:09:21.794Z',
  device: 'wall',
} as const;
const RANK_STAPLE = {
  intent: 'RankStaple',
  mutationId: '01a222b6-1f5b-7d49-a3e8-5c7b0d9e2f36',
  itemId: '01a21b57-2e90-7c4d-a18f-3b6e5d7f0c82',
  occurredAt: '2026-11-28T15:10:49.103Z',
  device: 'sam-phone',
} as const;
const ADD_ITEM_FOR_A_STORE = {
  intent: 'AddItem',
  mutationId: '01a222a5-8b3d-7f4e-9a61-2c7d5e0f8b14',
  itemId: '01a222a5-8b3d-7c09-b2f7-4e1a6d3c9058',
  occurredAt: '2026-11-28T14:53:24.157Z',
  device: 'wall',
  name: 'Cider',
  category: 'beverages',
  quantity: 2,
  notes: 'The unfiltered one',
  storeId: '01a21c03-6f1d-7e85-9b24-c0d7a3e5f816',
} as const;
const SET_STORE = {
  intent: 'SetStore',
  mutationId: '01a222b7-3c84-7b2d-8e90-7a5f1c4d6b23',
  itemId: '01a222a4-4f0c-7e2a-9c41-b8f05d3e7a26',
  occurredAt: '2026-11-28T15:12:43.652Z',
  device: 'sam-phone',
  storeId: '01a21c03-6f1d-7e85-9b24-c0d7a3e5f816',
} as const;
const SET_ANY_STORE = {
  intent: 'SetStore',
  mutationId: '01a222b7-9e15-7d6c-a3f8-1b8e4c7d2a90',
  itemId: '01a222a5-8b3d-7c09-b2f7-4e1a6d3c9058',
  occurredAt: '2026-11-28T15:13:08.629Z',
  device: 'sam-phone',
  storeId: null,
} as const;
const ADD_STORE = {
  intent: 'AddStore',
  mutationId: '01a222b8-51e6-7d0f-a4b3-9c8e2f6a1d75',
  itemId: '01a222b8-51e6-7a92-8c5d-3f0b7e9d4a61',
  occurredAt: '2026-11-28T15:13:54.662Z',
  device: 'alex-phone',
  name: 'Corner Market',
  aisleOrder: ['produce', 'bakery', 'frozen', 'dairy'],
} as const;
const RENAME_STORE = {
  intent: 'RenameStore',
  mutationId: '01a222b9-7a2c-7e58-b1d6-0f4c8a3e5b97',
  itemId: '01a222b8-51e6-7a92-8c5d-3f0b7e9d4a61',
  occurredAt: '2026-11-28T15:15:10.508Z',
  device: 'alex-phone',
  name: 'Farm Stand',
} as const;
const SET_AISLE_ORDER = {
  intent: 'SetAisleOrder',
  mutationId: '01a222ba-0d93-7c41-9f2a-6e7b5d1c8f30',
  itemId: '01a222b8-51e6-7a92-8c5d-3f0b7e9d4a61',
  occurredAt: '2026-11-28T15:15:48.243Z',
  device: 'alex-phone',
  aisleOrder: ['bakery', 'produce', 'household'],
} as const;
const DELETE_STORE = {
  intent: 'DeleteStore',
  mutationId: '01a222ba-e6f8-7391-8d47-a1c5e9b2f064',
  itemId: '01a21c03-6f1d-7e85-9b24-c0d7a3e5f816',
  occurredAt: '2026-11-28T15:16:43.896Z',
  device: 'sam-phone',
} as const;

// What uuid's v4() and crypto.randomUUID() make (TS-9).
const UUID_V4 = '9b2f1c3e-4d5a-4b6c-8d7e-0f1a2b3c4d5e';

// Entries the intent schema refuses. The first five are intents that an older
// server meets after a rollback, or that a client's bug sends; the rest aren't
// intents at all.
const UNREADABLE = [
  {
    what: "an intent the schema doesn't know, FutureIntent,",
    entry: {
      intent: 'FutureIntent',
      mutationId: '01a22410-7c2e-7b5a-9e3d-2c8f1a6b0d94',
      itemId: '01a222a4-4f0c-7e2a-9c41-b8f05d3e7a26',
      occurredAt: '2026-11-28T15:02:19.340Z',
      device: 'sam-phone',
    },
  },
  {
    what: "a mutation ID that isn't a UUIDv7",
    entry: { ...MARK_PURCHASED, mutationId: UUID_V4 },
  },
  {
    what: 'an intent without a mutation ID',
    entry: {
      intent: 'MarkPurchased',
      itemId: '01a21eea-76cd-7a64-b0d2-5e8c47f19a3b',
      occurredAt: '2026-11-28T16:10:00.000Z',
      device: 'alex-phone',
    },
  },
  {
    what: 'a category off the list',
    entry: { ...ADD_ITEM, category: 'pet-supplies' },
  },
  {
    what: 'a name of 81 characters',
    entry: { ...ADD_ITEM, name: 'n'.repeat(81) },
  },
  { what: 'an empty object', entry: {} },
  { what: 'null', entry: null },
  { what: 'a string', entry: 'MarkPurchased' },
  { what: 'a number', entry: 42 },
  { what: 'an array', entry: [MARK_PURCHASED] },
];

// The largest mutation the intent schema returns, as JSON.stringify writes
// it: an AddItem with every field at its limit, and a name and notes of a
// control character, which JSON writes in six bytes, as \u0001. It takes
// 3,795 bytes, so a full batch of 25 takes 94,915 of the 102,400 the server
// takes: 26 would fit, and 27 wouldn't. When the cap or a limit grows, or
// AddItem gains a field, a test below fails, and whoever made the change
// works the batch out again.
const LARGEST_MUTATION = {
  intent: 'AddItem',
  mutationId: '01a222a4-4f0c-7b1e-8f3a-6c2d9e0b4a71',
  itemId: '01a222a4-4f0c-7e2a-9c41-b8f05d3e7a26',
  occurredAt: '2026-11-28T14:52:03.212Z',
  device: 'd'.repeat(32),
  name: '\u0001'.repeat(80),
  category: 'personal-care',
  quantity: 99,
  notes: '\u0001'.repeat(500),
  storeId: '01a21c03-6f1d-7e85-9b24-c0d7a3e5f816',
} as const;

// A full batch: as many of the largest mutation as a push may carry, so that
// the size test follows the cap.
const LARGEST_BATCH = {
  mutations: Array.from({ length: MAX_PUSH_MUTATIONS }, () => LARGEST_MUTATION),
};

// The server's cap on an /api body: API_BODY_LIMIT_BYTES in src/server/app.ts,
// which src/shared can't import (ARCH-1).
const SERVER_BODY_LIMIT_BYTES = 100 * 1024;

/** How many bytes a body takes as the JSON a client sends. */
function jsonBytes(body: unknown): number {
  return new TextEncoder().encode(JSON.stringify(body)).byteLength;
}

describe('MAX_PUSH_MUTATIONS', () => {
  it('caps a push at 25 mutations', () => {
    expect(MAX_PUSH_MUTATIONS).toBe(25);
  });
});

describe('INVALID_MUTATION_REASON', () => {
  it("names an entry the server can't read invalid-mutation", () => {
    expect(INVALID_MUTATION_REASON).toBe('invalid-mutation');
  });

  it("isn't one of the reasons applyIntent returns", () => {
    expect(REJECTION_REASONS).not.toContain(INVALID_MUTATION_REASON);
  });
});

describe('pushRequestSchema', () => {
  it('takes one of each intent, in order, and returns each as the intent schema does', () => {
    const request = {
      mutations: [
        { ...ADD_ITEM, name: ' Eggs\n' },
        MARK_PURCHASED,
        NEED_AGAIN,
        SET_QUANTITY,
        EDIT_NOTES,
        { ...DELETE_ITEM, fromNewerApp: true },
        { ...RENAME_ITEM, name: 'Free-range eggs ' },
        SET_CATEGORY,
        PIN_STAPLE,
        { ...HIDE_STAPLE, fromNewerApp: true },
        RANK_STAPLE,
        ADD_ITEM_FOR_A_STORE,
        SET_STORE,
        { ...SET_ANY_STORE, fromNewerApp: true },
        { ...ADD_STORE, name: ' Corner Market\n' },
        { ...RENAME_STORE, name: 'Farm Stand ' },
        SET_AISLE_ORDER,
        { ...DELETE_STORE, fromNewerApp: true },
      ],
    };

    expect(pushRequestSchema.parse(request)).toEqual({
      mutations: [
        ADD_ITEM,
        MARK_PURCHASED,
        NEED_AGAIN,
        SET_QUANTITY,
        EDIT_NOTES,
        DELETE_ITEM,
        RENAME_ITEM,
        SET_CATEGORY,
        PIN_STAPLE,
        HIDE_STAPLE,
        RANK_STAPLE,
        ADD_ITEM_FOR_A_STORE,
        SET_STORE,
        SET_ANY_STORE,
        ADD_STORE,
        RENAME_STORE,
        SET_AISLE_ORDER,
        DELETE_STORE,
      ],
    });
  });

  it("drops a field it doesn't know from the batch", () => {
    const request = { mutations: [MARK_PURCHASED], fromNewerApp: true };

    expect(pushRequestSchema.parse(request)).toEqual({
      mutations: [MARK_PURCHASED],
    });
  });

  it.each(UNREADABLE)(
    'reads $what as null, in its place between two mutations that come through',
    ({ entry }) => {
      const request = { mutations: [ADD_ITEM, entry, DELETE_ITEM] };

      expect(pushRequestSchema.parse(request)).toEqual({
        mutations: [ADD_ITEM, null, DELETE_ITEM],
      });
    },
  );

  it('takes a batch of nothing but unreadable entries', () => {
    const request = { mutations: [null, 'MarkPurchased', {}] };

    expect(pushRequestSchema.parse(request)).toEqual({
      mutations: [null, null, null],
    });
  });

  it.each([
    { what: 'one mutation', mutations: [MARK_PURCHASED] },
    {
      what: '25 mutations',
      mutations: Array.from({ length: 25 }, () => MARK_PURCHASED),
    },
  ])('takes $what', ({ mutations }) => {
    expect(pushRequestSchema.parse({ mutations })).toEqual({ mutations });
  });

  // The cap counts every entry, readable or not.
  it.each([
    { what: 'an empty batch', body: { mutations: [] } },
    {
      what: '26 mutations',
      body: { mutations: Array.from({ length: 26 }, () => MARK_PURCHASED) },
    },
    {
      what: '26 unreadable entries',
      body: { mutations: Array.from({ length: 26 }, () => null) },
    },
    {
      what: '25 mutations and an unreadable entry',
      body: {
        mutations: [...Array.from({ length: 25 }, () => MARK_PURCHASED), null],
      },
    },
    { what: 'a body without mutations', body: {} },
    {
      what: 'one mutation outside an array',
      body: { mutations: MARK_PURCHASED },
    },
    {
      what: 'mutations as text',
      body: { mutations: JSON.stringify([MARK_PURCHASED]) },
    },
    { what: 'mutations as null', body: { mutations: null } },
    { what: 'a bare array of mutations', body: [MARK_PURCHASED] },
    { what: 'null', body: null },
    {
      what: 'a batch as text',
      body: JSON.stringify({ mutations: [MARK_PURCHASED] }),
    },
  ])('refuses $what', ({ body }) => {
    expect(pushRequestSchema.safeParse(body).success).toBe(false);
  });

  it('returns a batch that nothing can change (TS-12)', () => {
    const request = pushRequestSchema.parse({ mutations: [MARK_PURCHASED] });

    expect(() => {
      // @ts-expect-error -- the type is read-only, and the object is frozen.
      request.mutations = [];
    }).toThrow(TypeError);
    expect(() => {
      // @ts-expect-error -- the type is read-only, and the array is frozen.
      request.mutations[0] = null;
    }).toThrow(TypeError);
  });
});

// What the cap protects: no batch is too big to send, so a client can always
// send a full batch of its oldest entries.
describe('pushRequestSchema and the largest mutation', () => {
  it('takes a full batch of the largest mutation unchanged', () => {
    expect(pushRequestSchema.parse(LARGEST_BATCH)).toEqual(LARGEST_BATCH);
  });

  it('sends a full batch of the largest mutation in no more than the 100 KiB the server takes', () => {
    expect(jsonBytes(LARGEST_BATCH)).toBeLessThanOrEqual(
      SERVER_BODY_LIMIT_BYTES,
    );
  });

  it.each([
    {
      what: 'a name of 81 characters',
      entry: { ...LARGEST_MUTATION, name: '\u0001'.repeat(81) },
    },
    {
      what: 'notes of 501 characters',
      entry: { ...LARGEST_MUTATION, notes: '\u0001'.repeat(501) },
    },
    {
      what: 'a device name of 33 characters',
      entry: { ...LARGEST_MUTATION, device: 'd'.repeat(33) },
    },
    {
      what: 'a quantity of 100',
      entry: { ...LARGEST_MUTATION, quantity: 100 },
    },
  ])(
    'reads the largest mutation with $what as null, so none is larger',
    ({ entry }) => {
      expect(pushRequestSchema.parse({ mutations: [entry] })).toEqual({
        mutations: [null],
      });
    },
  );

  it('has a category as long as the longest on the list', () => {
    expect(
      GROCERY_CATEGORIES.filter(
        (key) => key.length > LARGEST_MUTATION.category.length,
      ),
    ).toEqual([]);
  });

  // AddItem is the intent union's first option. An intent can gain an
  // optional field (SYNC-10), and that would make a larger mutation.
  it('carries every field an AddItem has', () => {
    const [addItem] = groceryIntentSchema.unwrap().options;

    expect(Object.keys(LARGEST_MUTATION).toSorted()).toEqual(
      Object.keys(addItem.shape).toSorted(),
    );
  });
});

// The browser runs Zod with jitless set, because the security policy blocks
// eval (src/web/zod-config.ts), while Node compiles a parser for each object
// schema. A phone and the server must decide alike. Nothing in these schemas
// makes the two differ: this is here for Zod updates.
describe('pushRequestSchema without compiled parsers', () => {
  it.each([
    {
      what: 'a batch with an unreadable entry',
      body: {
        mutations: [ADD_ITEM, { ...MARK_PURCHASED, intent: 'FutureIntent' }],
      },
    },
    {
      what: 'one of each intent',
      body: {
        mutations: [
          { ...ADD_ITEM, name: ' Eggs\n' },
          MARK_PURCHASED,
          NEED_AGAIN,
          SET_QUANTITY,
          EDIT_NOTES,
          { ...DELETE_ITEM, fromNewerApp: true },
          RENAME_ITEM,
          SET_CATEGORY,
          PIN_STAPLE,
          { ...HIDE_STAPLE, fromNewerApp: true },
          RANK_STAPLE,
          ADD_ITEM_FOR_A_STORE,
          SET_STORE,
          { ...SET_ANY_STORE, fromNewerApp: true },
          { ...ADD_STORE, name: ' Corner Market\n' },
          RENAME_STORE,
          SET_AISLE_ORDER,
          { ...DELETE_STORE, fromNewerApp: true },
        ],
      },
    },
    { what: 'an empty batch', body: { mutations: [] } },
  ])('gives $what the same answer', ({ body }) => {
    const compiled = pushRequestSchema.safeParse(body);
    const interpreted = pushRequestSchema.safeParse(body, { jitless: true });

    expect([interpreted.success, interpreted.data]).toEqual([
      compiled.success,
      compiled.data,
    ]);
  });
});

describe('pullQuerySchema', () => {
  it.each([
    { since: '0', version: 0 },
    { since: '1', version: 1 },
    { since: '1042', version: 1042 },
    { since: '9007199254740991', version: 9007199254740991 },
  ])('reads since=$since as the version $version', ({ since, version }) => {
    expect(pullQuerySchema.parse({ since })).toEqual({ since: version });
  });

  // A query string is text, so these are what a client's bug could send.
  it.each([
    { what: 'an empty since', query: { since: '' } },
    { what: 'a since of a space', query: { since: ' ' } },
    { what: 'a negative since', query: { since: '-1' } },
    { what: 'a since with a plus sign', query: { since: '+1' } },
    { what: 'a fraction', query: { since: '1.5' } },
    { what: 'a whole number with a fraction', query: { since: '1.0' } },
    { what: 'an exponent', query: { since: '1e3' } },
    { what: 'hexadecimal', query: { since: '0x10' } },
    { what: 'a leading zero', query: { since: '007' } },
    { what: 'a leading space', query: { since: ' 5' } },
    { what: 'a trailing space', query: { since: '5 ' } },
    {
      what: 'a trailing line break, which a multiline pattern would take',
      query: { since: '5\n' },
    },
    { what: 'a word', query: { since: 'latest' } },
    {
      what: 'the first number past the largest safe integer',
      query: { since: '9007199254740992' },
    },
    {
      what: 'a since given twice, which Hono hands over as an array',
      query: { since: ['1', '2'] },
    },
    { what: 'a since that is a number, not text', query: { since: 5 } },
    { what: 'no since', query: {} },
  ])('refuses $what', ({ query }) => {
    expect(pullQuerySchema.safeParse(query).success).toBe(false);
  });

  it("drops a field it doesn't know", () => {
    expect(pullQuerySchema.parse({ since: '5', limit: '10' })).toEqual({
      since: 5,
    });
  });

  it('returns a query that nothing can change (TS-12)', () => {
    const query = pullQuerySchema.parse({ since: '5' });

    expect(() => {
      // @ts-expect-error -- the type is read-only, and the object is frozen.
      query.since = 0;
    }).toThrow(TypeError);
  });
});

// The staples' cursor, by the same rules, for an app that asks for them.
describe('pullQuerySchema, given a catalogSince', () => {
  it.each([
    { catalogSince: '0', version: 0 },
    { catalogSince: '1042', version: 1042 },
    { catalogSince: '9007199254740991', version: 9007199254740991 },
  ])(
    'reads catalogSince=$catalogSince as the version $version',
    ({ catalogSince, version }) => {
      expect(pullQuerySchema.parse({ since: '5', catalogSince })).toEqual({
        since: 5,
        catalogSince: version,
      });
    },
  );

  // Every app from before the catalog sends none, and must get the answer it
  // knows, so a missing one is never read as 0.
  it('takes a query without one, and adds none', () => {
    expect(pullQuerySchema.parse({ since: '5' })).toStrictEqual({ since: 5 });
  });

  it.each([
    { what: 'an empty one', catalogSince: '' },
    { what: 'a space', catalogSince: ' ' },
    { what: 'a negative one', catalogSince: '-1' },
    { what: 'one with a plus sign', catalogSince: '+1' },
    { what: 'a fraction', catalogSince: '1.5' },
    { what: 'an exponent', catalogSince: '1e3' },
    { what: 'a leading zero', catalogSince: '007' },
    { what: 'a trailing line break', catalogSince: '5\n' },
    { what: 'a word', catalogSince: 'latest' },
    {
      what: 'the first number past the largest safe integer',
      catalogSince: '9007199254740992',
    },
    {
      what: 'one given twice, which Hono hands over as an array',
      catalogSince: ['1', '2'],
    },
    { what: 'a number, not text', catalogSince: 5 },
    { what: 'null', catalogSince: null },
  ])('refuses $what', ({ catalogSince }) => {
    expect(
      pullQuerySchema.safeParse({ since: '5', catalogSince }).success,
    ).toBe(false);
  });

  it('refuses one with no since', () => {
    expect(pullQuerySchema.safeParse({ catalogSince: '5' }).success).toBe(
      false,
    );
  });
});

// The stores' cursor, by the same rules, for an app that asks for them.
describe('pullQuerySchema, given a storesSince', () => {
  it.each([
    { storesSince: '0', version: 0 },
    { storesSince: '1042', version: 1042 },
    { storesSince: '9007199254740991', version: 9007199254740991 },
  ])(
    'reads storesSince=$storesSince as the version $version',
    ({ storesSince, version }) => {
      expect(pullQuerySchema.parse({ since: '5', storesSince })).toEqual({
        since: 5,
        storesSince: version,
      });
    },
  );

  it('reads all three versions beside each other, as an app that has the staples and the stores sends them, each as its own', () => {
    expect(
      pullQuerySchema.parse({
        since: '5',
        catalogSince: '6',
        storesSince: '7',
      }),
    ).toEqual({ since: 5, catalogSince: 6, storesSince: 7 });
  });

  // An app from before the stores sends none, and must get the answer it
  // knows, so a missing one is never read as 0.
  it('takes a query without one, and adds none', () => {
    expect(
      pullQuerySchema.parse({ since: '5', catalogSince: '6' }),
    ).toStrictEqual({ since: 5, catalogSince: 6 });
  });

  it.each([
    { what: 'an empty one', storesSince: '' },
    { what: 'a space', storesSince: ' ' },
    { what: 'a negative one', storesSince: '-1' },
    { what: 'one with a plus sign', storesSince: '+1' },
    { what: 'a fraction', storesSince: '1.5' },
    { what: 'an exponent', storesSince: '1e3' },
    { what: 'a leading zero', storesSince: '007' },
    { what: 'a trailing line break', storesSince: '5\n' },
    { what: 'a word', storesSince: 'latest' },
    {
      what: 'the first number past the largest safe integer',
      storesSince: '9007199254740992',
    },
    {
      what: 'one given twice, which Hono hands over as an array',
      storesSince: ['1', '2'],
    },
    { what: 'a number, not text', storesSince: 5 },
    { what: 'null', storesSince: null },
  ])('refuses $what', ({ storesSince }) => {
    expect(pullQuerySchema.safeParse({ since: '5', storesSince }).success).toBe(
      false,
    );
  });

  it('refuses one with no since', () => {
    expect(pullQuerySchema.safeParse({ storesSince: '5' }).success).toBe(false);
  });
});
