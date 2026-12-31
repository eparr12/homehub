import type { LocalItem } from '../../data/local-item.ts';
import { useGroceryItems } from '../../data/use-grocery-items.ts';
import {
  type SyncStatus as SyncStanding,
  useSyncStatus,
} from '../../data/use-sync-status.ts';
import { describeStop, TIMES } from './describe.ts';
import { GroceryView } from './GroceryView.tsx';
import { GroceryLayoutContext } from './layout.ts';
import { groupNeeded } from './list-view.ts';
import { SyncLine } from './SyncStatus.tsx';

/**
 * How many needed items the tile names: what the card holds at 1920 by 1080
 * under the sync line, three columns of three.
 */
export const TILE_ITEMS = 9;

/**
 * What the wall's Groceries card shows: where the sync stands, then the first
 * TILE_ITEMS needed items in the list's order, without their notes, and how
 * many more are needed, or until the device's first sync that the list
 * appears once it has. It only shows: a tap on it opens the card, so a control
 * here would open the card too, and every change to the list is made in the
 * open card. We're home, the one button that the card has of its own, is
 * ShoppingBanner's, which lies over it.
 */
export function WallGroceryTile() {
  return (
    <GroceryLayoutContext value="wall">
      <TileContent />
    </GroceryLayoutContext>
  );
}

/** What the open Groceries card shows: the add form, and under it the staples beside the whole list. */
export function WallGroceries() {
  return <GroceryView layout="wall" />;
}

function TileContent() {
  const status = useSyncStatus();
  const items = useGroceryItems();
  return (
    <div className="flex flex-col gap-3 text-2xl">
      <TileStatus status={status} />
      <TileList status={status} items={items} />
    </div>
  );
}

interface TileListProps {
  /** Where the sync stands, or undefined until it's first read. */
  readonly status: SyncStanding | undefined;
  /** The list, or undefined until it's first read. */
  readonly items: readonly LocalItem[] | undefined;
}

/**
 * That the list is loading, until it and where the sync stands are read; then
 * that the list appears once the device has synced, until its first sync
 * has gone through, since a device holds nothing of the list before then and
 * "Nothing to buy." would be a guess; then the items.
 */
function TileList({ status, items }: TileListProps) {
  if (status === undefined || items === undefined) {
    return <p role="status">Loading the list…</p>;
  }
  if (status.lastSyncedAt === undefined) {
    return <p>The list appears once this device has synced.</p>;
  }
  return <TileItems items={items} />;
}

interface TileStatusProps {
  /** Where the sync stands, or undefined until it's first read. */
  readonly status: SyncStanding | undefined;
}

/**
 * The sync line, or in its place, while the sync has stopped, why it has and
 * where Try again is. The alert is in the page from the start, empty while the
 * sync runs, as SyncStatus's is, because a screen reader reads out what fills
 * a live region that's already there.
 */
function TileStatus({ status }: TileStatusProps) {
  const stop = status?.stopped;
  return (
    <div>
      <div role="alert">
        {stop !== undefined && (
          // At the line's size, so that two lines of it leave room for the
          // items.
          <p className="text-xl font-semibold">
            {describeStop(stop)} Open this card to try again.
          </p>
        )}
      </div>
      {stop === undefined && <SyncLine status={status} />}
    </div>
  );
}

interface TileItemsProps {
  readonly items: readonly LocalItem[];
}

/** The first needed items, groupNeeded's groups one after another, then how many more there are. */
function TileItems({ items }: TileItemsProps) {
  const needed = groupNeeded(items).flatMap((group) => group.items);
  if (needed.length === 0) return <p>Nothing to buy.</p>;
  const more = needed.length - TILE_ITEMS;
  return (
    <>
      <ul className="columns-3 gap-x-12">
        {needed.slice(0, TILE_ITEMS).map((item) => (
          <TileItem key={item.id} item={item} />
        ))}
      </ul>
      {more > 0 && <p className="text-text-muted">and {String(more)} more</p>}
    </>
  );
}

interface TileItemProps {
  readonly item: LocalItem;
}

/** An item's name, cut off with an ellipsis where it's too long, and its quantity above 1, which the cut never takes. */
function TileItem({ item }: TileItemProps) {
  return (
    <li className="flex">
      <span className="truncate">{item.name}</span>
      {item.quantity > 1 && (
        // pre keeps the space before the sign, which would go at the start of
        // a flex item.
        <span className="shrink-0 whitespace-pre">
          {` ${TIMES} ${String(item.quantity)}`}
        </span>
      )}
    </li>
  );
}
