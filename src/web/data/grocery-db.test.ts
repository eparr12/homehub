import { Dexie } from 'dexie';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { GroceryIntent } from '../../shared/grocery/intents.ts';
import {
  type GroceryDb,
  type MetaKey,
  type MetaRow,
  readMeta,
} from './grocery-db.ts';
import { createTestDb, TEST_DEVICE_NAME, testId } from './test-support.ts';

/**
 * A MarkPurchased for an item that no table holds, so a test can fill the
 * outbox and leave the screens as consistent as refreshItems would.
 */
function markPurchased(mutationId: string, itemId: string): GroceryIntent {
  return {
    intent: 'MarkPurchased',
    mutationId,
    itemId,
    occurredAt: '2026-11-28T16:10:00.000Z',
    device: TEST_DEVICE_NAME,
  };
}

/** Each object store's key and indexes, as IndexedDB itself holds them. */
function describeStores(db: GroceryDb) {
  const idb = db.backendDB();
  const names = Array.from(idb.objectStoreNames);
  const transaction = idb.transaction(names, 'readonly');
  return Object.fromEntries(
    names.map((name) => {
      const store = transaction.objectStore(name);
      const indexes = Array.from(store.indexNames).map((indexName) => {
        const index = store.index(indexName);
        return [
          indexName,
          {
            keyPath: index.keyPath,
            unique: index.unique,
            multiEntry: index.multiEntry,
          },
        ] as const;
      });
      return [
        name,
        {
          keyPath: store.keyPath,
          autoIncrement: store.autoIncrement,
          indexes: Object.fromEntries(indexes),
        },
      ] as const;
    }),
  );
}

describe('createGroceryDb', () => {
  // Literals, never the module's own values: once the app opens this database
  // on our devices, its name and version 1 are frozen, as a migration is
  // (DATA-4). A change is a version(2) beside version 1, with a test of its
  // own, and this one never changes.
  it('opens homehub at version 1 with these tables, keys and indexes', async () => {
    const db = createTestDb();

    await db.open();

    expect({
      name: db.backendDB().name,
      version: db.verno,
      indexedDbVersion: db.backendDB().version,
      stores: describeStores(db),
    }).toEqual({
      name: 'homehub',
      version: 1,
      // Dexie opens IndexedDB at ten times the version it declares.
      indexedDbVersion: 10,
      stores: {
        serverItems: { keyPath: 'id', autoIncrement: false, indexes: {} },
        items: { keyPath: 'id', autoIncrement: false, indexes: {} },
        outbox: {
          keyPath: 'seq',
          autoIncrement: true,
          indexes: {
            'intent.mutationId': {
              keyPath: 'intent.mutationId',
              unique: true,
              multiEntry: false,
            },
            'intent.itemId': {
              keyPath: 'intent.itemId',
              unique: false,
              multiEntry: false,
            },
          },
        },
        rejected: { keyPath: 'seq', autoIncrement: false, indexes: {} },
        meta: { keyPath: 'key', autoIncrement: false, indexes: {} },
      },
    });
  });

  it('numbers outbox entries from 1 in the order they are added', async () => {
    const db = createTestDb();
    // Mutation IDs that run backwards and two entries for one item, so an
    // order by anything but the adds shows.
    const intents = [
      markPurchased(testId(13), testId(1)),
      markPurchased(testId(12), testId(1)),
      markPurchased(testId(11), testId(2)),
    ];

    for (const intent of intents) {
      await db.outbox.add({ intent });
    }

    expect(await db.outbox.toArray()).toEqual([
      { seq: 1, intent: intents[0] },
      { seq: 2, intent: intents[1] },
      { seq: 3, intent: intents[2] },
    ]);
  });

  it('refuses an entry whose mutation ID the outbox already holds (SYNC-4)', async () => {
    const db = createTestDb();
    const first = markPurchased(testId(11), testId(1));
    await db.outbox.add({ intent: first });

    // The same mutation ID on a change to another item.
    const added = db.outbox.add({
      intent: markPurchased(testId(11), testId(2)),
    });

    await expect(added).rejects.toMatchObject({ name: 'ConstraintError' });
    expect(await db.outbox.toArray()).toEqual([{ seq: 1, intent: first }]);
  });

  // A rollback: a device that a later app upgraded runs this version again.
  // Plain IndexedDB refuses an open below the version it holds with
  // VersionError; Dexie opens it at that version, with this one's tables.
  it('opens the database a later version upgraded, and reads and writes it', async () => {
    const factory = new IDBFactory();
    const later = new Dexie('homehub', { indexedDB: factory, IDBKeyRange });
    later.version(1).stores({
      serverItems: 'id',
      items: 'id',
      outbox: '++seq, &intent.mutationId, intent.itemId',
      rejected: 'seq',
      meta: 'key',
    });
    later.version(2).stores({ items: 'id, status', staples: 'id' });
    await later
      .table<MetaRow, MetaKey>('meta')
      .put({ key: 'cursor', value: 42 });
    later.close();
    const db = createTestDb(factory);

    const cursor = await readMeta(db, 'cursor');
    await db.outbox.add({ intent: markPurchased(testId(11), testId(1)) });

    expect(cursor).toBe(42);
    expect(await db.outbox.count()).toBe(1);
    expect(db.backendDB().version).toBe(20);
  });
});

describe('readMeta', () => {
  it("returns undefined for a key the device hasn't written, though others are", async () => {
    const db = createTestDb();
    await db.meta.bulkPut([
      { key: 'deviceName', value: TEST_DEVICE_NAME },
      { key: 'cursor', value: 42 },
    ]);

    const shortName = await readMeta(db, 'shortName');

    expect(shortName).toBeUndefined();
  });

  it('returns the value written under each key', async () => {
    const db = createTestDb();
    await db.meta.bulkPut([
      { key: 'cursor', value: 42 },
      { key: 'deviceName', value: TEST_DEVICE_NAME },
      { key: 'lastSyncedAt', value: '2026-11-28T16:10:00.000Z' },
      { key: 'shortName', value: 'alex' },
    ]);

    const values = await Promise.all([
      readMeta(db, 'cursor'),
      readMeta(db, 'deviceName'),
      readMeta(db, 'lastSyncedAt'),
      readMeta(db, 'shortName'),
    ]);

    expect(values).toEqual([
      42,
      TEST_DEVICE_NAME,
      '2026-11-28T16:10:00.000Z',
      'alex',
    ]);
  });

  // Checked by `npm run typecheck`, which reads the test files.
  it("types each key's row and value with that key's kind of value", () => {
    expectTypeOf<{ key: 'cursor'; value: number }>().toExtend<MetaRow>();
    expectTypeOf<{ key: 'cursor'; value: string }>().not.toExtend<MetaRow>();
    expectTypeOf<{ key: 'shortName'; value: number }>().not.toExtend<MetaRow>();
    expectTypeOf(readMeta<'cursor'>).returns.resolves.toEqualTypeOf<
      number | undefined
    >();
  });
});
