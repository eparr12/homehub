# HomeHub — Build Plan

Nov 23, 2026 · Ethan

## How to use this plan

Work through the phases in order: Phases 0 to 2 make HomeHub usable, and each later phase adds one feature area. Claude Code writes the code and merges it after review; each step says what to ask for and what to check before it merges.

Every step has the same parts:

- **What:** the outcome of the step.
- **Why:** the reason for doing it this way.
- **You:** the parts only you can do, such as accounts, settings and hardware. Not every step has them.
- **Prompt:** what to paste into a fresh Claude Code session. The (plan mode) marker is optional: it flags a risky step, whose pull request starts with a short plan (AI-2). Start that step in plan mode only if you want to approve the plan before Claude edits.
- **Check:** what to look for in the pull request, its review and the running app before you paste the review back for Claude to merge.
- **Done when:** the check that ends the step.
- **Learn:** where to study the ideas, so you can review what Claude writes.

Assumptions:

- Your desktop runs Windows 11 and hosts HomeHub until the NAS is ready (Phase 7). The UPERFECT plugs into the desktop as a second screen until the mini PC is ready (Phase 6).
- The design lives in docs/project-overview.md and the rules in docs/coding-standards.md; rule IDs such as SYNC-5 refer to the standards. CLAUDE.md loads the standards into every session and already tells Claude to branch, run the checks, commit, open a pull request and merge it after review, so the prompts don't repeat that.
- Each prompt is written for a new session in the repo folder (AI-3). Edit a prompt freely; the rule IDs and doc sections it names matter more than its wording.

## At a glance

Ten phases take HomeHub from installed tools to running on the NAS, with the weather on the wall and your recipes on the phones, and each one ends at a gate you can check.

| Phase | Gate | Target |
| --- | --- | --- |
| 0. Accounts, tools and Claude Code | Tools installed; Tailscale on the desktop and both phones | This week |
| 1. Walking skeleton | HomeHub on both phones and the UPERFECT, and every merge deploys itself | Thanksgiving weekend |
| 2. Grocery list with offline sync | A real shopping trip with no signal syncs afterwards | Mid-December |
| 3. Holiday countdown and themes | The Christmas theme is live on the wall | Before Christmas |
| 4. Grocery features | The wall is your main way to add items, and Shopping Mode works on real trips | January |
| 5. Photos | Photos saved from Lightroom appear on the wall by themselves | This winter |
| 6. Wall hardware | The mini PC runs the wall unattended for a week | When the mini PC is ready |
| 7. Move to the NAS | HomeHub runs on the NAS at the same address | When the NAS is built |
| 8. Weather | The wall shows tonight's weather, and the radar moves | Any time after step 5.2 |
| 9. Recipes | One of your own handwritten cards is in the Recipes of both phones, and its ingredients, doubled, are on the grocery list | Any time after step 4.2 |

After Phase 1, the feature phases don't depend on each other. If Phase 2 runs long, do Phase 3 first, so the Christmas theme doesn't wait a year. Phase 8 needs steps 3.5 and 5.2 and nothing after them, so it needn't wait for Phases 6 and 7. Phase 9 needs step 4.2 and nothing after it.

## Phase 0: Accounts, tools and Claude Code

Phase 0 gets every account and tool ready on the desktop, so Phase 1 is pure building.

### 0.1 Create the accounts

**What:** a GitHub account with two-factor authentication, a Tailscale account, and a Claude plan that includes Claude Code.

**Why:** GitHub hosts the code, CI/CD, the container image and security scanning, all free for a public repo. Tailscale is how every device reaches HomeHub. Azure, Cloudflare and a sign-in provider are no longer needed.

**You:**

- Sign in to GitHub (or create an account) and turn on two-factor authentication.
- Create a Tailscale account by signing in with an identity you'll keep for years, such as your Google, Microsoft, Apple or GitHub account. It owns the tailnet.
- Confirm your Claude plan: Claude Code needs a Pro, Max, Team or Enterprise plan, or a Console account; the free plan doesn't include it.

**Done when:** you can sign in to GitHub and the Tailscale admin console.

**Learn:**

- [GitHub: configure two-factor authentication](https://docs.github.com/en/authentication/securing-your-account-with-two-factor-authentication-2fa/configuring-two-factor-authentication)
- [Tailscale quickstart](https://tailscale.com/kb/1017/install)
- [Tailscale pricing](https://tailscale.com/pricing)

### 0.2 Install the development tools

**What:** everything needed to build, run and test HomeHub on the desktop.

**Why:** Claude Code runs commands on your machine, so Git, Node, Docker and the GitHub CLI must work before it can use them.

**You:** install these in order, each from its official installer:

- Git for Windows, then set your name and email. Use your GitHub noreply address as the email, because every commit in the public repo shows it. Git for Windows also provides Git Bash, which Claude Code uses for shell commands.
- Node.js 26, the LTS release since October 28, 2026; npm comes with it. CI uses the same version.
- PowerShell 7, set as the default profile in Terminal and VS Code. The older Windows PowerShell blocks scripts by default, which breaks npm.
- VS Code, then the Claude Code extension from Anthropic, plus the ESLint, Prettier, Tailwind CSS IntelliSense, Playwright Test and Docker extensions.
- The GitHub CLI, then run `gh auth login`. Claude Code uses it to open pull requests.
- WSL 2, then Docker Desktop on the WSL 2 backend. In its settings, turn on starting Docker Desktop when you sign in. It's free for personal use.
- Tailscale for Windows (step 0.4 sets it up).
- Optional: DB Browser for SQLite, for looking inside the database.

There's no official Claude Code extension for Visual Studio. You could run the `claude` command in Visual Studio's terminal, but you'd lose the inline diffs and plan review, so use VS Code for HomeHub.

**Done when:** `git --version`, `node --version` (v26), `gh auth status` and `docker version` all work in a terminal, and the Claude Code panel opens in VS Code.

**Learn:**

- [Claude Code: advanced setup (Windows notes)](https://code.claude.com/docs/en/setup)
- [Claude Code in VS Code](https://code.claude.com/docs/en/vs-code)
- [Node.js downloads](https://nodejs.org/en/download)
- [Install PowerShell on Windows](https://learn.microsoft.com/en-us/powershell/scripting/install/installing-powershell-on-windows)
- [GitHub CLI](https://cli.github.com/)
- [Install WSL](https://learn.microsoft.com/en-us/windows/wsl/install)
- [Docker Desktop docs](https://docs.docker.com/desktop/)
- [Pro Git book](https://git-scm.com/book/en/v2)

### 0.3 Learn Claude Code's basics

**What:** a hands-on hour with Claude Code in a throwaway folder.

**Why:** you'll direct Claude Code for the whole project, so learn its modes, memory and undo before it touches HomeHub.

**You:**

- Open an empty folder in VS Code, open Claude Code, and ask it to build a tiny Hono "hello" server in TypeScript that Node 26 runs directly.
- Try the permission modes in the extension's mode picker: Manual asks before each action, Accept edits applies file edits without asking, and Plan reads and proposes but changes nothing.
- Run /init to see the CLAUDE.md it drafts. Then try /memory, /clear for a fresh context, /compact, and /rewind to restore a checkpoint and undo a change.
- Ask it to explain a file it wrote, line by line. You'll do this often.
- Delete the folder when you're done.

**Done when:** you can explain plan mode, what CLAUDE.md is for, and how to undo a change.

**Learn:**

- [Claude Code best practices](https://code.claude.com/docs/en/best-practices)
- [Permission modes](https://code.claude.com/docs/en/permission-modes)
- [Memory and CLAUDE.md](https://code.claude.com/docs/en/memory)
- [Skills](https://code.claude.com/docs/en/skills)

### 0.4 Set up Tailscale on the desktop and both phones

**What:** a tailnet with the desktop named homehub, HTTPS certificates turned on, and both phones always connected.

**Why:** Tailscale is HomeHub's only way in (Overview: Access). Setting it up first means you can test from a phone on cellular from day one.

**You:**

- Install Tailscale on the desktop and sign in. In the admin console's DNS page, check that MagicDNS is on and turn on HTTPS Certificates.
- On the Machines page, open the desktop's menu, choose Edit machine name, turn off the auto-generated name and enter homehub. From the same menu, choose Disable key expiry.
- Note your tailnet's DNS name; HomeHub's address will be https://homehub.your-tailnet.ts.net.
- Install Tailscale on your phone and sign in. Invite your wife from the admin console's Users page, and have her sign in on her phone with her own account.
- Android: in the system VPN settings, open Tailscale's settings and turn on Always-on VPN, leaving "Block connections without VPN" off. iPhone: in the Tailscale app, tap your profile picture, then VPN On Demand, and set it to Always for both Wi-Fi and cellular.
- Turn off Wi-Fi on each phone and check that the Tailscale app shows homehub as connected.

**Done when:** both phones, on cellular, show homehub online in the Tailscale app.

**Learn:**

- [MagicDNS](https://tailscale.com/kb/1081/magicdns)
- [Enabling HTTPS](https://tailscale.com/kb/1153/enabling-https)
- [Machine names](https://tailscale.com/kb/1098/machine-names)
- [Key expiry](https://tailscale.com/docs/features/access-control/key-expiry)
- [VPN On Demand for iOS](https://tailscale.com/docs/features/client/ios-vpn-on-demand)

## Phase 1: Walking skeleton

Phase 1 puts a thin but real HomeHub on your phones and the UPERFECT, with tests and CI/CD from the first commit. Target: Thanksgiving weekend.

### 1.1 Create the repository

**What:** a public GitHub repo with the docs, CLAUDE.md, Claude Code's settings and a protected main branch.

**Why:** GIT-1 and SEC-1 start here, and Claude Code's guardrails (AI-1, AI-7) must exist before it writes any code. Rulesets, Actions and security scanning are free on public repos.

**You:**

- Create a public repository named homehub with an MIT license and a README, and clone it in VS Code.
- Add docs/project-overview.md, docs/coding-standards.md and docs/build-plan.md (this plan), plus CLAUDE.md at the root; these come from this update. Commit and push them to main, the last direct push it will get.
- Add a ruleset for main: require a pull request with zero required approvals (GitHub won't let you approve your own), require status checks, and block force pushes and deletions. You'll pick the checks in step 1.7.
- In Settings, Code security, turn on Dependabot alerts and secret scanning with push protection.
- In Settings, Actions, General, set the default workflow permissions to read-only; the image job asks for more itself.

**Prompt (plan mode):**

```text
Read CLAUDE.md and everything in docs/. Set up the repo's housekeeping:
- .gitignore (node_modules, dist, data, .env*, coverage, playwright-report,
  test-results, .claude/settings.local.json) and .gitattributes (LF endings)
- .claude/settings.json per AI-7
- .claude/skills/standards-review/SKILL.md: a skill I invoke manually that
  reviews `git diff main...HEAD` (or the paths I pass) against
  docs/coding-standards.md and reports findings grouped by severity
  (Blocker, Should fix, Nit, Praise), each citing a rule ID, file and line
- .github/pull_request_template.md from the Code reviews section
- docs/adr/0001-record-architecture-decisions.md in Michael Nygard's format
```

**Check:** the deny rules match AI-7 (ask Claude to read a .env file and watch it refuse), and the skill can't run unless you call it.

**Done when:** a direct push to main is rejected, and this setup has merged through a pull request.

**Learn:**

- [GitHub flow](https://docs.github.com/en/get-started/using-github/github-flow)
- [Available rules for rulesets](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets)
- [Claude Code permissions](https://code.claude.com/docs/en/permissions)
- [Architecture Decision Records](https://adr.github.io/)
- [Documenting Architecture Decisions (Nygard)](https://cognitect.com/blog/2011/11/15/documenting-architecture-decisions)

### 1.2 Scaffold the app

**What:** one npm package with the server, web and shared folders, strict TypeScript, linting, formatting, and a first test in each Vitest project.

**Why:** the tooling enforces most of the standards automatically, so every later step starts on rails.

**You:** after this step merges, turn on CodeQL default setup in Settings, Code security, now that there's code to scan.

**Prompt (plan mode):**

```text
Scaffold HomeHub per docs/project-overview.md (Technology stack, Repository
layout) and the Tooling section of docs/coding-standards.md:
- package.json (type module, engines node 26, the scripts in the Tooling
  table) and .nvmrc
- tsconfig.base.json, root tsconfig.json and src/web/tsconfig.json as the
  standards describe; TypeScript stays on 6.x
- ESLint flat config (typescript-eslint strict and stylistic type-checked,
  react-hooks, jsx-a11y, ARCH boundary rules with allowTypeImports for
  AppType) and Prettier
- src/server: main.ts (composition root), config.ts (Zod-parsed env),
  app.ts exporting AppType with GET /api/health
- src/web: Vite 8, React 19 and Tailwind v4, with routes / (phone) and
  /wall, and a Vite proxy for /api to the server
- src/shared: the Zod schema for the health response
- Vitest projects (node and web) with one real test each
Use current stable versions, and check each library's docs or installed
types before using its API (AI-10).
```

**Check:** `npm run dev` serves the phone page and /wall; there are no enums or namespaces; relative imports end in .ts; and you can say why each dependency in package.json is there (ask about any you don't recognize).

**Done when:** `npm run check` passes and /wall shows a placeholder that reads /api/health.

**Learn:**

- [Node.js: running TypeScript natively](https://nodejs.org/api/typescript.html)
- [TypeScript handbook](https://www.typescriptlang.org/docs/handbook/intro.html)
- [Hono on Node.js](https://hono.dev/docs/getting-started/nodejs)
- [Vite guide](https://vite.dev/guide/)
- [Tailwind CSS with Vite](https://tailwindcss.com/docs/installation/using-vite)
- [typescript-eslint: getting started](https://typescript-eslint.io/getting-started/)
- [Vitest projects](https://vitest.dev/guide/projects)

### 1.3 Add the database

**What:** SQLite with the standard settings, a migrator, an automatic backup before migrating, and a first migration.

**Why:** proving the data path now lets Phase 2 focus on sync logic, and migration discipline (DATA-4) is hard to add later.

**Prompt (plan mode):**

```text
Add the database layer per DATA-1 to DATA-11:
- src/server/db: open better-sqlite3 at DATA_DIR/homehub.db with the DATA-5
  pragmas
- a migrator that runs the numbered .sql files in src/server/db/migrations
  in order, each in a transaction, tracked by PRAGMA user_version; when any
  are pending, it first backs up the database with db.backup() into
  DATA_DIR/backups
- 0001_init.sql: the sync_state table (STRICT, one row, id 1, version 0)
- /api/health reports the database status
- tests: migrations apply to an in-memory database, re-running is a no-op,
  and a pending migration triggers a backup
```

**Check:** the table is STRICT; no async function is passed to db.transaction (DATA-7); the backup runs before migrating; and DATA_DIR comes from config.ts, not from process.env elsewhere (ARCH-6).

**Done when:** starting the server creates data/homehub.db, the health endpoint shows the database is OK, and the tests pass.

**Learn:**

- [SQLite STRICT tables](https://sqlite.org/stricttables.html)
- [SQLite write-ahead logging](https://sqlite.org/wal.html)
- [SQLite PRAGMA statements](https://sqlite.org/pragma.html)
- [better-sqlite3 API](https://github.com/WiseLibs/better-sqlite3/blob/master/docs/api.md)
- [SQLite online backup](https://sqlite.org/backup.html)

### 1.4 Add identity and the security middleware

**What:** every /api request is tied to an allowed Tailscale user, and the server has request IDs, logging, error handling and security headers.

**Why:** this replaces the old OIDC sign-in and wall pairing, because Tailscale already knows who's calling (SEC-2, SEC-3). Doing it before real data arrives means nothing is ever unprotected.

**Prompt (plan mode):**

```text
Add the server middleware per SEC-2 to SEC-8, SRV-4, SRV-6 and OBS-1 to
OBS-5, and the Access section of docs/project-overview.md:
- identity: read Tailscale-User-Login and Tailscale-User-Name, map the login
  to a short name through ALLOWED_USERS ("login=shortname" pairs, comma-
  separated), 401 otherwise; GET /api/health stays open; DEV_USER works only
  when NODE_ENV=development, and config validation rejects it otherwise
- Hono's csrf, secureHeaders (CSP: self only), bodyLimit and request ID
  middleware; pino request logs with short names, never emails;
  app.onError returning Problem Details
- GET /api/me returning the short name and display name
- route tests with app.request(): missing header 401, unknown login 401,
  allowed login 200, cross-origin form POST 403, and DEV_USER refused in a
  production config
```

**Check:** no route skips identity except health; logs show short names, not emails (SEC-7); and the error handler never returns stack traces.

**Done when:** the tests pass, and /api/me on the dev server returns your DEV_USER.

**Learn:**

- [Tailscale Serve (identity headers)](https://tailscale.com/docs/features/tailscale-serve)
- [Tailscale identity](https://tailscale.com/docs/concepts/tailscale-identity)
- [Hono middleware](https://hono.dev/docs/guides/middleware) and [CSRF protection](https://hono.dev/docs/middleware/builtin/csrf)
- [RFC 9457: Problem Details for HTTP APIs](https://www.rfc-editor.org/rfc/rfc9457)
- [OWASP CSRF prevention cheat sheet](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html)

### 1.5 Build the app shell and make it a PWA

**What:** the wall layout and the phone layout on theme tokens, installable as a PWA that loads offline.

**Why:** one codebase serves both screens (WEB-3), tokens from day one mean themes won't force a refactor, and installing is what puts HomeHub on your home screens.

**Prompt (plan mode):**

```text
Build the web shell per WEB-1 to WEB-12 and the Wall display requirements
in docs/project-overview.md:
- /wall: a 1920x1080 bento grid with placeholder cards for groceries,
  photos and the countdown, plus a status tile showing /api/health
- /: the phone layout with bottom navigation for Groceries, Photos and
  Holidays
- theme tokens as CSS custom properties under [data-theme], with one
  default theme for now and no hard-coded colors
- vite-plugin-pwa: manifest (name, short name, standalone, theme color, a
  full icon set including the Apple touch icon), app-shell precache, a
  navigation fallback that excludes /api and /media, and no caching of
  /api; the wall updates silently, and phones show a "new version" prompt
- touch-action: manipulation everywhere, and Motion for card transitions
  (transform and opacity only)
- an offline badge driven by navigator.onLine and failed requests
```

**Check:** DevTools, Application shows a valid manifest and an active service worker; the wall fills 1920x1080 with no scrolling (WEB-10); and no color values appear outside the token file.

**Done when:** DevTools reports the app as installable, and the shell loads in airplane mode after one online visit.

**Learn:**

- [React: Learn](https://react.dev/learn), [Thinking in React](https://react.dev/learn/thinking-in-react) and [You Might Not Need an Effect](https://react.dev/learn/you-might-not-need-an-effect)
- [Learn PWA (web.dev)](https://web.dev/learn/pwa/)
- [vite-plugin-pwa guide](https://vite-pwa-org.netlify.app/guide/)
- [Tailwind CSS theme variables](https://tailwindcss.com/docs/theme)
- [Motion for React](https://motion.dev/docs/react)
- [CSS grid layout (MDN)](https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_grid_layout)

### 1.6 Set up end-to-end tests

**What:** Playwright with wall, iPhone and Android projects, running against a production build, with a first test and an accessibility scan.

**Why:** every later feature arrives with real-browser tests (SYNC-11), and the first test proves the production build actually runs.

**Prompt:**

```text
Add Playwright per the Tooling section of docs/coding-standards.md:
- projects: wall (Chromium, 1920x1080), iphone (WebKit, an iPhone device
  profile) and android (Chromium, a Pixel profile)
- the server serves dist/web, with long caching for hashed assets and no
  caching for index.html and the service worker
- webServer: build the app, then start the server in production mode with
  a temporary DATA_DIR and ALLOWED_USERS set to a test login; tests send
  the Tailscale-User-Login header through extraHTTPHeaders, so the real
  identity middleware runs
- tests: /wall shows the status tile with the database OK, / renders the
  phone navigation, and axe finds no violations on either
- npm run e2e runs everything and writes the report to playwright-report/
```

**Check:** tests find elements by role and label, not CSS selectors, and each run starts from a fresh data folder (TEST-8).

**Done when:** `npm run e2e` passes locally in all three projects.

**Learn:**

- [Playwright: getting started](https://playwright.dev/docs/intro)
- [Playwright: emulation](https://playwright.dev/docs/emulation)
- [Playwright: web server](https://playwright.dev/docs/test-webserver)
- [Playwright: accessibility testing](https://playwright.dev/docs/accessibility-testing)

### 1.7 Build the CI pipeline

**What:** a GitHub Actions workflow that checks every pull request and every push to main, plus Dependabot.

**Why:** main stays deployable (GIT-1), and every change Claude writes is proven before it merges.

**Prompt (plan mode):**

```text
Create .github/workflows/ci.yml per the CI gates in
docs/coding-standards.md:
- runs on pull requests and pushes to main, with permissions contents: read
- job check: setup-node from .nvmrc with the npm cache, npm ci, npm run
  check with coverage, npm audit --audit-level=high
- job e2e: install Playwright browsers with their dependencies, npm run
  e2e, and upload the report when it fails
- .github/dependabot.yml: weekly updates for npm and github-actions, minor
  and patch updates grouped, and typescript major 7 ignored
```

**You:** in the main ruleset, add the check and e2e jobs as required status checks.

**Check:** actions are pinned to major versions, or to commit SHAs for third-party actions; the workflow uses no secrets; and permissions are read-only.

**Done when:** a pull request shows green checks, and a deliberately failing test blocks the merge.

**Learn:**

- [GitHub Actions docs](https://docs.github.com/en/actions)
- [GitHub Actions billing (free for public repos)](https://docs.github.com/en/billing/concepts/product-billing/github-actions)
- [Dependabot docs](https://docs.github.com/en/code-security/dependabot)
- [Playwright on CI](https://playwright.dev/docs/ci)

### 1.8 Ship a container that deploys itself

**What:** a Docker image that CI builds and pushes to GitHub Container Registry on every merge, and a desktop that pulls and restarts it every 5 minutes.

**Why:** this is continuous deployment without exposing the desktop: the host only pulls (Overview: Hosting, deployment and backups). There's no self-hosted runner, and no Watchtower, which is archived.

**Prompt (plan mode):**

```text
Add the container build and pull-based deploy per docs/project-overview.md
(Hosting, deployment and backups), SEC-2 and SEC-9:
- Dockerfile: multi-stage; the build stage runs npm ci and npm run build;
  the runtime stage is node:26-slim with perl installed (exiftool-vendored
  needs it in Phase 5), production dependencies only (npm ci --omit=dev),
  src/server, src/shared and dist/web; runs as the node user; CMD node
  src/server/main.ts; HEALTHCHECK using node's fetch against /api/health;
  a GIT_SHA build argument reported as the version
- .dockerignore that keeps .env, data and node_modules out of the image
- compose.yaml: image ghcr.io/<owner>/homehub:${HOMEHUB_TAG:-main}, ports
  127.0.0.1:8080:8080, ./data:/data, env_file .env, restart unless-stopped,
  cap_drop ALL, no-new-privileges, stop_grace_period 10s
- CI job image: builds on pull requests; on pushes to main, also pushes to
  GHCR with the tags main and sha-<short sha>, using GITHUB_TOKEN with
  packages: write
- deploy/update.ps1: in its own folder, docker compose pull, docker compose
  up -d, prune dangling images, and append the result to update.log
- deploy/README.md: setting up C:\HomeHub, the .env keys, and the Task
  Scheduler task
```

**You:**

- After the first push to main, open the package on GitHub (your profile, Packages, homehub, Package settings) and change its visibility to Public, so the desktop can pull it without credentials.
- Create C:\HomeHub on a local disk, not in OneDrive. Copy compose.yaml and update.ps1 into it, and create .env with NODE_ENV=production, HOME_TZ=America/New_York and ALLOWED_USERS.
- In Task Scheduler, create a task that runs update.ps1 with PowerShell 7 every 5 minutes, only while you're signed in, because Docker Desktop runs in your session.
- In Windows power settings, set the desktop to never sleep when plugged in.

**Check:** the container runs as node, not root; the port is bound to 127.0.0.1 only (SEC-2); and nothing in the update script can touch the data folder.

**Done when:** merging a small change shows the new commit at http://127.0.0.1:8080/api/health within 10 minutes, with no manual steps.

**Learn:**

- [Docker build best practices](https://docs.docker.com/build/building/best-practices/)
- [Multi-stage builds](https://docs.docker.com/build/building/multi-stage/)
- [Compose file reference](https://docs.docker.com/reference/compose-file/)
- [Working with the Container registry](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry)
- [Configuring a package's visibility](https://docs.github.com/en/packages/learn-github-packages/configuring-a-packages-access-control-and-visibility)
- [docker/build-push-action](https://github.com/docker/build-push-action)

### 1.9 Put HomeHub on the tailnet, your phones and the UPERFECT

**What:** HomeHub at https://homehub.your-tailnet.ts.net, installed on both phones and running full screen on the UPERFECT.

**Why:** you start living with the app now, before the mini PC and the NAS exist.

**You:**

- In a terminal on the desktop, run `tailscale serve --bg --https=443 http://127.0.0.1:8080`, then `tailscale serve status`. Open the address on the desktop; the first visit can take a few seconds while the certificate is issued.
- Add both of your Tailscale logins to ALLOWED_USERS in C:\HomeHub\.env, then run `docker compose up -d` there.
- On each phone, on cellular, open the address. On an iPhone, use Safari, Share, then Add to Home Screen. On Android, use Chrome's menu, then Install app.
- Connect the UPERFECT to the desktop: one USB-C cable if the desktop has USB-C with DisplayPort output, otherwise HDMI plus a USB cable for touch. Power it with its own adapter.
- In Windows display settings, extend the desktop onto the UPERFECT in landscape at 1920x1080 and its highest refresh rate. Map touch to it in Control Panel, Tablet PC Settings, Setup.
- Install HomeHub as an app in Chrome or Edge on the desktop, open /wall, drag it onto the UPERFECT and switch it to full screen.

**Done when:** both phones open HomeHub from the home screen over cellular, /api/me shows the right name on each, and taps on the UPERFECT land on the wall layout.

**Learn:**

- [The tailscale serve command](https://tailscale.com/docs/reference/tailscale-cli/serve)
- [Making PWAs installable (MDN)](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable)
- [Dell: fixing touch input with multiple displays (Tablet PC Settings)](https://dell.com/support/kbdoc/nl-be/000132341/windows-8-und-10-touchscreen-funktionsprobleme-mit-mehrfach-touch-displays?lang=en)

### 1.10 Close out Phase 1

**What:** review, document and tag the skeleton.

**Why:** a clean, reviewed baseline makes every later phase easier to review.

**Prompt:** in a fresh session, run the review first:

```text
/standards-review src tests .github Dockerfile compose.yaml deploy
```

Then, in another fresh session, after the Blockers are fixed:

```text
Write ADR-0002 to ADR-0006 from the Decision records list in
docs/project-overview.md, each with context, decision, alternatives and
consequences. Update the README: what HomeHub is, and how to run, test and
deploy it (DOC-4).
```

**You:** have Claude fix every Blocker from the review, then tag release v0.1.0 on GitHub with release notes generated from the merged pull requests.

**Done when:** the Phase 1 gate holds: HomeHub is on both phones and the UPERFECT, every merge deploys itself, and a request without an allowed Tailscale identity gets a 401.

**Learn:**

- [Semantic Versioning](https://semver.org/)
- [GitHub: automatically generated release notes](https://docs.github.com/en/repositories/releasing-projects-on-github/automatically-generated-release-notes)

## Phase 2: Grocery list with offline sync

Phase 2 makes HomeHub useful: a grocery list that works in a store with no signal, built test-first around the sync design. Target: in daily use by mid-December.

### 2.1 Model the grocery intents

**What:** the grocery schemas, the six intents and the shared reducer, with every rule tested.

**Why:** the client and the server both apply intents through this one function (SYNC-3), so its rules must be exact before any endpoint exists.

**Prompt (plan mode):**

```text
Read the Grocery sync design in docs/project-overview.md and the SYNC rules.
In src/shared/grocery:
- Zod schemas for a grocery item (id, name, category, quantity, notes,
  status needed or purchased, addedBy, device, timestamps, isDeleted)
  and for each intent: AddItem, MarkPurchased, NeedAgain,
  SetQuantity, EditNotes and DeleteItem, each with mutationId, itemId,
  occurredAt and device
- applyIntent(item or undefined, intent, actor), returning
  { ok: true, item } or { ok: false, reason }: pure and deterministic
- decide and test the edge cases: an intent on a deleted or unknown item,
  AddItem for an id that exists, MarkPurchased twice, NeedAgain on a needed
  item, a quantity below 1
- write the tests first
Also create .claude/rules/sync.md, scoped with paths to
src/shared/grocery/**, src/server/features/grocery/** and src/web/data/**,
summarizing SYNC-1 to SYNC-11 and pointing to the overview's sync section.
```

**Check:** the reducer does no I/O and reads no clock (the intent carries occurredAt), and each edge-case decision matches what you'd want to happen in the store.

**Done when:** a test describes every intent's normal case and its edge cases.

**Learn:**

- [TypeScript: narrowing and discriminated unions](https://www.typescriptlang.org/docs/handbook/2/narrowing.html)
- [Zod docs](https://zod.dev/)
- [How Replicache works: push, pull and poke](https://doc.replicache.dev/concepts/how-it-works)

### 2.2 Design the schema

**What:** the grocery tables, the processed-mutations log and their indexes, in a new migration.

**Why:** the schema is what makes idempotency, ordered versions and tombstones possible (SYNC-4 to SYNC-6).

**Prompt:**

```text
Add the next migration, for groceries, per DATA-1 to DATA-3 and SYNC-4 to
SYNC-6:
grocery_items (with sync_version and is_deleted) and
processed_mutations (mutation_id primary key, status, reason,
processed_at). Index sync_version. Add a repo with prepared statements to
get and upsert an item, list rows changed since a version, and look up or
record a mutation. Tests run against the real migrations.
```

**Check:** every table is STRICT, booleans and statuses have CHECK constraints, and timestamps are integer milliseconds (DATA-3). Ask Claude to show EXPLAIN QUERY PLAN for the pull query; it should use the sync_version index.

**Done when:** the migration applies cleanly on your machine and in the tests.

**Learn:**

- [SQLite datatypes](https://sqlite.org/datatype3.html)
- [The SQLite query planner](https://sqlite.org/queryplanner.html)
- [EXPLAIN QUERY PLAN](https://sqlite.org/eqp.html)
- [SQLite UPSERT](https://sqlite.org/lang_upsert.html)

### 2.3 Build the push and pull endpoints

**What:** POST /api/grocery/sync/push and GET /api/grocery/sync/pull, as the Overview's sync design describes.

**Why:** this is the server half of offline sync, where correctness matters most.

**Prompt (plan mode):**

```text
Implement the grocery sync service and routes per the Server and
Versioning parts of docs/project-overview.md and SYNC-3 to SYNC-6:
- push: validate a batch of 1 to 25 mutations with the shared schemas; an
  entry the intent schema can't read is rejected as invalid-mutation in
  its place, never recorded, and the rest still apply. In one synchronous
  db.transaction, bump sync_state with UPDATE ... RETURNING, then for each
  mutation in order: a known mutationId returns its recorded result
  (applied becomes duplicate); otherwise run applyIntent on the current
  row; on ok, upsert the row stamped with the new version and record
  applied; on error, record rejected with the reason. Answer syncVersion
  and the result for each mutation, in the batch's order.
- pull: rows with sync_version above `since`, ordered by sync_version,
  tombstones included, in the repo's page: at least 500 rows when that
  many are waiting, and always whole versions; the cursor is the page's
  last version (or `since`), and hasMore says whether more are waiting
- tests: a replayed batch applies once, every changed row carries the new
  version, a delete comes back as a tombstone, a rejected mutation doesn't
  block the ones after it, and paging never skips a version
```

**Check:** nothing is awaited inside the transaction (DATA-7), the routes stay thin (ARCH-5), and outcomes are returned, not thrown (TS-7).

**Done when:** all the tests pass in CI.

**Learn:**

- [SQLite transactions](https://sqlite.org/lang_transaction.html)
- [Designing robust APIs with idempotency (Stripe)](https://stripe.com/blog/idempotency)
- [Local-first software (Ink & Switch)](https://www.inkandswitch.com/local-first/)

### 2.4 Build the client data layer

**What:** the Dexie database, the outbox, the actions, and a sync manager that pushes, pulls, rebases and retries.

**Why:** Dexie is the source of truth on every device, so the screens never wait on the network (SYNC-1, SYNC-8).

**Built:** in five parts, one pull request each, with ADR-0007 recording how a device keeps and syncs the list:

1. **The database and the replay (#31):** the homehub database's five tables, with the server's rows kept apart from the screens', and refreshItems, which rebuilds the screens' rows with the unsent changes on top. A pulled row is read loosely and kept whole.
2. **The actions (#32):** addItem and the five other changes, each applied with the shared reducer on top of what the device shows and written with its outbox entry in one transaction, beside setDeviceName and dismissRejected.
3. **The requests and the manager (#34):** me, push and pull through the typed client, each with 15 s to answer, read as ok, refused, failed, no answer or unreadable; and the manager, which decides when a sync runs, backs off after a 5xx or no answer, and stops after a 4xx or an unreadable answer until Try again.
4. **The sync (#35):** runSyncCycle learns the short name, pushes the outbox 25 entries at a time, pulls every page and settles the push's answers with the last page; fake-server.ts stands in for the server in the client's tests.
5. **The start (#36):** startAppData, which main.tsx calls once, starts the database, the actions and the sync with the app and asks the browser to keep the storage; four live-query hooks give the screens the list, the refused changes, the sync's status and the device's names.

**Check:** no network call happens inside a Dexie transaction (SYNC-1), components don't import the API client (WEB-4), and a network error never drops an outbox entry.

**Done when:** the Vitest suite proves each sync rule without a server.

**Learn:**

- [Dexie docs](https://dexie.org/docs/), especially [useLiveQuery](https://dexie.org/docs/dexie-react-hooks/useLiveQuery%28%29)
- [Page Visibility API (MDN)](https://developer.mozilla.org/en-US/docs/Web/API/Page_Visibility_API)
- [StorageManager.persist() (MDN)](https://developer.mozilla.org/en-US/docs/Web/API/StorageManager/persist)
- [uuid package](https://www.npmjs.com/package/uuid)

### 2.5 Add the "pull now" events

**What:** GET /api/events, a Server-Sent Events stream that tells every client to pull after a change.

**Why:** the wall shows a phone's changes within seconds, while data still travels through the one tested path (SYNC-7).

**Built:** in two parts, one pull request each:

1. **The stream (#37):** GET /api/events, which holds each device's stream until the device leaves or the server shuts down, and writes a `changed` event carrying only the version once a push that changed an item has committed, and a comment heartbeat every 25 s.
2. **The app's stream (#38):** sync-events.ts, beside the manager, which doesn't change: each sync that goes through opens a stream when none is open, at most once in 5 s, and nothing else opens one; the opening and each `changed` event ask for a sync, any error closes the stream for good, and a hidden page holds none. ADR-0008 records why the app, not the browser, opens the stream again. An end-to-end test pushes a change as another device and finds it on an open page.

**Check:** events carry no row data, and the stream closes on shutdown so the container stops quickly.

**Done when:** an end-to-end test shows a change from another device on an open page within seconds.

**Learn:**

- [Using server-sent events (MDN)](https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events/Using_server-sent_events)
- [Hono streaming helpers](https://hono.dev/docs/helpers/streaming)

### 2.6 Build the grocery screens

**What:** the phone list for shopping and the wall tile for adding and viewing.

**Why:** this is the first version you'll both use every day.

**Built:** in six parts, one pull request each, with ADR-0009 recording the two intents that change an item's name and its category:

1. **The words and the orders (#39):** categories.ts, list-view.ts and describe.ts, pure functions of what data/'s hooks return and the time: the categories' labels, with Other for a category this version doesn't know; the needed items under their categories in the list's order, and the bought ones, the latest first; and the screens' sentences, from the sync line to each refused change. Four hooks in data/ hand a screen the actions, Try again, an item's name as the server last sent it and the time, so no component needs useAppData.
2. **The list on the phone (#40):** GroceryView at /, which asks a new device for its name, offering alex-phone, then shows the sync line, the view's alert and the list, where a tap on a row checks the item off or puts it back.
3. **The phone's add sheet (#44):** "Add an item" opens the form that adds an item in the list's place, with the name, the category, a stepper for the quantity and the notes, each limited as the shared schemas limit it, and a second tap or a held Enter adds the item once.
4. **Edit, refused changes and a stopped sync (#45):** Edit beside a row opens the item's edit sheet, which sends only what changed, or removes the item; the changes the server refused show with Dismiss; and while the sync has stopped, an alert says why, with the request's ID and Try again.
5. **The name and the category (#47):** RenameItem and SetCategory, the edit sheet's name field and category select, shared with the add form, and the view's alert when another device removes the item of an open sheet.
6. **The wall (#48):** the Groceries card's tile, which only shows where the sync stands and the first nine needed items in the list's order, and the open card, which holds the whole view: the add form on one line above the list, in three columns that scroll inside the card while the page never does. A half-typed item survives an edit, and the wall takes a new version only once nobody has typed there for a minute.

**Check:** touch targets meet WEB-7, no component calls fetch, and every state is handled (WEB-9).

**Done when:** you can add an item on the wall and check it off on a phone, and each change shows on the other device within a few seconds, with no reload.

**Learn:**

- [Managing state (React)](https://react.dev/learn/managing-state)
- [Understanding WCAG target size](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html)

### 2.7 Prove the offline flow end to end

**What:** Playwright tests for the real offline scenarios.

**Why:** the riskiest behavior gets automated proof on every pull request (SYNC-11).

**Built:** in two parts, one pull request each:

1. **A server for each test (#51):** every end-to-end test starts the real server in a process of its own, with a new data folder, so its list holds only what the test adds, and a server that ends by itself fails its test.
2. **The scenarios (#56):** offline-phone.spec.ts opens the wall beside the phone, on the same server, with openDevice, which the page guard watches under the wall's name. The phone checks two items off offline and comes back after a fourth failed push, so that only the browser's online event can bring them to the wall within 5 s; the wall adds two while its requests fail, and its next try alone brings them to the phone; and the phone checks off an item that the wall removed meanwhile, and says that it didn't go through and why. Nothing in the app had to change for them.

**Done when:** all three scenarios pass in CI.

**Learn:**

- [Playwright: BrowserContext (setOffline)](https://playwright.dev/docs/api/class-browsercontext)
- [Playwright: mock APIs](https://playwright.dev/docs/mock)

### 2.8 Use it for a real shopping trip

**What:** one real trip with HomeHub and no paper backup.

**Why:** real phones and real dead zones reveal problems that tests can't.

**You:**

- Before leaving, check that both phones and the wall show the same list.
- In the store, check items off with no signal, then watch them sync in the parking lot.
- Back home, run `docker compose logs` in C:\HomeHub and read the trip back from the sync log lines (OBS-7).
- Turn every problem into an issue, and have Claude fix each one with a failing test first (TEST-1).
- Tag v0.2.0.

**Done when:** a full trip with no signal syncs correctly afterwards. This is the Phase 2 gate.

**Result:** it held on Dec 24, 2026. In airplane mode, a phone made three changes in the store over 16 minutes. Back online 8 minutes after the last one, it sent all three in one push, and the server applied each. The first trip, on Dec 23, had signal throughout, so it proved only that changes show live. v0.2.0 is on fecc1b7 (#59), the last commit of Phase 2's work, because Phase 3 had merged by the time the gate was passed. A trip can be read back even after a deploy has emptied the container's log: a change's ID holds the time it was made, and processed_mutations the time it arrived.

## Phase 3: Holiday countdown and themes

Phase 3 adds the countdown and the theme engine. Target: the Christmas theme live on the wall before Christmas.

### 3.1 Build the theme engine

**What:** a server function that takes an instant and returns the active theme, the upcoming holidays and when the answer next changes.

**Why:** themes are data, not code, and pure date logic is easy to test exhaustively.

**Built:** in one pull request (#49), with ADR-0010 recording why the server works the theme out, and in the home's zone: resolveTheme, in src/server/features/themes/engine.ts, a pure function that takes an instant, the rules and a time zone, and answers the rule whose theme shows, the next three holidays with their dates, and the start of the next local day. A rule's day is a fixed date, an nth weekday or Easter, found for last year, this year and next year. Only a holiday has lead and trail days: a season lasts until the next one starts, and competes with the holidays by its priority. Nothing calls the engine until step 3.2, which stores the rules, checks them as it reads them, and reads HOME_TZ.

**Check:** the engine never calls Date or Temporal.Now (TS-8), and every comparison uses local dates in HOME_TZ, never UTC.

**Done when:** all the date tests pass.

**Learn:**

- [Temporal (MDN)](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Temporal)
- [Temporal cookbook](https://tc39.es/proposal-temporal/docs/cookbook.html)
- [Date of Easter (Wikipedia)](https://en.wikipedia.org/wiki/Date_of_Easter)

### 3.2 Store and seed the rules

**What:** a theme_rules table seeded by a migration, the GET /api/themes/current endpoint, and the client side that applies it.

**Why:** tuning a holiday becomes a data change, and each device asks for the next theme when the server said it can change, and every minute after that while the server gives no answer.

**Built:** in four pull requests: the theme_rules table and its ten seeded rules, Easter's off (#52); GET /api/themes/current, which checks each rule as it reads it and asks the engine at every request, in the home's time zone, HOME_TZ (#54); the web app's side (#57); and more holidays and the family's birthdays (#65). A device keeps the server's last answer, whole, in a row of its own database, and sets data-theme on the html element to that answer's theme. It asks again as the app opens, each time the page becomes visible, at the answer's nextChangeAt and at least every hour, never while the page is hidden. While the server gives no answer, the last theme stays. A theme with no palette shows the default's colors, as every theme does until step 3.3. The fourth, after step 3.3, turned Easter on and added nine holidays, Valentine's Day to Veterans Day, with the one new type of date that they needed, the last of a weekday in its month, for Memorial Day. Columbus Day is only counted down to. The birthdays come from a setting, BIRTHDAYS, and never from a migration, because the repo is public, and each wins over every holiday on its own day.

**Done when:** the running container returns the right theme for today: Christmas through December 25, New Year's from December 26 to January 1, then Winter.

**Learn:**

- [SQLite JSON functions](https://sqlite.org/json1.html)

### 3.3 Design and apply the palettes

**What:** a token set (surfaces, text, accents) for each season and holiday, applied across the app.

**Why:** every component already uses tokens (WEB-5), so a theme is just a different set of values.

**Built:** in one pull request (#63): twenty palettes in themes.css, for the default, the ten seeded themes, and nine whose rules come in a pull request of their own, eight holidays and one that every birthday shares. Each is a color scheme and seven tokens, the last of them banner, for step 4.4. The titles of the wall's cards are in the accent, and the grocery list's checkboxes stay light in every theme. In development, `?theme=<key>` in the address shows any theme on any day. themes.test.ts holds every pair's contrast in every theme, and that an empty checkbox shows on every page.

**Done when:** switching themes changes the whole app, and the contrast test passes for every theme.

**Learn:**

- [Using CSS custom properties (MDN)](https://developer.mozilla.org/en-US/docs/Web/CSS/Using_CSS_custom_properties)
- [WebAIM contrast checker](https://webaim.org/resources/contrastchecker/)

### 3.4 Build the countdown card

**What:** a countdown tile on the wall and a Holidays view on phones.

**Why:** this is the holiday feature itself.

**Built:** in one pull request (#68): the next three holidays from the answer that a device keeps, each with its emoji, name, days left and date, the next one largest, on the wall's Countdown card, on the whole screen once that card is opened, and in the phone's Holidays view. The days run from the device's own date and change at its midnight, so the countdown goes on without the server. Under the holidays is one quote at a time, from the theme's quotes and then the next holiday's. Each has 20 s, on the phones too, then fades out before the next one fades in, and its turn comes from the clock, so every screen shows the same one. The end-to-end tests' openWithAnswer opens a page with an answer of the test's own, on a clock that stands still, for step 3.5 as well.

**Done when:** the card is right for any date you test.

**Learn:**

- [Motion for React: AnimatePresence](https://motion.dev/docs/react)

### 3.5 Test the themes end to end

**What:** automated checks that each theme renders and stays readable.

**Why:** themes change by date, so you'll rarely see most of them by accident.

**Built:** in one pull request (#71): 65 end-to-end tests, which open the wall, and on the Android phone the grocery list and the Holidays view, in each of the twenty themes that themes.css has. The page gets the server's answer of Christmas Eve, 2026, with the theme in Christmas's place, on a clock that stands still, so two themes' pages differ in nothing but their colors. Each is compared with a committed screenshot, and axe has to judge every text on it, for which the wall's test first hides the buttons that cover the cards. In St. Patrick's Day's theme the titles on the wall and the first holiday's days are checked to be in the accent, also on a card that stopped working, and in every theme the list's checkboxes are checked to be light. The open Countdown card has one screenshot, in Christmas's. Only CI draws and compares the 61 screenshots: one that changed fails the e2e job, which hands out the new ones to look at and commit. The threshold is 0.01, not Playwright's 0.2, at which a card could lose its background unseen.

**You:** tag v0.3.0.

**Done when:** every theme passes its screenshot and accessibility checks in CI, and the Christmas theme is live on the wall in December. This is the Phase 3 gate.

**Learn:**

- [Playwright: clock](https://playwright.dev/docs/clock)
- [Playwright: visual comparisons](https://playwright.dev/docs/test-snapshots)

## Phase 4: Grocery features

Phase 4 turns the list into the household tool from the requirements: one-tap staples on the wall, store-aware shopping on phones, and the Shopping Mode banner.

### 4.1 Rank the staples catalog

**What:** a catalog that learns what you buy, ranking staples by how often and how recently you buy them.

**Why:** the quick-add grid is only fast if the right items are on it.

**Built:** in two pull requests, the server's half and the devices', with ADR-0013 recording how the staples are counted and pulled. The first (#78) is the catalog, a row for each name that we've bought: the push counts a check-off as a purchase of the item's name, once for a trip, in its own transaction and at its version, and a pull that asks gets the staples that changed. The second (#80) has each device keep the whole catalog, adds rankStaples, the one function that says which staples to offer and in what order, and adds the intents that pin a staple, hide it, or give it back to the ranking, with their actions. Five things differ from the plan. The catalog isn't empty at first: its migration counts what we'd bought by then. It has no is_deleted, because nothing deletes a staple, and one that we don't want is hidden. The staples have a cursor of their own in the pull, because an app that can't read them would move a shared one past them, and nothing would ask for them again. There's a third intent, RankStaple, because without it a pin could be swapped for a hide, and never taken off. And the score reads no clock: it's the count, halved for every 60 days since the last purchase, written so that today's date drops out, and so no tile moves by itself. No screen shows a staple until step 4.2.

**Done when:** after a few trips, the top staples match what you actually buy.

### 4.2 Build the quick-add staples grid

**What:** a grid of top staples by category on the wall, one tap each.

**Why:** typing on a wall-mounted screen is tiring, so the wall is mainly for one-tap adding.

**Built:** in one pull request (#94): the 30 staples we buy most, by category, beside the list in the wall's open Groceries card. Each is a 64 px button with the staple's name and, once the list asks for any of it, how many. A tap adds one through addStaple, an action that chooses and changes in one transaction, and a line above the grid says for 4 seconds what it did. To make room for the grid, the list is one column now, where it had three. Three things differ from the plan, or are what it left open. A staple that's under Bought goes back as it was, with its last quantity and notes, where the plan has an AddItem, so that each thing stays one row and its note is typed once. The search-and-add field is the add form's own Name: what's in it narrows the grid, down to staples far below the first 30, and Add puts anything else on the list. And Edit staples, above the grid, is the one place where a staple is pinned, hidden and shown again: it puts a row for every staple in the grid's place, until Done. The phones have none of it. No intent was added, because every change that a tap comes to had one.

**Done when:** you can add five staples from the wall in under ten seconds.

### 4.3 Shop by store and aisle

**What:** "Start shopping at [store]" on phones, which filters to that store and groups items by aisle.

**Why:** a list in aisle order means one pass through the store.

**Built:** in four pull requests (#95, #96, #97 and #99), with ADR-0016 recording how the stores are kept. The first two keep a quick second tap from doing what nobody meant: a row that's tapped stays in its place for a second, and no tap counts for half a second once one view has taken another's place, or something above the list has moved it. The third (#97) has the server and every device keep our stores, each with the order of its aisles, and which store an item is for, or none when any will do. The fourth (#99) is what shows. Under Go shopping, on the phone, a store is made, put in order by tapping its aisles, changed and removed, and a trip starts. The trip's list has what's for its store or for any, by aisle in the store's order, then what has gone into the cart since the trip began, and one line that counts what's for other stores. On both screens, the add form and the edit sheet have a Store beside the category once there's one to pick. Three things differ from the plan. The stores have a cursor of their own in the pull, as the staples have, because an app that can't read them would move a shared one past them. The trip stays on the phone that started it: nothing of it is sent, so it starts with no signal, goes on after the app is closed, and ends with Done shopping or by itself 12 hours after it began. And a checked item moves to the bottom only after its second, because moved at once it brought the next one under the finger. The wall hears of no trip until step 4.4.

**Done when:** a trip at your usual store follows its aisle order.

### 4.4 Add Shopping Mode

**What:** a server-side shopping session that puts a banner on the wall while someone is at the store.

**Why:** the phone loses signal inside the store, so the banner can't depend on the phone's connection.

**Built:** in two pull requests, the server's half and the devices', with ADR-0017 recording why who's shopping is a lease on the server. The first (#100) keeps a session for two hours at a time, starts and ends one by two routes, and sends the one that's on with every pull. The second (#102) is what shows. On the phone, Start shopping at also tells the server, and the wall then says on the Groceries card, and in the open one, "Shopping at Corner Market. Call before adding urgent items.", with a button, We're home. The banner lies over the card and takes no height, so nothing moves as it comes and goes. A start needs a signal, is asked for once and is never queued: one that went out late would put up a banner for a trip that's over. The trip starts all the same, and the phone says that the wall doesn't know. Three things differ from the plan. An end needs no signal, on the phone or on the wall: it waits on the device, because one that comes late harms nobody, and Done shopping is often tapped where there's none. A push of the shopper's own phone is what renews the lease, and no other push of theirs, because the wall is signed in as one of us and says nothing of the phone in the store. And We're home leaves the phone its trip, so that what someone still has to check off at home isn't taken from under them.

**Done when:** on a real trip, the banner appears when you leave and disappears when you tap "We're home".

**Learn:**

- [Lease (Patterns of Distributed Systems)](https://martinfowler.com/articles/patterns-of-distributed-systems/lease.html)

### 4.5 Close out Phase 4

**What:** polish, review and tag.

**Why:** real use exposes rough edges that are cheap to fix while the code is fresh.

**You:** have Claude fix what real trips revealed, run /standards-review in a fresh session, update any ADRs, and tag the next minor version.

**Done when:** the wall is your main way of adding items, and Shopping Mode works on real trips. This is the Phase 4 gate.

## Phase 5: Photos

Phase 5 brings your wife's photography to the wall: the photos she saves from Lightroom flow in on their own and appear with their camera settings, when the file has them, and most often in the season they were taken in.

### 5.1 Set up the inbox and the Lightroom download

**What:** HomeHub's photo inbox on the desktop, and the way your wife's photos get from the camera into it, through Lightroom on the web.

**Why:** saving a photo from Lightroom should be the only step your wife ever takes for HomeHub.

**You:**

- Create C:\HomeHub\data\photos\inbox. The container sees it from step 5.2, whose compose.yaml mounts data\photos; until then the photos wait there.
- Her plan, Lightroom Mobile, has Lightroom on the web (lightroom.adobe.com) and no desktop Lightroom, so there's no export preset. In her browser, turn on the setting that asks where to save each download.
- She puts the camera's memory card in the desktop and adds the photos from it with Lightroom's Add Photos button. A photo that reaches Lightroom another way, such as through a phone or from someone else, can have lost its camera settings on the way.
- To send a photo to HomeHub, she opens it, selects Share, picks JPG (Full Size) under Download, and saves it into the inbox. JPG (Small) has no date taken, and Original is without her edits.
- Nothing needs tagging: the day a photo was taken gives it its season and holidays. A keyword in the file that is a theme's key (spring, summer, fall, winter, halloween, thanksgiving, christmas, newyear, july4, easter, valentines, presidentsday, stpatricks, mothersday, memorialday, fathersday, laborday, columbusday, veteransday) adds that theme. A favorite is marked in HomeHub, from step 5.4.

**Done when:** a photo added from the camera's card and saved from Lightroom is in the inbox, and Windows' file properties (Details tab) show its date taken. Note whether they show the camera and its settings too, because the placard needs them.

### 5.2 Build the scanner and processor

**What:** a background job that turns each new photo in the inbox into WebP versions and placard metadata.

**Why:** one processing path for every way a photo arrives, and none of the work happens during a request (SRV-7).

**Built:** in four pull requests, with ADR-0011 recording why the server looks into the inbox by itself: the photos table (#66); a photo's metadata, read with ExifTool, and its two web versions, made with sharp (#67); addPhoto, which makes a photo of one file, or answers that it has it already or why the file can't be used (#69); and the inbox (#72). That one is a job that scans the inbox every minute, takes each JPG that has stopped changing, moves it into the failed folder before anything reads it, and deletes it from there once it's a photo. A file that can't be used stays there with its reason beside it, and the wall's status card says when the photos were last checked and how many files couldn't be used. compose.yaml mounts data/photos, and the image job's smoke test has the server take a photo. Four things differ from the plan. The table has no status and no error, because only a photo that can be shown gets a row. It has taken_local, the date and time on the camera's own clock, in place of an instant, taken_at. It has no orientation, because its width and height are those of the photo as it's seen, upright. And the image gains no perl package, because ExifTool runs on the Perl that the base image has.

**Check:** the job can't overlap itself (SRV-10); no GPS data reaches the WebP files or the API (SEC-6); and a corrupt file fails cleanly without stopping the job.

**Done when:** a photo saved from Lightroom appears in the photos table with the right metadata and both WebP files.

**Learn:**

- [sharp docs](https://sharp.pixelplumbing.com/)
- [exiftool-vendored](https://github.com/photostructure/exiftool-vendored.js)
- [ExifTool tag names](https://exiftool.org/TagNames/)

### 5.3 Serve the photos

**What:** a photo list endpoint, cached image serving, and offline photos on every device.

**Why:** the wall should keep cycling photos during an outage, and phones should load thumbnails instantly.

**Built:** in two pull requests, the server's half and the devices'. The first (#76) is GET /api/photos, the photos in the rotation, at most 200 to a page, each with its ID, its orientation, whether it's a favorite, its themes and the placard's fields; and their images under /media/photos, which a browser keeps for a year, because an ID is never used again. The second (#79) has each device ask for the whole list every five minutes and keep it in its database, download the thumbnails of the newest 200 photos into its image cache, and delete the images of a photo that has left the list; and it has the service worker keep each image that a screen shows, up to 700 images, which is room for 500 of the wall's versions beside the thumbnails. Its end-to-end tests cut the network, on both phones after one visit and on the wall once it has shown a photo. Three things differ from the plan. The list is refreshed beside the sync manager and not by it, as the theme is, so that a photo that fails never holds up the grocery list. The thumbnails are downloaded ahead of time, and by the page itself, because no service worker controls a device's first page. And the wall's versions, about seven times as large, are kept only as they're shown.

**Done when:** after one online visit, the photo list and recent images load in airplane mode.

### 5.4 Build the photo display

**What:** the hero and diptych layout, the camera-settings placard, and a rotation weighted toward the season.

**Why:** this is the feature your wife will judge, so framing and pacing matter.

**Built:** in four pull requests. The first (#81) decides which photo the wall shows next: a photo is 4 times as likely while a theme that it belongs to is active, and a favorite twice as likely. The second (#83) is the wall's Photos card: a landscape from edge to edge or two portraits side by side, each photo with its placard on a gradient, for 30 s, and then the next slide, loaded and decoded ahead of its turn, fades in over it. A tap shows the same slide at the screen's full height. The third (#84) gives a photo a heart or takes it out of the rotation, with PATCH /api/photos/:id and actions that ask the server first. The fourth (#86) is the phone's gallery: a grid of thumbnails, the newest first, and over it the photo that's open, with a heart, Remove and Close, and with Put back in a note after a Remove. Five things differ from the plan. The inside of the Photos card is exactly 3 by 2, so that a landscape fills it, and the Countdown card has the room that's left beside it. No turn is drawn by lot, because a draw shows one photo twice within minutes and leaves another out for hours: each photo has a wait that runs down, and the one whose wait is over first shows. The season counts under a holiday too, so on Dec 23 the photos of christmas and those of winter both come up more often. A removed photo that's saved from Lightroom again comes back. And an event tells every device that photos have changed, so a heart or a Remove shows everywhere within moments, and not only at each device's next look at the list, up to five minutes later.

**You:** watch a full rotation on the UPERFECT with your wife, and adjust the pacing and placard together.

**Done when:** a full rotation runs smoothly on the wall, with no cropping or letterboxing.

**Learn:**

- [object-fit (MDN)](https://developer.mozilla.org/en-US/docs/Web/CSS/object-fit)
- [HTMLImageElement.decode() (MDN)](https://developer.mozilla.org/en-US/docs/Web/API/HTMLImageElement/decode)

### 5.5 Add drag-and-drop upload

**What:** a drop zone in the app for uploading photos without the inbox folder.

**Why:** it's the backup path for when she's on another computer.

**Built:** in two pull requests, the server's half and the app's. The first (#89) is POST /api/photos/upload, which takes one JPG of at most 50 MB, told by its first bytes, and puts it into the inbox under a name of the server's own. The photo's own name goes along in a text file, because another save of a photo is told by its name. The next scan makes a photo of it, as of any other file there, and tells every device. The second (#91) is the Photos view's Add photos button, the whole page as a drop zone, and a list that says how each file stands. The device looks at each file first, and doesn't send one that's too large, no JPG or can't be read, as a folder can't. When one doesn't go through, as with no signal, they all stop until someone taps Try again. Three things differ from the plan. There's a button beside the drop zone, on the phones too, because a photo saved from Lightroom on a phone can be added there. Each request has one photo, and the next goes once it's answered, so one that fails costs only itself. And a deploy no longer waits for a slow request: six seconds after the server is told to stop, it closes every connection that's left, or a photo on a slow line would hold it.

**You:** tag the next minor version.

**Done when:** a dropped photo joins the rotation within about a minute. With steps 5.1 to 5.4, this is the Phase 5 gate.

**Learn:**

- [HTML Drag and Drop API (MDN)](https://developer.mozilla.org/en-US/docs/Web/API/HTML_Drag_and_Drop_API)

## Phase 6: Wall hardware

Phase 6 moves the wall from the desktop to the mini PC under the display, so it runs unattended. Start it whenever the hardware is ready; it doesn't depend on Phases 2 to 5.

### 6.1 Choose the mini PC and its operating system

**What:** a decision between Windows and Linux for the kiosk, recorded in an ADR.

**Why:** the OS decides how kiosk mode, auto-start and turning the screen off work.

**You:** weigh the options.

- Hardware: it must drive 1920x1080 at 120Hz over HDMI 2.0 or USB-C with DisplayPort, and its BIOS should be able to power on after a power cut.
- Linux (Ubuntu or Debian): sign in automatically, then Chromium in kiosk mode with the Overview's flags. It's lighter, Tailscale SSH gives you remote access, and you set up auto-start and recovery yourself.
- Windows 11 Pro: Assigned Access runs Microsoft Edge as a full-screen kiosk and relaunches it if it closes. It isn't available on Windows 11 Home.

**Done when:** the choice is recorded in an ADR.

**Learn:**

- [Windows kiosk quickstart with Assigned Access](https://learn.microsoft.com/en-us/windows/configuration/assigned-access/quickstart-kiosk)
- [Chromium command-line switches](https://peter.sh/experiments/chromium-command-line-switches/)

### 6.2 Mount and cable the hardware

**What:** the display on the wall, with the mini PC mounted right under it.

**Why:** a tidy, ventilated install keeps the wall reliable.

**You:**

- Mount the UPERFECT with its VESA mount, and the mini PC just below it.
- Use one USB-C cable if the mini PC has USB-C with DisplayPort output; otherwise use HDMI plus a USB cable for touch.
- Leave the mini PC room to breathe, because fanless boxes throttle when they're enclosed.
- Route power neatly to an outlet, ideally through a surge protector.

**Done when:** the display shows the mini PC's desktop and touch works.

### 6.3 Set up kiosk mode

**What:** the mini PC boots straight into HomeHub's wall view, locked down.

**Why:** the wall should survive power cuts, crashes and curious fingers without anyone touching a keyboard.

**You:**

- Install Tailscale, sign in as yourself, and disable key expiry for the mini PC.
- Create a dedicated, non-admin kiosk user that signs in automatically.
- Turn off notifications and update prompts, and schedule OS updates inside the 12 AM to 6 AM window.

**Prompt:**

```text
Write deploy/kiosk/ for <the OS from the ADR>: start the browser at boot on
https://homehub.<tailnet>.ts.net/wall in kiosk mode with the overview's
flags, relaunch it if it exits, reload the page nightly at 3 AM, and a
README with the setup steps.
```

**Done when:** unplugging the power and plugging it back in brings the wall back on its own.

**Learn:**

- [Chromium kiosk setup example (jitsi-box)](https://www.github.com/openfun/jitsi-box/blob/main/SETUP.md)

### 6.4 Add night mode

**What:** a black screen from midnight to 6 AM, with the display turned off.

**Why:** an entryway screen shouldn't glow all night, and turning it off saves power.

**Prompt:**

```text
Add the wall's night curtain: from 12 AM to 6 AM local time a black
screen that wakes on touch for 2 minutes. Then add deploy/kiosk scripts
and scheduled tasks for <the OS> that turn the display off at midnight
and on at 6 AM.
```

**You:** check whether a touch wakes the display while it's off. If it doesn't, the 6 AM schedule covers mornings.

**Done when:** the wall goes dark at midnight and comes back at 6 AM.

### 6.5 Retire the desktop wall

**What:** the UPERFECT runs from the mini PC alone.

**Why:** the desktop can go back to being a desktop.

**You:** disconnect the UPERFECT from the desktop, uninstall the desktop's HomeHub app window, and let the mini PC run the wall for a week.

**Done when:** the wall runs unattended for a week, through midnight sleeps and at least one power cut. This is the Phase 6 gate.

## Phase 7: Move to the NAS

Phase 7 moves hosting from the desktop to the NAS without changing HomeHub's address. Treat it as a migration with a way back, not a rebuild.

### 7.1 Build the NAS host

**What:** Ubuntu Server on the NAS, running Docker and Tailscale, with a share for the photo inbox.

**Why:** the NAS runs the same image and data folder as the desktop, so it only needs a container runtime, storage and a share.

**You:**

- Finish the hardware: a case, power supply and drives, with the data drives mirrored if you can. In the BIOS, set it to power on after a power cut.
- Install Ubuntu Server 26.04 LTS with OpenSSH, and reserve its address in your router.
- Install Docker Engine with the Compose plugin from Docker's repository, and Tailscale signed in as yourself, with key expiry disabled.

**Prompt:**

```text
Write deploy/nas/: update.sh (the Linux version of update.ps1), a systemd
service and timer that run it every 5 minutes, a Samba share definition
for /srv/homehub/data/photos/inbox writable only by my wife's Windows user
and mine, and a README covering folder ownership for the container's node
user (uid 1000) and every setup command.
```

**Done when:** Docker runs a test container, both of our Windows users can write to the inbox share, and `tailscale status` shows the NAS.

**Learn:**

- [Install Ubuntu Server](https://ubuntu.com/tutorials/install-ubuntu-server)
- [Install Docker Engine on Ubuntu](https://docs.docker.com/engine/install/ubuntu/)
- [Ubuntu Server documentation](https://documentation.ubuntu.com/server/)
- [systemd timers](https://www.freedesktop.org/software/systemd/man/latest/systemd.timer.html)

### 7.2 Move HomeHub and its data

**What:** HomeHub running on the NAS at the same address, with all its history.

**Why:** keeping the name homehub means the installed apps, and their offline data, never notice the move.

**You:**

- Before the move, decide whether the NAS checks more than the main tag before it runs an image (ADR-0006), and whether a rule limits each person's devices now that the NAS can carry a tag (ADR-0004).
- Pick a quiet evening, and check that every device's outbox is empty.
- On the NAS, set up /srv/homehub with compose.yaml and .env, start it once to check it runs, then stop it.
- On the desktop, run `docker compose down` in C:\HomeHub, so SQLite closes cleanly, then copy the whole data folder to /srv/homehub/data on the NAS.
- On the desktop, run `tailscale serve reset`, then rename the desktop in the admin console. Rename the NAS to homehub.
- On the NAS, run `tailscale serve --bg --https=443 http://127.0.0.1:8080`, start HomeHub, and enable the update timer.
- Your wife saves from Lightroom into the inbox share, in place of the desktop's folder.
- Check both phones and the wall, at home and on cellular. Keep the desktop's data folder untouched for a week as your way back.

**Done when:** both phones and the wall work against the NAS, at home and away, with every item and photo intact.

**Learn:**

- [Machine names](https://tailscale.com/kb/1098/machine-names)

### 7.3 Set up off-site backups and monitoring

**What:** a weekly encrypted off-site copy of the backups, a tested restore, and an alert if the NAS goes quiet.

**Why:** the NAS now holds the only copy of your data.

**Prompt:**

```text
Add deploy/nas/offsite-backup: a weekly systemd timer that copies the
newest file in data/backups to an rclone crypt remote, and a restore
guide. Extend update.sh to ping HEALTHCHECK_URL when it's set and
/api/health is OK.
```

**You:**

- Create an rclone remote on a free cloud drive with a crypt remote on top, and keep the crypt password in your password manager.
- Restore the newest off-site backup into a scratch folder and check that the item and photo counts match.
- Optional: create a free Healthchecks.io check and put its URL in .env.

**Done when:** an off-site backup exists, a test restore matches, and stopping the container triggers an alert email (if you set one up).

**Learn:**

- [rclone crypt](https://rclone.org/crypt/)
- [Healthchecks.io docs](https://healthchecks.io/docs/)
- [SQLite online backup](https://sqlite.org/backup.html)

### 7.4 Retire the desktop as host

**What:** HomeHub runs only on the NAS.

**Why:** the desktop can sleep again, and there's one host to look after.

**You:** disable the Task Scheduler task, delete C:\HomeHub after the week is up, let the desktop sleep again, and tag v1.0.0.

**Done when:** HomeHub runs entirely on the NAS. This is the Phase 7 gate.

## Phase 8: Weather

Phase 8 puts the weather on the wall: what it's like outside now and tonight, the week, the warnings for where you live, and the radar, an hour back and an hour ahead. It needs steps 3.5 and 5.2 and nothing after them.

### 8.1 Get the forecast and the warnings

**What:** the server asks the National Weather Service for the forecast and the warnings at home, works out the day's light, and answers all of it at GET /api/weather.

**Why:** a page may reach only its own server (SEC-8), and where home is stays on the host.

**Built:** in one pull request (#82), with ADR-0012 recording why the weather comes from public services, and through the server. A job asks for the warnings every 2 minutes and for the forecast every 30, keeps the last answers in memory, and logs what fails once, until it works again. GET /api/weather answers the next 36 hours, the week's 14 days and nights, the warnings in force, and today's and tomorrow's sunrise, sunset and golden light, which the server works out itself from NOAA's equations. Without HOME_LOCATION it says that no weather is set up, and the server asks nobody. No screen shows any of it yet.

**You:** put the home's latitude and longitude into C:\HomeHub\.env as HOME_LOCATION (deploy/README.md, Setting up, step 4), and nowhere else. The update task's next run starts the server with it. Then open /api/weather at HomeHub's address in a browser.

**Done when:** /api/weather says isSetUp true, with a forecast for your home and the warnings that are in force there.

**Learn:**

- [The National Weather Service's API](https://www.weather.gov/documentation/services-web-api)
- [NOAA: how its solar calculator works](https://gml.noaa.gov/grad/solcalc/calcdetails.html)

### 8.2 Build the weather card

**What:** a Weather card on the wall in the Status card's place, with the server's status as a thin line along the bottom of the wall.

**Why:** the weather matters each time you go out, and the server's status only when something is wrong.

**Built:** in one pull request (#85). The card shows the time and the day, this hour's picture and temperature, the next high and low, the most serious warning, what falls in the next twelve hours, and the next golden light. From an hour on it says how old the weather is, and a forecast that is six hours old isn't shown any more. The wall asks for the weather every minute and keeps the last answer in its database, so the card goes on while the server can't be reached. Without HOME_LOCATION it asks for the setting. The server's status is a line 48 px high along the bottom, with every text that the Status card had, and what's wrong stands out. The grid's three columns changed with the height that the line takes, so a landscape still fills the Photos card. The card doesn't open yet, and no phone shows the weather, because each has a weather app of its own.

**Check:** the card goes by the wall's own clock, because the server's answer can hold hours that are gone and a warning that has ended since (docs/project-overview.md, Weather). The thin line still says what OBS-6 asks for.

**Done when:** the wall shows the weather now and tonight and any warning in force, and while the server can't be reached it keeps the last forecast and says how old it is.

### 8.3 Open the weather card

**What:** the open Weather card, with the hours to come and the week.

**Why:** the card has room for today, and you plan by the week.

**Built:** in one pull request (#87): a tap opens the card on the two most serious warnings, each with what to do about it, the next 24 hours, and the next seven days. An hour has its time, its picture, its temperature and its chance. A day has the Weather Service's name and words for it, its high, its own night's low and the higher chance of the two, and from 6 PM on Tonight is the first row, with a low and no high. A chance below 10% says nothing. From an hour on, the open card says under the days how old the weather is, as the card on the grid does, and once the forecast is six hours old, since when there's none in place of the hours and the days. The warnings stay. All of it comes from the answer that the wall keeps, so nothing changed on the server or in the wall's database. The card has nothing to tap but Close, and with it all four cards open. The days take the whole width until step 8.4 puts the radar beside them.

**Done when:** a tap on the card opens the hours and the week, and nothing on it scrolls the page at 1920 by 1080 (WEB-10).

### 8.4 Add the radar

**What:** the radar around home, moving, in the open Weather card.

**Why:** the forecast says that rain is likely, and the radar shows it on its way.

**Built:** in one pull request (#90), with ADR-0014 recording why the radar is NOAA's, over a map of the USGS's. A job asks for the map once and for the radar every 5 minutes, keeps the last hour's 13 pictures in memory, and logs what fails once, until it works again. GET /api/weather names the pictures, and /media/weather serves them to our own logins alone. The open card has them at the right of the days, as a loop over a gray map of 240 km each way, with a dot for home in the middle and the time of the picture that shows. For anyone who prefers reduced motion the newest stands still. While there's no forecast the radar stays, and without a radar, or once it's an hour old, the days have the whole width. There's no new setting: the home's location is enough. Two screenshots of the open card in a quiet week now show what #87's tests couldn't, a days' panel that ends too soon and rows that stay at its top.

**Check:** the pictures reach the page through the server, because the security policy allows the app's own origin alone (SEC-8), and no log line or committed screenshot shows where home is (GIT-7).

**You:** tag the next minor version.

**Done when:** the radar moves on the wall. With steps 8.1 to 8.3, this is the Phase 8 gate: the wall shows tonight's weather, and the radar moves.

**Learn:**

- [The Weather Service's radar data as OGC web services](https://opengeo.ncep.noaa.gov)

### 8.5 Let the radar look an hour ahead

**What:** the radar's loop goes on for another hour, with the rain moved on the way it has moved.

**Why:** the last hour shows where the rain was, and you want to know whether it gets here, and when.

**Built:** in one pull request (#93), with ADR-0015 recording why the server works the next hour out itself, and how good that is. It asks NOAA for larger pictures, as many as before, because the rain of the next hour is still outside today's, and it asks nobody else. From the last half hour it finds how the rain moves, as one motion for the whole picture. At the end of each run it cuts twelve pictures out of the newest, moved against the rain, one for each five minutes to come. GET /api/weather names them beside the last hour's, and /media/weather serves them. On the open card the loop goes on to them after the newest, with fainter rain and the word forecast after the time, and rests on the last as it does on the newest. While nobody can say how the rain moves, as when storms go different ways, the loop is the last hour alone, as in step 8.4. There's no new setting and no migration, and the wall takes an answer without the next hour, as after a rollback.

**Check:** the server asks NOAA for no more pictures than before and nobody else for any (ADR-0015), and no log line has either of the boxes that its requests carry, because both say where home is (SEC-7).

**Done when:** on a day with rain, the loop on the wall goes on for an hour after the newest picture, and says that it's a forecast.

**Learn:**

- [The Iowa Environmental Mesonet's archive of the national radar](https://mesonet.agron.iastate.edu/docs/nexrad_mosaic/), which the forecast was measured on

## Phase 9: Recipes

Phase 9 gives HomeHub your recipes: read from a picture, opened at any size, and put on the grocery list. It needs step 4.2 and nothing after it.

### 9.1 Read a recipe from pictures

**What:** the server reads a recipe from one to six pictures of it, such as a cookbook's page, a handwritten card or screenshots, and answers it as data at POST /api/recipes/reading.

**Why:** nobody types a cookbook's page into a form. And once every amount is where the app can find it, code alone can change the recipe's size and put it on the grocery list.

**Built:** in one pull request (#103), with ADR-0018 recording why Claude reads the recipe and the app does the rest. The server turns each picture upright, shrinks it to what Claude sees, cuts a long screenshot into pieces, and leaves out where a photo was taken. It asks Claude once, over plain fetch, and checks the answer. Every amount then has one spelling, such as 1 1/2 or 2-3, an amount inside a text stands in braces with its unit, and the lines that were hard to read are named, for one of you to check. Nothing that was read gets lost. Each way that it can fail has a sentence of its own, and the log has the API's words, what each answer cost, and never the key or a word of a recipe. Without RECIPE_API_KEY the route says to set it. Nothing is kept, and no screen shows any of it yet.

**You:**

- Link your plan's monthly API credit to an organization in the Claude Console ([how](https://platform.claude.com/docs/en/about-claude/api-credits-for-subscribers)). You can't change yourself which one it is.
- Give HomeHub a workspace of its own there, with a monthly limit, and make a key that's scoped to that workspace ([how](https://platform.claude.com/docs/en/manage-claude/api-keys)). You choose when it expires as you make it, and can't change that later.
- Put the key into the host's .env as RECIPE_API_KEY (deploy/README.md, Setting up, step 4), and nowhere else. The update task's next run starts the server with it.
- Open HomeHub in a browser on a computer, paste these lines into the page's console, and pick the pictures of one of your recipes. Do it again for a few more:

```js
const pick = Object.assign(document.createElement('input'), { type: 'file', multiple: true });
pick.onchange = async () => {
  const form = new FormData();
  for (const file of pick.files) form.append('picture', file);
  const answer = await fetch('/api/recipes/reading', { method: 'POST', body: form });
  const { recipe, unclear, detail } = await answer.json();
  if (!recipe) return console.log(answer.status, detail);
  console.log(recipe.title, '| makes', recipe.makes?.amount, recipe.makes?.unit, '| check lines', unclear);
  console.table(recipe.ingredients);
  console.log(recipe.steps.join('\n'));
};
pick.click();
```

**Done when:** a handwritten card of yours comes back with every amount right.

**Learn:**

- [Claude's docs: vision](https://platform.claude.com/docs/en/build-with-claude/vision)
- [Claude's docs: structured outputs](https://platform.claude.com/docs/en/build-with-claude/structured-outputs)

### 9.2 Keep our recipes

**What:** the server keeps each recipe that one of you has checked, in the database (a migration), and tells the phones, which ask for all of them, as they do for the photo list.

**Why:** a recipe is read, and paid for, once. And it has to be on the phone at the stove, with a signal or without.

**Done when:** a recipe that's sent to the server is in both phones' databases within seconds, and is still there in airplane mode.

### 9.3 Build the phones' Recipes view

**What:** a Recipes view that adds a recipe from pictures, shows what was read beside them for you to check, and saves it. It opens a recipe at half, once, twice or three times its size, or for any number of servings, with no signal too.

**Why:** a reading can be wrong, and only the picture beside it shows where.

**Done when:** a card that you photographed, checked and saved opens in airplane mode at twice its size, with every amount right.

### 9.4 Put a recipe on the grocery list

**What:** a checklist of a recipe's ingredients at the size that you're cooking, with what's usually at home unticked. Each tick adds an ordinary item, with the amount in its notes.

**Why:** an ordinary item syncs, stands in its aisle and gets checked off like any other, so the list and the trips need nothing new.

**Done when:** a recipe's ingredients, doubled, are on the grocery list on both phones and the wall, each in its aisle.

### 9.5 Add a recipe from a link

**What:** a recipe from its link, pasted into the Recipes view or shared to HomeHub from the browser.

**Why:** a recipe on a website is one tap on Share, where screenshots of a long page take a while.

**Done when:** a recipe that you share from your phone's browser is in the Recipes of both phones, once you've checked it.

### 9.6 Close out Phase 9

**What:** ten to fifteen of your own recipes in HomeHub, read by Opus and by Haiku, and a tag.

**Why:** step 9.1 tried made-up recipes alone. Your own say whether Haiku reads as well as Opus, at a small part of the price (ADR-0018).

**You:** name the model that you keep as RECIPE_MODEL in the host's .env, and tag the next minor version.

**Done when:** one of your own handwritten cards is in the Recipes of both phones, and its ingredients, doubled, are on the grocery list. This is the Phase 9 gate.

## Habits for every phase

These habits run through every phase and keep HomeHub shippable and maintainable.

- **One step, one session, one PR:** start fresh for each step (AI-3), and keep pull requests under about 400 changed lines (GIT-4).
- **Plan in the PR:** risky changes start their pull request with a short plan (AI-2); plan mode is optional.
- **A review for every PR:** ask the HomeHub claude.ai project to review each pull request by its number, then paste the review back with an instruction to merge; Claude fixes the Blockers and merges once CI passes (AI-6).
- **True docs:** update the Overview and CLAUDE.md in the same PR as the change (DOC-6), then re-upload changed docs to the claude.ai project so chats there stay current.
- **ADRs:** write one whenever you choose between real alternatives.
- **A release per gate:** tag v0.1.0 through v1.0.0, so the history is easy to follow.
- **Weekly Dependabot pass:** merge green minor and patch updates; read the release notes before any major one.
- **Learn while reviewing:** read a step's Learn links before you check its pull request.
- **AI-security practice:** notice what Claude reads and runs, keep its permissions tight, and watch for instructions hidden in content it fetches.

**Learn:**

- [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/)

## Foundational reading

These go deeper than any single step and pay off across the whole project.

- [Designing Data-Intensive Applications (Kleppmann)](https://dataintensive.net/): transactions, replication and the trade-offs behind the sync design.
- [Local-first software (Ink & Switch)](https://www.inkandswitch.com/local-first/): why HomeHub writes to the device first.
- [Patterns of Distributed Systems (Unmesh Joshi)](https://martinfowler.com/articles/patterns-of-distributed-systems/): leases, versioning and other patterns HomeHub uses in miniature.
- [Appropriate uses for SQLite](https://sqlite.org/whentouse.html): why one file is the right database here.
- [OWASP Top 10](https://owasp.org/www-project-top-ten/): the web security risks every reviewer checks for.
- [OWASP Top 10 for LLM Applications](https://owasp.org/www-project-top-10-for-large-language-model-applications/): the risks of building with AI agents, and your next career.
- [The C4 model](https://c4model.com/): a simple way to draw the architecture for the README.
