import { OfflineBadge } from '../components/OfflineBadge.tsx';
import {
  WallGroceries,
  WallGroceryTile,
} from '../features/grocery/WallGroceries.tsx';
import {
  PhotoRotationProvider,
  WallOpenPhotos,
  WallPhotoTile,
} from '../features/photos/WallPhotos.tsx';
import { StatusTile } from '../features/status/StatusTile.tsx';
import {
  WallCountdown,
  WallCountdownTile,
} from '../features/themes/WallCountdown.tsx';
import { type WallCardSpec, WallGrid } from './WallGrid.tsx';

/**
 * The wall's cards in reading order. Placed on the grid, whose first column is
 * as wide as a landscape photo over two rows is, and whose second is narrow:
 *
 *   photos     countdown  countdown
 *   photos     countdown  countdown
 *   groceries  groceries  status
 */
export const WALL_CARDS: readonly WallCardSpec[] = [
  {
    id: 'photos',
    title: 'Photos',
    placement: 'row-span-2',
    Content: WallPhotoTile,
    FullContent: WallOpenPhotos,
    isExpandable: true,
    isFullBleed: true,
  },
  {
    id: 'countdown',
    title: 'Countdown',
    placement: 'col-span-2 row-span-2',
    Content: WallCountdownTile,
    FullContent: WallCountdown,
    isExpandable: true,
  },
  {
    id: 'groceries',
    title: 'Groceries',
    placement: 'col-span-2',
    Content: WallGroceryTile,
    FullContent: WallGroceries,
    isExpandable: true,
  },
  {
    id: 'status',
    title: 'Status',
    placement: '',
    Content: StatusCardContent,
    isExpandable: false,
  },
];

/** The wall layout at /wall, for the 1920 by 1080 touchscreen. */
export function WallPage() {
  return (
    <PhotoRotationProvider>
      <WallGrid cards={WALL_CARDS} />
    </PhotoRotationProvider>
  );
}

/**
 * The server's status, then the offline badge. The badge sits in the card's
 * flow, on a card with no button, so it never covers something to tap.
 */
function StatusCardContent() {
  return (
    <div className="flex flex-col items-start gap-4 text-2xl">
      <StatusTile />
      <OfflineBadge />
    </div>
  );
}
