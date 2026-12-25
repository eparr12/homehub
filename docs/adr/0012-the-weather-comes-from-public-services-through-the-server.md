# ADR-0012: The weather comes from public services, through the server

Dec 25, 2026 · Ethan

## Status

Accepted

## Context

The wall is in our entryway, the last thing we see on the way out, so it should say what it's like outside: the hours to come, the warnings for where we live, and when the light is good for photos.

Everything that HomeHub has held so far came from us. The weather has to be asked for, and until now the server has never asked anyone outside for anything. Three things narrow how it can:

- **A page may reach its own origin only** (SEC-8), so that a script that got in couldn't send anything out.
- **A forecast is for a place, and the place is where we live.** The repo is public, and so is every pull request (GIT-7).
- **HomeHub costs $0 to run**, and I want to keep it for years, so every account and key is one more thing to look after.

## Decision

The server asks the National Weather Service, and the app asks the server.

- **The forecast and the warnings are the National Weather Service's**, from its API at api.weather.gov. [Its page](https://www.weather.gov/documentation/services-web-api) says that the data is open and free to use for any purpose, and asks for no account. It's also [the service that issues the country's warnings](https://www.weather.gov/about/), so they come from their source.
- **The server asks, and no page does.** A job asks for the warnings every 2 minutes and for the forecast every 30, and GET /api/weather answers what it has. So the policy stays as it is, and the home's location stays on the host.
- **Where home is, is a setting, HOME_LOCATION.** I put the real one into the host's .env by hand, and it never goes into a test, a doc, a log, a commit or a pull request. The Washington Monument, 38.89,-77.04, stands in for it. The server rounds it to two decimals, about half a mile, before it asks anyone.
- **"Now" is the forecast for the hour that goes on**, not a weather station's reading, which can be an hour old and miles away.
- **The weather is kept in memory alone.** A server that starts again asks again within seconds, and from build-plan step 8.2 the wall keeps a copy of its own, so a table would add nothing.
- **The words tell the condition**, such as Chance Light Snow, and not the icons, which the API calls deprecated.
- **The server works out the light by itself**, from [NOAA's equations](https://gml.noaa.gov/grad/solcalc/calcdetails.html).

## Alternatives considered

**Open-Meteo.** It takes no account, and it's free for non-commercial use, up to 10,000 calls a day, with a credit that links to it. But it has no official warnings, which are the part that the wall must not miss, so the Weather Service would be asked anyway.

**A service with a key or an account**, such as OpenWeather's One Call API, which has national warnings and 1,000 free calls a day on a subscription of its own, or Apple's WeatherKit, which comes with a membership in its developer program. Each is a secret to keep and a bill that can start, for what the Weather Service gives away.

**A widget from a weather site.** It's someone else's script in our pages, which SEC-8 is there to keep out, and it wouldn't wear our themes.

**The page asking by itself.** The policy would have to allow a second origin, every device would have to be told where home is, and each would ask on its own.

**A package for the sun**, such as suncalc. It's small, has no dependencies and knows the golden hour, and GEN-9 would let it in. But it would be a runtime dependency for about a hundred lines of published equations, which our tests hold to the Weather Service's own times.

**The Weather Service's sunrise and sunset**, which come with its answer about a place. They say nothing of the golden light, and they can be the day before's, because that answer may be kept for a day on its way: on Dec 25, 2026 one still had Dec 24's. While the service is down, there would be none.

## Consequences

- **It covers the United States alone.** For a place outside, the API refuses both, with a 404 for the forecast and a 400 for the warnings. A longitude without its minus sign is such a place, and only the log says so.
- **It may take a key one day.** The API asks each client for a User-Agent that names it, and its page says that an API key will replace this in the future. The key would then go into .env, beside the location (SEC-1).
- **The forecast grows old while the Weather Service can't be reached.** The last answer stays, with the time that it was asked for, and from step 8.2 the wall says how old it is. The light goes on without it.
- **The Weather Service learns where home is, to about half a mile, and not which repo asks.** Nobody else learns where home is. The API's page says that a client's User-Agent can be anything, and that a website or an email address in it is for reaching us. Ours is "HomeHub family dashboard", without a link, because it's the one place where someone outside would see this public repo beside where we live (GIT-7). So they have no way to reach us.
- **An alert without an end can be gone for a while.** A flood that lasts until further notice leaves the Weather Service's list as its message runs out, and is back with the next one, so the wall can be without it in between. In the week to Dec 25, 2026, 20 of 63 such floods were, the longest for 2 h 23 min.
- **Its answers are input from outside (SEC-5, TS-5).** A schema checks each one, and the server follows an address in one only to the Weather Service's own forecasts, and never a redirect.
- **The radar of step 8.4 comes the same way.** Its pictures have to reach the page through the server too.

I'd come back to this if:

- The wall misses a warning that's in force, other than in such a gap.
- The Weather Service starts to charge, or closes its API.
- We move out of the country.
