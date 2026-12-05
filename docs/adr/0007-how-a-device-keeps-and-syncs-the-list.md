# ADR-0007: How a device keeps and syncs the list

Dec 4, 2026 · Ethan

## Status

Accepted

## Context

ADR-0005 chose the design: every client writes to its own Dexie database first, records each change as an intent in an outbox, pushes the outbox for the server to apply each mutation once, pulls every row changed since its cursor, and re-applies its unsent intents on top. It said what a device does, before any of the client existed, but not how a device keeps the list while it does it.

Build-plan step 2.4 built the client in five pull requests, #31, #32, #34, #35 and the one that adds this record. Building it showed that the design leaves choices open that lose a change, or show a wrong list, when they're made the obvious way:

- A push's answer can be lost after the server has applied it. The retry is answered duplicate and the entry leaves the outbox, but by then the device may have replayed the change on top of someone else's later row.
- A check-off whose entry leaves the outbox as soon as its push is answered leaves the old row on the screen until the pull brings the server's.
- A phone keeps its version of the app until Reload is tapped, so after every deploy it reads a newer server's rows and answers.
- SYNC-9 says a 4xx isn't retried, but not what the device does with the changes waiting behind it.
- Every intent names the device it came from, and the server takes the user from the request's identity, but nothing said where a device gets either name.

## Decision

A device keeps the list in one Dexie database, homehub, and syncs it this way:

- **The server's rows are kept apart from what the screens read.** serverItems holds the server's rows as the last pull left them, tombstones included. items holds what the screens read, which is always those rows with the outbox replayed on top, without the deleted ones. One function writes items, for the items that a change, a pull or a push's answer touched, in the same transaction as that write.
- **A push's answers are settled only with a finished pull.** They wait in memory, and the pull's last page settles them in its own transaction: each answered entry still in the outbox leaves it, a refused one goes into rejected with the server's reason, and the screens' rows for their items are rebuilt from the rows the pull brought. A pull that fails leaves every entry to go again, and the server applies none of them twice (SYNC-4): it answers one it applied as duplicate, and one it refused with the same reason. A page is stored only on the cursor it was asked from, so a slower tab never moves the cursor back.
- **A pulled row is read loosely and kept whole.** Each field's type is checked alone, with no limit, pattern or list, and a field this version doesn't know is kept. Only a row the device can't use at all, such as one with a third status, is refused, and that stops the sync with the row's page unstored, so the cursor never skips it.
- **A 4xx or an answer this version can't read stops the sync until Try again; a 5xx and no answer back off.** A stop leaves every unsent change in the outbox, and nothing syncs until Try again or a restart. A 5xx, or a request with no whole answer in 15 s, is tried again after 1, 2, 4, 8 and 16 s, and then every 30 s.
- **A device is named once, by its user.** Its first sync asks the server who the user is and keeps the short name. Its device name, such as alex-phone, is to be asked for once, on first use, by step 2.6's screens, and kept. Until the device has both, every change is turned down as not-set-up and nothing is written.

## Alternatives considered

**One items table**, written by each change and by each pull, as ADR-0005's picture of a device suggests. It can't be rebased. After a SetQuantity that the server applied while its answer was lost, and someone else's later change to the item, the pull brings the newer row, the replay puts the unsent quantity back on top, the next push is answered duplicate and the entry leaves the outbox, and the table keeps the replayed quantity until the item changes again, because no pull before then holds that row. A refused change would leave its guess behind the same way, and a refused AddItem a row the server never had.

**Replaying on every read, with no screens' table.** Each screen's query would read serverItems and the outbox and replay one over the other. The replay would then run in every query, over the whole list, each time either table changed, instead of once, in the write, for the items the write touched. And a read would see a page that's stored but not yet settled unless every query read both tables in one transaction. With the screens' table, a read is one table, and the test databases check after every test that it is exactly the replay.

**Settling a push's answers at once**, as each batch is answered. A check-off would flicker: its entry would leave the outbox before the pull brought its row, so the screen, rebuilt from the old row, would show the item unchecked until the pull. A pull that then failed would leave the screen that way until the next sync.

**Reading a pull with the shared item schema**, as the server reads what it stores. A newer server's new category would make the page that holds it unreadable, and so stop the sync on every phone that hasn't reloaded since the deploy, and the schema would drop a new field, which the phone couldn't get back once its cursor had moved on.

**Setting a refused batch aside**, moving its entries into rejected and going on. A 4xx to a whole batch says that the app or the login is wrong, not the changes, so a bug of the app's own could empty a whole outbox into the rejected list, and changes the server would take after a fix would be lost. A mutation the server can't read already costs only itself, because the push answers it as rejected in its place. For an answer the app can't read, what helps is a reload, never a guess.

## Consequences

- **The database's name and version 1 are frozen** from the merge that starts the data layer on our devices, as a migration is (DATA-4). A change is a version 2 beside version 1, never an edit of it, and grocery-db.test.ts holds the name, the version and every table, key and index as literals.
- **Every write to serverItems or the outbox rebuilds the screens' rows for the items it touched, in the same transaction.** The test databases check after every test that items is exactly the replay, so a test arranges its rows and entries that way too.
- **A tap shows at once and stays.** The screens' row changes in the tap's transaction, and the server's row replaces it only once the pull has settled the push.
- **A stopped sync needs a person.** Step 2.6's screens are to show why it stopped, with Try again, and how many changes wait and since when; until then, no screen says so. A phone that meets an answer it can't read needs a reload.
- **A newer server's rows reach older phones whole.** The screens decide how to show what this version doesn't know, such as listing an unknown category under Other, and the lists and limits only grow.
- **A device can't change the list until its first sync has reached the server and its user has named it.**

I'd come back to this if:

- Step 2.8's real trip shows a change lost, or a list that's wrong after a sync.
- A device's outbox grows long enough, after days offline, that rebuilding an item's row is slow.
- A newer server has to send something an older device can't keep whole.
