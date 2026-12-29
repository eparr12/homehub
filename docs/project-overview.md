# HomeHub — Project Overview

Nov 23, 2026 · Ethan

## Summary

HomeHub is a family dashboard for a 21.5-inch touchscreen in our entryway, with a companion app on both of our phones. It has three core features:

- **Grocery list:** works with no signal in the store and syncs when service returns.
- **Photo display:** shows my wife's Canon photography, fed from the photos she saves from Lightroom.
- **Holiday countdown:** upcoming holidays with artwork and quotes, plus seasonal and holiday color themes across the app.

HomeHub is a passion project that I'll run and maintain for years. Claude Code writes most of the code and merges it after a review from the HomeHub claude.ai project, while I act as architect. It is no longer my portfolio project, because my career focus is moving to C++ and AI security. It costs $0 to run, and it's never on the public internet: every device reaches it over Tailscale.

## Goals and constraints

Every choice below is measured against these five goals.

- **Reliable every day:** the list works in a dead zone, and the wall runs unattended.
- **$0 to run:** free tiers and hardware we already own. The only paid tool is the Claude plan I already have, which Claude Code uses.
- **Best fit for each part:** each tool is picked for the job and the hardware it runs on: a 120Hz wall display, two phones, a Windows desktop now and a Ryzen NAS later.
- **Maintainable for years by one person with AI help:** one language, few dependencies, a database that's just a file, and long-term-support runtimes.
- **Private by design:** no public endpoint, no passwords and no cloud database.

## Users, devices and environments

Two people use HomeHub on two screen sizes: the entryway wall display and our phones.

| Item | Details |
| --- | --- |
| Users | Me and my wife |
| Wall display | UPERFECT 21.5-inch 120Hz touchscreen, landscape, 1920x1080 |
| Wall computer | A mini PC mounted under the display, running a browser in kiosk mode. Not bought yet; the desktop drives the display until then |
| Phones | The installable web app (PWA), opened from HomeHub's Tailscale address. Both phones run Tailscale |
| Desktop PC | Windows 11. My wife uses Lightroom on the web here, in a browser, and it hosts HomeHub in Docker until the NAS is ready |
| NAS (being built) | Ryzen 5 7600X, 16 GB DDR5-6000 (2x8 GB), GIGABYTE B650M GAMING PLUS WIFI (Wi-Fi 6E, 2.5GbE) and a tower cooler; it still needs a case, power supply and drives. Ubuntu Server 26.04 LTS with Docker. It takes over hosting in Phase 7 |
| Network | One Tailscale tailnet (the free Personal plan) joining the server, the wall and both phones |
| Development | VS Code with the Claude Code extension, on the desktop |

My background is about 3.5 years of Blazor/.NET and 8 months of SQL Server. Tools are chosen as the best fit for each job, not by familiarity.

## Feature requirements

The first release covers the wall display, grocery list, photos and holiday themes; extra tiles come later.

### Wall display

- Landscape bento grid that shows every module at once; tapping a card opens it full screen.
- The Groceries card shows where the sync stands, or why it has stopped and that Try again is in the open card, then the first nine needed items in the list's order, each with its quantity above 1 and no notes, and how many more are needed. Until the wall's first sync has gone through, it says in the items' place that the list appears once the device has synced, since it holds nothing of the list before then. It only shows: a tap anywhere on a card opens it, so every change is made in the open card. That holds the whole grocery view, which asks a new wall for its name and offers wall, then puts the add form on one line at the top, because a touch keyboard covers the bottom of the screen. Under it are the staples on the left, as a grid of five columns or, once Edit staples is tapped, as rows, and the list in one column of 28.75rem on the right. Each is in a frame of its own that scrolls inside the card: the page never scrolls (WEB-10). At 1920 by 1080 the grid's 30 staples fit without a scroll, with all twelve categories among them, unless an alert, or the form's question for a missing name, takes some of the height. An open card stays open until Close is tapped.
- The Countdown card shows the next three holidays, the next one largest, and one quote at a time under them. It cuts a long name or quote to fit, and the open card shows the same countdown larger, with both whole.
- The Photos card shows the photos and nothing else. Its title is there for screen readers alone, because on the screen it would take a strip from every photo. The grid takes its columns from this card: at 1920 by 1080 its inside is 993 by 662, exactly 3 by 2, so a landscape fills it. The open card shows the very slide that's on the card, at the screen's full height, and changes with it. Close and the offline badge are in a column of 300 px beside it, so neither ever lies on a photo. Without a slide to show, the card says why: the photos are loading, there are none yet, or they appear once the device reaches the server.
- Sleeps from 12 AM to 6 AM: a black screen in the app that wakes on touch, and the display turned off by the OS.
- The Weather card shows the time and the day, and beside them the picture and the temperature of the hour that goes on, above the next high and low. The picture has an edge of 1 px in the muted text's color, in every theme, because a cloud, fog or wind is nearly the color of a light card, and no text says which it is (WEB-6). The time and the day come from the wall's own clock, so they're right with no network. The card's title is there for screen readers alone, because it has no room for one. At its bottom are up to four lines, each left out while it has nothing to say:
  - The most serious warning and its end, or "until further notice" while no end is known, in the offline badge's colors, with +2 beside it for two more. It goes once its end has passed, and one without an end once the server last looked for warnings six hours ago, because by then it could be over. An end that isn't today has its weekday, as in "until 6 AM Thu", and from seven days away on its date, as in "until 6 AM Dec 31", and so has any time in the lines below but the light's.
  - What falls in the next twelve hours, from a 30% chance on, which is where the Weather Service's own words start to say "chance": until when while it goes on, as in "Snow until 6 AM Thu · 85%", or "for the next day" when it outlasts the forecast, and from when before that, as in "Rain from 5 PM · 60%", with the highest chance of all its hours. Without any it says so.
  - The next golden light, in the morning with the sunrise and in the evening with the sunset, as in "Golden hour 3:54 PM · sunset 4:41 PM". It goes once the answer, which has today's light and tomorrow's, has none left.
  - From an hour on, how old the weather is, by the older of the forecast and the warnings, as in "Last updated 9:50 AM". A forecast that is six hours old isn't shown any more, because a wrong one is worse than none, and the line then says since when there is none.
- While it has no weather to show, the Weather card says why in the place of those lines: it's loading, it appears once the server has it, or HOME_LOCATION has to be set on the server. With warnings and no forecast yet, it says the second in the place of what falls alone. A warning only shows: it makes no sound and doesn't wake a dark wall, because our phones do that. And no phone shows the weather, because each has a weather app of its own.
- The open Weather card has, from the top, the two most serious warnings, each with what the Weather Service says to do about it; the next 24 hours, a column for each, from Now on; and the next seven days, a row for each, with the Weather Service's own name and words. A day has its high, its own night's low, and the higher chance of the two. A night whose day is over has a row of its own: from 6 PM on, Tonight is the first, with a low and no high. A chance below 10% says nothing. From an hour on, the card's line about how old the weather is stands under the days, as in "Last updated 7:40 PM". Once the forecast is six hours old, "No forecast since 3:40 PM" takes the place of the hours and the days. While the server has none yet, "No forecast right now." stands there instead, with the warnings' age under it once they're an hour old. The warnings stay either way. Without any weather the open card says why, as the card does. It has nothing to tap but Close.
- At the right of the days, the open Weather card has the radar: the last hour of rain and snow around home and the next one, about 75 miles to each side, as a loop over a gray map. It has a picture for each five minutes, 13 of the last hour and 12 of the next. Each shows for 0.4 s, and the newest and the last for 2 s, with its time at the bottom left, and a dot marks home in the middle. The next hour is the newest picture, moved on the way the rain has moved. Its rain is fainter, and its time has the word forecast after it, as in "10:45 PM · forecast". While nobody can say how the rain moves, the loop is the last hour alone. For anyone who prefers reduced motion the newest stands still. The radar stays while there's no forecast, because it comes from another service. Without one, or once its newest picture is an hour old, the days have the whole width: the card doesn't say that the radar is missing, and the log does.
- The server's status is a line along the bottom of the wall, 48 px high: whether the server and its database answer, the server's version, when it last looked for photos, how many it couldn't use, and the offline badge. What's wrong stands out in the badge's colors.
- Room for future tiles: chores and a security camera.

### Grocery list

- Each item has a name, a category (aisle) from a fixed list, a quantity and notes. Its store arrives in Phase 4, with shopping by store.
- A persistent catalog of the staples we buy, ranked by how often and how recently we buy them. Either of us can pin a staple ahead of the rest, or hide one.
- The wall is mostly for adding: beside the list, the open Groceries card has a grid of the 30 staples we buy most, by category, one tap each. A tap on one that the list already needs adds one more of it. One that's under Bought goes back as it was, with its last quantity and notes, so that each thing stays one row and its note is typed once. Any other becomes a new item. For 4 seconds a line above the grid says what the tap did, such as "Added Milk." or "Milk: now 2 on the list.", and a staple that the list asks for stands out and says how many. There's no undo: Edit beside the item takes one off, or removes it.
- The add form's Name is the grid's search. While something is in it, only the staples with that in their name show, however far down the ranking they are, and Add puts anything else on the list.
- Edit staples, above the grid, is the one place to pin a staple, hide it and show it again. Until Done, it puts a row for every staple in the grid's place, the hidden ones too. The phones have none of this.
- The name, the category, the quantity and the notes can be changed, and the item removed, on both screens. On the wall a half-typed item survives an edit: the item's edit sheet takes the place of the add form, the staples and the list, which stay in the page, hidden, and show again as they were when the sheet closes.
- The phone is mostly for checking off in the store: "Start shopping at [store]" filters to that store and groups items by aisle.
- Works with no signal and syncs automatically when service returns.
- A Shopping Mode banner on the wall while someone is at the store, so the person at home calls with urgent items instead of adding them.

### Photos

- Path: the Canon's memory card in the desktop, then Lightroom on the web, then a JPG saved into HomeHub's inbox folder.
- Landscape (3:2) photos fill the photo tile as one hero image.
- Portrait (2:3) photos are paired side by side with another portrait, one that shares a season, a holiday or a keyword with it when there is one, so nothing is cropped, and only narrow strips around the two stay free.
- A small placard shows the camera settings (camera, focal length, aperture, shutter speed, ISO), when the file has them, and tags.
- The day a photo was taken weights the rotation toward the current season and holiday, with nothing to tag. A keyword in the file that is a theme's key, such as christmas, adds that theme.
- The phone's Photos view is a gallery: every photo as a thumbnail, the newest first, and a tap opens one over the whole screen, with what its placard says. There, a heart marks a favorite, and Remove takes the photo out of the rotation, with Put back right after it in place of a question before it.
- With no signal, the gallery has the photos that the phone holds, a heart or a Remove says that nothing has changed, and the uploads stop until someone taps Try again.
- A backup path in the app, for a photo that isn't on the desktop: the Photos view has an Add photos button, on the phones too, and on a computer JPGs can be dropped anywhere on its page. A list says how each file went, and a photo shows within about a minute.

### Holiday countdown and themes

- A countdown to the next three holidays, in three places: the wall's Countdown card, the whole screen once that card is opened, and the phone's Holidays view. Each holiday has its artwork (an emoji for now), its name, the days until it (Today, Tomorrow or 9 days) and its date, and the next one is the largest, with its days in the accent. Under them is one holiday quote at a time, with its author. No holiday lists for now.
- Four seasonal themes that switch on calendar dates.
- Major holidays override the season: Halloween (all of October), Thanksgiving, Christmas and New Year's, and the 4th of July. Others do for a week at most, such as Valentine's Day and Easter, and each birthday in the family does on its own day.

### Access

- Full use of the dashboard away from home, over Tailscale. Nothing is reachable from the public internet.

## Technology stack

One language, TypeScript, runs from the wall to the database, with one server process, one SQLite file and one container.

```mermaid
flowchart TB
    wall["Wall kiosk<br/>React PWA, Dexie outbox"]
    phones["Phones<br/>React PWA, Dexie outbox"]
    subgraph host["Host: the desktop now, the NAS later"]
        serve["Tailscale Serve<br/>HTTPS and identity headers"]
        server["HomeHub server in Docker<br/>Node 26 and Hono: web app, sync, themes, photos, SSE"]
        db[("SQLite file<br/>items, versions, rules, photo metadata")]
        inbox["Photo inbox folder<br/>Lightroom downloads and uploads"]
        media["Photo web folder<br/>WebP versions"]
    end
    nws["National Weather Service<br/>forecast and warnings"]
    noaa["NOAA's radar server<br/>radar"]
    usgs["USGS<br/>map under the radar"]

    wall <-->|"tailnet: push, pull, events"| serve
    phones <-->|"tailnet: push, pull, events"| serve
    serve <-->|"127.0.0.1:8080"| server
    server <-->|"reads and writes"| db
    inbox -->|"scanned every 60 s"| server
    server -->|"sharp and ExifTool"| media
    server -->|"asked every 2 minutes"| nws
    server -->|"asked every 5 minutes"| noaa
    server -->|"asked once"| usgs
```

Phones and the wall only ever talk to Tailscale Serve on the host, and Serve is the only thing that talks to the server. The server itself asks three services outside, and only when it knows where home is: the National Weather Service for the forecast and the warnings, NOAA's radar server for the radar, and the USGS for the map under it.

The same server serves the web app: the production build that Vite writes to dist/web, with the same security headers as the API.

- Files under /assets have a hash of their content in their names, so they're cached for a year as immutable.
- Every other file keeps its name from build to build, such as index.html, sw.js and the manifest, so it goes out with no-cache, and the browser checks for a new copy each time.
- Any other app path, such as /wall, gets index.html, so a first visit works before the service worker does.
- A missing file gets the 404 problem, never index.html, because an installed app that gets a page in place of a script breaks and stays broken. Nothing under /api or /media gets one of the build's files, index.html included.

| Layer | Choice | Why |
| --- | --- | --- |
| Language | TypeScript 6.0, end to end | One language and one toolchain. Schemas and sync logic are shared, and erasable syntax lets Node run the server without a build step |
| Front end | React 19.3, Vite 8, Tailwind CSS 4, Motion, React Router 8 | Smooth 120Hz animation on the wall; one app with a wall layout and a phone layout |
| PWA | vite-plugin-pwa (Workbox) | Installs from the browser on iPhone and Android, loads offline and caches photos |
| Offline storage | Dexie 4 (IndexedDB), read through dexie-react-hooks' useLiveQuery | The single local source of truth on every client, including the wall |
| Server | Node.js 26 LTS with Hono 4 | Node runs TypeScript directly and is supported until April 2029. Hono is small and built on web standards, with typed routes, validation, SSE and security middleware |
| Contracts | Zod 4 schemas in src/shared and Hono's typed client | The client's types come from the server's routes, so the two can't drift, and there's no code generation |
| Database | SQLite through better-sqlite3 13 | One file and no database server to run or upgrade. It's the fastest option for a single process, and its prebuilt binaries keep working across Node upgrades |
| Real-time | Server-Sent Events | Contentless nudges over plain HTTP, "pull now" and "photos have changed", on a stream that the app opens again with its next sync |
| Photos | sharp (libvips) and exiftool-vendored (ExifTool) | Fast WebP versions, and ExifTool reads Canon's EXIF data, the date taken and any keywords reliably |
| Dates and themes | Temporal (built into Node 26) in America/New_York | Correct local holiday dates without a date library |
| Weather | The National Weather Service's API, and NOAA's radar over a map of the USGS's, asked by the server | Free, with no account or key, and the source of the country's warnings and radar |
| Access and identity | Tailscale Personal (free) and Tailscale Serve | HTTPS on our own devices only: no open ports, no passwords and no sign-in code |
| Hosting | One Docker image: Docker Desktop on the desktop now, Docker Engine on the NAS later | The same image and compose.yaml on both hosts |
| CI/CD | GitHub Actions on a public repo, GitHub Container Registry, and a scheduled pull on the host | Free, and the host needs no inbound access and no CI runner |
| Testing | Vitest (with Testing Library and fake-indexeddb) and Playwright (with axe) | Fast unit tests, plus real-browser tests of offline sync, themes and accessibility |
| Logging | pino JSON logs, read with Docker | Structured logs with nothing extra to run |
| AI tooling | Claude Code in VS Code, with CLAUDE.md, project rules and a review skill | Claude writes the code inside guardrails I set |

Version notes, checked November 23, 2026:

- Node.js 26 has been the Active LTS release since October 28, 2026. It moves to maintenance in October 2027 and reaches end of life on April 30, 2029. Node.js 27, the first line under Node's new one-release-a-year schedule, becomes LTS in October 2027, so upgrade after that.
- TypeScript 6.0 is the last JavaScript-based compiler. TypeScript 7.0, the native compiler released in July 2026, ships no API yet, so typescript-eslint can't run on it. Switch once typescript-eslint supports TypeScript 7.1, which is in beta.
- node:sqlite is still a release candidate in Node 26, so better-sqlite3 stays until it's stable. Drizzle ORM 1.0 is also still a release candidate; plain SQL keeps the dependency list short.
- Watchtower, the usual container auto-updater, was archived in December 2025, so the host pulls new images with a scheduled `docker compose pull`.
- Current majors on npm: React 19.3, React Router 8 (react-router-dom is gone; import from react-router), Vite 8, Vitest 5, vite-plugin-pwa 2, Motion 14, react-error-boundary 6, Tailwind CSS 4, Hono 4, Zod 4, Dexie 4, dexie-react-hooks 4, uuid 14 and better-sqlite3 13. Dependabot keeps the minor versions current.

## Access: private by design

HomeHub never listens on the internet. Every device joins one Tailscale tailnet, and Tailscale connects them directly, or through its relays when a direct path isn't possible, without opening any router ports.

- **Publishing:** the host runs Tailscale and publishes the app with Tailscale Serve, which forwards `https://homehub.<tailnet>.ts.net` to `http://127.0.0.1:8080`. Serve gets a real HTTPS certificate, so phones can install the PWA, and with `--bg` the setting survives reboots.
- **A stable address:** rename the desktop "homehub" in the Tailscale admin console now. In Phase 7 the desktop takes another name and the NAS takes "homehub", so the address, the installed apps and their offline data never change. Machine names appear in public Certificate Transparency logs when the certificate is issued, so keep them plain.
- **Identity without sign-in:** for each request from a user's device, Serve adds Tailscale-User-Login, Tailscale-User-Name and Tailscale-User-Profile-Pic headers, with any non-ASCII value RFC 2047-encoded. The server accepts only logins on its ALLOWED_USERS list, which gives each login a short name, such as alex, that logs and the app show instead of the email address (SEC-7). It listens only on 127.0.0.1, so nothing from another machine reaches it without passing through Serve. Programs on the host, a browser among them, reach it directly and can send any header: a web page's name can be pointed at 127.0.0.1 (DNS rebinding), by the page's own DNS or by whoever answers this machine's queries, and its requests to that name are then same-origin, forged login and all. So the server first refuses, with a 421, any request whose Host isn't a loopback name or a name under ts.net with no port (SEC-3). The browser writes the Host from the page's own address, so a page that reaches the server under a name of its own has to name the server's port, while a request through Serve carries the address's name with none, because a browser leaves out HTTPS's default port. In development, where there's no Serve, DEV_USER stands in for the missing header. There are no passwords, sign-in screens or tokens, so an expired session can never strand the offline outbox.
- **The wall:** the wall's computer signs in to Tailscale as one of us, so the app also records a device name, such as "wall", to show where a change came from.
- **Phones stay connected:** Android uses always-on VPN, with "Block connections without VPN" left off. iPhone uses VPN On Demand, set to Always for both Wi-Fi and cellular.
- **Key expiry:** turned off for the server and the wall, so they never drop off the tailnet, and left on for phones.
- **My wife's devices:** invite her to the tailnet as a second user; the Personal plan allows up to six.
- **The catch:** the host must be on. While the desktop is the host, it must never sleep.

The dead-zone scenario, step by step:

1. At home, my wife taps Eggs on the wall. The wall writes the item and an AddItem intent to its local database, pushes it over the tailnet, and the server commits version 1042 and sends every connected device a "pull now" event.
2. In the back of the store, with no signal, I check off Milk. My phone writes the change locally and queues a MarkPurchased intent; nothing is sent.
3. In the parking lot, my phone's Tailscale reconnects over cellular. The sync manager runs a sync, which pushes MarkPurchased, which the server applies, then pulls everything since its cursor (including Eggs and the check-off) with anything still queued re-applied on top, and with the last page takes MarkPurchased out of the outbox.
4. The wall gets the nudge and pulls, and Milk shows as checked off.

At no point is the server exposed: my phone reached it over the encrypted tailnet.

## Grocery sync design

Every client writes to a local database first and syncs through an outbox, so the list works with no signal and nothing is lost.

### Client (phones and wall)

- IDs are UUIDv7, generated with the npm uuid package's v7(); crypto.randomUUID() only makes v4.
- Each change and its outbox entry are saved in one Dexie transaction.
- Every ID and instant has one spelling, so equal strings mean the same thing: an ID is a UUIDv7 in lowercase, and an instant is UTC with exactly three fraction digits, such as 2026-11-28T16:10:00.000Z, as Date#toISOString writes it. At that fixed width, instants sort by time as plain strings.
- Changes are recorded as intents, not overwrites: AddItem, MarkPurchased, NeedAgain, SetQuantity, EditNotes, DeleteItem, RenameItem and SetCategory for an item, and PinStaple, HideStaple and RankStaple for a staple. Each carries a mutationId, the itemId, occurredAt and the device it came from; AddItem adds the name, category, quantity and notes, SetQuantity the quantity, EditNotes the notes, RenameItem the name and SetCategory the category (ADR-0009). An intent for a staple carries the staple's ID as its itemId, and nothing of its own. An app from before the staples, which a rollback brings back, looks up every entry in its outbox by that field. An entry without one would make its every sync fail, and hold back all of the device's later changes. No intent says who made it: the reducer takes that from its caller, and the server passes the short name from the request's identity (SEC-3).
- One reducer in src/shared defines what each intent for an item does, and one beside it what each intent for a staple does. The client uses them to apply changes locally, and the server uses the same functions, so the two can't disagree.
- The data layer starts with the app, whichever screen is open. main.tsx calls startAppData, in src/web/data/app-data.ts, once for the page: it opens the database, makes the actions, starts the sync manager, which syncs at once, and asks the browser to keep the device's storage, where unsent changes wait. It doesn't wait for the browser's answer, or keep it: a browser that says no still keeps the storage until space runs short, and the next start asks again. So every device asks the server who its user is on its first sync and pulls every 30 s while the app is visible, and on a phone the offline badge follows the sync's requests.
- The sync manager, src/web/data/sync-manager.ts, decides when a sync runs: one at a time, and only while the page is visible. A sync runs 250 ms after the first local change that asks for one, so a burst of taps goes out in one push; at once when the app starts, on the online event and when the page becomes visible; 30 s after each sync that went through, as a heartbeat; and 250 ms after the event stream asks for one, as after a local change. Whatever asks while a sync runs gets one more, at once, after a sync that went through. A hidden page doesn't sync: it can't have new taps, and a phone stops a hidden page's timers anyway. iOS Safari has no Background Sync API, so syncing only happens with the app open.
- Each sync request, in src/web/data/sync-api.ts, has 15 s to answer in full: three times the 5 s that the server can hold a push while its database is busy (DATA-5's busy_timeout), so the client never gives up on a push the server is still holding, and a request through a tailnet whose host is off fails in seconds instead of minutes. A 5xx, no answer and a request that ran out of time are retried with backoff for as long as it takes, after waits of 1, 2, 4, 8 and 16 s and then every 30 s, the heartbeat's interval, so a phone that walks out of a dead zone never waits longer for its changes to go out than it would with nothing wrong. A sync that went through, the online event and the page becoming visible start the waits over from 1 s, because Tailscale reconnects a few seconds after the network does. A local change doesn't jump a wait, so a server that's down gets one request for each wait, not one for each tap.
- A 4xx stops the sync on that device (SYNC-9), and so does a 200 that this version can't read, which only a newer server sends. Every unsent change stays in the outbox, and nothing syncs until a restart or Try again, which the screens show beside why the sync has stopped. Try again clears the stop, starts the waits over and syncs at once. Setting the batch aside instead could empty a whole outbox into the rejected list for a bug of the app's own, and for an answer the app can't read, what helps is a reload.
- The browser's offline verdict never holds a sync back. navigator.onLine can read false with the network up, on Windows for example, and the wall and its server may sit on one machine, so it only feeds the offline badge, and the online event is a sign to try at once and nothing more. A device that really is offline makes a request for each wait, which fails at once. The badge shows after any request that got no answer, a sync request that ran out of time before its headers came included, and ignores a request cancelled for any other reason. Once the headers are in, fetch has answered, so a body that stalls is no answer to the sync but, on purpose, nothing to the badge: the sync tries again, and a try with no network gets no answer and shows the badge. What waits unsent is for step 2.6's status to show.
- The app holds the server's event stream in src/web/data/sync-events.ts, beside the manager, which knows nothing of it. The stream follows the sync (ADR-0008): each sync that goes through opens one when none is open, the page is visible and the last one opened at least 5 s before, and nothing else opens one, so a device whose syncs fail opens none. The wait keeps a server that drops each stream at once from getting a stream and a pull round and round, and it counts from the opening, not the break, so a stream that worked for an hour is replaced by the first sync that goes through. The stream asks for a sync as it opens, because a change may have committed after the last pull and before the server held the stream, which no event tells, and on each `changed` event, whose data it never reads: the pull finds what changed (SYNC-7). On each `photos-changed` event it asks for the photo list and for no sync. Its opening asks for no list, because the device asked for that as the page opened. Any error closes the stream for good, and a later sync that goes through opens another. Left to itself, a browser's EventSource gives up for good on any answer but a 200, such as the 502 that Tailscale Serve gives while the container restarts, and after a network error it tries again on a timer of its own, whatever the sync's backoff says. A stream that had opened asks for a sync as it closes, to learn whether the server is still there; one that never opened asks for nothing, so a server that refuses streams costs a request at each heartbeat and no more. A hidden page closes its stream and forgets when it opened it, so the first sync once it's visible again opens one at once: a hidden page doesn't sync, and on a phone the server's heartbeats would keep the radio awake. The 30 s heartbeat still runs with a stream open, because a stream that dies without an error tells nothing. A device's own change costs one extra pull: the server tells every stream of a push, the pushing device's too, and that device's pull finds nothing new.
- One sync, runSyncCycle in src/web/data/sync-cycle.ts, is the cycle the manager runs, and it makes no request inside a Dexie transaction (SYNC-1). On a device's first sync it asks the server who the user is and keeps the short name, so a login that isn't allowed gets its 401 before anything else is sent. Then it pushes the outbox oldest first, 25 entries to a batch, each batch above the last entry sent, and keeps each entry's result in memory; an answer with more or fewer results than entries is unreadable. Then it pulls from the two stored cursors, the items' and the staples', page after page, and stores each page in one transaction: its rows as they came, its cursor, the screens' rows for its items, rebuilt with the unsent changes on top (SYNC-8), and its staples, which join the kept ones by ID, with their cursor. A device that has no staples yet asks for them from 0. A page without a staple writes nothing of them, and neither does an answer without a catalog, which is what a server from before the staples gives after a rollback. With the last page, in the same transaction, it settles the push: every entry that got an answer and is still in the outbox leaves it, each rejected one goes into rejected with its own seq, the server's reason and the time of the settling, the screens' rows for their items are rebuilt, and when the push had no problem, lastSyncedAt takes the same time.
- No answer to the push ends the sync with no pull, because the server isn't there to ask, and a 4xx or an unreadable answer stops it. A 5xx ends the push but not the sync: the pull still runs, because a batch the server can't take holds every later change behind it, and without the pull the list would go stale too, with nothing on the screen to say so. That sync is retried, and doesn't set lastSyncedAt, unless its pull stops it: a stopped pull wins. A problem with the pull keeps the pages stored before it. A row or a staple the device can't use makes its page unreadable, which stops the sync with nothing of that page stored, so both cursors stay where they were and a newer version of the app starts from there: the sync never skips a row.
- A push's answers are settled only with the pull's last page. Until then each entry stays in the outbox, and the screens keep showing it on top of the server's rows; from then on the server's rows hold it. Settled at once, a check-off would flicker: the entry would leave before the pull brought its row, and the screen would show the old row in between. When the pull fails, the entries simply go again next time, and the server answers each as it did (SYNC-4): duplicate for what it applied, and the same rejection for what it refused.
- Two tabs of the app share one database, and their syncs can overlap. So a page is stored only on the two cursors it was asked from, which the page's transaction reads again before it writes: without the check, a slower tab would write an older page over a newer one and move a cursor back. The page that loses is dropped, and the pull asks again from the cursors that are there. And the settling takes only the answered entries still in the outbox, read in the same transaction. Both tabs push the same entries and the server answers both alike (SYNC-4), so an entry that has left the outbox was settled by the other tab, which kept what it had to show; settled again, a rejection dismissed since would come back.
- A device keeps one Dexie database, homehub, with five tables: serverItems, the server's rows as the last pull left them, tombstones included; items, what the screens read; the outbox, each unsent change as its intent and a seq that numbers it in the order it was made, each mutationId once; rejected, each refused change with its seq, the reason as text and when; and meta, one row for each single thing the device keeps: the items' cursor, the staples with a cursor of their own, as the last pull left them, the short name, the device name, when it last synced, the server's last answer about the theme, its photo list, and on the wall its last answer about the weather. The staples are one row, read whole each time, and no table, because there are a few hundred at most. The database's name and version 1 are frozen once devices hold it, as a migration is (DATA-4): a change is a version 2 beside it, and a new row in meta is no change.
- The screens' rows are always the server's rows with the outbox replayed on top, without the deleted ones. One function writes them, for the items that a change, a pull or a push's answer touched, in the same transaction. One table for both couldn't be rebased: after a SetQuantity whose push the server applied while its answer was lost, and someone else's later change to the item, the pull brings the newer row, the replay puts the unsent quantity back on top, the next push answers duplicate and the entry leaves the outbox, and a single table would keep the replayed quantity for good, because no later pull holds that row. A refused change would leave its guess behind the same way, and a refused AddItem a row the server never had. With two tables, an item is rebuilt without an entry once the entry leaves.
- The replay skips an intent the reducer refuses, which on a device is only a preview of the server's answer, and one this version can't read, such as a newer app's left by a rollback. An item's replay skips an intent for a staple too, whose ID can also be the item's. Only the server's answer takes an entry out of the outbox.
- The screens change the list and the staples only through the actions in src/web/data/grocery-actions.ts (WEB-4): addItem, markPurchased, needAgain, setQuantity, editNotes, deleteItem, renameItem and setCategory for an item, addStaple for a tap on a staple, and pinStaple, hideStaple and rankStaple for a staple itself, which answer ok or a reason and throw only when the database itself fails, beside setDeviceName and dismissRejected. An action for either reads the tap as an intent with the shared intent schema, as the server will, so what the server would refuse, such as an empty name, a quantity of 100 or an item ID that isn't a lowercase UUIDv7, is answered invalid-input.
- An action applies the intent with the shared reducer, as the device's short name, on top of what the device shows: the server's row with the outbox replayed on top, a deleted item too, so a change to an item this device deleted and hasn't sent is item-deleted. A change to a staple applies the same way, on top of the staple as useStaples shows it.
- A refusal is answered with the reducer's reason and writes nothing: on a device it's a preview of the server's answer, enough to turn a tap down.
- A change the list already shows queues nothing and counts as done, as it does on the server, so two taps on one check-off, even at once, send one mutation. Any other change writes its entry and the screens' row in one transaction, and the sync is told only once it has committed. A change to a staple writes its entry alone, because the staples that the screens show are made at each read.
- addStaple takes a staple's name and category, and comes to one of three changes, which chooseQuickAdd, in src/web/data/quick-add.ts, picks from the screens' rows. A needed item with that name, the first of several, gets a SetQuantity with one more than it has. Or else the bought one, of several the last to be bought, gets a NeedAgain. Or else there's an AddItem of 1 with no notes. Two names are the same in any letter case, an accented letter's too. It answers which of the three it was, and how many of the staple the list asks for from then on, over every needed item of that name. The choice and the change share one transaction, so two taps at once make one item and then one more of it. An item that this device has removed isn't among the screens' rows, so a tap after a removal makes a new one. One more is an absolute number, as the stepper's is, so two devices that each add one with no signal end one higher, not two; that saves an intent, and at home there's signal. And one more than 99 is invalid-input, as in any action.
- Until the device has its short name, which its first sync brings, and its device name, which it asks for once on first use, every action for an item or a staple answers not-set-up and changes nothing.
- The screens read the device's data only through nine live-query hooks in src/web/data (WEB-4), each undefined until its first read, so a screen can tell loading from empty, and each updated whenever what it reads changes: useGroceryItems, the screens' rows in ID order; useRejectedChanges, the refused changes in the order they were made; useSyncStatus, how many changes wait and since when, when the last sync went through and why the sync has stopped, if it has; useDevice, the short name and the device name, each undefined until it's known; useItemName, the name on an item's row as the server last sent it, a deleted item's too, which the screens' rows don't keep, so that a refused change can name its item, or undefined while the device has no such row; useStaples, every staple, the hidden ones too, with the device's unsent changes to them applied, which rankStaples puts in the order to offer them; useThemeAnswer, the server's last answer about the theme, whole, or null while none is kept; usePhotos, what the screens show of each photo in the list, the newest last, or null while the device has never had a list; and useWeatherAnswer, the last answer about the weather, whole, or null while none is kept. They decide nothing about how the list is shown: sorting, grouping, and listing a category this version doesn't know under Other are the screens', in src/web/features/grocery, and the item keeps the category it came with.
- A screen reaches the rest of the data layer through hooks in src/web/data too, and never through useAppData, which stays data/'s own: useGroceryActions hands it the actions, usePhotoActions those that change a photo, usePhotoUploads how the page's uploads stand and what adds to them, useTryAgain the manager's Try again, useWallPhotoLoader what loads the wall's version of a photo ahead of its turn, useNow the time on the clock that main.tsx gave startAppData, read as the screen mounts and again every so often, so that an age such as "Synced 2 min ago." moves on, and useClockStep the start of the step that the same clock is in, such as the last whole 20 s. Those steps count from the epoch, not from the mount, so every screen on every device moves on at one moment, and midnight begins one. No screen reads a clock of its own (TS-8).
- The phone's first view, at /, is the list, which GroceryView in src/web/features/grocery draws for either screen. Until the list and the device have both been read, it says it's loading. A device asks for its name once, before it shows a list, and before its first sync too: the form offers the short name and -phone, such as alex-phone, or phone until the first sync brings the short name, and wall on the wall, and keeps what's in the field, trimmed, lowercased and with a hyphen for each run of spaces, once deviceSchema takes it. A named device that hasn't synced yet says the list appears once it has, because until it has both names every tap would answer not-set-up. Then a quiet line says when the device last synced, whether it's offline, and how many changes wait and since when; an alert, pinned to the top of the screen so that it shows wherever the list was tapped, says why a tap didn't go through, or that the device couldn't save it; and the list shows the needed items under their categories, in the categories' order, each with its quantity above 1 and its notes, then Bought, the latest checked off first. A tap anywhere on a row checks the item off, or puts a bought one back, and Edit beside it opens the item's edit sheet.
- On the phone, "Add an item" above the list opens the form that adds an item in the list's place, as a sheet, not a layer over it, because on the wall the view will sit in a card's dialog, where a second layer would trap focus twice. The name takes focus as the sheet opens, and Back to the list, under the form, shows the list again with "Add an item" focused. On the wall the form is always at the top, over the staples and the list, and the view holds its name, because the staples are searched by it. The phone's sheet holds one of its own, which is empty each time it opens. The form asks for the name; the category, from every category by its label, in the list's order, the first to start with; the quantity, stepped with − and + and never typed, so that a phone needs no keyboard for it and no step gives a value an action would turn down; and notes. Each limit comes from the shared schemas, so the stepper stops at 1 and 99, and a quantity above the largest, which a newer server's row can hold, steps down to it and never up. A button at an end is aria-disabled and ignores a tap, and is never disabled, because a focused button that becomes disabled drops the focus to the page's body. A name that nameSchema refuses, empty or spaces alone, adds nothing and asks for one. While an add is out, another submit does nothing, so a second tap or a held Enter adds the item once. After an add that went through, the form says what it added, such as "Added Bread.", on the wall beside its heading, so that nothing under it moves, and starts again with the same category, since the next item is often from the same aisle; after one that didn't, everything typed stays, and the view's alert says why.
- On the wall, QuickAdd is the region Staples, left of the list. Its grid has what listTopStaples gives: rankStaples' first 30, or, with something in the form's name, the first 30 of those with that in theirs, by category, in the categories' order, each category's best first. A tap goes through the view's runner, so why one didn't go through shows in the view's alert, and what one did stands beside the title for 4 seconds. A tap on a staple that a search found empties the name alone and moves the focus to the title, because the tapped button can go with the search. What was found stays in the grid for one second after the last such tap, so that a quick second one adds one more of the same staple, and not of one that came back under the finger. Something typed in that second narrows the grid at once. Edit staples puts StapleRows in the grid's place, with what listEveryStaple gives: all that rankStaples offers and the hidden ones, by name in each category, narrowed by the same search. A row has Pin or Unpin, and Hide, or for a hidden staple Show alone, and Unpin and Show are both rankStaple. Show is Hide's own button with another word, so the focus stays on it. A staple whose category this version doesn't know is listed, and added, under Other.
- Edit beside a row opens the item's edit sheet in the list's place, and on the wall in the add form's and the staples' place too, with its heading, such as "Edit Milk", focused. The sheet has the add form's own name field and category select, shared and not copied, then the quantity's stepper and the notes. Until a field is touched it shows the item's own value, which another device can change meanwhile, and a category this version doesn't know shows as Other; the heading keeps the item's name while a new one is typed. While the name is empty or spaces alone, Save sends nothing at all, and asks for a name under the field, as the add form does. Otherwise it sends only what differs from the item, in the fields' order, the name and the notes trimmed, and the category only once one is picked: so a value this version can't send back, such as a newer server's quantity of 150 or its category, never stops another, and a value left alone is never sent over another device's change. It stops at the first change that's turned down, and the sheet stays open with what was typed while the view's alert says why. The sheet isn't a form, so Enter in the name saves nothing: Save is a tap. Cancel sends nothing, and Remove from the list removes the item. Then the list shows again, with that row's Edit focused, or after a removal with "Add an item" focused on the phone and nothing on the wall, where the add form's name would bring up the touch keyboard. A row that moves to another section, as a Save that changes the category moves it, gets a new element there, and the focus follows it when the element that goes still has the focus, never once the focus has moved on.
- The view finds the edited item in the live list at every render, so the sheet closes by itself once a removal of it arrives, with the focus where a removal puts it, and a removal that answers after that leaves alone whatever has been opened since: another item's sheet, the add sheet, or the list with its focus. When the removal was another device's, the view's alert says "That item is no longer on the list.", through the same runner as a tap, so the next change that goes through takes it away. This device's own Remove says nothing, even when the list loses the item before the removal has answered: the view tells the two apart by a flag set at Remove's tap, never by which answer comes first, and lets it go when a removal doesn't go through.
- While the sync has stopped, an alert above everything else, the name form included, says why, with the request's ID when the server sent one, which finds the server's log line, and Try again. It shows above the name form because a login that isn't allowed stops a new device's very first sync, before the device has a short name.
- A pulled row is read loosely and kept whole. A phone keeps its version of the app until Reload is tapped, so after every deploy it meets a newer server's rows, and the shared item schema would refuse a new category on every pull and drop a new field, which the phone could never get back once its cursor had moved on. So a device checks each field's type alone, with no limit, pattern, trim or coercion, keeps a field it doesn't know, and refuses only a row it can't use at all, such as one with a third status. It reads a staple the same way, and keeps a placement it doesn't know.
- A rejected change, such as checking off an item someone deleted, leaves the outbox and shows in the UI: under the sync line, the refused changes are listed in the order they were made, each in a sentence that names its item, a deleted one too, and says why, with Dismiss. None has a retry, because every reason the server gives is final (SYNC-9).
- The wall uses the same outbox, so items added while the server is unreachable aren't lost.

An example of an outbox entry's intent, which the entry holds beside its seq. The mutationId doubles as the idempotency key, so a retried push is never applied twice.

```json
{
  "mutationId": "019ab2c4-...",
  "itemId": "019ab2a0-...",
  "intent": "MarkPurchased",
  "occurredAt": "2026-11-28T16:10:00.000Z",
  "device": "ethan-phone"
}
```

### What each intent does

applyIntent, in src/shared/grocery/reducer.ts, is the reducer for an item's intents. It takes the item an intent names, or none, the intent, and the short name of whoever made the change, and it returns the item as the intent leaves it or refuses the intent with a reason:

| Intent | Needed item | Checked-off item | Deleted item | No such item |
| --- | --- | --- | --- | --- |
| AddItem | `item-exists` | `item-exists` | `item-exists` | Adds it |
| MarkPurchased | Checks it off | No change | `item-deleted` | `item-not-found` |
| NeedAgain | No change | Needed again | `item-deleted` | `item-not-found` |
| SetQuantity | Sets it | Sets it | `item-deleted` | `item-not-found` |
| EditNotes | Sets them | Sets them | `item-deleted` | `item-not-found` |
| DeleteItem | Tombstone | Tombstone | No change | `item-not-found` |
| RenameItem | Sets it | Sets it | `item-deleted` | `item-not-found` |
| SetCategory | Sets it | Sets it | `item-deleted` | `item-not-found` |

applyStapleIntent, in src/shared/grocery/staples.ts, is the one for a staple's. It takes the staple an intent names, or none, and the intent, sets the staple's placement and changes nothing else:

| Intent | Ranked staple | Pinned staple | Hidden staple | No such staple |
| --- | --- | --- | --- | --- |
| PinStaple | Pins it | No change | Pins it | `staple-not-found` |
| HideStaple | Hides it | Hides it | No change | `staple-not-found` |
| RankStaple | No change | Ranks it | Ranks it | `staple-not-found` |

- No change returns the item it was given, untouched, updatedAt included, so a caller can tell that nothing changed with `===`. The list already shows what was asked, so it counts as done and nobody gets a notice: two of us checking off the same item with no signal is the usual case, and the first check-off's time stands. SetQuantity, EditNotes, RenameItem and SetCategory to the value the item already has are no change too. Values are compared exactly, so a name that differs only in a capital letter is a change. A staple that already has the placement its intent sets is no change either.
- AddItem builds the item from the intent: needed, addedBy the short name of whoever made it, the intent's device, addedAt and updatedAt the intent's occurredAt, purchasedAt null, and not deleted.
- A change sets updatedAt to the intent's occurredAt. MarkPurchased also sets purchasedAt to it, and NeedAgain clears purchasedAt. Nothing else moves: SetQuantity, EditNotes, RenameItem and SetCategory leave a checked-off item checked off, and DeleteItem keeps every other field (SYNC-6).
- RankStaple gives a pinned or a hidden staple back to the ranking. Without it, a pin could be swapped for a hide, and never taken off.
- The four reasons are a closed list: item-not-found, item-deleted, item-exists and staple-not-found. An ID is never used twice, so AddItem for a deleted item's ID is item-exists. On the wire, the push adds invalid-mutation, for an entry the server can't read, which never reaches either reducer.
- An item or a staple whose id isn't the intent's itemId is the caller's bug, and either reducer throws (TS-7).
- Changes apply in the order the server receives them, not by their clocks, so on the same field the later sync wins.

### Server

- POST /api/grocery/sync/push takes 1 to 25 mutations and applies them in order, in one transaction. It returns the push's sync version and a result for each mutation, in the batch's order: applied, duplicate, or rejected with a reason. A mutation the server can't read is rejected with invalid-mutation and never recorded, and the rest still apply. A retry gets duplicate for an applied mutation and its rejection again for a rejected one. A change stamps its row with the push's version, and a mutation that changes nothing, such as a second check-off, is applied while its row keeps its version. Both hold for a staple as for an item. A check-off also counts in the staples catalog, in the same transaction and at the same version (see The staples catalog, below).
- GET /api/grocery/sync/pull?since={version} returns a page of the rows changed after the client's cursor, tombstones included, oldest change first: at least 500 rows when that many are waiting, and always to the end of a version. With them come the new cursor, which is the page's last version (or since, for an empty page), and hasMore, which says whether more rows are waiting, so a client pulls again while it's true. A pull that sends catalogSince={version} as well also gets catalog, a page of the staples changed after that version, made the same way and with a cursor of its own, and its hasMore is true while either kind has more. A pull without it hears nothing of the staples. From Phase 4, a pull also returns the current shopping session.
- A client tells the sync's answers apart by status. A 200 carries a push's syncVersion and a result for each mutation, some of which may be rejected, and each result settles its outbox entry. A 400 is a client's bug, never retried (SYNC-9): a push whose body isn't a JSON batch of 1 to 25 mutations, or a pull whose since, or whose catalogSince when it sends one, isn't a version in digits, given once. Each says so in one fixed sentence that echoes nothing from the request, and JSON that doesn't parse gets the 400 without one. A 413 comes from the 100 KiB body limit, which no batch of 25 reaches: 25 of the largest mutation take 93,690 bytes. A 500 is a failure inside the push, which rolled back whole, so the client retries the batch with backoff.
- Each push and pull puts its counts on its request line, the one that reports its duration (OBS-7). A push adds mutations, the batch's size, before it runs, so a push that fails still logs it, on the error's line and the request's, and adds syncVersion, applied, duplicate, rejected and changes, the mutations that changed an item or a staple, once it's done; a pull adds since, items (a count), staples (a count, when it asked for them), cursor and hasMore. An event stream's request line, which the server logs as the stream opens, adds streams, the number open with it counted, and the stream logs one more line as it closes, event stream closed, with streams, those left, and durationMs, how long it was open; an event or a heartbeat logs nothing. Never a name, a note, an ID or a device (SEC-7).
- GET /api/events is a Server-Sent Events stream for any allowed user, held open until the device leaves or the server shuts down; a HEAD gets the stream's headers from a stream that ends at once. The server writes it four kinds of bytes, and never waits for a device to read one:
  - `: open`, a comment, as the stream opens, because a proxy may hold a response's headers until its first bytes, and a browser reports the stream open only once it has them;
  - a `changed` event whose data is the push's version, as digits and nothing else, such as `event: changed` and `data: 1042`, once a push that changed an item or a staple has committed: one for the push, however many it changed. The server and the app take its name from one constant, CHANGED_EVENT in src/shared/events.ts, which stays `changed`, because a device still running an older version listens for that;
  - a `photos-changed` event that says nothing but its name, as `event: photos-changed` and `data:`, for each change that a device makes to a photo, and once at the end of a scan that put photos into the rotation. Its data line is empty and has to be there, because a browser drops an event that has none. The name is PHOTOS_CHANGED_EVENT, beside the other;
  - `: heartbeat`, a comment, every 25 s while any stream is open, from one timer for them all.
- A push that changes no item and no staple, such as a replay, a rejection or a change the list already shows, takes a version and tells nobody, because it leaves nothing to pull. A stream hears nothing of what came before it opened, because the app pulls when its stream opens and asks for the photo list when its page does. No row data ever travels on it: an item comes with a pull, and a photo with the list (SYNC-7). When the server shuts down, it ends every stream, then closes each connection as it goes idle, because Tailscale Serve keeps its connections and sends the devices' next requests down them. A request that isn't done after 6 s, such as a photo that comes in over a slow line, is cut off, so that it can't hold up a deploy.
- Tables: grocery_items, catalog_items (the staples), processed_mutations (each mutation ID with its result) and sync_state, and later in Phase 4 stores and shopping_sessions.
- The database refuses only what can never be right, each with a named CHECK, so that SQLite's error names the rule a write broke (DATA-12): a quantity below 1, a status off its list, a purchase time on a needed item or none on a purchased one, a deleted flag other than 0 or 1, a sync version below 1, and a reason on any mutation but a rejected one, or none on a rejected one. On a staple, it's a count below 0, a purchase with no time or a time with no purchase, a placement off its list, and a sync version below 1; and a UNIQUE name, compared in any letter case, refuses a second staple under one name. processed_mutations stores only applied and rejected, because duplicate is the answer to a retry. Every column is required but purchased_at, last_purchased_at and reason, and none has a default. What may grow is left to the shared schemas: a name's and the notes' lengths, the largest quantity, the categories, the short-name and device patterns, an ID's shape and the rejection reasons, because SQLite can't change a CHECK without rebuilding the table. No CHECK compares the times, since changes apply in the order the server receives them.

**Versioning.** Each push runs in one SQLite transaction that bumps a single counter row and stamps every changed row with the new version:

```sql
UPDATE sync_state SET version = version + 1 WHERE id = 1 RETURNING version;
```

SQLite allows one writer at a time, and better-sqlite3 runs each transaction synchronously, so versions are committed strictly in order and a client's cursor can never skip a row. The old PostgreSQL design needed a row lock to get this guarantee; SQLite gives it for free, as long as the bump and the writes share one transaction (SYNC-5). Every push takes a version, even one that changes nothing, so the counter can run ahead of the newest row, and a cursor is always a row's version.

### The staples catalog

catalog_items has a row for each name that we've bought, a staple: the spelling and the category it was last bought in, how often we've bought it and when last, and its placement, which is ranked, pinned or hidden. It's what the wall's quick-add grid offers, best first. Only the server counts, so every device has the same numbers (ADR-0013). The rules are in src/server/features/grocery/catalog.ts, and the push follows them for each item that a mutation changed:

- A check-off is a purchase of the item's name. The staple under that name, in any letter case, gains one, or a new staple starts at 1, ranked. Letter case means the letters A to Z, which are all that SQLite's NOCASE folds, so épinards and Épinards are two staples.
- One trip counts once. A purchase less than 12 hours from the staple's last one, before it or after, adds nothing, because two of us can each check off a carton, and a check-off can be taken back and made again. Counted or not, the staple takes the item's spelling and category, and keeps the later of the two times.
- A purchase's time is the item's purchasedAt, or the push's own time when that's earlier. A device's clock can run ahead, and a purchase in the future would rank its staple too high until its day came.
- A bought item that's renamed takes its purchase along. The old name's staple loses one, never below 0, and at 0 it has no time; the new name's gains one as a check-off would give it. A staple that keeps other purchases keeps its time too, because the table holds no purchase's time but the last.
- A bought item's new letter case respells its staple, and its new category moves the staple there. Neither counts.
- No other change to an item changes the catalog: not one that adds it, puts it back on the list, removes it, or gives it another quantity or other notes, and not a change to an item that isn't bought.

Only an intent for a staple sets its placement, and it counts nothing: PinStaple, HideStaple or RankStaple, from either of us, in its push's transaction and at its version, so every device pulls it. Nothing deletes a staple, so it has no deleted flag, and SYNC-6 holds.

rankStaples, in src/shared/grocery/staples.ts, puts the staples in the order to offer them: the pinned ones first, then the others, each by score with the highest first, and equal ones by ID. It leaves out the hidden ones, and one with a count of 0 unless it's pinned. A placement that only a newer server knows ranks by its score.

The score is the count, halved for every 60 days since the last purchase, so six purchases that ended 60 days ago count for as much as three that ended today. It's written as a logarithm, the count's plus the last purchase's time in units of 60 days, because in that form today's date would take the same from every score and can be left out. So the score reads no clock (TS-8), and the order changes only when something is bought, pinned or hidden: no tile moves by itself. In a simulated household with 90 staples, the first 20 by this score held 57% of the names bought on a trip that the catalog knew, against 52% by the count alone and 30% by the last purchase alone. Halving every 30 or 45 days did as well.

A device keeps the whole catalog, the hidden staples too, and counts nothing itself: a check-off made with no signal moves the ranking once it has synced. What it applies by itself is the pins, hidings and rankings that it hasn't sent. currentStaples, in src/web/data/replay.ts, puts them on top of the kept staples at each read (SYNC-8), and keeps the result nowhere, so a pin shows at once and nothing has to be rebuilt after a pull. The wall's open Groceries card is the one screen that shows the staples, and the one with buttons that pin one, hide it and show it again.

The migration that makes the table also fills it with what we'd bought by then, the removed items too, by the same 12 hours. SQLite makes no UUIDv7, so each of those staples has the ID of the item that was bought last. One ID can therefore name an item and a staple, and nothing may look for both in one place: which of the two an intent's itemId names, only the intent's kind says.

The pull has a second cursor, catalogSince, because an app from before the staples can't read one. With one cursor for both, such an app would move it past the staples, and nothing would ask for them again: every phone runs such an app until someone taps Reload, and every device does after a rollback. An older image counts nothing, so what we buy while one runs is counted only if the item is renamed later, and everything else goes on once the newer one is back.

### Shopping Mode

- A server-side lease in shopping_sessions (started by, store, started at, expires at, ended at), not tied to the phone's connection, which drops in the store.
- Starts when the shopper taps "Start shopping at [store]" while they still have signal, at home or in the parking lot. It can't be queued offline, because a late start would show a stale banner, so the button says so when the phone is offline.
- Ends when the shopper taps Done, when someone taps "We're home" on the wall banner, or 2 hours after the shopper's last sync.
- Every pull includes the current session, and starting or ending one sends a "pull now" event.
- Wall banner text: "Shopping at [store]. Call before adding urgent items."

## Photo pipeline and display

Photos go from a Lightroom download to the wall through one inbox folder and one processing path on the server.

1. My wife adds her photos to Lightroom on the web, in a browser on the desktop, straight from the Canon's memory card, because a photo that comes another way, such as through a phone or from someone else, can have lost its camera settings. To send one to HomeHub, she opens it there, selects Share, picks JPG (Full Size) under Download and saves it into the inbox. Original is the file as she added it, without her edits, and JPG (Small) has no date taken, so its photo would belong to no season: one photo, downloaded all three ways on Dec 23, 2026, kept its date taken in JPG (Full Size) and lost it in JPG (Small). Her plan, Lightroom Mobile, has no desktop Lightroom and so no export preset, and [Adobe's page on downloads](https://helpx.adobe.com/lightroom/web/share-your-work/review-and-download/download-photos.html) names no setting for size or metadata. So the server takes each file as it comes, with camera settings or without.
2. The inbox is a folder on the host, data\photos\inbox in the deploy folder, which compose.yaml mounts into the container: a local folder on the desktop now, and a Samba share on the NAS later, so her browser saves straight into it.
3. Every minute the server scans the inbox (ADR-0011), because file-change events are unreliable in a folder that Docker Desktop shares and on a network share. It takes a JPG, which it tells by the name, once its size and its time are what the scan before found, so it never grabs a half-written file, and a photo is added within about two minutes of the download. An upload (point 6) is taken by the first scan that finds it, so within about a minute, because it gets its name there only once it's whole. The oldest goes first, so that of two saves of one photo the later one stays. Any other file, and an empty JPG, may be a download that's still going on: a browser keeps one under another name, such as `IMG_0042.jpg.crdownload`, and Firefox holds the final name with an empty file meanwhile. So the server leaves it alone while it changes and for an hour after that, and then refuses it. It never touches a folder, a name that starts with a dot, desktop.ini or Thumbs.db. Each file that it takes is moved into the failed folder before anything reads it, and deleted from there once it's a photo, has put its photo back or is a duplicate. A file that brings the whole server down would otherwise do it again at every start, because it would still be in the inbox. A file that another program holds open can't be moved, so it stays in the inbox until a later scan can.
4. For each new file, the server first finds out whether it can use it. A file larger than 50 MB is refused before it's read, and then one whose first three bytes aren't a JPEG's, because sharp would read a PNG or an SVG under any name, and an SVG can name other files. Next comes the file's hash, because a file with the same bytes as an earlier photo's never makes a second photo. While that photo is in the rotation, the file is a duplicate and changes nothing. Once it's out, the file puts it back (point 5), because whoever saves a photo asks for it. So removing a photo for good means not saving its file again. For any other file, sharp makes two versions from a photo of at most 100 megapixels, as WebP at quality 85: upright, never cropped or enlarged, with their colors in sRGB and all metadata stripped. One fits 1920x1080 for the wall, and the other is a thumbnail that fits 400x400 for phones. A photo of more megapixels, or one that sharp can't read whole, is refused too. A refused file gets no row, and the server's answer says why. A file that passes gets an ID and is copied into originals under it, and ExifTool, through exiftool-vendored, reads what the file says of the shot from that copy, so it never gets a name from outside. The server asks for the tags it uses by name and for no others, so it never reads a location. The date taken, camera, lens, focal length, aperture, shutter speed and ISO each come from the camera's own EXIF first, and from the XMP that Lightroom writes when EXIF has none that can be right. The keywords come from IPTC and XMP together, each one once in any letter case. The date is the time on the camera's own clock, never moved by an offset from UTC, and never the date that the file was made or changed. What can't be right, such as Feb 30 or an aperture of 0, counts as missing and never stops a photo.
5. Then the two WebP files go into the web folder. The photo's row goes into SQLite last of all, so that no row ever names a file that isn't there, and with it the photo joins the rotation. Each file is on the disk before the row goes in, and not only in the system's cache, so that a power cut can't leave a row with empty files. When any of this fails, as on a full disk, the files written so far are deleted again. The original stays in originals, so that the web versions can be remade. A photo that's still shown gives up its place when the new one is another save of it, after another edit: both were taken at the same second, and their files have the same name in any letter case, without .jpg or .jpeg and without the number that a browser or Windows adds to a name that's taken, as in `IMG_0042 (1).jpg`. The older one is marked as removed in the transaction that adds the new one, and the new one is a favorite if the older one was. So the shots of a burst stay apart by their names, and two photos that the camera's counter gave one name stay apart by their times. A photo with no date takes nobody's place, and a removed photo that's saved again after another edit shows again, without its old heart. A photo that its own file puts back takes the place of its other saves in the same way, in one transaction, so an older edit that's saved again takes the newer one's place. It's a favorite if it was one when it left, or if one of those is, and nothing else of its row or its files changes. At the end of a scan that put photos into the rotation, new ones or some that were out, the server says so once on every open event stream, however many they were, because a device asks for the whole list each time. A file that can't be used, or that fails, stays in the failed folder with the reason in a file beside it, such as `IMG_0042.CR3 - why.txt`, and in the log, which starts empty at every deploy. The reason beside an upload starts with the photo's own name, as in "It was uploaded as IMG_0042.JPG.", because the file's name there, `upload-<id>.jpg`, says nothing to a person. The wall's status line counts those files until someone deletes them.
6. A device can send a photo too, with POST /api/photos/upload, which puts it into the same inbox, so there's only one processing path. The Photos view sends each JPG that someone picks with its Add photos button or drops on its page. The server writes the photo as `.upload-<id>.jpg`, with an ID of its own making, and renames it to `upload-<id>.jpg` once it's whole and on the disk, as a browser does with a download. The photo's own name can be any text, so no path ever holds it (SEC-5). It goes into a text file beside the photo, `.upload-<id>.jpg.txt`, for the scan to read, because another save of a photo is told by its name (point 5). Once the upload is a photo, has put its photo back or is a duplicate, the text file goes too. When it can't be used, the text file stays in the inbox, so that the photo has its own name again if someone moves it back there. When a write fails, as on a full disk, neither file stays. What a server that's killed halfway leaves in the inbox starts with a dot, so no scan touches it, and nothing cleans it up.

What the server sees at /data, the folder DATA_DIR names in the container. On the desktop, the database and its -wal and -shm files sit in the Docker volume (DATA-9), and the rest in the deploy folder's data folder: the backups and the photos.

```text
/data/
├── homehub.db            # plus homehub.db-wal and homehub.db-shm: the Docker volume
├── backups/              # pre-migration and nightly backups: the deploy folder's data\backups
└── photos/               # the deploy folder's data\photos; the server makes its four folders
    ├── inbox/            # photos saved from Lightroom land here, and uploads, as upload-<id>.jpg
    ├── originals/        # each photo's own file, <id>.jpg, kept so that web/ can be remade
    ├── failed/           # files that couldn't be used, each beside its reason, <name> - why.txt
    └── web/<id>/         # wall.webp and thumb.webp, served at /media/photos/<id>/
```

The photos table has a row for each photo that can be shown, its files already made, and none for a file that couldn't be used. A row holds the photo's id; sha256, the original file's, which is unique, so one file is one photo; file_name, the file's name in the inbox, or for an upload its name on the device that sent it; taken_local; width and height, of the photo as it's seen, upright; camera, lens, focal_length in millimeters, aperture as the f-number, shutter as text in seconds, such as `1/250` or `0.5`, and iso; keywords, a JSON list, empty when the file has none; the flags is_favorite and is_removed; and created_at. taken_local is the date and time by the camera's own clock, as text such as `2026-11-22T16:17:14`. It's kept as the camera wrote it and not as an instant, because it has no offset from UTC, and because that day is what gives a photo its season. Two files with the same taken_local, and with one file_name by point 5's rule, are one photo saved again, and the newer save takes the older one's place. The older one is then out of the rotation, like a photo that one of us removed, and its row and files stay. The database refuses only what can never be right, each with a named CHECK, so that SQLite's error names the rule a write broke (DATA-12): a width, a height or an ISO below 1, a focal length or an aperture of 0 or less, keywords that aren't JSON, and a favorite or removed flag other than 0 or 1. Every column is required but taken_local and the six from camera to iso, which are NULL when the file doesn't have them, and none has a default. A 0 in the file counts as missing, such as the aperture of a lens with no electronics. The shape of an ID, a hash, a date or a shutter speed, a text's length and the most keywords are left to the code that writes a row.

GET /api/photos answers any allowed user with the photos in the rotation, by ID, which is the order they were added in. Each has its id, its orientation (landscape or portrait), isFavorite, the keys of its themes, and the placard's fields: camera, focalLength, aperture, shutter and iso, null where the file doesn't have them, and keywords, a list that can be empty. The list says nothing else of a photo (SEC-6): not the lens, when it was taken, its size in pixels, its file's name or its hash, and never whose birthday it is. A page has at most 200 photos and a next, the ID to ask for the page after it with, as `?after=<id>`, or null on the last one. A device asks for the whole list each time, page after page. An event can tell it that photos have changed, but nothing tells it which, so a new photo, a newer save, a removed photo, a changed heart, a theme rule that a migration changed and a restored backup all reach it the same way. That costs little: a photo is about 240 bytes, a page that's still the one the browser kept comes back as a 304 with no body, by its ETag, and because the pages go by ID, a new photo changes only the last one. The images are at `/media/photos/<id>/wall.webp` and `thumb.webp`, for the people on ALLOWED_USERS alone, as the list is. A browser keeps one for a year without asking again, because another edit of a photo is a photo with an ID of its own. A removed photo's images are still served, because a device can have the list from before for a few minutes, and because the photo can come back.

PATCH /api/photos/:id gives a photo a heart or takes it away, and takes a photo out of the rotation or puts it back, for every device. Any allowed user may change any photo, as with the grocery list. The body is JSON with isFavorite, isRemoved or both, each true or false, and no other field, and a flag that it doesn't name stays as it is. A 200 answers with both flags as they are now, and with nothing more of the photo (SEC-6). An ID that no photo has, or that is no ID, gets a 404. Any other body gets a 400 that says what it has to be, in one fixed sentence, which JSON that doesn't parse gets without. A removed photo keeps its row, its files and its heart, so one that's put back is where it was in the list. The server says on every open event stream that photos have changed, once for each change, and the request's line in the log says how the photo stands now (OBS-7).

POST /api/photos/upload takes one photo from a device and puts it into the inbox. Any allowed user may send one. The body is a form with one file, called photo, of at most 50 MB and with a name of 1 to 255 characters, and nothing else. A device sends several photos one after the other, so one that fails costs only itself, and no request is larger than one photo. A 200 answers `{ "status": "received" }` once the photo is on the disk, and says nothing more: whether it's new, one that we have already or one that can't be read, the scan finds out within about a minute, and the log and the failed folder say so, as for any file. A file that isn't a JPEG by its first three bytes gets a 415, with the reason that the scan gives such a file. A body over 50 MB and 10 KiB, which leaves room for the form around the photo, gets a 413. Any other form or body gets a 400 that says what it has to be, in one fixed sentence, which a form that can't be read gets without. A photo that isn't all in after five minutes gets a 408 from Node itself, which isn't JSON. A page of another site could send a form too, unlike JSON, so one gets a 403 unless the browser says, in Sec-Fetch-Site, that our own page sent it (SEC-4). After any answer but the 200, nothing of the photo is in the inbox. The whole photo is in the server's memory while it comes in, as it is when the scan reads it. The request's line in the log has the photo's size, as bytes, and never its name (SEC-7, OBS-7).

Each device keeps the whole list in its own database, in meta's photos row, the newest photo last. It asks for the list as the app opens, each time the page becomes visible, as soon as it hears that photos have changed and 5 minutes after the last time, page after page and never while the page is hidden. It does so beside the sync and never inside it, as with the theme, so that a photo that fails holds up no grocery list. It hears of a change from the `photos-changed` event and from its own actions. One that it hears of while it's asking has it ask once more, as soon as that's over. The list that was on its way isn't kept then, because it can be from before the change, and would undo on the screen a heart or a removal that this device has written already, until the next list brought it back. So while changes come faster than a list does, the screen keeps the list from before them, with this device's own changes in it, until the changes pause. The 5 minutes are for what no event tells: a change while the stream was broken, or a theme rule that a migration changed. A phone that still runs an older version hears no such event, and asks every 5 minutes as before. The device reads the list loosely, as it reads the theme's answer: a photo needs its ID and a page its next, and every other field is kept as it came. A screen reads a stand-in for a field that's missing, or that a newer server sends in another shape, so that no photo is lost for it: portrait, not a favorite, no themes, no keywords, and null for the rest. A new list takes the old one's place once its last page is in, and only when the two differ, because every write of the list has the screens that read it draw it again. After a 5xx, or no answer within the sync requests' 15 s, the old list stays as it is and the device asks again in a minute, as it does after an error of its own, such as a full disk. After a 4xx, or a page that this version can't read, the old list stays too, and the device waits the 5 minutes.

A screen changes a photo through src/web/data/photo-actions.ts, whose setFavorite, remove and putBack each ask the server first, with the sync requests' 15 s, and answer whether the change went through. After a 200, the device writes how the photo stands into its own list, by what the server says and not by what it asked for, so a photo that someone else has removed by then leaves it. Then it asks for the whole list. After anything else nothing changes, and no outbox keeps the change for later: a Remove that waited for a signal could undo what someone has done since.

A screen adds photos through src/web/data/photo-uploads.ts, the page's one queue of uploads. It's in the page's memory and not in the device's database, because it's what this page is doing and no data of ours. So the uploads go on while someone looks at another view, and a reload ends them, with the photos still in Lightroom. The queue sends one file at a time, the oldest first by the time that it was last changed, whatever order they were picked in, because of two saves of one photo the later one stays. Before it sends a file, the device looks at its size and its first three bytes. One that's larger than 50 MB, no JPG or can't be read, as a folder can't, isn't sent, and the next one goes on. On Windows a folder gives a size of 0, and a part of it reads as empty, so the device reads a file of that size whole, which fails for a folder alone. An upload has five minutes, because Node's server gives a request no longer than that either. The first that doesn't go through, whatever the reason, stops them all, because the next would most likely fail too, and may take minutes to. It waits again, and nothing more is sent until someone taps Try again or adds more. A file is let go of once it has ended, so a page that's open for long holds no photos. An upload asks for no photo list, because the scan that makes a photo of it says so on every event stream.

The images are in the browser's Cache Storage, in one cache named photos, which the page and the service worker share. After every whole list, the page first deletes the images of the photos that aren't in it, so a removed photo's images leave a device at its next refresh. Then it downloads the thumbnails that are missing among the newest 200 photos, the newest first and one at a time: about 7 MB on a new device, and after that only what's new. Once it's asked for the list again it stops before the next one, and the rest come after the new list, so that on a new phone a change waits for one thumbnail and not for all of them. It passes over one that the server doesn't have, and any other that doesn't come within 15 s ends the downloads until the next refresh, a minute later. The page puts the thumbnails into the cache itself, because no worker controls a device's first page, and one visit has to be enough for airplane mode. From the app's next load on, the worker keeps each image that a screen shows: it answers from the cache, and asks the server only for an image that isn't there, which it then keeps (WEB-12). That's how the wall's versions get there. The wall loads the next slide's while one shows, and none further ahead, because each is roughly 250 kB, and a phone that opened /wall would otherwise pull some 50 MB over cellular. The worker keeps up to 700 images, room for 500 of the wall's versions, about 125 MB, beside the 200 thumbnails, and then drops the one that was shown longest ago. So the wall has the photos that it has shown, each many times a day, and a phone has the thumbnails and the few photos that someone opened there. Toward the 700 the worker counts what it has stored or answered with: a thumbnail of the first visit once a screen shows it, and a later one as the page downloads it, because by then the page's requests go through the worker.

Display rules:

- Landscape photos fill the tile. A portrait is shown beside a second portrait: the next in line that shares a season, a holiday or a keyword with it, or else the next one of any. The older of the two is on the left, and the only portrait there is stands alone, in the middle. A square photo counts as a portrait, because two of them side by side fill the wall better than one alone.
- No photo is cropped. One of another shape than the camera's 3 by 2, upright or not, is as large as the tile lets it be, with the theme's color around it, so a panorama is as wide as the tile. Two portraits side by side are 4 by 3, which leaves 111 px of the card's width free. They're shared out as three strips of the theme's color, before, between and after the two, like a mat around prints. On the open card, whose content is 1620 by 1080, the wall's version of a photo that is 3 by 2 shows pixel for pixel.
- The placard lies along the tile's lower edge on a semi-opaque gradient, never a CSS backdrop-filter blur, which stutters on mini PC graphics. That's the photo's own lower edge too, unless the slide is wider than 3 by 2, as a panorama is, or two squares side by side. Such a slide's photos end above the tile's edge, so the placard lies partly or wholly below them. That's on purpose: the words keep their place from one landscape to the next, and at the picture's own edge the placard would cover nearly half of a 3 by 1 panorama. The price is a gray band under such a photo in the light themes. The placard is white on black in every theme. Its words begin where the black is at 65%, which gives them 7 to 1 over a white photo, and a line that's too long for its photo ends in an ellipsis. It shows what the file has, so a photo with no camera settings has no camera line, and one that says nothing of itself has no placard.
- A photo is four times as likely to come up while a theme that it belongs to is active, and a favorite twice as likely, so a favorite of an active theme is eight times as likely. A theme is active while its dates hold today, so the season is too while a holiday's theme shows: on Dec 23, photos of christmas and photos of winter both count.
- No turn is drawn by lot, which would show one photo twice within minutes and leave another out for hours. Each photo has a wait instead, which runs down 1, 2, 4 or 8 times as fast, by the rule above. The photo whose wait is over first shows, and then gets a new wait, by chance between half and one and a half times the average. What it had left of the old one, as a portrait has that's taken along before its turn, or how late it was, counts toward the new one by at most one average wait. The waits aren't stored: when the wall starts, each photo starts somewhere in its wait, by chance.
- A photo that's new in the list comes next, after the slide that's loaded already, because whoever saved it is probably looking at the wall. None comes right after itself while another can be shown, except that a portrait stays for a second turn when it's the only one that shares something with the portrait whose turn has come.
- A photo belongs to the season and the holidays whose dates held the day it was taken, by the same rules that pick the theme, and to any theme whose key is one of the file's keywords, in any letter case. It belongs to every one that held the day, not only to the one that won: Nov 22, 2026 is fall and thanksgiving, and Oct 12, 2026 is columbusday, fall and halloween. One taken on a birthday in the family belongs to birthday. A rule that's off counts for nothing, not even through a keyword. The themes are worked out for each answer and never stored, so a new rule reaches the photos we already have.
- The phone's gallery, at /photos, has a thumbnail of every photo in the rotation, cut to a square, three to a row and the newest first. Each loads as it comes near the screen, and a favorite has a small heart in its corner. With no photo to show, the gallery says why in the words of the wall's card.
- A tap opens the photo at an address of its own, /photos/<id>, so that the phone's Back closes it. It covers the whole screen, over the grid, which stays where it was scrolled, and nothing but the photo is in reach meanwhile. The photo is never cut: its thumbnail is there at once, and the wall's version lies over it once that has come, which without a signal may be never. Under it, or beside it with the phone on its side, are the placard's lines and three buttons: Favorite, Remove and Close. A photo that leaves the rotation while it's open gives way to the grid, and so does an address that no photo has.
- A favorite has its heart on in the gallery, where any of us can give it or take it away at any time. No keyword or rating marks one. The heart and Remove are in the open photo alone, because in the grid a thumb would hit them by accident.
- Remove takes a photo out of the rotation on every device, and nothing in Lightroom changes. One that's on the wall goes in the middle of its turn, as soon as the next slide has loaded. It asks no question first. The photo closes, and a note at the end of the grid, which stays above the navigation however far the grid is scrolled, says "Photo removed." with a Put back button. It's there for the last photo that was removed, until that's back or the gallery is left. Put back brings the photo back to where it was, with its heart, and so does saving the very same file again. There's no list of the removed photos: later, a new download from Lightroom brings one back, as a photo of its own and without its heart, because every download carries its own time and so is another file.
- A heart, Remove and Put back go one at a time, need a connection, and reach every open screen within moments. One that doesn't go through says so, changes nothing and isn't sent later.
- Add photos, beside the gallery's title, opens the device's own chooser, for JPGs and for many at once. For as long as the Photos view is open, its whole page takes a drop too, over an open photo as well, because the browser opens a file that's dropped beside a smaller zone. A line under the title says so where there's a mouse. While files are over the page, a frame around all of it says "Drop the photos to add them." A text or a link that's dragged is left to the browser.
- Under the title, a line says how far the uploads are, such as "Uploading 2 of 5…", and in the end "3 photos uploaded. They show here within about a minute." The list below it has each file's name and how it stands: Waiting, Uploading…, Uploaded, Larger than 50 MB, Not a JPG, or that it can't be read. Uploaded means that HomeHub has the file. No screen tells the device whether it's one that we have already, or one that can't be used after all, but the wall's status line counts the second. Once the uploads have stopped, as with no signal, an alert says so in the line's place, with Try again. What has ended leaves the list as someone leaves the view.
- None of the gallery's own pictures can be dragged. A browser hands over a dragged picture as a file, so one that's dropped by accident would be on the list, as no JPG, because ours are WebP.
- Each slide has 30 s. The turns begin by the clock, on the minute and half-way through it, so the first slide after the wall starts has only what's left of one. A new slide fades in over 1.5 s, with opacity only, above the last one, which stays whole until it's covered: with both fading, the card would show through them half-way. The first slide of all is there at once, because nothing is under it. While the browser hides the wall, as with its display off, the turns go on but nothing fades. So a slide that isn't whole yet makes way for the next one, and the page never has more than two.
- The next slide is loaded as soon as the one before it shows, so a transition never waits on the network. A photo that isn't there and decoded within the sync requests' 15 s is passed over. Its wait runs down all the same, so it comes up soon after it can be shown, but it doesn't get back every turn that it missed: after a long outage, the photos that were missing would otherwise have the wall to themselves for hours.
- During an outage, the wall keeps cycling through the photos that it has shown before, because those are the ones whose wall version is on the device, and passes over the others until the server is back. It doesn't even ask for those, because with the host off each request would hang for its 15 s, and the wall would stand still.

## Holiday and seasonal theme engine

Themes are data, not code: each season and holiday is a row in theme_rules, seeded by a migration, so a new holiday touches the engine only when its day needs a new type of date.

Each rule has a key, a kind (season or holiday), a day that comes every year (a fixed date, the nth or the last of a weekday in its month, or a computed one), a priority, artwork and quotes. A season starts on its day and lasts until the next one starts. Only a holiday has lead and trail days, the days before and after its own on which it can show too.

One rule wins among the current season and the holidays that can show: the higher priority, then a holiday over a season, then the earlier day, so that a holiday keeps its trail days once the next one's lead days have begun, then the key. So a holiday below the season's priority is counted down to and never shows its theme. The web app applies the winner through CSS custom properties (design tokens).

| Theme | Rule | Window | Priority |
| --- | --- | --- | --- |
| Spring, Summer, Fall, Winter | Fixed start dates: Mar 20, Jun 21, Sep 22, Dec 21 | Until the next season starts | 10 |
| Halloween | Fixed: Oct 31 | 30 lead days (all of October) | 100 |
| Thanksgiving | Nth weekday: 4th Thursday of November | 6 lead days (Nov 20 to 26 in 2026) | 100 |
| Christmas | Fixed: Dec 25 | 24 lead days (Dec 1 to 25) | 100 |
| New Year's | Fixed: Jan 1 | 6 lead days (Dec 26 to Jan 1) | 100 |
| 4th of July | Fixed: Jul 4 | 5 lead days, 1 trail day (Jun 29 to Jul 5) | 100 |
| Easter | Computed | 6 lead days (Mar 22 to 28 in 2027) | 100 |
| Valentine's Day | Fixed: Feb 14 | 6 lead days (Feb 8 to 14) | 100 |
| Presidents' Day | Nth weekday: 3rd Monday of February | Its own day (Feb 15 in 2027) | 100 |
| St. Patrick's Day | Fixed: Mar 17 | 2 lead days (Mar 15 to 17) | 100 |
| Mother's Day | Nth weekday: 2nd Sunday of May | 2 lead days (May 7 to 9 in 2027) | 100 |
| Memorial Day | Last weekday: last Monday of May | 2 lead days (May 29 to 31 in 2027) | 100 |
| Father's Day | Nth weekday: 3rd Sunday of June | 2 lead days (Jun 18 to 20 in 2027) | 100 |
| Labor Day | Nth weekday: 1st Monday of September | 2 lead days (Sep 4 to 6 in 2027) | 100 |
| Columbus Day | Nth weekday: 2nd Monday of October | None: it's only counted down to (Oct 11 in 2027) | 0 |
| Veterans Day | Fixed: Nov 11 | Its own day | 100 |
| Each birthday in the family | Fixed, from the BIRTHDAYS setting | Its own day | 200 |

theme_rules has a row for each rule, with the columns key, name, kind, yearly_date, lead_days, trail_days, priority, enabled, artwork and quotes. yearly_date is the engine's YearlyDate as JSON, such as `{"type":"fixed","month":10,"day":31}`, artwork is a JSON object with a type, emoji for now, and quotes is a JSON list, each quote a text and its author. A rule that's off keeps its row and never reaches the engine: Easter was seeded off, and a later migration's UPDATE turned it on. A season's lead_days and trail_days are NULL, and a holiday always has both, if only 0.

The database refuses only what can never be right, each with a named CHECK, so that SQLite's error names the rule a write broke (DATA-12): a kind other than season or holiday, text that isn't JSON in yearly_date, artwork or quotes, lead or trail days below 0, either of them on a season or missing from a holiday, and an enabled flag other than 0 or 1. Every column is required but lead_days and trail_days, and none has a default. The JSON's shapes and whatever may grow are left to the schema that reads a row, in src/server/features/themes/rules.ts:

- key: 1 to 32 lowercase letters, digits and hyphens.
- name: 1 to 40 characters.
- yearly_date: `fixed`, with a month from 1 to 12 and a day that the month has, Feb 29 included; `nthWeekday`, with a month, a weekday from 1 for Monday to 7 for Sunday, and n from 1 to 4; `lastWeekday`, with a month and a weekday, for the last of that weekday in the month, its fourth or its fifth; or `easter`, with no numbers.
- A holiday's lead_days and trail_days: 0 to 365 each.
- artwork: the type `emoji`, with an emoji of 1 to 16 characters.
- quotes: at most 20, each with a text of 1 to 280 characters and an author of 1 to 80.

Every number is a whole number, never text. The priority may be any whole number, since it only orders the rules. The schema drops a field it doesn't know, in the row and in the JSON.

The family's birthdays are rules that aren't in the table. The repo is public, and a migration stays in it for good, so they're a setting, BIRTHDAYS, in the host's .env, which holds the logins already (GIT-7). It's comma-separated `Name=MM-DD` pairs, such as `Alex=05-14,Sam=11-30`, both made up, and there are none when it's not set or empty. A pair splits at its first "=", so a name can't hold one, and two pairs with anything but a comma between them are refused; both sides are trimmed. The name keeps its letter case and has 1 to 29 characters, so that "'s birthday" after it makes 40, a holiday's longest name. The date is two digits, a hyphen and two digits, for a day that its month has, Feb 29 included, which falls on Feb 28 in a year without one. The server reads the list once, as it starts, and the host's update task replaces the container when .env changes. An entry that the server can't read stops it (SRV-9), with a message that gives the entry's position and never its text (SEC-7).

createBirthdayRules, in src/server/features/themes/birthdays.ts, makes each one a holiday for the engine, beside the stored rules: named after its person, such as Alex's birthday, with no lead or trail days, and with an emoji and quotes that are the same for everyone. Its priority is 200, so it wins over every holiday, on its own day alone. Every birthday's theme has the same key, birthday, because one palette is enough and so that the log, which has the key of the theme that shows, never says whose day it is. So two upcoming birthdays share a key and can share a date, and only the name tells them apart, which the countdown expects: it knows a holiday by its date and its name. To the engine, whose rules may not share a key, they're birthday-1, birthday-2 and so on, by their place in the list.

How it runs:

- The engine, resolveTheme in src/server/features/themes/engine.ts, is a pure function of an instant, the rules and a time zone (ADR-0010). It turns the clock's instant into a local date in HOME_TZ (America/New_York) with Temporal, then finds each rule's day in last year, this year and next year, so windows that cross New Year's work.
- It answers the rule whose theme shows, the next three holidays with their dates, today's included, and nextChangeAt, the start of the next local day. A holiday is listed whether or not its theme shows. The engine also says which rules hold any day, whichever of them would win: listRulesOn answers that list, which resolveTheme picks its winner from and a photo gets its themes from.
- GET /api/themes/current answers any allowed user with four fields:
  - theme, the one that shows: its key, name, artwork (a type and an emoji) and quotes (each a text and an author), or null when no rule shows, which takes a table with no season on;
  - active, the keys of every theme whose dates hold today, each once and sorted, such as christmas and winter on Dec 23. They're the themes that a photo taken today belongs to, so the season's is there too while a holiday's theme shows. The photos' rotation reads it, and takes the theme that shows as the only active one when the answer has no such list, as an older server's hasn't after a rollback;
  - upcoming, the next three holidays, the soonest first, each with the same four fields and its date, such as `2026-12-25`;
  - nextChangeAt, when the answer can next change: the start of the next local day, as a UTC instant with exactly three fraction digits, such as `2026-12-24T05:00:00.000Z`.
- Each device keeps the server's last answer in its own database, in meta's themeAnswer row, and shows that answer's theme until it has a newer one. It checks only what it needs, a theme's key or no theme, a list of what's upcoming and a nextChangeAt that reads as a time, and keeps all of the answer, so an older version of the app loses nothing that a newer server sends. It asks again as the app opens, each time the page becomes visible, at nextChangeAt by the device's own clock and at least every hour: one request at a time, never while the page is hidden, and never sooner than a minute after an answer unless the page has just become visible, so a device whose clock runs ahead doesn't ask in a loop. What comes back decides the rest:
  - an answer that it can read replaces the one it kept;
  - after a 5xx, or no answer within the sync requests' 15 s, it keeps the last one and asks again in a minute, so a device that can't reach the server keeps its last theme, also past a midnight (ADR-0010);
  - after a 4xx, or an answer that this version can't read, it keeps the last one and waits the hour. No alert shows, because the sync already says why a login is refused.
- For every request, not once as it starts, the server reads the stored rules that are on and checks each one. A rule that the schema refuses makes this route alone answer 500, with the rule's key in the log and not in the answer: the grocery list keeps working, and devices keep their last theme. Refusing to start would take the list down for a theme, and skipping the rule would hide the mistake. A rule that's off is never read. After a rollback, the older image answers 500 here if it meets a newer migration's rule that it can't read, until the newer image is back.
- HOME_TZ names the home's time zone by region and place, such as America/Indiana/Indianapolis, and defaults to America/New_York. The server won't start with a name that Temporal doesn't know, one that isn't a region and a place, such as EST or -05:00, or one under Etc/, such as Etc/GMT+5 (SRV-9). Temporal would take those last three, as zones whose clocks never change.
- The web app applies a theme by setting data-theme on the html element, to the kept answer's key, or to default when no theme shows or nothing is kept yet; each theme is one block in src/web/styles/themes.css. The block has color-scheme, dark or light, which tells the browser how to draw its own parts, such as a scrollbar, and seven tokens, CSS custom properties written as #rrggbb: surface, surface-raised, text, text-muted, accent, border and banner, which step 4.4's Shopping Mode banner is drawn on, with its words in text. The placard's two, placard and placard-text, are outside the themes, in a rule of their own on html, because what a placard lies on is a photo and no theme. The default's tokens are on :root as well, so a theme without a palette, such as one whose rule a migration brings before the app has colors for it, shows the default's. That block comes first in the file, so every other palette wins over it. That file is the only one that names a color. index.css maps the tokens to Tailwind utilities and removes Tailwind's own palette, and a test fails on a color anywhere else in src/web or vite.config.ts, or on a text and background pair below WEB-6's contrast. Every theme that can show has a palette, and the birthdays share one, birthday. Columbus Day, which never shows its theme, has none. Eight themes are dark: the evening holidays, halloween, thanksgiving, christmas and newyear, and stpatricks, fathersday, laborday and veteransday. The seasons, which last for months, and all the others are light. The titles of the wall's cards are in the accent, and so is the Weather card's time. In development, `?theme=<key>` in the address, such as /wall?theme=halloween, shows that theme in place of the kept one for as long as the address names it, and a production build ignores it.
- The countdown, in src/web/features/themes, counts down to the upcoming holidays of the kept answer, so it goes on with no server. The days left run from the device's own date to the holiday's and change at the device's own midnight, without a new answer: Tomorrow becomes Today, and a past holiday leaves the list at the midnight after it. The theme follows HOME_TZ, which the web app doesn't know (ADR-0010), and at home the two dates are one. While no answer is kept, or once every holiday in it is past, the countdown says that the next holidays appear once the device reaches the server. It reads the answer as loosely as the device keeps it, because a newer server may send more than this version knows: an entry without a name, or without a date that exists, is left out while the others stay, and a holiday whose artwork isn't an emoji shows without one.
- The countdown's quotes are those of the theme that shows, then those of the next holiday, without any that lacks its text or its author. Each has a turn of 20 s, then fades out in 0.8 s, and only then does the next one fade in. The turn comes from the clock alone, in steps that count from the epoch, so the card, the open card and every phone show the same quote. While the theme is the next holiday's own, its quotes are in the list twice, which gives the same turns.
- Themes are never calculated in UTC. The container runs on UTC, and a UTC calculation would end Halloween at 8 PM on Halloween night. Node 26 ships full time zone data, so the slim image needs nothing extra.

Tests:

- Vitest with a fixed clock: 9 PM on Oct 31 is still Halloween, Nov 2 is Fall, Thanksgiving week is right for 2026 and 2027, the Dec 31 to Jan 1 crossing works, and the daylight-saving change days behave.
- Playwright opens /wall, / and /holidays in every theme that themes.css has, with the server's answer of Christmas Eve, 2026, and that theme in Christmas's place, so that two themes' pages differ in nothing but their colors, and on the wall with made-up weather for that day. It compares each page with a committed screenshot, and axe has to judge every text on it and find nothing wrong. In one dark theme it also checks what's in the accent on the wall, and in Christmas's the open Countdown card has a screenshot too. The wall runs in Chromium, and the phone as the Android one alone, as both our phones are.

## Weather

The server asks the National Weather Service for the forecast and the warnings at home, works out the day's light, and answers all of it at GET /api/weather (ADR-0012). With it goes the last hour of radar, NOAA's over a map of the USGS's, whose pictures the server fetches and serves too (ADR-0014), and the next hour, which it works out from them (ADR-0015). The wall alone shows it, on its Weather card (Wall display), and no phone asks for it.

Where home is, is a setting for the reason that the birthdays are: HOME_LOCATION, in the host's .env. It's the latitude and the longitude in decimal degrees, such as `38.89,-77.04`, which is the Washington Monument, with spaces allowed around either. The server rounds both to two decimals as it reads them, about half a mile. A value that isn't two plain decimal numbers, or that's past 90 or 180 degrees, stops the server (SRV-9), with a message that never repeats it (SEC-7). Without the setting there's no weather, and the server asks nobody.

How it runs:

- A job asks for the warnings as the server starts and again 2 minutes after each run has ended, and for the forecast once the last one is 30 minutes old. A request ends after 20 s, and at once when the server shuts down.
- A forecast takes three requests: one about the place, whose answer says where its forecasts are, then one for the hours and one for the week. The first is made each time, because the Weather Service says that its grids can change. The server follows only an address that starts with `https://api.weather.gov/gridpoints/`, and never a redirect (SEC-5).
- What fails leaves the last answer in place. The log gets a line when the warnings, the forecast or the radar start to fail and one when they work again, so a night without the internet is six lines. A line says what was asked and what came of it, such as "The alerts answered 503", and never the address, which says where home is (SEC-7). An alert that can't be read is logged the same way, once and with why.
- All of it is kept in memory, the radar's pictures too, so a server that has just started has no weather until its first answers are in, within seconds.
- The condition is read from the Weather Service's short words, such as Chance Light Snow. A text can name several, and the first of these counts: storm, ice, snow, rain, fog, partly-cloudy, cloudy, clear, wind. A text that names none is unknown.
- An hour that the Weather Service has no data on, so that its temperature or its words are null, is left out, and the others stay. When no hour is left, the forecast has failed.
- An alert counts as a warning when its severity is Extreme, Severe or Moderate and its name doesn't end in Statement. It's in force until its event ends, even when its message has expired: a long event outlives its messages, and by the Weather Service's directive ([NWSI 10-1703](https://www.weather.gov/media/directives/010_pdfs/pd01017003curr.pdf), section 1.7) it's still valid while its office is late with the next one. An alert without an end, such as a flood that lasts until further notice, is in force for as long as it's in the list.
- An alert whose VTEC code says UPG or CAN is left out, because its office has upgraded or cancelled it. It can stay in the list until its event would have ended, beside the one in its place. An alert without a code counts.
- An alert that can't be read is left out and doesn't hide the others. When none in the list can be read, the last warnings stay, because a new format at the Weather Service would otherwise read as no warnings.
- The light is worked out from [NOAA's equations](https://gml.noaa.gov/grad/solcalc/calcdetails.html), from the date and the place alone. The sun rises and sets at -0.833 degrees, where its upper edge touches the horizon, and its light is golden while it's below 6 degrees.

How the radar runs:

- A job of its own runs as the server starts and again 5 minutes after each run has ended, whether or not anyone looks, so that the loop is there at the tap. It asks the USGS for the map until it has it, then NOAA for the times that there's a picture of, and then for each picture that the loop lacks, one after another, the newest first. The first request that fails ends the run: what came before it stays, and the next run asks for the rest. Once all of them are in, the run makes the pictures of the next hour.
- Of the last hour, the loop has the picture nearest to each five minutes on the clock of the hour that ends at the newest time in NOAA's list, 13 in all, each with its own time. So the radar needs no clock. A picture that's two and a half minutes or more from its five minutes is left out, because it would be there twice, and a gap in the list is a gap in the loop. A picture that leaves the loop stays for one more run, because the wall's answer can be a minute old and still name it.
- Each picture that the wall gets is a square of 702 pixels, as wide as the radar's panel is inside its border, so that nothing is scaled, and shows 240 km of ground each way with home in the middle. NOAA is asked for 380 pixels more on every side, which makes 1462 by 1462 pixels and 500 km each way, because the rain of the next hour is still out there: 380 pixels are 130 km, as far as a storm of 130 km/h gets in an hour. The box that a request asks for is in Web Mercator, which stretches the ground, by 1.28 at the Washington Monument, so it grows with the latitude.
- Both services answer a request that they refuse with a 200 and a text. So an answer that doesn't start as a PNG does is a failure, and sharp never sees it: it would read an SVG, which can name other files. What the server keeps and serves is sharp's own copy, of the map whole and of a picture of the radar its middle, a lossless WebP without anything else that came with the picture. sharp reads no more than 702 by 702 pixels of the map and 1462 by 1462 of the radar, and a picture of the radar that's smaller has no room for its margins and is refused (SEC-5, SEC-6).

How the next hour is made:

- Each picture of the radar is shrunk once, as it comes, to 83 by 83 cells of about 6 km, with how strong the echo is in each. That's how far the color is from gray, because NOAA's go from grays over blues to greens, yellows and reds as the rain gets stronger.
- The server holds the newest against each picture from 7.5 to 32.5 minutes before it, which is about five, at every shift in whole cells that a storm of 130 km/h could have made. It takes the shift at which they're the most alike on average, by the cosine between them over the cells that both have. That's how the rain moves, all of it.
- The best shift counts from a likeness of 0.5 on. Below that, and without an older picture, nobody can say how the rain moves, and there's no next hour. That's no failure, so the log has no line for it. A sky without an echo stands still.
- The next hour is twelve pictures, one for each five minutes after the newest's own time. Each is cut out of the newest as NOAA sent it, moved against the rain by that picture's share of the hour, so a storm that no picture has shown yet comes in from the side.
- What NOAA sent of the newest stays in memory until the twelve are made of it, also when a run fails on its way. While the list has no newer picture, the twelve stay as they are. After that they stay for one more run, as a picture that leaves the loop does.

GET /api/weather answers any allowed user from memory, with five fields. Every time in it is a UTC instant with exactly three fraction digits (SRV-5):

- isSetUp is false without HOME_LOCATION. Then forecast, warnings and radar are null, and sun is empty.
- forecast is null until one has come. It has updatedAt, when it was asked for; hours, the first 36, without those that have no data; and periods, the week's first 14 days and nights. An hour has startsAt, temperature in whole degrees Fahrenheit, precipitationChance in percent, condition, text, the Weather Service's own words, and isDay. A period has the same, with its name, such as Tonight, and endsAt, and its temperature is the day's high or the night's low.
- warnings is null until they've been asked for. It has checkedAt, and active, the warnings that were in force then, the most severe first, and of two alike the one that ends first, with one without an end last. Each has its event, such as Winter Storm Warning; endsAt, which is null while no end is known; and instruction, what to do, which can be null too.
- radar is null until it has a picture. It has mapPath, the map's path; frames, the last hour's pictures, the oldest first; and ahead, the next hour's, the soonest first, with only those later than the last frame, and none while nobody can say how the rain moves. Each picture has at, the time that it shows, and path. A frame's is by its epoch milliseconds, such as /media/weather/radar-1798135788000.webp. One of the next hour has those of the frame that it's made of before its own, such as /media/weather/ahead-1798135788000-1798136088000.webp, because the browser keeps a picture for an hour, and each new frame makes another picture of the same time.
- sun has today's and tomorrow's light, by the date in HOME_TZ. Each has its date, sunrise, morningGoldEnds, eveningGoldStarts and sunset, with null for one that the day is without, as the far north has in summer.

The answer is as the last run left it, so a screen does the rest by its own clock: it passes over the hours that are gone and the warnings that have ended, takes the hour that goes on for now, and says how old the forecast is. The first hour can be gone as a forecast comes, because the Weather Service lets its answers be kept for an hour on their way.

GET /media/weather/:name answers the radar's pictures alone, by the names in that answer, to any allowed user, and lets the browser keep each for an hour. Any other name, and a picture that the server doesn't have, is the 404 problem.

The wall asks as its page opens and again a minute after each answer, and keeps the last answer in the device's database, whole, so its card goes on without the server and after a reload. A server that has just started has no forecast and no warnings yet, so the wall keeps the last ones in their place, with their own times, until the new ones come. Such a server has no radar yet either, and there the null stays, because the last one's pictures went with the server that had them. Beside a server without HOME_LOCATION it keeps nothing old. The service worker doesn't keep the radar's pictures: its cache is for our photos, and the radar's new pictures of every five minutes would push them out. So while the server can't be reached, the open card has the radar only for as long as the browser holds its pictures, and otherwise the days have the whole width. A picture that can't be loaded is left out of the loop. A server from before the radar looked ahead, as after a rollback, sends no ahead, and the loop is then the last hour alone. An answer that this version can't read changes nothing, and neither does no answer: the last one stays, and the card says how old it is.

## Wall kiosk setup

Until the mini PC arrives, the UPERFECT is a second screen on the desktop, showing /wall full screen in an Edge app window, as README.md's The wall, until Phase 6 sets up. After that, the mini PC under the display runs a browser in kiosk mode, locked down so a stray swipe or pinch can't break it. Chromium launch flags:

```text
--kiosk --noerrdialogs --disable-pinch --overscroll-history-navigation=0 --disable-features=TouchpadOverscrollHistoryNavigation
```

- Cabling: if the mini PC has USB-C with DisplayPort output, one cable carries picture and touch. Otherwise use HDMI plus a USB cable for touch.
- CSS: touch-action: manipulation and overscroll-behavior: none on the html element, to stop double-tap zoom, pull-to-refresh and bounce.
- Startup and recovery: sign in automatically, start the browser at boot, and relaunch it if it crashes.
- Maintenance: schedule OS updates inside the 12 AM to 6 AM sleep window, and reload the page nightly, a backstop for the app's own hourly check for new deploys.
- Night mode: the app shows a black screen at midnight that wakes on touch, and the OS turns the display off until 6 AM. The exact commands depend on the mini PC's OS.
- Access: the mini PC joins the tailnet signed in as me, with key expiry off, and I fix it remotely over Tailscale SSH on Linux or Remote Desktop on Windows Pro.

## Hosting, deployment and backups

HomeHub runs as one container on the desktop now and moves to the NAS later, with the same image and the same compose.yaml.

**Now: the desktop.** Docker Desktop (WSL 2 backend, free for personal use) starts at sign-in, and Tailscale for Windows runs Serve. A deploy folder such as C:\HomeHub, on a local disk and never in OneDrive, holds compose.yaml, update.ps1, .env, update.log, data\backups and data\photos. compose.yaml and update.ps1 are copies that reach it only by hand, so what the container may touch on the desktop never changes with a merge. The live database isn't there: it sits in a Docker volume, on the disk of Docker Desktop's Linux VM (DATA-9). Docker Desktop shares a Windows folder into that VM over a file-sharing layer; Docker's guidance is to keep bind-mounted data off it, and SQLite users report corrupted WAL databases on it. A finished backup is an ordinary file, and so is a photo, so both can sit in the Windows folder. Resetting Docker Desktop deletes the volume, so data\backups and data\photos are what survives. The desktop must not sleep, and after a Windows Update restart HomeHub comes back once someone signs in.

**Later: the NAS.** Ubuntu Server 26.04 LTS with Docker Engine and the Compose plugin, Tailscale, a Samba share for the photo inbox, mirrored data drives and a systemd timer in place of the Windows scheduled task.

Deploying:

1. A pull request merges to main.
2. GitHub Actions builds the image and starts it through compose.yaml as the host runs it: first with a backups folder it can't write to, which the server must refuse, then with a writable one, whose answers it checks and which has to take two photos that the image itself made, each with a date, a camera and a keyword: one from its inbox and one that's sent to it. Last it stops the server while it holds an event stream and a photo is still coming in over a slow line, and the server must end cleanly all the same. Only then does it push ghcr.io/<you>/homehub, with two tags: sha- and the commit's first 7 characters, and main, unless main has already moved on to a newer commit. The package is public, so the host pulls without credentials.
3. Every 5 minutes, a scheduled task runs update.ps1 in the deploy folder: `docker compose pull`, then `docker compose up --detach --wait`, then `docker image prune --force`. Compose replaces the container only when the image or .env changed. The script stops at the first command that fails, and writes a line to update.log only for a new container, with its version, or for a failure. deploy/README.md sets it up.
4. On start, the server applies any pending migrations, backing up the database first, and reports the new commit at /api/health.
5. Open pages pick up the new build. Each asks for a new service worker every hour and whenever it becomes visible. The wall reloads into it at once, unless someone has typed there in the last minute: a reload would lose a half-typed item, so it waits until a minute after the last keystroke, or the last check-off or category pick, which fire the same input event. A phone shows a "new version" prompt and keeps the old version running until Reload is tapped. A page whose layout crashed reloads at once too, since it has nothing to keep.

To roll back, set HOMEHUB_TAG to an older sha- tag in .env, and the task's next run starts that image. Migrations only add tables and columns (DATA-11), so the previous image still runs: it finds a schema newer than its own migrations, logs a warning and starts without migrating. There's no self-hosted CI runner: the repo is public, and a fork's pull request could run code on it.

Backups:

- Before every migration, automatically, as `backups/pre-migration-v<N>-<UTC time>.db`, where N is the schema version it saves (DATA-4). A new database has nothing to save, so it isn't backed up.
- Nightly at 3 AM, an online backup into data/backups, keeping 14 daily and 8 weekly copies.
- Off-site from Phase 7: a weekly copy encrypted with rclone crypt to a free cloud drive. Until then, copy the backups to a second local drive. Photo originals also live in Lightroom, and the web versions can be regenerated.
- Test a restore after any change to the backup code, and every few months anyway.

Monitoring: /api/health and the wall's status line show the version, the database's status, when the server last checked for photos and how many files wait in the failed folder, and, once there's a nightly backup, the last one. A photo that fails never makes the server unhealthy. Docker restarts the container if it crashes and marks it unhealthy if the health check fails. In Phase 7, an optional free Healthchecks.io check emails me if the NAS stops reporting in.

## Repository layout

One repository and one npm package; Node runs the server's TypeScript directly, and Vite builds the web app.

```text
homehub/
├── CLAUDE.md                  # Claude Code's instructions; imports docs/coding-standards.md
├── .claude/
│   ├── settings.json          # permissions (AI-7)
│   ├── rules/sync.md          # loaded when Claude touches sync files
│   └── skills/standards-review/SKILL.md
├── .github/                   # CI workflow, Dependabot, PR template
├── docs/
│   ├── project-overview.md
│   ├── coding-standards.md
│   ├── build-plan.md
│   └── adr/                   # Architecture Decision Records
├── src/
│   ├── shared/                # Zod schemas, intents, intent reducer (pure TypeScript)
│   ├── server/
│   │   ├── main.ts            # composition root: config, database, app, jobs, shutdown
│   │   ├── app.ts             # the Hono app; exports AppType
│   │   ├── config.ts
│   │   ├── jobs.ts            # runs the background jobs, each again its interval after a run
│   │   ├── wire-instant.ts    # an instant as every answer writes it (SRV-5)
│   │   ├── db/                # connection, migrator, migrations/*.sql, backups
│   │   ├── middleware/        # Host check, identity, errors, request IDs, logging, web files
│   │   └── features/          # grocery, events, shopping, photos, themes, weather, status
│   └── web/                   # React PWA (Vite root, its own tsconfig.json)
│       ├── app/               # router, wall and phone layouts, error boundaries, app updates
│       ├── data/              # Dexie database, the actions, the outbox's replay, the sync with its requests, manager and event stream, startAppData, which starts them with the app, the theme's reader and refresher, the photo list's, the photos' actions, uploads, thumbnails and image cache, the loader of the wall's photos, the weather's reader and refresh, the tests' stand-in server and data layer, API client, the screens' hooks, now()
│       ├── features/          # grocery, photos (the wall's card, and the phone's gallery with what adds photos), themes, weather, shopping, status
│       ├── components/
│       ├── public/            # icon.svg and the PWA icons that npm run icons makes from it
│       └── styles/            # index.css (Tailwind) and themes.css, the only file that names a color
├── tests/e2e/                 # Playwright; screenshots/ holds the themes' pages, the wall's photos and its open Weather card as CI drew them
├── deploy/                    # Windows update script; NAS systemd units
├── Dockerfile
├── compose.yaml
└── package.json
```

## Testing strategy

Tests target the riskiest parts first: sync correctness, time logic and the offline flow. All of them run in GitHub Actions on every pull request and every push to main.

| Level | Tools | Key cases |
| --- | --- | --- |
| Shared | Vitest | Each intent's normal case and edge cases; the reducer gives the same answer on client and server; which staples are offered, and in what order |
| Server | Vitest, real SQLite in memory, `app.request()` | Replayed mutations apply once; every changed row gets the new version; pulls return tombstones; a check-off counts in its push's transaction, and once for a trip; the Host check, identity and same-origin rules; no photo and no image without an allowed login; theme dates in America/New_York; how the rain moves, on made-up skies; the weather's words, warnings and light; which pictures the radar's loop has, what it asks for, what a failure leaves and where a storm is on each picture of the next hour; both with a stand-in for the services outside, which no test asks |
| Client | Vitest, fake-indexeddb, Testing Library, a stand-in for the server's sync | A change and its outbox entry save together; rebase after a pull; rejected mutations leave the outbox; loading, empty, offline and error states; which staples the wall's grid and its rows show, in what order and for what's typed; what a tap on one comes to, two at once too, what it says and for how long, and where it leaves the form and the focus; how often each photo's turn comes, which portraits go together, how a slide fades in over the last one, and what the wall shows when a photo doesn't load or leaves the list; in the phone's gallery, what a tap, Back, a heart, a Remove and a Put back do, where each leaves the focus and the way back, and what one that doesn't go through says; which files Add photos and a drop take, in what order they're sent, how each stands, and what stops them; every line of the Weather card, by the time, the forecast's age and the warnings' ends, and on the open card each hour, each day with its own night's low, each warning with what to do about it, how old the weather is, and which picture of the radar shows when, through the last hour and the next, how faint and with which words, and what's left without one |
| End to end | Playwright (wall in Chromium, iPhone in WebKit, Android in Chromium), axe | With a phone and the wall on one server: two items that the phone checks off offline show checked on the wall within 5 s of the phone coming back, which only the browser's online event can do that soon; two that the wall adds while it can't reach the server show on the phone once the wall has tried again by itself; and an item that the phone checks off offline, once the wall has removed it, shows on the phone as a change that didn't go through, with why and a 48 px Dismiss; each theme looks as its committed screenshots do, on the wall and on the Android phone, with every text on them judged by axe, the list's checkboxes light in the dark themes too, and the wall's titles, the Weather card's time and the first holiday's days in the accent; the app installs and loads offline; after one visit, a page that a phone opens in airplane mode has the whole photo list and draws every thumbnail; a photo that another device removes leaves an open page's list within 5 s; in the phone's gallery, a heart shows in the server's list, a Remove takes the photo off a wall beside the phone in the middle of its turn and Put back brings it back, Back and Put back leave the grid where it was, the note of a removed photo ends above the navigation on a grid longer than the screen, with the network cut a heart and a Remove say that nothing has changed, and at 360 by 640 and at 640 by 360 an open photo is whole and at least 360 px high, with 48 px targets, no sideways scroll and no axe violation, in the grid too; the server takes the JPGs that someone picks with Add photos, drops on the navigation or drops on an open photo, with a frame over all of it until then, a PNG among them says that it's no JPG, with the network cut the uploads stop, and stay stopped over a look at another view, until Try again, and at 360 by 640 long names and a stop fit, with 48 px targets, no sideways scroll and no axe violation; the wall keeps the photos of its slide and of the next one, asks the server once for each, and in airplane mode takes turns with them alone; a landscape fills the wall's Photos card from edge to edge, two portraits are as high as the card, and as the open one, with even strips around them, a panorama is whole, with its placard along the card's lower edge, the next slide lies over the last one while it fades in, the longest placard is cut to its photo and has 4.5 to 1 or more over a white one, and the card and the open card look as their committed screenshots do; a change pushed by another device shows on an open page within seconds; an item added from a phone's sheet lists under its category and moves under Bought once checked off, and a click on Add in every task for a second adds it once; an item made 2 with the notes "Sliced" from its edit sheet shows both on its row, and Remove from the list takes it off; an item renamed and moved under Bakery from its edit sheet shows there under its new name, with its Edit focused; a login the server refuses stops the sync, which says why with the request's ID, until Try again syncs once the login is allowed; on the wall, an item added from the open card lists under its category and on the card once the card is closed, the open card never scrolls or spills at 1920 by 1080, on its list or an edit sheet, with the add form's controls on one line and 64 px targets, and a long list scrolls in one column inside it, beside the staples and under the add form; there too, five staples are added with one tap each and show on the list, and on the card once it's closed, thirty of all twelve categories fit with no scroll and no heading parted from its first staple, the 31st is found by a part of its name, an add from the form moves none of them, the rows of 31 scroll while the page doesn't, with 64 px targets and no axe violation on the grid or the rows, and a pin and a hiding move no other row and are still there after a reload; the countdown lists the holidays that the server answers, on the wall's card, on the open card and in the phone's Holidays view, keeps the longest names and quote that the server allows inside their boxes, with no sideways scroll on a page 360 px wide and no axe violation, and on the wall moves no holiday when a longer quote takes its turn; the wall's Weather card keeps all of its lines, each at its longest, whole and inside its padding, and the status line stays at the bottom of a window that's too low for them; a tap opens that card on two warnings, 24 hours, 7 days and two hours of radar, each text at its longest, with nothing that scrolls or runs over, and in a quiet week the days and the radar end where the open card does, which looks as its committed screenshots do on a light theme and on a dark one |

The end-to-end tests run against the production build. Each test gets a server of its own, the real one in production mode, with a new data folder, so it starts with a database that no other test can change (TEST-8), empty but for the photos that the test asks for: made-up pictures, which the server's own code adds before the server starts. Playwright sends the Tailscale-User-Login header itself, so the real identity check runs. A test can open a second device beside its own page, as the offline scenarios open the wall beside a phone, in a browser context of its own on the same server. A test fails when its server ends by itself, and when a page on either device logs an error, throws one or breaks the Content Security Policy, unless it causes that problem on purpose.

The screenshots, of the themes, of the wall's photos and of its open Weather card, in tests/e2e/screenshots, are drawn and compared in CI alone, because every system's fonts draw another picture. One that changed fails the e2e job, which hands out the new ones, and a new one is committed only once it's been looked at, with the reason in the pull request (README.md, Screenshots).

## Working with Claude Code

Claude Code writes the code, tests and config, and takes each change from branch to merge. I decide the design, and the HomeHub claude.ai project reviews every pull request.

- **Editor:** VS Code with the Claude Code extension. There's no official Claude Code extension for Visual Studio; there, you'd run the CLI in its terminal and lose the inline diffs and plan review.
- **Context:** CLAUDE.md imports the coding standards; docs/ holds this overview, the build plan and the ADRs; .claude/rules/sync.md adds the sync rules whenever Claude works on sync files; .claude/settings.json holds the permissions.
- **The loop for each build-plan step:** start a fresh session and paste the step's prompt. Claude implements test-first, runs `npm run check`, opens a pull request (risky steps start its description with a short plan) and says it's ready. I ask the HomeHub claude.ai project to review the pull request by its number, then paste the review back with an instruction to merge. Claude fixes the Blockers and, once CI passes, squash-merges; the merge deploys itself, and I check it on a phone or the wall.
- **Not delegated:** design decisions (ADRs), secrets, the Tailscale admin console, and the host's power and Docker settings.
- **An AI-security lab on the side:** HomeHub is a safe place to practice least-privilege permissions for an agent and to notice prompt-injection surfaces, such as web pages, issue text, package READMEs and EXIF strings.

## Decision records

ADR-0001 to ADR-0015 are written, in docs/adr. Each one records the alternatives considered:

1. ADR-0001: Record architecture decisions.
2. ADR-0002: One TypeScript stack on Node 26, replacing .NET, Aspire, PostgreSQL and Azure.
3. ADR-0003: SQLite through better-sqlite3, over PostgreSQL and node:sqlite.
4. ADR-0004: Tailscale-only access with identity headers, over public hosting and OIDC sign-in.
5. ADR-0005: Intent outbox sync with a counter version.
6. ADR-0006: Pull-based deployment from GHCR, with no self-hosted runner.
7. ADR-0007: How a device keeps and syncs the list: the server's rows apart from the screens', settled with a finished pull.
8. ADR-0008: The event stream follows the sync: the app, not the browser, opens a device's stream again.
9. ADR-0009: An item's name and category change by their own intents, RenameItem and SetCategory, never by one that carries the row.
10. ADR-0010: Server-side theme engine with Temporal in HOME_TZ.
11. ADR-0011: A polled photo inbox, over file-system watchers.
12. ADR-0012: The weather comes from public services, through the server.
13. ADR-0013: The staples catalog is counted on the server and has a cursor of its own.
14. ADR-0014: The radar is NOAA's, over the USGS's map.
15. ADR-0015: The radar looks an hour ahead, by how the rain has moved, over a forecast of someone else's.

## Roadmap

The first goal is a walking skeleton on both phones and the wall by the end of Thanksgiving weekend; everything else layers on after.

### Phase 0: Accounts, tools and Claude Code (this week)

- [x] GitHub and Tailscale accounts, desktop tools, Claude Code in VS Code
- [x] Tailscale on the desktop and both phones, with the desktop named homehub

### Phase 1: Walking skeleton (Thanksgiving weekend)

- [x] Repo, scaffold, database and migrations, identity and security middleware
- [x] App shell and PWA, test harnesses, CI
- [x] Docker image, pull-based deploy on the desktop, Tailscale Serve
- [x] Installed on both phones and the UPERFECT

### Phase 2: Grocery list with offline sync (in daily use by mid-December)

- [x] Shared intents and reducer, push and pull endpoints, Dexie outbox, rebase, SSE nudge
- [x] Phone and wall grocery screens
- [x] Proof: a real shopping trip with no signal syncs afterwards

### Phase 3: Holiday countdown and themes (Christmas theme live before Christmas)

- [x] Rules engine with time zone handling and tests
- [x] Palettes, countdown card, theme tests

### Phase 4: Grocery features

- [x] Catalog and quick-add staples grid
- [ ] Store and aisle grouping for shopping trips
- [ ] Shopping Mode lease and wall banner

### Phase 5: Photos

- [x] Inbox scanner, metadata and WebP versions
- [x] Photo list and offline images on every device
- [x] Hero and diptych layout with placards, and the phone's gallery
- [x] Drag-and-drop upload

### Phase 6: Wall hardware (whenever the mini PC is ready)

- [ ] Mini PC kiosk, night mode, a week unattended

### Phase 7: Move to the NAS (when it's built)

- [ ] NAS host, data moved, the homehub name moved, off-site backups

### Phase 8: Weather (any time after steps 3.5 and 5.2)

- [x] The forecast, the warnings and the day's light, from the server
- [x] Weather card on the wall, with the server's status as a thin line
- [x] The open card, with the hours and the week
- [x] The radar, in the open card
- [x] The radar's next hour, worked out from the last one

Later: chores and security camera tiles.

## Open decisions

Two of these eight choices are still open; each one changes how part of the build is done.

- [ ] Mini PC model and OS: decides the kiosk setup and how the display turns off at night.
- [x] iPhone or Android for each of us: Android for both, so Tailscale stays connected through Android's always-on VPN, and the android Playwright project matters most.
- [x] Lightroom Classic or Lightroom (cloud): neither. My wife's plan, Lightroom Mobile, has Lightroom on a phone and on the web and no desktop Lightroom, so there's no export preset. In its place, she saves each photo from Lightroom on the web as JPG (Full Size), into the inbox (step 5.1).
- [x] Season start dates: astronomical-style, on the same days every year, so spring starts on Mar 20, summer on Jun 21, fall on Sep 22 and winter on Dec 21.
- [x] Christmas window: two themes, Christmas from Dec 1 to 25 and New Year's from Dec 26 to Jan 1.
- [x] Processed originals: kept, so that the web versions can be remade without saving each photo from Lightroom again.
- [ ] NAS drives and mirroring, and the off-site backup target: a free cloud drive through rclone crypt, or a USB drive kept elsewhere.
- [x] Tailnet access rules: keep the default policy, which lets every device reach every other, since the tailnet holds only our own devices (SEC-11). Revisit it in Phase 7, when the NAS can carry a tag that a rule names (ADR-0004).

## Cost watch-list

Everything HomeHub needs is free; the only paid tool is the Claude plan I already have.

| Item | Cost | Watch |
| --- | --- | --- |
| Tailscale Personal | Free for up to 6 users | Stay within the free plan's limits |
| GitHub (Actions, Container Registry, CodeQL, Dependabot, secret scanning) | Free for a public repo | Keep the repo and the image package public |
| National Weather Service | Free, with no account | Its page says that an API key will replace the User-Agent one day (ADR-0012) |
| NOAA's radar and the USGS's map | Free, with no account | If NOAA's stops, the Iowa Environmental Mesonet has pictures of the same radars (ADR-0014) |
| Docker Desktop | Free for personal use | Docker Engine on the NAS is free and open source |
| Off-site backup (Phase 7) | A cloud drive's free tier | Database backups are small; photo originals stay in Lightroom |
| Electricity | The desktop stays on until the NAS takes over | One more reason to finish the NAS |
| Claude Code | Uses my existing Claude plan | Not a HomeHub running cost |

Every dependency that ships in the image uses MIT, Apache-2.0 or a similarly permissive license (GEN-9); keep it that way. Some build- and test-time tools that never ship use weak copyleft licenses: lightningcss (through Tailwind and Vite), @axe-core/playwright, axe-core (through it and eslint-plugin-jsx-a11y) and ico-endec (through @vite-pwa/assets-generator) use MPL-2.0. Two things ship in the image under GEN-9's exception, unchanged and beside our code. One is libvips with the libraries built into it, which sharp loads: its package says LGPL-3.0-or-later, and the package's README lists each library with its own terms. The other is ExifTool, which the image's Perl runs, under Perl's terms (the Artistic License or the GPL), as the LICENSE and bin/README of exiftool-vendored.pl say. It runs as that package ships it, which includes a small patch of the package's own.

## Sources

The version, platform and pricing facts above come from these pages, checked on November 23, 2026.

- [Evolving the Node.js release schedule](https://nodejs.org/en/blog/announcements/evolving-the-nodejs-release-schedule) (Node 26 and 27 support dates)
- [Node.js: running TypeScript natively](https://nodejs.org/api/typescript.html)
- [Announcing TypeScript 6.0](https://devblogs.microsoft.com/typescript/announcing-typescript-6-0/)
- [Announcing TypeScript 7.0](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/)
- [typescript-eslint and TypeScript 7 (issue #12518)](https://github.com/typescript-eslint/typescript-eslint/issues/12518)
- [better-sqlite3 releases](https://github.com/WiseLibs/better-sqlite3/releases)
- [Hono RPC](https://hono.dev/docs/guides/rpc), [validation](https://hono.dev/docs/guides/validation), [streaming helpers](https://hono.dev/docs/helpers/streaming) and [CSRF middleware](https://hono.dev/docs/middleware/builtin/csrf)
- [Announcing Vite 8](https://vite.dev/blog/announcing-vite8) and [vite-plugin-pwa 1.3.0 (Vite 8 support)](https://newreleases.io/project/npm/vite-plugin-pwa/release/1.3.0)
- [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve) and the [serve command](https://tailscale.com/docs/reference/tailscale-cli/serve)
- [Tailscale: enabling HTTPS](https://tailscale.com/kb/1153/enabling-https) (certificates and Certificate Transparency logs)
- [Tailscale key expiry](https://tailscale.com/docs/features/access-control/key-expiry)
- [Tailscale VPN On Demand for iOS](https://tailscale.com/docs/features/client/ios-vpn-on-demand)
- [Tailscale pricing](https://tailscale.com/pricing)
- [Configuring a package's access control and visibility (GHCR)](https://docs.github.com/en/packages/learn-github-packages/configuring-a-packages-access-control-and-visibility)
- [Watchtower reaches end of maintenance](https://linuxiac.com/docker-update-tool-watchtower-reaches-end-of-maintenance/)
- [Canonical releases Ubuntu 26.04 LTS](https://canonical.com/blog/canonical-releases-ubuntu-26-04-lts-resolute-raccoon)
- [Claude Code: skills](https://code.claude.com/docs/en/skills), [permissions](https://code.claude.com/docs/en/permissions) and [the .claude directory](https://code.claude.com/docs/en/claude-directory)
