# ADR-0009: An item's name and category change by their own intents

Dec 22, 2026 · Ethan

## Status

Accepted

## Context

ADR-0005 records each change as one of six intents: AddItem, MarkPurchased, NeedAgain, SetQuantity, EditNotes and DeleteItem (SYNC-2). None of them changes an item's name or its category. Build-plan step 2.6 built the edit sheet for the quantity and the notes, and left a slip in the name or the aisle to be fixed by removing the item and adding it again.

A typo came the first evening. And the add form starts at the first category, Produce, so an item added in a hurry under the wrong aisle is as easy a slip.

## Decision

An item's name and its category change by two more intents, and never by one that carries the row:

- **RenameItem carries the new name**, under nameSchema, as AddItem's does, and **SetCategory carries the new category**, a key of the fixed list.
- **Each has SetQuantity's rules.** The value the item has is no change, so the reducer hands back the item it was given. Any other value is set, with updatedAt, on a needed item and on a checked-off one, which stays checked off. A deleted item is item-deleted, and no such item is item-not-found. Values are compared exactly, so a name that differs only in a capital letter is a change.
- **The edit sheet sends one intent for each field that differs from the item**, in the fields' order: the name, the category, the quantity, then the notes. A field left alone sends nothing, so it never overwrites another device's change to that field.
- **When two devices rename one item, the later sync wins**, as on any field: changes apply in the order the server receives them (ADR-0005).

## Alternatives considered

**Names fixed for good, with Remove and an add again for a slip**, as the sheet had it. The item gets a new ID, and with it loses who added it and whether it was bought, and the other phone's unsent changes to it are refused as item-deleted.

**One EditItem carrying every field.** That's the whole-row overwrite that SYNC-2 rules out: a phone that saves a new name after another phone has checked the item off, or changed its quantity, sends the old values back with it.

**A Save that removes the item and adds it again behind one button.** It loses the same things as Remove and an add: the ID, who added the item, whether it was bought and the other phone's unsent changes. It only hides the losses behind one button.

## Consequences

- **SYNC-2 lists eight intents**, and the overview's What each intent does has a row for each.
- **No app sends either intent before its server knows it.** The app and the server ship in one image, so a device gets the version that sends them from a server that reads them.
- **After a rollback, an older server refuses either one as invalid-mutation**, because it can't read it. The change costs only itself, and shows among the refused changes as one the server couldn't read.
- **A bought item can be renamed**, which Phase 4's catalog of staples, ranked by how often we buy them, must allow for.

I'd come back to this if:

- Phase 4's catalog needs a rename to carry an item's purchases over to its new name.
- Two of us renaming one item at once turns out to lose a name we meant to keep.
