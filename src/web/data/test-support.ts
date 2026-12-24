import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { expect, onTestFinished, vi } from 'vitest';
import { createGroceryDb, type GroceryDb, readMeta } from './grocery-db.ts';
import type { LocalItem } from './local-item.ts';
import type { Now } from './now.ts';
import { replayOutbox } from './replay.ts';
import type { EventStream } from './sync-events.ts';

/** The short name that setUpDevice gives the device. */
export const TEST_SHORT_NAME = 'alex';

/** The device name that setUpDevice gives the device. */
export const TEST_DEVICE_NAME = 'alex-phone';

// A whole second, at which an instant must keep its .000 (sync.md, One
// spelling). The test IDs below begin with it, as a UUIDv7 begins with the
// time it was made.
const TEST_CLOCK_START = Date.parse('2026-11-28T16:10:00.000Z');
const TEST_ID_TIME = '01a222eb-abc0';
// A UUIDv7's version and variant digits, with nothing random after them.
const TEST_ID_VERSION_AND_VARIANT = '7000-8000';
const TEST_ID_COUNT_DIGITS = 12;
const HEX = 16;

/**
 * Opens a database on an IndexedDB of its own, or on the one its test made,
 * so no test sees another's rows (TEST-8). When the test finishes, it checks
 * that items is exactly serverItems with the outbox replayed on top, without
 * the deleted ones, then closes the database.
 */
export function createTestDb(factory = new IDBFactory()): GroceryDb {
  const db = createGroceryDb({ indexedDB: factory, IDBKeyRange });
  onTestFinished(async () => {
    try {
      expect(await db.items.toArray()).toEqual(await replayedItems(db));
    } finally {
      db.close();
    }
  });
  return db;
}

/** Gives the device a short name and a device name, as startup will. */
export async function setUpDevice(db: GroceryDb): Promise<void> {
  await db.meta.bulkPut([
    { key: 'shortName', value: TEST_SHORT_NAME },
    { key: 'deviceName', value: TEST_DEVICE_NAME },
  ]);
}

/** A clock that reads the same time until its test moves it on. */
export interface TestClock {
  readonly now: Now;
  readonly advance: (milliseconds: number) => void;
}

/** Creates a clock that starts at a whole second, 2026-11-28T16:10:00.000Z. */
export function createTestClock(): TestClock {
  let time = TEST_CLOCK_START;
  return {
    now: () => time,
    advance: (milliseconds) => {
      time += milliseconds;
    },
  };
}

/**
 * Creates a clock that starts at startMs and runs on with the fake timers, as
 * a device's does. Its advance() leaves the timers behind, as time leaves a
 * page behind while its phone has frozen it.
 */
export function createRunningClock(startMs: number): TestClock {
  const madeAt = Date.now();
  let skippedMs = 0;
  return {
    now: () => startMs + skippedMs + (Date.now() - madeAt),
    advance: (milliseconds) => {
      skippedMs += milliseconds;
    },
  };
}

/**
 * Fakes the timers, Date and performance, by whose now() Motion runs its
 * animations, but not setImmediate, in which fake-indexeddb does its work, so
 * that Dexie still answers under fake timers (CLAUDE.md).
 */
export function fakeTimersForDexie(): void {
  vi.useFakeTimers({
    toFake: [
      'setTimeout',
      'clearTimeout',
      'setInterval',
      'clearInterval',
      'Date',
      'performance',
    ],
  });
}

/** The nth ID that a maker from createTestIds makes, counting from 1. */
export function testId(n: number): string {
  const count = n.toString(HEX).padStart(TEST_ID_COUNT_DIGITS, '0');
  return `${TEST_ID_TIME}-${TEST_ID_VERSION_AND_VARIANT}-${count}`;
}

/**
 * Creates a maker of lowercase UUIDv7s that count up, testId(1) first, as
 * uuid's v7() makes them in order, so a test can name the one it expects.
 */
export function createTestIds(): () => string {
  let made = 0;
  return () => {
    made += 1;
    return testId(made);
  };
}

/** A stand-in for a browser's EventSource, which its test drives by hand. */
export interface FakeEventStream extends EventStream {
  /**
   * Dispatches 'open', 'error' or a named event, such as 'changed', to the
   * stream's listeners, and nothing once it's closed, as a browser's does.
   */
  readonly emit: (type: string) => void;
  readonly isClosed: () => boolean;
}

/** What a test passes as openStream, and every stream it opened, the newest last. */
export interface FakeEventStreams {
  readonly openStream: () => FakeEventStream;
  readonly streams: readonly FakeEventStream[];
}

/** Creates a maker of fake event streams that keeps each one it makes. */
export function createFakeEventStreams(): FakeEventStreams {
  const streams: FakeEventStream[] = [];
  const openStream = (): FakeEventStream => {
    const listeners = new EventTarget();
    let isClosed = false;
    const stream: FakeEventStream = {
      addEventListener: (type, listener) => {
        listeners.addEventListener(type, listener);
      },
      close: () => {
        isClosed = true;
      },
      emit: (type) => {
        if (!isClosed) listeners.dispatchEvent(new Event(type));
      },
      isClosed: () => isClosed,
    };
    streams.push(stream);
    return stream;
  };
  return { openStream, streams };
}

/**
 * What items must hold: each item that serverItems or the outbox names, its
 * entries replayed on its server row as refreshItems replays them, without
 * the deleted ones, in ID order, as items reads back.
 */
async function replayedItems(db: GroceryDb): Promise<LocalItem[]> {
  const serverItems = await db.serverItems.toArray();
  const entries = await db.outbox.orderBy('seq').toArray();
  // Without a short name, refreshItems replays no entry, so items match only
  // while every entry applies to nothing. An entry that applies shows as a
  // difference, whoever the replay names as its actor.
  const actor = (await readMeta(db, 'shortName')) ?? '';
  const ids = new Set([
    ...serverItems.map((item) => item.id),
    ...entries.map((entry) => entry.intent.itemId),
  ]);
  return [...ids].toSorted().flatMap((id) => {
    const item = replayOutbox(
      serverItems.find((serverItem) => serverItem.id === id),
      entries.filter((entry) => entry.intent.itemId === id),
      actor,
    );
    return item === undefined || item.isDeleted ? [] : [item];
  });
}
