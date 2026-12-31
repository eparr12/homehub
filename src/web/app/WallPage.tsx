import { useWeatherRefresh } from '../data/weather-refresh.ts';
import { ShoppingBanner } from '../features/grocery/ShoppingBanner.tsx';
import {
  WallGroceries,
  WallGroceryTile,
} from '../features/grocery/WallGroceries.tsx';
import {
  PhotoRotationProvider,
  WallOpenPhotos,
  WallPhotoTile,
} from '../features/photos/WallPhotos.tsx';
import { StatusLine } from '../features/status/StatusLine.tsx';
import {
  WallCountdown,
  WallCountdownTile,
} from '../features/themes/WallCountdown.tsx';
import {
  WallWeather,
  WallWeatherTile,
} from '../features/weather/WallWeather.tsx';
import { type WallCardSpec, WallGrid } from './WallGrid.tsx';

/**
 * The wall's cards in reading order. Placed on the grid, whose first column is
 * as wide as a landscape photo over two rows is, and whose second is narrow:
 *
 *   photos     countdown  countdown
 *   photos     countdown  countdown
 *   groceries  groceries  weather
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
    Banner: ShoppingBanner,
    isExpandable: true,
  },
  {
    id: 'weather',
    title: 'Weather',
    placement: '',
    Content: WallWeatherTile,
    FullContent: WallWeather,
    isExpandable: true,
    isTitleHidden: true,
  },
];

/**
 * The wall layout at /wall, for the 1920 by 1080 touchscreen, with the
 * server's status along the bottom. It alone asks for the weather, because the
 * phones don't show it.
 */
export function WallPage() {
  useWeatherRefresh();
  return (
    <PhotoRotationProvider>
      <WallGrid cards={WALL_CARDS} status={<StatusLine />} />
    </PhotoRotationProvider>
  );
}
