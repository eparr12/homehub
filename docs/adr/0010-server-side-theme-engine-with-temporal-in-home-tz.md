# ADR-0010: Server-side theme engine with Temporal in HOME_TZ

Dec 23, 2026 · Ethan

## Status

Accepted

## Context

The wall and both phones show a theme, for the season or for a holiday, and count down to the holidays that come next. Both follow the calendar, and what day it is depends on a time zone: at 9 PM on Halloween in New York, UTC's date is already November 1. The server's container runs on UTC, and a phone on the time of wherever it is.

ADR-0002 runs the server on Node 26, which has Temporal and the time zones' rules built in. Safari has shipped Temporal only since version 27.3, released on Dec 14, 2026, and the web code doesn't call it.

The overview had the table of rules, and said that the highest-priority active one wins. It left open whether a season can win over a holiday, and which of two holidays wins at one priority when their windows overlap.

## Decision

The server works the theme out, with one pure function of an instant, the rules and a time zone: resolveTheme, in src/server/features/themes/engine.ts. It answers which theme shows, which three holidays come next, and when to ask again.

- **Its dates are local dates in the home's zone, HOME_TZ**, never UTC's and never a device's. The instant becomes a Temporal.PlainDate first, and every comparison after that is between PlainDates. The function reads neither the clock (TS-8) nor the config.
- **The rules are data.** Each has a key, a priority and a day that comes every year: a fixed date, the nth weekday of a month, or the Western Easter Sunday.
- **A season starts on its day and lasts until the next one starts**, so it has no lead or trail days. The current season is the one whose day came last, today's included.
- **A holiday can show on its own day, on its lead days before it and on its trail days after it.**
- **One rule wins** among the current season and the holidays that can show: the higher priority; then a holiday over a season; then the earlier day, so that a holiday keeps its trail days once the next one's lead days have begun; then the key that sorts first by code unit. So a holiday below the season's priority is counted down to and never shows its theme.
- **A holiday's own day still counts as upcoming**, so that the countdown can say that it's today.
- **The answer changes only at a local midnight.** The next midnight is worked out from the next date, never as 24 hours later, because a day has 23 or 25 hours when the clocks change.

## Alternatives considered

**Working it out in the browser.** A phone in another time zone would switch at its own midnight, not at home's. And a browser that's a few weeks out of date may have no Temporal: Safari has had it only since 27.3.

**UTC dates.** They'd end Halloween at 8 PM on Halloween night.

**A date library.** Node 26 has Temporal, so it would be a dependency for what the platform already does (GEN-9).

**A job that sets the theme at midnight.** Once the host has slept through a midnight, it shows yesterday's theme until the next one. A function of the instant is right whenever it's asked.

**Holidays written into the code.** A new holiday, or one more lead day, would then be a change to the engine. As data, it's a row (build-plan step 3.2).

## Consequences

- **The engine trusts its rules, so step 3.2 checks each one where it reads it (TS-5)**, and hands over only those that are on. Some wrong numbers throw, but others pass without a word: month 13 comes back as December, and the fifth Monday of a month that has four as the first of the next month.
- **Step 3.2's config has to refuse a bad HOME_TZ as the server starts (SRV-9).** A zone that Temporal doesn't know throws a RangeError, but only once the engine is asked. And `-05:00` is taken as a zone, one with no daylight saving, as EST is.
- **Only the server knows the next theme.** A device that's offline at midnight keeps the last one until it reaches the server again.
- **No rule can name the last weekday of a month**, such as Memorial Day's Monday, because the engine counts to the fourth, which every month has. A holiday like that needs one more type of date.

I'd come back to this if:

- A device that was offline at midnight turns out to show the wrong theme often enough to matter.
- A theme has to change at another time than midnight, such as at sunset.
