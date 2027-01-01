import type Database from 'better-sqlite3';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { csrf } from 'hono/csrf';
import { requestId } from 'hono/request-id';
import { secureHeaders } from 'hono/secure-headers';
import type { Logger } from 'pino';
import {
  HEALTH_PATH,
  type HealthResponse,
  type PhotoScan,
} from '../shared/health.ts';
import type { MeResponse } from '../shared/me.ts';
import { PHOTO_IMAGES_PATH } from '../shared/photos.ts';
import type { AllowedUsers, Birthday } from './config.ts';
import { checkDatabase } from './db/connection.ts';
import type { ChangeNotifier } from './features/events/notifier.ts';
import { createEventsRoutes } from './features/events/routes.ts';
import { createCatalogRepo } from './features/grocery/catalog-repo.ts';
import { createGroceryRepo } from './features/grocery/repo.ts';
import { createGroceryRoutes } from './features/grocery/routes.ts';
import { createGroceryService } from './features/grocery/service.ts';
import { createStoresRepo } from './features/grocery/stores-repo.ts';
import { createPhotosRepo } from './features/photos/repo.ts';
import {
  createPhotoImagesRoutes,
  createPhotosRoutes,
  createPhotoUploadRoutes,
} from './features/photos/routes.ts';
import { createPhotosService } from './features/photos/service.ts';
import { createReceiveUpload } from './features/photos/uploads.ts';
import type { ReadRecipe } from './features/recipes/reader.ts';
import { createRecipeReadingRoutes } from './features/recipes/routes.ts';
import { createShoppingRepo } from './features/shopping/repo.ts';
import { createShoppingRoutes } from './features/shopping/routes.ts';
import { createShoppingService } from './features/shopping/service.ts';
import { createThemesRepo } from './features/themes/repo.ts';
import { createThemesRoutes } from './features/themes/routes.ts';
import { createThemesService } from './features/themes/service.ts';
import {
  createWeatherPicturesRoutes,
  createWeatherRoutes,
} from './features/weather/routes.ts';
import {
  WEATHER_PICTURES_PATH,
  type WeatherService,
} from './features/weather/service.ts';
import { handleError, handleNotFound } from './middleware/errors.ts';
import { identity } from './middleware/identity.ts';
import { ownHost } from './middleware/own-host.ts';
import { type RequestEnv, requestLog } from './middleware/request-log.ts';
import { noWebFiles, webFiles } from './middleware/web-files.ts';

const HTTP_OK = 200;
const HTTP_SERVICE_UNAVAILABLE = 503;

/**
 * The cap on the body of every /api request but those that bring pictures, a
 * photo's upload and a recipe's reading, which each have their own (SEC-5). The
 * others are small JSON.
 */
export const API_BODY_LIMIT_BYTES = 100 * 1024;

/** What the app needs from main.ts or a test (TS-11). */
export interface AppDependencies {
  /** Open, and migrated: the repos prepare their statements as the app is built. */
  readonly db: Database.Database;
  readonly log: Logger;
  /**
   * Reads the time for what the app records, such as when a push was
   * processed, for which theme shows and for whether a shopping session has run
   * out (TS-8).
   */
  readonly clock: () => Temporal.Instant;
  /** Gives a new UUIDv7, for a row that the app adds itself (TS-9). */
  readonly newId: () => string;
  /** The home's time zone, whose dates decide the theme. */
  readonly homeTimeZone: string;
  /** The family's birthdays, each a holiday of one day. */
  readonly birthdays: readonly Birthday[];
  readonly allowedUsers: AllowedUsers;
  /** The login that a request without a login header counts as, in development only. */
  readonly devUser?: string | undefined;
  /** The production web build to serve, or none to answer only /api and /media. */
  readonly webDir?: string | undefined;
  /** What GET /api/health reports as the version: the image's commit, or dev. */
  readonly version: string;
  /**
   * The last scan of the photo inbox, for GET /api/health, or undefined before
   * the first. main.ts makes the inbox, because its jobs scan it.
   */
  readonly photoScan: () => PhotoScan | undefined;
  /**
   * The photo inbox, where a photo that a device uploads waits for the next
   * scan. An upload makes it too, so it may not be there yet.
   */
  readonly photosInboxDir: string;
  /**
   * The folder of the photos' web versions, for the images under /media. The
   * first scan of the inbox makes it, so it may not be there yet.
   */
  readonly photosWebDir: string;
  /**
   * The weather at home, for GET /api/weather, and the radar's pictures under
   * /media. main.ts makes it, because its jobs keep it up to date.
   */
  readonly weather: Pick<WeatherService, 'current' | 'picture'>;
  /**
   * Reads a recipe from its pictures, for POST /api/recipes/reading, or
   * undefined on a server without a key for Claude, where that route says so.
   */
  readonly readRecipe: ReadRecipe | undefined;
  /**
   * Holds the event streams and tells them when a push has changed the list,
   * one of us has started shopping or stopped, or a device has changed a photo.
   * main.ts makes it, so that its shutdown can end every stream, and so that
   * the photo inbox can tell them of new photos.
   */
  readonly notifier: ChangeNotifier;
}

/** Builds the HomeHub Hono app; main.ts serves it and tests call app.request(). */
export function createApp({
  db,
  log,
  clock,
  newId,
  homeTimeZone,
  birthdays,
  allowedUsers,
  devUser,
  webDir,
  version,
  photoScan,
  photosInboxDir,
  photosWebDir,
  weather,
  readRecipe,
  notifier,
}: AppDependencies) {
  // Once for the app, not per request: each repo prepares its statements as
  // it's made.
  const groceryRepo = createGroceryRepo(db);
  const shoppingService = createShoppingService({
    db,
    repo: createShoppingRepo(db),
    clock,
    // The list's event, because the pull that it asks for brings the session.
    // It carries the last push's version: a session is no synced row and takes
    // none of its own.
    onChanged: () => {
      notifier.notifyChanged(groceryRepo.readSyncVersion());
    },
  });
  // The shopping feature's two functions by way of here, so that neither
  // feature imports the other (ARCH-4).
  const groceryService = createGroceryService({
    db,
    repo: groceryRepo,
    catalogRepo: createCatalogRepo(db),
    storesRepo: createStoresRepo(db),
    clock,
    newId,
    currentSession: shoppingService.current,
    renewSession: shoppingService.renew,
    onChanged: notifier.notifyChanged,
  });
  const themesService = createThemesService({
    repo: createThemesRepo(db),
    clock,
    timeZone: homeTimeZone,
    birthdays,
  });
  // The themes' function by way of here, so that neither feature imports the
  // other (ARCH-4).
  const photosService = createPhotosService({
    repo: createPhotosRepo(db),
    findPhotoThemes: themesService.findPhotoThemes,
    onChanged: notifier.notifyPhotosChanged,
  });
  const receiveUpload = createReceiveUpload({
    folders: { inbox: photosInboxDir },
    newId,
  });
  const identify = identity({ allowedUsers, devUser });
  // A status report, not Problem Details, for a failed check too: Docker's
  // health check and the wall's status line read it, and it never carries the
  // error or a path (SRV-6). The database alone decides the status.
  const reportHealth = (
    database: HealthResponse['database'],
  ): HealthResponse => ({
    status: database,
    database,
    version,
    photoScan: photoScan(),
  });
  // Hono runs handlers in the order they're added, so the order is the
  // security boundary: a route added above ownHost or identity would skip it.
  return (
    new Hono<RequestEnv>()
      .onError(handleError)
      .notFound(handleNotFound)
      .use(requestId())
      .use(requestLog(log))
      .use(
        secureHeaders({
          // The app's own origin only (SEC-8). default-src doesn't cover
          // base-uri, form-action or frame-ancestors, so they're set too.
          contentSecurityPolicy: {
            defaultSrc: ["'self'"],
            baseUri: ["'self'"],
            formAction: ["'self'"],
            frameAncestors: ["'none'"],
          },
        }),
      )
      // Before any route, file or identity, so another site's name gets
      // nothing, and below the middleware above, so the refusal still gets
      // security headers and a request ID (SEC-3, SEC-8, OBS-5).
      .use(ownHost())
      // Checks form and text bodies, which a page on another origin can send
      // without a CORS preflight; JSON needs one, and nothing answers it
      // (SEC-4). Behind Serve the request URL starts with http://, so the
      // Origin check never matches the https:// page, and same-origin posts
      // pass on Sec-Fetch-Site, which current browsers send.
      .use(csrf())
      // Open, for Docker's health check (SRV-6), but below the middleware
      // above, so it still gets the Host check, security headers and a
      // request ID (SEC-3, SEC-8, OBS-5).
      .get(HEALTH_PATH, (c) => {
        const check = checkDatabase(db);
        if (check.ok) return c.json(reportHealth('ok'), HTTP_OK);
        c.get('log').error({ err: check.error }, 'database check failed');
        return c.json(reportHealth('error'), HTTP_SERVICE_UNAVAILABLE);
      })
      // Every route below needs an allowed Tailscale identity (SEC-3).
      .use('/api/*', identify)
      .use('/media/*', identify)
      // The two routes below identity that are above the body limit, because
      // each brings its own.
      .route('/api/photos', createPhotoUploadRoutes(receiveUpload))
      .route('/api/recipes', createRecipeReadingRoutes(readRecipe))
      .use('/api/*', bodyLimit({ maxSize: API_BODY_LIMIT_BYTES }))
      .get('/api/me', (c) => {
        const { shortName, displayName } = c.get('user');
        const me: MeResponse = { shortName, displayName };
        return c.json(me, HTTP_OK);
      })
      // Chained, so that AppType has them for the typed client (SRV-1).
      .route('/api/grocery', createGroceryRoutes(groceryService))
      .route('/api/shopping', createShoppingRoutes(shoppingService))
      .route('/api/events', createEventsRoutes(notifier))
      .route('/api/themes', createThemesRoutes(themesService))
      .route('/api/photos', createPhotosRoutes(photosService))
      .route('/api/weather', createWeatherRoutes(weather))
      .route(PHOTO_IMAGES_PATH, createPhotoImagesRoutes(photosWebDir))
      .route(WEATHER_PICTURES_PATH, createWeatherPicturesRoutes(weather))
      // Last, below every /api and /media route, and open: the web app's files
      // hold no data until the app asks for some, which needs an identity.
      .use(webDir === undefined ? noWebFiles : webFiles(webDir))
  );
}

/** The app's routes as types, for the web app's typed client (SRV-1, SRV-3). */
export type AppType = ReturnType<typeof createApp>;
