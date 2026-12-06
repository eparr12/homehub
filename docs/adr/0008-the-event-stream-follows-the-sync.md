# ADR-0008: The event stream follows the sync

Dec 5, 2026 · Ethan

## Status

Accepted

## Context

ADR-0005 has the server send every device a "pull now" event after a change, and ADR-0002 chose Server-Sent Events to carry it, in part because browsers reconnect to them on their own. Build-plan step 2.5 built the stream in two pull requests, #37 and the one that adds this record, and its trials showed that browsers do so after one kind of break only:

- After a network error, or when the server ends the stream, a browser's EventSource asks again a few seconds later, on a timer of its own.
- After any answer but a 200 it gives up for good. By its source, Tailscale Serve answers 502 while the container restarts, which every deploy does. In a trial behind a stand-in for Serve, a bare EventSource asked again three seconds after its stream ended, got the 502, and never asked again.

So a stream left to the browser would last until the first deploy. The wall stays open for weeks, and nothing on it would show that its stream had gone: the 30-second heartbeat's pull would still bring every change, up to 30 seconds late.

## Decision

The app, not the browser, decides when a device holds a stream, and the stream follows the sync:

- **Only a sync that went through opens a stream**, when the device holds none, its page is visible and its last stream opened at least 5 seconds before. Nothing else opens one: the stream has no timer and no retry of its own.
- **Any error closes the stream for good.** The app never leaves a broken one to the browser. A stream that had opened asks for a sync as it closes, and that sync, once one goes through, opens the next.
- **A stream asks for a sync as it opens and on each `changed` event**, and the app reads no event's data (SYNC-7).
- **A hidden page holds no stream**, and forgets when its last one opened, so the first sync once it's visible again opens one at once.

## Alternatives considered

**The browser's own reconnecting**, as ADR-0002 expected. It ends at the first answer that isn't a 200. And after a network error it asks on its own schedule, whatever the sync's backoff says (ADR-0007), so a server that's down would be asked from two places.

**A retry timer for the stream**, with a backoff of its own. That's a second schedule beside the sync manager's, to keep in step with it and to test. A device whose login isn't allowed, or whose sync has stopped, would go on asking for streams. With the stream following the sync, a server that's down gets the sync's requests and no others.

**A new stream at once after each break.** A server, or something in front of it, that opens streams and drops them would then get a stream and a pull from every device, round and round. The 5 seconds are for that case.

**A transport that reconnects by itself**, such as SignalR, which ADR-0002 turned down. Opening the stream again takes about a hundred lines beside the sync manager, which isn't worth a dependency or going back on ADR-0002.

## Consequences

- **ADR-0002's decision stands**, and so does ADR-0005's nudge. ADR-0002's remark that browsers reconnect on their own holds after a network error only, and this record is where that's written down.
- **After a deploy, a device's stream is back with its first sync that goes through.** In a trial with the server down for four seconds, that was three seconds after the server. Until then the device hears no event, and the heartbeat's pull covers the gap.
- **A stream that breaks within 5 seconds of its opening isn't replaced until a sync goes through after those 5 seconds**, which is usually the heartbeat's, up to 30 seconds later.
- **Each opening costs one pull**, because a change may have committed after the device's last pull and before the server held its stream. A device's own change costs one more pull too, which brings nothing: the server tells every stream of a push, the pushing device's included.
- **A device whose syncs fail or have stopped holds no stream**, and neither does a hidden page.
- **The 30-second heartbeat stays** while a stream is open, because a stream that dies without an error tells nothing.

I'd come back to this if:

- Step 2.8's real trip, or daily use, shows changes arriving late more often than a heartbeat explains.
- Tailscale Serve answers a restart in a way that a browser's EventSource retries.
- Something needs the stream while its page is hidden.
