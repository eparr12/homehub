import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { expect, onTestFinished, vi } from 'vitest';
import type { PhotoReceived } from '../../shared/photos.ts';
import { createGroceryDb, type GroceryDb, readMeta } from './grocery-db.ts';
import type { LocalItem } from './local-item.ts';
import type { Now } from './now.ts';
import { createPhotoUploads, type PhotoUploads } from './photo-uploads.ts';
import { replayOutbox } from './replay.ts';
import type { SyncAnswer } from './sync-api.ts';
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

/** What an upload comes to once HomeHub has the photo. */
export const PHOTO_RECEIVED: SyncAnswer<PhotoReceived> = {
  kind: 'ok',
  body: { status: 'received' },
};

const JPEG_START = [0xff, 0xd8, 0xff];
const PNG_START = [0x89, 0x50, 0x4e, 0x47];

// When each made-up file was saved, unless its test says: a File made without a
// time takes the clock's.
const LONG_AGO = 0;

/** What a test can say of a made-up JPG. */
interface JpgFields {
  /** When it was saved, in milliseconds. */
  readonly lastModified?: number;
  /** The size that it gives, in bytes. */
  readonly size?: number;
}

/** What a file or a part of one comes to when the device can't read it. */
function refuseToBeRead(): Promise<never> {
  return Promise.reject(
    new DOMException("It can't be read", 'NotReadableError'),
  );
}

/**
 * A made-up JPG of that name. It has no more than a JPEG's first bytes, whatever
 * size it gives, and it can't be read whole, because the app reads no others.
 */
export function testJpg(
  name: string,
  { lastModified = LONG_AGO, size = JPEG_START.length }: JpgFields = {},
): File {
  const jpg = new File([Uint8Array.from(JPEG_START)], name, { lastModified });
  return Object.defineProperties(jpg, {
    size: { value: size },
    arrayBuffer: { value: refuseToBeRead },
  });
}

/** A made-up PNG, whatever its name says. */
export function testPng(name: string): File {
  return new File([Uint8Array.from(PNG_START)], name, {
    lastModified: LONG_AGO,
  });
}

/**
 * What a browser hands over for a folder of that name: a file that can't be
 * read. On Windows it gives a size of 0, and then a part of it reads as empty.
 */
export function testFolder(name: string, { size = 0 } = {}): File {
  const part = new Blob();
  if (size > 0) part.arrayBuffer = refuseToBeRead;
  const folder = new File([], name, { lastModified: LONG_AGO });
  return Object.defineProperties(folder, {
    size: { value: size },
    arrayBuffer: { value: refuseToBeRead },
    slice: { value: () => part },
  });
}

/** A queue of uploads, each of which waits until its test answers it. */
export interface HeldUploads {
  readonly photoUploads: PhotoUploads;
  /** The names of the files that it has sent, in that order. */
  readonly sent: readonly string[];
  /** Answers the upload that's on its way. */
  readonly answer: (answer: SyncAnswer<PhotoReceived>) => void;
}

/** Creates a queue of uploads whose test plays the server. */
export function createHeldUploads(): HeldUploads {
  const sent: string[] = [];
  const onTheirWay: ((answer: SyncAnswer<PhotoReceived>) => void)[] = [];
  const photoUploads = createPhotoUploads(({ name }) => {
    sent.push(name);
    return new Promise((resolve) => {
      onTheirWay.push(resolve);
    });
  });
  return {
    photoUploads,
    sent,
    answer: (answer) => {
      const resolve = onTheirWay.shift();
      if (resolve === undefined) throw new Error('No upload is on its way');
      resolve(answer);
    },
  };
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
