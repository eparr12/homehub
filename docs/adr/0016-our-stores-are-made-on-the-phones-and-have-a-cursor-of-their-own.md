# ADR-0016: Our stores are made on the phones and have a cursor of their own

Dec 30, 2026 · Ethan

## Status

Accepted

## Context

Build-plan step 4.3 puts a trip in the order of the store's aisles. So something has to know the stores that we shop at, the order in which each has its aisles, and which store an item is for. Every device needs that, with a signal or without: the store is where we find out that an aisle is somewhere else, and often there's no signal there.

Where a family shops says something about where it lives, and this repo is public (GIT-7).

A device gets the list's rows by one cursor and the staples by another, because an app drops what it doesn't know from a pull's answer, and moves its cursor on all the same (ADR-0013).

## Decision

- **A store is made on a phone and synced like the rest.** AddStore, RenameStore, SetAisleOrder and DeleteStore go through the outbox, each with the store's ID as its itemId. No store of ours is in a migration, a setting or a test.
- **An aisle is one of the twelve categories.** A store's order is a list of them, each once at most. It may leave some out, and an empty one keeps the categories' own order.
- **An order is one value, read and replaced whole.** It's one column, and SetAisleOrder carries all of it.
- **An item is for one store, or for any.** SetStore says which, with null for any store. Without a storeId it's refused, because a store that a bug left out must not take an item's away.
- **Nothing checks that an item's store is there**, neither a foreign key nor the push. A push that broke a key would fail as a whole, and so would each retry, with all of that device's later changes stuck behind it. So an item can name a store that was refused or removed. The screens read that as any store, so that no trip hides the item.
- **A removed store is a tombstone (SYNC-6)**, and its items stay as they are.
- **The staples know nothing of stores.** A bought item that goes back on the list keeps its store.
- **The stores have a cursor of their own**, for ADR-0013's reason. A pull that sends storesSince also gets every store changed after that version, and where the next pull of them starts. It has no pages of them, because there's a handful. A pull that doesn't send it gets no stores, and nothing new but the storeId of an item that's for one, which an older app keeps and doesn't read.

## Alternatives considered

**Stores in a migration, or in .env**, as the holidays and the birthdays are. A migration is in this repo, for anyone to read. The .env isn't, but it changes only at the host, with a restart, and an order has to change in the store.

**Routes of their own that need a connection**, as the photos have. They'd take no intent, no outbox and no cursor. But often there's no signal where an order changes, and a change that has to wait until we're home is one that's forgotten.

**A row for each aisle**, with its place. The database could then check each one. But an order is only ever read and replaced whole, so each change would write every row, and each row would need a version and a tombstone of its own.

**An intent for each aisle that moves.** Two of us could then each move one with no signal, and both would hold. But what comes of two moves together is an order that neither of us has seen, and a whole one is twelve words at most.

**Learning the order from the order of our check-offs.** Nobody would have to enter one. But a check-off says when someone tapped, not where they stood: several come at once at the end of an aisle, and one thing that's forgotten sends us back across the store. The times are in the rows, so a later step can still propose an order from them.

**Several stores for one item.** It would say that we buy a thing at two stores and not at a third. But one store or any says nearly all of it, and a list needs a rule for two of us who each change it with no signal.

**A store on the staple**, so that a tap on the wall's grid adds an item for its store. But a staple is counted from what we buy, and a tap on one that's under Bought puts the item back with its store already. Nothing asks for more yet (GEN-5).

## Consequences

- **The later order wins, whole.** When two of us change one store's order with no signal, the one that syncs later replaces the other's, and never mixes with it.
- **An item can name a store that's gone.** It's then for any store on every screen, until someone gives it another.
- **A rollback can take an item's store off the devices.** An older image doesn't know the column, so it leaves the store in the database but out of its answers. An item that changes while one runs comes to the devices without its store, and stays so on them until it changes again, because their cursor is past it, though the server still has it. Such an item shows at every store and is missing from none, so I accept it.
- **The stores themselves come through a rollback.** An older image answers a pull with none, so a device keeps the ones it has and asks from the same version once the newer image is back. But it can't read a change to a store, or an item's SetStore, so a change that goes out while one runs is refused, and shows as one that didn't go through. An item that's added for a store meanwhile is for any.
- **A store's name lives in the database and its backups alone**, and on our devices. The logs count the stores and never name one (SEC-7).

I'd come back to this if:

- An aisle needs more than a category.
- We buy one thing at two stores but not at a third.
