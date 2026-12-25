// First, so Zod is jitless before src/shared creates a schema.
import './zod-config.ts';
import { MotionConfig } from 'motion/react';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { v7 } from 'uuid';
import { BrowserPageContext } from './app/AppUpdates.tsx';
import { routes } from './app/routes.tsx';
import { ApiClientContext, createApiClient } from './data/api-client.ts';
import { AppDataContext, startAppData } from './data/app-data.ts';
import {
  ConnectivityContext,
  createConnectivity,
} from './data/connectivity.ts';
import { now } from './data/now.ts';
import {
  createPhotoRefresher,
  createPhotosRequest,
} from './data/photo-refresh.ts';
import { createPhotoThumbnails } from './data/photo-thumbnails.ts';
import { EVENTS_PATH } from './data/sync-events.ts';
import {
  createThemeRefresher,
  createThemeRequest,
} from './data/theme-refresh.ts';
import { createWallPhotoLoader } from './data/wall-photo-loader.ts';
import './styles/index.css';

const rootElement = document.getElementById('root');
if (rootElement === null) throw new Error('index.html has no #root element');

const connectivity = createConnectivity(window);
const apiClient = createApiClient(
  window.location.origin,
  connectivity.trackFetch(fetch),
);
// Once for the page, as it loads, so the sync runs whichever screen is open.
const appData = startAppData({
  page: window,
  storage: navigator.storage,
  apiClient,
  // The one request that doesn't go through the typed client (SRV-3).
  openEventStream: () => new EventSource(EVENTS_PATH),
  now,
  newId: v7,
  logError: console.error,
  logWarning: console.warn,
  loadWallPhoto: createWallPhotoLoader({
    // Not a bare `caches`, which throws where the browser has none.
    caches: window.caches,
    isOffline: connectivity.isOffline,
    createImage: () => new Image(),
  }),
  // The refresher below, which needs this data layer's database.
  onPhotosChanged: () => {
    photoRefresher.askNow();
  },
});
// Beside the data layer, not inside it: the theme waits on no sync, and
// app-data.test.ts holds the whole list of requests that a start makes.
createThemeRefresher({
  request: createThemeRequest(apiClient),
  db: appData.db,
  page: window,
  now,
  logError: console.error,
}).start();
// Beside the data layer too: a photo that fails holds up no grocery list.
const photoRefresher = createPhotoRefresher({
  request: createPhotosRequest(apiClient),
  db: appData.db,
  thumbnails: createPhotoThumbnails({ caches: window.caches, fetch }),
  page: window,
  logError: console.error,
});
photoRefresher.start();

createRoot(rootElement).render(
  <StrictMode>
    <BrowserPageContext value={window}>
      <ConnectivityContext value={connectivity}>
        <ApiClientContext value={apiClient}>
          <AppDataContext value={appData}>
            {/* Transform animations stop for anyone who prefers reduced motion (WEB-8). */}
            <MotionConfig reducedMotion="user">
              <RouterProvider router={createBrowserRouter(routes)} />
            </MotionConfig>
          </AppDataContext>
        </ApiClientContext>
      </ConnectivityContext>
    </BrowserPageContext>
  </StrictMode>,
);
