# ADR-0013: The staples catalog is counted on the server and has a cursor of its own

Dec 24, 2026 · Ethan

## Status

Accepted

## Context

Build-plan step 4.2 puts the staples that we buy most on the wall, one tap each. So something has to know what we buy, how often and when last, and every device needs it, with a signal or without.

The list's rows nearly say it already. Every item that we've checked off is still there with the time of its check-off, a removed one too. But an item that's put back on the list loses that time, so one that we buy again and again as the same item shows its last purchase at most.

A device gets the list's rows by one cursor, the version up to which it has every change (ADR-0005). An app drops what it doesn't know from a pull's answer, and moves its cursor on all the same.

## Decision

- **A staple is a name that we've bought, in any letter case.** It's a row of catalog_items, with how often and when last, and the spelling and the category of the last time. Nothing cleverer joins two names: Egg and Eggs are two staples.
- **Only the server counts.** A check-off is a purchase of the item's name, counted in its push's own transaction, so every device has the same numbers. Its time is the tap's, or the push's when the device's clock runs ahead.
- **One trip counts once.** A check-off less than 12 hours from the staple's last one, before it or after, adds nothing, because two of us can each check off a carton, and a check-off can be taken back and made again.
- **Putting an item back on the list, or removing it, takes no purchase back.** A check-off by mistake counts as one, which hardly moves the ranking.
- **A bought item that's renamed takes its purchase along.** ADR-0009 said I'd come back to it for this, but RenameItem is enough as it is: the push has the item from before the rename and from after it.
- **The catalog starts with what we've bought so far.** Its migration counts the list's bought items, the removed ones too, by the same 12 hours, so the catalog is of use from its first day.
- **The staples have a cursor of their own.** A pull that sends catalogSince beside since also gets the staples changed after that version, and where the next pull of them starts. A pull that doesn't gets the answer it always got.

## Alternatives considered

**One cursor for both**, with the staples synced like the items, as the build plan had it. An app from before the catalog can't read a staple, and would move that one cursor past it, after which nothing would ask for it again. Every phone runs such an app until someone taps Reload, and every device does after a rollback.

**Each device counting from its own rows.** Every device has every item, so this takes no table and no second cursor. But a row holds one purchase at most, and none once its item is put back on the list. Two versions of the app could count one list differently, too, and what we pin or hide has to sync in any case.

**A row for each purchase**, with its own time. The counts could then be made again by any rule. But the list's rows nearly are that table, so a later migration can count them another way, as this one does, and nothing asks for a single purchase yet (GEN-5).

**Matching names by more than letter case**, such as plurals, accents or near spellings. It would join Egg and Eggs, but also two names that are two things to us, and a count that's been joined can't be taken apart. Renaming a bought item moves its purchase to the right name instead.

## Consequences

- **A check-off made without a signal counts once it has synced**, at the time of the tap.
- **What's bought while an older image runs, after a rollback, isn't counted**, because that image knows no catalog, unless the item is renamed later. Everything else goes on once the newer one is back.
- **A staple knows only when it was last bought.** So one that loses that purchase to a rename, and has others, keeps the time. A rename that's taken back can leave the name one purchase short, and a check-off that syncs late can count a trip that was counted already.
- **One ID can name an item and a staple.** SQLite makes no UUIDv7, so the migration gives each staple the ID of the item that was bought last, and nothing may look for both in one place.
- **The database now holds a history that nobody can type in again**, as we could the list. That gives issue #4, the nightly backup, more weight.

I'd come back to this if:

- The grid keeps offering what we don't buy.
- One thing sits in it under two names.
- A step needs each purchase's own time.
