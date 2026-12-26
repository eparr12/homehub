import type { RouteObject } from 'react-router';
import { PhoneGroceries } from '../features/grocery/PhoneGroceries.tsx';
import { OpenPhoto } from '../features/photos/OpenPhoto.tsx';
import { PhoneGallery } from '../features/photos/PhoneGallery.tsx';
import { PhoneHolidays } from '../features/themes/PhoneHolidays.tsx';
import { AppUpdates } from './AppUpdates.tsx';
import { LayoutError } from './LayoutError.tsx';
import { PHOTOS_PATH, WALL_PATH } from './paths.ts';
import { PhoneLayout } from './PhoneLayout.tsx';
import { RouteError } from './RouteError.tsx';
import { ViewError } from './ViewError.tsx';
import { WallPage } from './WallPage.tsx';

/**
 * The phone views at /, /photos and /holidays, each with its own error
 * boundary inside the phone layout, and the wall layout at /wall (WEB-9). A
 * photo at /photos/<id> is a child of its view, so that the grid stays in the
 * page under it.
 *
 * AppUpdates wraps them all and must stay mounted when a layout throws, so
 * two boundaries share the error page. LayoutError, on the child around the
 * layouts, catches a layout that throws, below AppUpdates, and takes a new
 * version at once. RouteError, on the root, answers a path with no route,
 * which React Router reports there.
 */
export const routes: RouteObject[] = [
  {
    Component: AppUpdates,
    ErrorBoundary: RouteError,
    children: [
      {
        ErrorBoundary: LayoutError,
        children: [
          {
            Component: PhoneLayout,
            children: [
              {
                index: true,
                Component: PhoneGroceries,
                ErrorBoundary: ViewError,
              },
              {
                path: PHOTOS_PATH,
                Component: PhoneGallery,
                ErrorBoundary: ViewError,
                children: [{ path: ':id', Component: OpenPhoto }],
              },
              {
                path: 'holidays',
                Component: PhoneHolidays,
                ErrorBoundary: ViewError,
              },
            ],
          },
          { path: WALL_PATH, Component: WallPage },
        ],
      },
    ],
  },
];
