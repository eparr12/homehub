import { Dexie, type DexieOptions, type EntityTable, type Table } from 'dexie';
import type { GroceryIntent } from '../../shared/grocery/intents.ts';
import type { LocalItem } from './local-item.ts';
import type { LocalSession } from './local-session.ts';
import type { LocalStaple } from './local-staple.ts';
import type { LocalStore } from './local-store.ts';
import type { KeptPhoto } from './photo-list.ts';
import type { ThemeAnswer } from './theme-answer.ts';
import type { WeatherAnswer } from './weather-answer.ts';

// The name and version 1 below are frozen once the app opens this database on
// our devices, as a migration is (DATA-4): a change is a version(2) beside
// version 1, never an edit of it. grocery-db.test.ts holds them as literals.
const DATABASE_NAME = 'homehub';

/** An unsent change, numbered in the order it was made. */
export interface OutboxEntry {
  readonly seq: number;
  /** As groceryIntentSchema returned it, in the version that wrote it. */
  readonly intent: GroceryIntent;
}

/** A change the server refused, kept to show (SYNC-9). */
export interface RejectedChange {
  /** The outbox entry's own seq. */
  readonly seq: number;
  readonly intent: GroceryIntent;
  /** As text: a newer server may give a reason this version doesn't know. */
  readonly reason: string;
  /** When the server refused it: an instant, as Date#toISOString writes it. */
  readonly rejectedAt: string;
}

/** The server's staples as the last pull left them, the hidden ones too. */
export interface KeptCatalog {
  /** The version the device has every change of a staple up to. */
  readonly cursor: number;
  readonly staples: readonly LocalStaple[];
}

/** The server's stores as the last pull left them, the removed ones too. */
export interface KeptStores {
  /** The version the device has every change of a store up to. */
  readonly cursor: number;
  readonly stores: readonly LocalStore[];
}

/** A shopping trip that was started on this device. */
export interface Trip {
  /** The ID of the store that it's to. */
  readonly storeId: string;
  /** When it began: an instant, as Date#toISOString writes it. */
  readonly startedAt: string;
  /**
   * The ID of its shopping session, all that the server knows it by. A trip
   * that an app from before the sessions started has none.
   */
  readonly sessionId?: string;
}

/** What the device knows about itself, and the kind of value each key holds. */
interface MetaValues {
  /** The version the device has every change of an item up to. */
  readonly cursor: number;
  /** In one row, read whole each time, because it's a few hundred staples. */
  readonly catalog: KeptCatalog;
  /** In one row too: it's a handful of stores. */
  readonly stores: KeptStores;
  /** Who uses the device, as the server's identity names them (SEC-3). */
  readonly shortName: string;
  /** Where its changes are made, such as alex-phone. */
  readonly deviceName: string;
  /** When the last sync finished: an instant, as Date#toISOString writes it. */
  readonly lastSyncedAt: string;
  /** The server's last answer about the theme, whole, as theme-answer.ts read it. */
  readonly themeAnswer: ThemeAnswer;
  /** The server's last whole photo list, the newest last, as photo-list.ts read it. */
  readonly photos: readonly KeptPhoto[];
  /** The server's last answer about the weather, whole, as weather-answer.ts read it. Only the wall asks. */
  readonly weatherAnswer: WeatherAnswer;
  /** The trip that the device is on, which is its own, and no pull changes: no row while it's on none. */
  readonly trip: Trip;
  /** The shopping session that's on, whoever's it is, as the last pull left it: no row for none. */
  readonly shoppingSession: LocalSession;
  /** The IDs of the sessions that this device has ended and the server hasn't heard of, the oldest first. */
  readonly endedSessions: readonly string[];
}

export type MetaKey = keyof MetaValues;

/** A meta row, typed so that a key holds only its own kind of value. */
export type MetaRow = {
  [K in MetaKey]: { readonly key: K; readonly value: MetaValues[K] };
}[MetaKey];

/**
 * The device's database: the list as the server and the screens see it, the
 * unsent and refused changes, and what the device knows about itself.
 */
export type GroceryDb = Dexie & {
  /** The server's rows as the last pull left them, deleted ones too (SYNC-6). */
  readonly serverItems: Table<LocalItem, string>;
  /**
   * What the screens read: serverItems with the outbox replayed on top, and
   * no deleted item. Only refreshItems writes it.
   */
  readonly items: Table<LocalItem, string>;
  readonly outbox: EntityTable<OutboxEntry, 'seq'>;
  readonly rejected: Table<RejectedChange, number>;
  readonly meta: Table<MetaRow, MetaKey>;
};

/** Creates the device's database, on the IndexedDB in options if a test passes one. */
export function createGroceryDb(options?: DexieOptions): GroceryDb {
  const db = new Dexie(DATABASE_NAME, options) as GroceryDb;
  db.version(1).stores({
    serverItems: 'id',
    items: 'id',
    // Numbered in the order the changes were made, each mutation ID once
    // (SYNC-4), and found by item for the replay.
    outbox: '++seq, &intent.mutationId, intent.itemId',
    rejected: 'seq',
    meta: 'key',
  });
  return db;
}

/** What the device knows under key, or undefined when it doesn't know it yet. */
export async function readMeta<K extends MetaKey>(
  db: GroceryDb,
  key: K,
): Promise<MetaValues[K] | undefined> {
  const row = await db.meta.get(key);
  // The row under key K holds K's kind of value, as MetaRow types it.
  return row?.value as MetaValues[K] | undefined;
}
