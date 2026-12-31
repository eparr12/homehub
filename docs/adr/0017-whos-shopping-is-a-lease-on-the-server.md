# ADR-0017: Who's shopping is a lease on the server

Dec 30, 2026 · Ethan

## Status

Accepted

## Context

Build-plan step 4.4 puts a banner on the wall while one of us is at a store, so that whoever is at home calls with what's urgent. Since step 4.3, the phone keeps a trip of its own. It works with no signal, and no other device hears of it.

In the store the phone loses its signal, often for the whole trip. So the wall can't go by whether the phone is there.

And a trip gets forgotten: the phone goes into a pocket without Done shopping, or its battery runs out. Nobody may have to tidy up a session that was left on.

## Decision

- **A session is a lease, kept on the server.** It runs out two hours after its start, and again two hours after each push of the phone that started it, whatever comes of that push's changes. So one that nobody ends goes by itself.
- **The shopper's phone is known by its login and its device name together.** The wall is signed in as one of us, and what's added on it says nothing of the phone in the store.
- **There's one session at a time for the two of us.** A start takes the place of whatever is on, so when we shop at two stores at once, the wall names the later one.
- **A session runs out by the server's clock, as a pull reads it.** Nothing ends it at that moment: no timer, and no event. One that has run out stays over, also when the phone's next push comes.
- **The phone makes the session's ID (TS-9).** So it can end one whose start it never got an answer to, and an end that comes late never ends a later session.
- **Every pull brings the session whole**, with no cursor, no version and no tombstone, because there's one at the most. It has the ID, the store and when it runs out, and nothing about who or which phone.
- **Nothing checks that its store is there**, as nothing does for an item's (ADR-0016). A phone can start at a store that it hasn't sent yet.

The devices' half, in a pull request of its own, builds four things on that:

- **A start is asked for once, and never queued.** One that came late would put up a banner for a trip that's over. The phone's own trip starts with or without it.
- **An end waits on the device until the server has heard of it**, because often there's no signal where a trip ends.
- **We're home, on the wall, ends the session and leaves the phone its trip.**
- **A device lets go of a session by its own clock too**, once the time that the pull gave has passed. So a wall that can't reach the server doesn't keep the banner up.

## Alternatives considered

**The phone's own connection**, such as its event stream: the banner would be up for as long as the phone holds one. That takes no table and no route. But a phone holds a stream only while its page shows (ADR-0008) and it has a signal, so the banner would go as the phone goes into a pocket, or at the store's door.

**A pull that renews.** The design had the lease run from the shopper's last sync, and most syncs are pulls. But a pull is a GET, which may change nothing (SEC-4), and it doesn't say which device asks.

**A heartbeat of its own**, a request every few minutes for as long as the trip is on. But a phone in a pocket sends nothing, and one that's in use renews the lease with each check-off already.

**The start as an intent in the outbox.** It would work with no signal, as every change to the list does. But the outbox sends a change however late it is, and a start that's late is worse than none.

**The trip as a synced row**, with a cursor of its own, as the staples and the stores have. Every device could then show every trip, the old ones too. But nothing asks for an old one (GEN-5), and a lease that runs out changes no row, so no cursor would ever bring that.

**One session for each of us.** When we shop at two stores at once, the wall could name both. But that's rare, and the banner would need room for two, and a We're home for each.

**The server making the ID**, as it does for an uploaded photo. But a phone that got no answer to its start then doesn't know which session to end, and an end that names none ends whatever is on.

**A timer that ends a lease and tells the devices.** The banner would come down on the second. But the timer has to be set again at each renewal and after each restart, and every deploy restarts the server. The wall pulls every 30 seconds in any case, so without a timer the banner outlives its lease by about half a minute.

## Consequences

- **Whoever shops for more than two hours with no signal loses the banner**, and it doesn't come back once the phone's changes arrive.
- **A phone that goes on changing the list at home keeps the banner up**, until Done shopping or We're home.
- **An end that overtakes its own start leaves the banner up**, until We're home or for the two hours. The end finds nothing to end, and the start comes after it.
- **After a rollback, a phone's trip starts and the wall isn't told.** The older version doesn't have the routes, so it answers a start with a 404. The table keeps its rows, so a session that was on is still on once the newer version is back, unless it has run out by then.
- **The rows are never deleted.** It's a few a week, and they say when we shopped. They're in the database and its backups alone: the log says who started or ended a session and when, and never where (SEC-7).

I'd come back to this if we often shop at two stores at once.
