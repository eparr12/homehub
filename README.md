# HomeHub

HomeHub is our family's dashboard, on a 1920 by 1080 touchscreen in our entryway and on both of our phones. It's for the two of us. It has a grocery list that works with no signal in the store, a countdown to the next holidays, with seasonal color themes, and the photos that we save from Lightroom, on the wall and in a gallery on the phones. The wall shows the weather too. HomeHub is never on the public internet: every device reaches it over Tailscale, and it costs $0 to run.

## What v0.5.0 holds

v0.5.0 closes Phase 5, the photos, as v0.4.0 closed Phase 8, the weather. HomeHub runs in Docker on the desktop, every merge to main deploys itself there, and the app is installed on both phones and open on the wall. It holds:

- **The grocery list**, on the phones and on the wall. Each device keeps its own copy, changes that first and sends the change when it can, so the list works with no signal and catches up afterwards. With signal, a change shows on the other devices within a few seconds. A change that the server turns down shows with its reason. New since v0.5.0: on the wall, what we buy most is one tap away. On a phone, Go shopping shows what to get at one of our stores, aisle by aisle in the order that we pass them, with a signal or without. And while one of us is at the store, the wall says so, so that whoever is at home calls with what's urgent.
- **The countdown and the themes.** The wall's Countdown card and the phones' Holidays view show the next three holidays, the days left and a quote that changes every 20 seconds. The whole app takes the colors of the season, of a holiday or of a birthday in the family, from twenty palettes. Both stay on the screen while the server can't be reached.
- **The photos.** On the wall, the Photos card shows a landscape or two portraits at a time, each for 30 seconds, with the camera's settings and the keywords on a small placard. The photos of the season and of the holiday come up more often. A tap shows them at the screen's full height. While the server can't be reached, the wall goes on with the photos that it has shown before. The phones' Photos view has all of them as thumbnails, the newest first. A tap opens one, whole and with what its placard says. There, Favorite gives it a heart, with which it comes up twice as often, and Remove takes it off every screen, until Put back, in the note that follows, brings it back. With no signal, both say that nothing has changed. Add photos, beside the title, uploads JPGs from the device, and on a computer they can be dropped anywhere on that page. A list says how each file went, and a photo shows within about a minute.
- **The weather**, on the wall. The Weather card shows the time and the day, this hour's weather, the next high and low, any warning in force, the rain or snow on its way and the next golden light. A tap opens it on the next 24 hours, the next seven days and the last hour of radar, which moves over a map. The server gets it from the National Weather Service, once its settings say where home is, and the radar from NOAA, over a map of the USGS's. (Map services and data available from U.S. Geological Survey, National Geospatial Program.) While the server can't be reached, the card keeps the last forecast until it's six hours old, and says how old it is. New since v0.5.0: after the last hour, the radar goes on for the next one, with the rain moved on the way it has moved, and says that it's a forecast.
- **The server**, Node 26 and Hono in one Docker image. It keeps its data in SQLite and backs the database up before it applies a migration. It answers only to its own names, and its API, the health check aside, only to the Tailscale logins on its allowed list. GET /api/health reports its status, its database, its version and its last look for photos. It serves the web app with a Content Security Policy that allows only its own origin.
- **The web app**, an installable PWA that loads offline, with the phone layout at / and the wall layout at /wall. A line along the bottom of the wall shows whether the server and its database answer, the server's version and when it last looked for photos.
- **The checks:** unit tests in Vitest, end-to-end tests in Playwright on a wall, an iPhone and an Android phone, with a screenshot of every theme, of the wall's photos, of its open Weather card and of its Shopping Mode banner, and CI that builds the image, starts it as the host does and, on main, pushes it.

Each phase ends at a gate (docs/build-plan.md), and each gate gets a release, in the order in which the gates are passed: v0.1.0 for Phase 1, v0.4.0 for Phase 8, v0.5.0 for Phase 5, up to v1.0.0 when HomeHub runs on the NAS in Phase 7.

## How a request travels

```mermaid
flowchart LR
    device["Phone or wall"] -->|"HTTPS over the tailnet"| serve["Tailscale Serve<br/>on the host"]
    serve -->|"127.0.0.1:8080, with<br/>the user's identity"| server["HomeHub server<br/>in Docker"]
    server --> db[("SQLite<br/>in a Docker volume")]
```

A device opens `https://homehub.<tailnet>.ts.net`, and Tailscale carries the request to Tailscale Serve on the host, which adds the user's identity headers and passes it to the container on 127.0.0.1:8080. There the server refuses any request that names it by something other than one of its own names, then any /api or /media request but the health check whose login isn't on its list, before a route answers.

## Read on

- [docs/project-overview.md](docs/project-overview.md): the design, part by part
- [docs/build-plan.md](docs/build-plan.md): the phases, their steps and their gates
- [docs/coding-standards.md](docs/coding-standards.md): the rules, each with an ID such as SYNC-5
- [docs/adr](docs/adr): the decisions, with the alternatives they were chosen over
- [deploy/README.md](deploy/README.md): setting up and running the host

## Develop

You need Node.js 26.4 or newer, in the 26 line that .nvmrc names. It ships npm 11.17, and npm before 11.16 ignores package.json's `allowScripts`. You also need PowerShell 7.4 or newer (`pwsh`), because `npm run check` runs the tests of the host's update script. Then:

```sh
npm ci           # install exactly what package-lock.json lists
npm run dev      # the server on 127.0.0.1:8081 and the app on http://localhost:5173
npm run check    # typecheck, lint, format check and unit tests
```

The phone layout is at http://localhost:5173/ and the wall layout at http://localhost:5173/wall. Vite forwards /api and /media to the server. Develop on port 5173: port 8081 serves whatever the last build left in dist/web. Port 8080 belongs to the container that runs HomeHub on the desktop.

To look at a theme on any day, name it in the address, such as http://localhost:5173/wall?theme=halloween. The page shows that theme until the address no longer names it, so a tap on a link brings today's back. The keys are default, spring, summer, fall, winter, halloween, thanksgiving, christmas, newyear, july4, easter, valentines, presidentsday, stpatricks, mothersday, memorialday, fathersday, laborday, veteransday and birthday. A color edited in src/web/styles/themes.css shows at once, without a reload. Only `npm run dev` reads the address: a production build ignores it.

The server keeps its SQLite database in data/homehub.db, and saves a backup in data/backups before each migration. The data/ folder is gitignored; set DATA_DIR to use another folder.

## Try the installable app

`npm run dev` never runs the service worker. To install HomeHub or load it offline, build it, then start the server, which serves the build:

```sh
npm run build       # the production web build into dist/web
npm run dev:server  # the server on http://127.0.0.1:8081: /api, and the build
```

The server looks for dist/web when it starts, so the build comes first; a server started before it answers only /api and /media until you restart it. After that, it reads the files for each request, so a new build is served without a restart. Every file goes out with the server's security headers, its Content Security Policy among them, just as in production.

The icons in src/web/public are made from icon.svg. After changing it, run `npm run icons` and commit the files it writes.

## Run the end-to-end tests

Playwright runs the production build in three projects: wall (Chromium at 1920 by 1080), iphone (WebKit, as an iPhone 17) and android (Chromium, as a Pixel 10). Download its browsers once, and again after an update to Playwright; they go to a folder outside the repo:

```sh
npx playwright install chromium webkit
```

Then:

```sh
npm run e2e                  # build, then run every project, each test with a server of its own
npx playwright show-report   # open the last run's report, from playwright-report/
```

Each test starts a server and stops it as it ends: the real server in production mode, with a new folder in e2e-data/ for its database and a made-up login as its only allowed user, so it never touches data/. The next run deletes e2e-data/ as it starts.

Playwright runs several tests at once, one in each worker, with half as many workers as the machine has logical cores. The first worker's servers listen on port 8181, the second's on 8182 and so on, and one test starts a second server, on the ports above the last worker's. So a run needs two free ports for each worker from 8181 up, and a machine takes only one run at a time. `npm run e2e -- --workers=2` runs two workers. To run one project, add its name: `npm run e2e -- --project=iphone`.

`npx playwright show-report` serves the report on port 9323 until you press Ctrl+C. While an earlier report is still being served there, it stops with "listen EADDRINUSE: address already in use"; `npx playwright show-report --port 9324` serves it on another port.

### Screenshots

Four kinds of tests compare a page with a screenshot in tests/e2e/screenshots. The themes' compare the wall in every theme and its open Countdown card, and, on the Android phone, the grocery list and the holidays in every theme. The photos' compare the wall's Photos card with a landscape on it, wall/photos/card.png, and the open card with two portraits, wall/photos/open-card.png. The weather's compare the open Weather card in a quiet week, with a radar over a map that no place has, on a light theme, wall/weather/open-default.png, and on a dark one, wall/weather/open-christmas.png. Shopping Mode's compares the Groceries card with its banner, wall/shopping-banner.png. Only CI takes and compares them, because another system's fonts draw another picture. Anywhere else, `npm run e2e` skips the comparison and runs the rest of each test.

In CI, a page that looks different is written over its committed screenshot, and its test passes, so that one run brings every new one. The e2e job then fails at the next step, which lists what changed, and uploads the whole folder as an artifact named screenshots, kept for 14 days. To take the new ones, delete the folder first, because gh won't overwrite a file:

```sh
rm -r tests/e2e/screenshots
gh run download <run-id> -n screenshots -D tests/e2e/screenshots
```

Look at each one that Git lists before you commit it. A changed screenshot is a changed assertion, so the pull request's description says why it changed (TEST-10). One that nothing in the pull request explains is a bug to fix, never a file to commit. A theme that goes leaves its three screenshots behind, and nothing notices them, so delete them with it.

## Continuous integration

GitHub Actions runs .github/workflows/ci.yml on every pull request and every push to main. A pull request merges only when all three of its jobs pass:

- **check**: `npm ci`, `npm run check`, which prints a coverage table when CI is set, and `npm audit --audit-level=high`.
- **e2e**: `npm ci`, Chromium and WebKit with the system packages they need, `npm run e2e`, and a step that fails when a screenshot isn't the committed one (Screenshots, above).
- **image**: `docker build --check`, the image build with the commit as GIT_SHA, and a smoke test that starts the image through compose.yaml, as the host runs it. The test first checks that the server refuses to start with a backups folder it can't write to. Then, with a writable one, it checks that the server runs as node, that /api/health reports ok and the commit, that /api/me answers a test login and / the app, that /api/themes/current shows a theme that can next change at midnight in New York, that /api/health refuses another site's name with a 421, that the server takes two photos that the image itself made, each with its date, camera and keyword, one from its inbox and one that's uploaded, and that it stops with exit code 0 while it holds an event stream and an upload on a slow line. On a push to main, the job then pushes the image to GHCR as `sha-` and the commit's first 7 characters, and as `main` if main still names that commit.

When e2e fails, the run's Summary page lists the Playwright report under Artifacts as playwright-report, kept for 14 days. Anyone signed in to GitHub can download it, so tests use only made-up data. To open it, download it into a folder named for the run, because gh won't overwrite an existing file, such as a local report's index.html:

```sh
gh run download <run-id> -n playwright-report -D playwright-report/<run-id>
npx playwright show-report playwright-report/<run-id>
```

The next local `npm run e2e` deletes the whole playwright-report/ folder, downloads included, so they don't pile up.

Dependabot (.github/dependabot.yml) checks npm packages, GitHub Actions and the Dockerfile's Node base image every Monday and opens pull requests only for releases at least 7 days old: one for each ecosystem's minor and patch updates, one for each major, and one when the base image's tag moves to a new digest. Dependabot alerts report a vulnerable dependency at once, and a security update pull request follows an alert without the 7-day wait.

## Deploy

Every merge to main deploys itself. CI pushes the image to GHCR, and on the desktop a scheduled task runs deploy/update.ps1 every 5 minutes, which pulls the image and starts it. deploy/README.md sets up the host: the deploy folder, its .env, the task, the log, and how to roll back. Its Publishing on the tailnet section puts HomeHub at its address, and Who may use it adds a person.

## Put it on a phone or the wall

Each device opens HomeHub at `https://homehub.<tailnet>.ts.net`. A new person first needs what deploy/README.md's Who may use it lists.

### A phone

Open the address in the phone's browser, then install it:

- **iPhone:** in Safari, tap Share, then Add to Home Screen, and leave Open as Web App on. Not tried yet: both phones are Android.
- **Android:** in Chrome, open the menu, tap Add to Home screen, then Install. In Edge, open the menu, tap Add to phone, then Install, not Create shortcut.

Open HomeHub once from its icon while online before you count on it offline. The check is /api/me at the address in the browser, which shows your short name. To keep Tailscale connected, follow Phones stay connected under Access: private by design in docs/project-overview.md.

### The wall, until Phase 6

Until the mini PC arrives in Phase 6, the UPERFECT is the desktop's second screen:

1. Connect an HDMI cable from the graphics card's HDMI port to the UPERFECT's port marked HD. The card has three DisplayPorts, one HDMI and no USB-C, and the UPERFECT takes HDMI or USB-C but has no DisplayPort input, so the monitor that was on the card's HDMI moves to a DisplayPort. For touch, run a USB cable from the desktop to the UPERFECT's TYPE-C port. The UPERFECT runs on its own power adapter.
2. In Windows' display settings, extend the desktop onto it, in landscape at 1920 by 1080, 120 Hz and 100% scale. The wall is built and tested at that size (WEB-10).
3. Map the touch to it: run `multidigimon -touch` and follow its prompts.
4. Open the wall in an Edge app window, since Edge on this desktop can't install apps: Apps is greyed out in its menu, which says Managed by your organization. Press Win+R and run `msedge --app=https://homehub.<tailnet>.ts.net/wall`, which opens a window with no tabs and no address bar. Move it onto the UPERFECT with Win+Shift+Left or Right arrow, and press F11 for full screen. If F11 does nothing, click inside the window first, or press Fn+F11 on a keyboard whose F keys are media keys.
5. Keep the screens on: `powercfg /change monitor-timeout-ac 0`.

What the desktop can't do: its lock screen shows on the UPERFECT too, and after a restart the wall is back only once you've signed in and run step 4's command again.

## Save photos from Lightroom

The server takes each JPG that lands in the host's photo inbox, C:\HomeHub\data\photos\inbox, within about two minutes. To save a photo into it, on the desktop:

1. Once, in the browser's settings, under Downloads, turn on the setting that asks where to save: "Ask me what to do with each download" in Edge, or "Ask where to save each file before downloading" in Chrome.
2. Put the camera's memory card in the desktop. At https://lightroom.adobe.com, select Add Photos, choose the photos on the card, then select Upload photos and Finish. A photo that gets there another way, such as through a phone or from someone else, can have lost its camera settings.
3. Open the photo, select Share, and pick JPG (Full Size) under Download. Original is the file as it was added, without the edits, and JPG (Small) has no date taken, so its photo would belong to no season.
4. Save it into the inbox: in Edge, with Save as in the download box.

The photo leaves the inbox as the server takes it, and the wall's status line says when the server last looked, such as Photos checked Wed 7:45 PM. A file that can't be used goes into data\photos\failed, with the reason in a text file beside it, such as `IMG_0042.CR3 - why.txt`, and the line counts it until someone deletes it there. A photo that's saved again, edited or not, doesn't show twice: the newer save takes the older one's place. One that was removed in the phones' Photos view comes back when it's saved again: as a new photo without its heart, because every download from Lightroom carries its own time and so is another file.

Nothing has to be tagged: the day a photo was taken gives it its season and holidays. How to add and how to download, in steps 2 and 3, come from Adobe's pages [Add photos and videos](https://helpx.adobe.com/lightroom/web/create-albums-and-organize-photos/add-and-organize-photos/add-photos-and-videos.html) and [Download photos](https://helpx.adobe.com/lightroom/web/share-your-work/review-and-download/download-photos.html), read on Dec 23, 2026. A real download that day, a JPG (Full Size), kept the date taken and the camera's own time, with no offset from UTC.

### From another computer

A photo that isn't on the desktop goes in through HomeHub's own page. The computer needs Tailscale, signed in with one of our two logins (deploy/README.md, Who may use it).

1. Download the photo there as in step 3 above, as JPG (Full Size), into any folder. Several photos that are saved at once come as one zip, so take the JPGs out of it first.
2. Open HomeHub, and select Photos at the bottom.
3. Drop the JPGs anywhere on that page, or pick them with Add photos. On a phone, Add photos is the way.

A list says how each file went. Once one says Uploaded, HomeHub has it, and within about a minute it's among the photos on every device. With no signal the uploads stop, and Try again goes on with them. They're only in that page, so a reload ends them.

## Configure

The server reads its settings from environment variables. `npm run dev` and `npm run dev:server` load them from a .env file in the repo folder, if there is one; in production, compose.yaml passes in the .env from the host's deploy folder. The repo's .env is gitignored and holds only development values (SEC-1).

| Variable | Default | What it does |
| --- | --- | --- |
| `ALLOWED_USERS` | None; the server won't start without it | The Tailscale logins that may use HomeHub, each with a short name that logs and the app show instead of the email address. Write comma-separated `login=shortname` pairs, such as `alex@example.com=alex,sam@example.com=sam`. Logins match in any letter case, and a short name is lowercase letters, digits and hyphens. |
| `HOME_TZ` | `America/New_York` | The home's time zone, whose dates the themes and the weather follow. Name it by region and place, such as `America/Chicago`: the server won't start with an abbreviation or an offset, such as EST or -05:00. |
| `BIRTHDAYS` | None | The family's birthdays. Each is counted down to like a holiday, and shows the birthday theme on its day. Write comma-separated `Name=MM-DD` pairs, such as `Alex=05-14,Sam=11-30`: a name of at most 29 characters, then the month and the day in two digits each. The server won't start with an entry it can't read. The real ones stay in the host's .env, because this repo is public. |
| `HOME_LOCATION` | None | Where the home is, for its weather. Write the latitude and the longitude in decimal degrees, such as `38.89,-77.04`, which is the Washington Monument: west of Greenwich, the longitude has a minus sign. The server rounds them to about half a mile and asks the National Weather Service, which covers the United States alone, NOAA's radar server, whose radar covers the lower 48 states, and the USGS for the map under it. So these three learn where the home is, and nobody else does (ADR-0014). Without this setting there's no weather, and the server asks nobody. The server won't start with a value it can't read. The real one stays in the host's .env too. |
| `RECIPE_API_KEY` | None | A key to [Claude's API](https://platform.claude.com/docs/en/manage-claude/api-keys), with which the server has Claude read recipes from pictures. The pictures and our instructions are all that it sends, and each answer is paid for (ADR-0018). Without this setting no recipe can be read, and everything else works. The server won't start with a key that has a space or a letter outside ASCII in it. A real one stays in a .env file and never goes into the repo. Never call it `ANTHROPIC_API_KEY`: Claude Code takes [a key by that name](https://code.claude.com/docs/en/authentication) in place of the plan it runs on, and its work is then billed to the key. |
| `RECIPE_MODEL` | `claude-opus-5-6` | Which of [Claude's models](https://platform.claude.com/docs/en/about-claude/models/overview) reads the recipes, such as `claude-haiku-5-5`, by its ID there. |
| `NODE_ENV` | `production` | `development` or `production`. Only development allows `DEV_USER`. |
| `DEV_USER` | None | One of the logins in `ALLOWED_USERS`. In development, where no Tailscale Serve adds identity headers, a request without the Tailscale-User-Login header counts as this user. |
| `GIT_SHA` | `dev` | The version that /api/health reports. The image sets it to the commit it was built from. |

A .env file for development:

```sh
NODE_ENV=development
ALLOWED_USERS=alex@example.com=alex
DEV_USER=alex@example.com
```

With it, `npm run dev:server` answers http://127.0.0.1:8081/api/me with `{"shortName":"alex","displayName":"alex"}`.

In production, the image and compose.yaml both set `NODE_ENV=production`, `HOST=0.0.0.0`, `PORT=8080` and `DATA_DIR=/data`, and compose.yaml's values win over .env, so nothing in it can change them. Compose publishes the port on 127.0.0.1:8080 only (SEC-2), mounts a Docker volume that holds the database at /data, and mounts the deploy folder's data/backups at /data/backups and its data/photos at /data/photos.
