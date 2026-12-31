import { describe, expect, it } from 'vitest';
import { endShoppingSchema, startShoppingSchema } from './shopping.ts';

const SESSION_ID = '01a2c77a-bffa-7b6e-9d15-7c2e8f4a0b93';
const START = {
  id: SESSION_ID,
  storeId: '01a222b8-51e6-7a92-8c5d-3f0b7e9d4a61',
  device: 'alex-phone',
};
// Of version 4, whose 13th digit says so.
const UUID_V4 = '6f1c2b8e-0d3a-4e57-9b64-c8a1f05d2e93';

describe('startShoppingSchema', () => {
  // A phone keeps its version of the app until Reload is tapped, so after a
  // rollback a newer one starts a session on this server (SYNC-10).
  it("reads a start, and drops a field that it doesn't know", () => {
    const start = { ...START, startedBy: 'sam' };

    expect(startShoppingSchema.parse(start)).toStrictEqual(START);
  });

  it.each([
    { what: 'without an ID', start: { ...START, id: undefined } },
    { what: 'without a store', start: { ...START, storeId: undefined } },
    { what: 'without a device', start: { ...START, device: undefined } },
    { what: 'with a UUIDv4 for its ID', start: { ...START, id: UUID_V4 } },
    {
      what: 'with its ID in capitals',
      start: { ...START, id: START.id.toUpperCase() },
    },
    {
      what: "with a UUIDv4 for its store's ID",
      start: { ...START, storeId: UUID_V4 },
    },
    {
      what: "with its store's ID in capitals",
      start: { ...START, storeId: START.storeId.toUpperCase() },
    },
    // An item can be for any store, and a trip is always at one.
    { what: 'with null for its store', start: { ...START, storeId: null } },
    {
      what: 'with a device in capitals',
      start: { ...START, device: 'Alex-Phone' },
    },
  ])('refuses a start $what', ({ start }) => {
    expect(startShoppingSchema.safeParse(start).success).toBe(false);
  });
});

describe('endShoppingSchema', () => {
  it("reads an end, and drops a field that it doesn't know", () => {
    const end = { id: SESSION_ID, endedBy: 'sam' };

    expect(endShoppingSchema.parse(end)).toStrictEqual({ id: SESSION_ID });
  });

  it.each([
    { what: 'without an ID', end: {} },
    { what: 'with a UUIDv4 for its ID', end: { id: UUID_V4 } },
    { what: 'with its ID in capitals', end: { id: SESSION_ID.toUpperCase() } },
  ])('refuses an end $what', ({ end }) => {
    expect(endShoppingSchema.safeParse(end).success).toBe(false);
  });
});
