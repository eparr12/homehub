---
paths:
  - "src/shared/grocery/**"
  - "src/server/features/grocery/**"
  - "src/web/data/**"
---

# Sync

The sync rules, and what the sync code has taught us. Claude Code loads this file when it reads a file under one of the paths above: the grocery schemas and reducer, the server's grocery feature and the web app's data layer. The design lives in docs/project-overview.md, under Grocery sync design, and in ADR-0005 (docs/adr/0005-intent-outbox-sync-with-a-counter-version.md).

## SYNC-1 to SYNC-11

Each line is its rule in docs/coding-standards.md's own words, cut short, because a rule restated in new words drifts. Wherever a line says less than its rule, the standards win.

- **SYNC-1** Every local change and its outbox entry are written in one Dexie transaction, and nothing inside a Dexie transaction awaits the network.
- **SYNC-2** Mutations express intent, never whole-row overwrites.
- **SYNC-3** The intent reducer in src/shared is the only definition of what each intent does; the client and the server both call it.
- **SYNC-4** Every mutation carries a client-generated UUIDv7 mutationId, and the server applies each mutationId at most once.
- **SYNC-5** The sync_state version bump and the data writes share one SQLite transaction, and every row the transaction changes is stamped with the new version.
- **SYNC-6** Synced rows are soft-deleted (is_deleted = 1) so pulls return tombstones; they are never hard-deleted.
- **SYNC-7** Server-Sent Events carry no row data, only a signal to pull.
- **SYNC-8** After a pull, unsent intents are re-applied on top of the server's rows (rebase).
- **SYNC-9** A rejected mutation leaves the outbox and is shown in the UI; it is never retried forever. Network errors and 5xx responses retry with backoff; a 4xx response or a rejected result does not.
- **SYNC-10** Mutation shapes stay backward compatible: add optional fields, but never rename or remove one.
- **SYNC-11** Every sync change ships with tests: Vitest for the reducer and the client, server tests against a real SQLite database, and the Playwright offline scenarios still pass.

## What the code has taught us

- **One spelling.** Lowercase UUIDv7 IDs, and instants with three fraction digits. Temporal's default `toString()` drops trailing zeros from the fraction (`.500` becomes `.5`, and a whole second loses it all), so write `toString({ fractionalSecondDigits: 3 })` or `Date#toISOString`, and test any code that writes an instant with a whole second.
- **Use what the schema returned.** It trims names and notes and drops unknown fields, so apply and store its output, never its input. That output is frozen, and what applyIntent builds isn't, so nothing may count on a write throwing.
- **Only the server's answer is final.** On a client, applyIntent's refusal is a preview: after a push whose answer was lost, the pull brings the item back and replaying AddItem on it is item-exists, while the server will answer duplicate. Replaying any other intent on its own result is no change. Both were tried in the prototype. An entry leaves the outbox on the server's result alone (SYNC-9).
- **The caller names the actor.** An intent never says who made it.
- **Lists and limits only grow.** The categories, the reasons and the field limits are in rows and outboxes already. Growing them is safe for the server, which reads old intents and old rows. It isn't yet for a phone on an older version, which meets a newer server after every deploy, and whose item schema refuses a key or a length it doesn't know. Step 2.4 decides how a pull is read.
- **A new intent needs a case.** applyIntent's switch has no default branch, so an intent added to the union fails the typecheck (TS2366) until it has a case. It also needs a row in the overview's What each intent does and a test for each cell of that row.
- **The clock lint has gaps.** src/shared's lint refuses the usual reads of a clock or a random source, but not `const { now } = Date`, `globalThis.Date.now()` or a `Date` under another name. A time comes from the intent's occurredAt because the code is written that way, not because the lint stops it.
- **A page ends where a version ends.** The pull's cursor is a version, and each pull starts above the last version the one before it saw, so a page that stopped inside a version would make the next pull skip the rest of it. So the repo's page holds at least the page size when that many rows are waiting and runs on to the end of the last row's version, which can make it longer than the page size, by fewer rows than that version holds. Test paging with page boundaries inside versions, and with the loop a client runs.
- **A version in a query string is matched as digits.** z.coerce.number() reads '' and ' ' as 0, which would turn a client's bug into a pull of everything, and Number() reads '1.0' as 1, so since must be digits alone, with no sign, space, fraction or leading zero, no larger than the largest safe integer, and given once: Hono's validator hands a repeated one over as an array.
- **The cursor and hasMore come from the rows.** A push takes a version even when it changes no item, so sync_state's counter can sit above the newest row for good, and the cursor is the page's last version, or since for an empty page. hasMore asks the rows whether one is above the cursor, because a page runs on to the end of its last version, so its length can't say, and only a test with a page of exactly 500 catches a guess from it.
- **An unreadable mutation costs only itself.** SYNC-9 never retries a 4xx, so after a rollback a batch refused whole for one newer intent would strand the outbox: pushRequestSchema puts null in that entry's place, for the push to answer as rejected with invalid-mutation. The cap counts every entry, readable or not, so test it with 26 unreadable entries. The push never records a null: it may carry no mutation ID, and once a newer image can read it, a retry applies it.
- **A batch is capped so its largest fits.** A full batch of 25 of the largest mutation, an AddItem at every limit with a name and notes of control characters, which JSON writes in six bytes each, takes 93,690 bytes of the 100 KiB the server takes: 27 would fit, and 28 wouldn't. sync.test.ts fails when the cap or a limit in fields.ts grows, or AddItem gains a field, but not when a new intent is larger, so work the batch out again for any of them.
- **The database is the last gate.** The shared schemas are the first, and the only one for the limits that grow, such as a name's length, the categories and the reasons, because SQLite can't change a CHECK without rebuilding the table (DATA-12). The tables' CHECKs refuse only what can never be right, which catches a bug, not bad input: better-sqlite3 binds undefined as NULL without a word, so a rejected result that lost its reason reaches the CHECK, which refuses it. The repo trusts the rows it reads back and doesn't parse them with Zod, because only it writes them, and after a rollback an older image's schema would refuse a newer category on every pull. The push doesn't parse either: after a rollback it checks off rows a newer image wrote, and only a test that does so catches a parse before the write.
- **A change is told by identity, never by time.** applyIntent hands back the item it was given for no change, and repo.getItem builds a new object on every read, so the push stores an item only when `outcome.item !== item`, and no change keeps its row's version. Two taps can carry the same millisecond, so a comparison of updatedAt drops a change, which only a change made at the very instant of the last one shows: test each kind of change that way, because a check-off alone also moves the status.
- **A retry is told by its mutation ID, one mutation at a time.** The push looks each ID up as it reaches it, so an ID that comes twice in a batch is applied, then duplicate, where a lookup of the whole batch first would run both through applyIntent and fail on the second record. A recorded rejection is answered again with its recorded reason, even one this image doesn't know, because its first answer may never have arrived (SYNC-9).
- **A push rolls back whole.** The bump comes first in the transaction and nothing is caught, so a database error takes back the version with every write and reaches the caller, never as a rejection (OBS-3). A temporary trigger that raises ABORT before one insert tests it with the real repo, and only that test and the retry after it catch a push with no transaction, or with the bump outside it.
- **One instant per push.** The clock is read once, before the transaction, so every record of a batch carries the same processed_at. A test clock that moves on at each reading, and notes whether a transaction is open, shows a reading anywhere else.
