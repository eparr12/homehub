# ADR-0009: An item's name and category are fixed once it's added

Dec 22, 2026 · Ethan

## Status

Accepted

## Context

ADR-0005 records every change as an intent, and its six intents are the only changes a device can make. AddItem and DeleteItem add an item and remove it; MarkPurchased, NeedAgain, SetQuantity and EditNotes change whether it's bought, its quantity and its notes. None changes a name or a category. Build-plan step 2.6 asked for a sheet that edits all four: the name, the category, the quantity and the notes.

## Decision

**The edit sheet changes the quantity and the notes, and removes the item.** It shows the category as text, and the name in its heading. A wrong name or category is put right by removing the item and adding it again.

## Alternatives considered

**Two new intents, such as RenameItem and SetCategory.** SYNC-10 allows them: a new intent adds to the union and renames or removes nothing. But they're a change to the shared reducer, the intent schemas, the server's push and the stand-in server, each with its tests (SYNC-11), inside a step that builds screens. And the server has to know an intent before any app sends one, or it refuses each as invalid-mutation, as an older image would after a rollback while a phone still runs the newer app.

**A Save that removes the item and adds it again behind one button.** It looks like an edit, but it gives the item a new ID, so another device's change to the old one, such as a check-off on its way, lands on a removed item. And it's two intents, which can go through by half: the server can take the removal and refuse the addition, and the item is gone.

**Writing the row over** with whatever the sheet holds. SYNC-2 rules it out: two devices' edits would overwrite each other instead of merging as intents do.

## Consequences

- **A typo costs a removal and an add**, with the quantity and the notes typed again.
- **The sheet shows the category as text**, so nothing on it suggests that the category can change. A category this version doesn't know shows as Other, as the list shows it.
- **Either intent can still be added later**, with no migration: an intent is a new member of the union with a case in the reducer, and the database stores an item's name and category already.

I'd come back to this if:

- Daily use, or step 2.8's real trip, shows a name or a category being put right often.
- A later step gives items a field that has to change in place, such as Phase 4's store, which would bring an intent of its own anyway.
