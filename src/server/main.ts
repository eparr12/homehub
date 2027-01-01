import { once } from 'node:events';
import { accessSync, constants, existsSync, mkdirSync } from 'node:fs';
import { Server } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { pino } from 'pino';
import { v7 } from 'uuid';
import { createApp } from './app.ts';
import { parseConfig } from './config.ts';
import { openDatabase } from './db/connection.ts';
import { MIGRATIONS_DIR, migrate } from './db/migrator.ts';
import { createChangeNotifier } from './features/events/notifier.ts';
import { createAddPhoto } from './features/photos/add-photo.ts';
import { photoFolders } from './features/photos/folders.ts';
import { createPhotoInbox, SCAN_INTERVAL_MS } from './features/photos/inbox.ts';
import {
  createExifTool,
  readPhotoMetadata,
} from './features/photos/metadata.ts';
import { createPhotosRepo } from './features/photos/repo.ts';
import { createAskClaude } from './features/recipes/claude.ts';
import { createReadRecipe } from './features/recipes/reader.ts';
import { createWeatherSource } from './features/weather/nws.ts';
import { createRadar } from './features/weather/radar.ts';
import {
  createWeatherService,
  RADAR_INTERVAL_MS,
  REFRESH_INTERVAL_MS,
} from './features/weather/service.ts';
import { startJobs } from './jobs.ts';
import { SHELL_FILE } from './middleware/web-files.ts';

// Docker sends SIGKILL 10 s after SIGTERM, so shutdown has to finish first (SRV-8).
const SHUTDOWN_TIMEOUT_MS = 8_000;
// How long shutdown lets the requests under way finish before it closes their
// connections. That's longer than a push waits for a busy database (DATA-5),
// and leaves time to close the database when one of them never finishes, such
// as a photo that a device sends over a slow line.
const REQUESTS_TIMEOUT_MS = 6_000;
// How often shutdown closes the connections that have gone idle since it
// began: often enough that a device's next request never finds one open.
const IDLE_SWEEP_MS = 100;
const DATABASE_FILE = 'homehub.db';
const BACKUPS_FOLDER = 'backups';
const PHOTOS_FOLDER = 'photos';
// Found from this file, as migrator.ts finds its migrations: dist/web beside
// src, where `npm run build` writes the web app.
const WEB_BUILD_DIR = fileURLToPath(new URL('../../dist/web', import.meta.url));

const log = pino();
// The one clock that the migrator and the app read (TS-8).
const clock = (): Temporal.Instant => Temporal.Now.instant();

// Unhandled rejections arrive here too, because Node raises them as uncaught
// exceptions. Log once and exit, so Docker restarts the container (OBS-4).
process.on('uncaughtException', (error, origin) => {
  log.fatal({ err: error, origin }, 'process failed');
  process.exit(1);
});

const config = parseConfig(process.env);
if (!config.ok) {
  log.fatal({ error: config.error }, 'invalid configuration');
  process.exit(1);
}

const {
  dataDir,
  allowedUsers,
  devUser,
  homeTimeZone,
  homeLocation,
  birthdays,
  recipeApiKey,
  recipeModel,
  version,
} = config.value;
if (devUser !== undefined) {
  // The one setting that lets a request in without a Tailscale login. Logged
  // by its short name, because the login is an email address (SEC-7).
  log.info(
    { user: allowedUsers.get(devUser) },
    'DEV_USER is on: a request without a login header counts as this user',
  );
}
const backupsDir = join(dataDir, BACKUPS_FOLDER);
// recursive creates DATA_DIR too, since backups/ sits inside it.
mkdirSync(backupsDir, { recursive: true });
// On Docker Engine, a host folder that Docker creates for the backups mount
// belongs to root. The server would start and report healthy there, and its
// first backup would fail, so it stops now, through the handler above.
accessSync(backupsDir, constants.W_OK);
const db = openDatabase(join(dataDir, DATABASE_FILE));
// Before serving, so no request sees a half-migrated schema. A failure
// rejects to the uncaughtException handler above, which logs it and exits.
await migrate(db, {
  migrationsDir: MIGRATIONS_DIR,
  backupsDir,
  clock,
  log,
});

// Only a finished build: serveStatic logs an error for a folder that isn't
// there, and before the first build `npm run dev` serves the app from Vite.
const webDir = existsSync(join(WEB_BUILD_DIR, SHELL_FILE))
  ? WEB_BUILD_DIR
  : undefined;
if (webDir === undefined) {
  log.info('no web build in dist/web, so the server has only /api and /media');
}

// Here, not in the app, so that shutDown can end every event stream (ARCH-6).
const notifier = createChangeNotifier();

// Here, so that shutDown can end it. It starts no process before a photo comes.
const exiftool = createExifTool();
const folders = photoFolders(join(dataDir, PHOTOS_FOLDER));
const inbox = createPhotoInbox({
  folders,
  addPhoto: createAddPhoto({
    db,
    repo: createPhotosRepo(db),
    folders,
    readMetadata: (path) => readPhotoMetadata(exiftool, path),
    clock,
    newId: v7,
  }),
  onChanged: notifier.notifyPhotosChanged,
  clock,
  log,
});

// Here too, because two jobs keep it up to date, and no request ever asks the
// Weather Service or for the radar (SRV-7).
const weather = createWeatherService({
  home: homeLocation && {
    location: homeLocation,
    source: createWeatherSource(homeLocation, fetch),
    radar: createRadar(homeLocation, fetch),
  },
  clock,
  timeZone: homeTimeZone,
  log,
});

// Without a key the rest of the server works, and no recipe can be read.
const readRecipe =
  recipeApiKey === undefined
    ? undefined
    : createReadRecipe(
        createAskClaude({ apiKey: recipeApiKey, model: recipeModel }, fetch),
      );

const server = serve(
  {
    fetch: createApp({
      db,
      log,
      clock,
      newId: v7,
      homeTimeZone,
      birthdays,
      allowedUsers,
      devUser,
      webDir,
      version,
      photoScan: inbox.lastScan,
      photosInboxDir: folders.inbox,
      photosWebDir: folders.web,
      weather,
      readRecipe,
      notifier,
    }).fetch,
    hostname: config.value.host,
    port: config.value.port,
  },
  (address) => {
    log.info({ host: address.address, port: address.port }, 'server listening');
  },
);

// Once it listens, so that a server whose port is taken, perhaps by one that's
// at work in the same folders, ends here and never touches a photo.
await once(server, 'listening');
const jobs = startJobs(
  [
    { name: 'photo inbox', intervalMs: SCAN_INTERVAL_MS, run: inbox.scan },
    { name: 'weather', intervalMs: REFRESH_INTERVAL_MS, run: weather.refresh },
    { name: 'radar', intervalMs: RADAR_INTERVAL_MS, run: weather.refreshRadar },
  ],
  log,
);

async function shutDown(signal: NodeJS.Signals): Promise<void> {
  log.info({ signal }, 'shutting down');
  setTimeout(() => {
    log.error({ timeoutMs: SHUTDOWN_TIMEOUT_MS }, 'shutdown timed out');
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS).unref();
  // Every device holds a stream, which never ends by itself, and stopServer()
  // waits for every connection.
  notifier.close();
  // Together, so that a photo that's half-way through has the whole timeout to
  // finish in.
  await Promise.all([stopServer(), jobs.stop()]);
  // Only now that no job reads a photo, and no request or job uses the
  // database.
  await exiftool.end();
  db.close();
  log.info('database closed');
}

/** Resolves once the server has stopped, or if it wasn't running. */
function stopServer(): Promise<void> {
  // close() closes only the connections that are idle as it's called, and
  // only then. Tailscale Serve keeps its connections and sends the devices'
  // requests down them, so a connection whose stream has just ended would go
  // on answering until the timeout.
  const sweep = setInterval(closeIdleConnections, IDLE_SWEEP_MS);
  // Not at once, because that would also cut a push whose answer is on its way
  // out.
  const cutOff = setTimeout(closeAllConnections, REQUESTS_TIMEOUT_MS);
  return new Promise((resolve) => {
    server.close((error) => {
      clearInterval(sweep);
      clearTimeout(cutOff);
      // close() fails only when the server wasn't running, and a request that
      // was cut before its body was whole never gets to the database. So either
      // way no request can still be using it.
      if (error) {
        log.error({ err: error }, 'server stop failed');
        process.exitCode = 1;
      } else {
        log.info('server stopped');
      }
      resolve();
    });
  });
}

// serve() is typed to return an HTTP/2 server too, which has neither method;
// with no server options, it's always node:http's.
function closeIdleConnections(): void {
  if (server instanceof Server) server.closeIdleConnections();
}

function closeAllConnections(): void {
  if (server instanceof Server) server.closeAllConnections();
}

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    // Voided because an event's handler can't wait. A rejection reaches the
    // uncaughtException handler above.
    void shutDown(signal);
  });
}
