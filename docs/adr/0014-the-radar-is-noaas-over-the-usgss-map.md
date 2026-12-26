# ADR-0014: The radar is NOAA's, over the USGS's map

Dec 26, 2026 · Ethan

## Status

Accepted

## Context

The forecast says that rain is likely from 5 PM. A radar shows the rain itself: where it is, how wide it is, and whether it comes our way. Build-plan step 8.4 puts one on the wall's open Weather card.

ADR-0012 says how anything about the weather reaches the wall: from a public service without an account, through the server, because a page may reach its own origin only (SEC-8), and without a word in this repo about where we live (GIT-7). A radar adds two questions. Whose is it, and what lies under it? Rain is a patch of color, and without a map it doesn't say whose rain it is.

## Decision

The server asks NOAA for the radar and the USGS for the map, and the app asks the server.

- **The radar is NOAA's own**, from [its map service](https://opengeo.ncep.noaa.gov/geoserver/www/index.html): the base reflectivity, on a grid of 1 km, quality controlled, which takes the clutter out. The service asks for no account, and says of itself that it has no fee and no constraint on access. What the Weather Service publishes is [in the public domain](https://www.weather.gov/disclaimer) unless it says otherwise, and here it doesn't.
- **The map is the USGS's**, the USGSTopo service of The National Map, which is [free and in the public domain](https://www.usgs.gov/faqs/what-are-terms-uselicensing-map-services-and-data-national-map) as well. It asks for a credit, which README.md has. The wall shows it in gray, so that the radar's colors stand out.
- **Each picture shows 240 km of ground each way, with home in the middle.** Rain at its edge, about 75 miles off, is an hour or two away.
- **The loop is the last hour, and no forecast of it**: 13 pictures, one for each five minutes, which show the way the rain moves.
- **A job fetches them all day**, whether or not anyone looks, so that the loop is there at the tap: the map once, and the radar every 5 minutes.
- **The server keeps a copy of each picture that it makes itself**, as it does of our photos, and never what it was sent (SEC-5, SEC-6). It keeps them in memory alone, as it does the rest of the weather.

## Alternatives considered

**RainViewer.** It needs no key and covers more than 150 countries. But [its page](https://www.rainviewer.com/api.html) allows personal and educational use alone, and says that a credit with a link has to show in the app. And [since January 1, 2026](https://www.rainviewer.com/api/transition-faq.html) it gives away less than it did: a zoom of 7 at most, one color scheme, and no forecast of the rain. The zoom alone wouldn't rule it out: at the Washington Monument, a pixel of a 256-pixel tile is then about 950 m of ground, as fine as NOAA's grid. But it has a picture every 10 minutes, where NOAA has one about every two.

**The Iowa Environmental Mesonet's own service of the same radars.** Iowa State University puts the country's radars together [every 5 minutes](https://mesonet.agron.iastate.edu/docs/nexrad_mosaic/), serves the pictures by their time as NOAA does, and lets [anyone use them](https://mesonet.agron.iastate.edu/disclaimer.php) for any lawful purpose. NOAA's come from the source, as the warnings do. If NOAA's stop, this is the way back: another service in radar.ts, while the app stays as it is.

## Consequences

- **NOAA's radar server and the USGS now learn where home is, too.** ADR-0012 says that nobody but the Weather Service does. That was true until now, and that record keeps its words, so this one says what has changed: the middle of each picture's box is home, to the same half mile that the Weather Service knows. They don't learn which repo asks. Each request has the same User-Agent, "HomeHub family dashboard", without a link, and an error never names an address, because the box in it says where home is.
- **It covers the lower 48 states.** Alaska, Hawaii, the Caribbean and Guam each have a layer of their own.
- **It costs NOAA about 660 requests a day**, for 6 MB while the sky is empty and up to 60 MB in storms. That's more than two for each five minutes, because the newest picture often gives way to one that's nearer to its five minutes.
- **The loop is some minutes behind the sky.** NOAA lists a picture one to four minutes after its time, the server looks every 5 minutes, and the wall asks the server every minute. So each picture has its time on it.
- **The radar can be missing while the forecast is there, and the other way round**, because they come from different services. The card doesn't say that a radar is missing. The log does.
- **A picture of the wall says where home is**, because the map has it in the middle. So the tests draw a map of their own, and no picture of the real one goes into the repo or on GitHub.

I'd come back to this if:

- NOAA's service stops, or loses this layer.
- We move out of the lower 48 states.
- We want to see where the rain will be, and not only where it was.
