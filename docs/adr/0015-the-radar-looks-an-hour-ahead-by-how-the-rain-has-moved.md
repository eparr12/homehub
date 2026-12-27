# ADR-0015: The radar looks an hour ahead, by how the rain has moved

Dec 26, 2026 · Ethan

## Status

Accepted

## Context

The radar on the open Weather card shows where the rain was in the last hour. Whoever looks at it wants to know about the next one: does the rain get here, and when? ADR-0014 left that to the eye, with "The loop is the last hour, and no forecast of it", and named it as a reason to come back. Build-plan step 8.5 does.

A forecast of the rain can come from someone who makes one, or out of the pictures that the server already has. Each request for a picture says where home is (ADR-0014), so anyone else we'd ask would be one more to know it.

## Decision

The server works the next hour out from the last one, and asks nobody else.

- **The rain goes on as it has moved.** The newest picture is held against those from about 10 to 30 minutes before it, at every shift up to 130 km/h, and the shift at which they're the most alike is how the rain moves. It's one motion for the whole picture.
- **It's twelve pictures, one for each five minutes.** Each is cut out of the newest, moved against the rain, so a storm that no picture has shown yet comes in from the side. For that, NOAA is asked for 130 km more on every side. The server hands out the middle of it, which is the picture as it was.
- **It's an hour, and no more.** By then, one place in four of those where it shows rain stays dry.
- **It says that it's a forecast.** After the newest picture the loop goes on with fainter rain, and with the word forecast beside the time.
- **While nobody can say how the rain moves, there's no forecast**, as when storms go different ways. The loop is then the last hour alone. That's no failure, so the log has no line for it.

This changes two things that ADR-0014 says: that the loop has no forecast, and what the radar costs NOAA in bytes. That record keeps its words (DOC-1).

## Alternatives considered

**NOAA's own forecast, from its HRRR model.** It works out the weather itself, so it can know of a storm that has yet to form. It has a picture of the radar [for every 15 minutes](https://mesonet.agron.iastate.edu/GIS/model.phtml) to come. A run starts each hour, and its pictures can be had almost two hours after that, so the next hour is its third or fourth. It was measured beside this way, as Consequences says. In the 26 cases that could be compared, all of them widespread rain, it was right for 62% and found 32% an hour ahead. This way had 85% and 93% there, and the newest picture left where it is 70% and 80%.

**RainViewer's forecast.** It [ended on January 1, 2026](https://www.rainviewer.com/api/transition-faq.html).

**LibreWXR.** It's [an open-source server](https://librewxr.net/) that also looks an hour ahead by moving the radar's pictures on. Run by ourselves, it would be a second server beside HomeHub, with memory limits of 12 and 18 GB for its two parts, where HomeHub needs about 0.2 GB. Its makers have a public one too, with a picture every 10 minutes, where NOAA has one about every two, and it would be one more to know where home is.

**One motion for each part of the picture.** Storms on one picture can go different ways, and this could follow each. Measured at the same times, it did no better.

**The loop as it was.** It can't be wrong. But whoever looks then goes by the newest picture, and by the table below that's further off than the forecast at each of its four times.

## Consequences

- **An hour ahead, it's right for about three quarters of the rain that it shows.** It was measured on Dec 26, 2026, on [the Iowa Environmental Mesonet's archive](https://mesonet.agron.iastate.edu/docs/nexrad_mosaic/) of the national radar, at 180 times picked at random in 2026, 60 each at three places east of the Rockies, the Washington Monument among them. 80 of the 180 had light rain or more (20 dBZ) on at least 0.4% of the picture, and 77 of the 80 got a forecast. Right is how much of the rain that it showed had rain within 5 km when the time came, and found is how much of the rain that came had been shown within 5 km, both as the average of the 77. The last column has the two for the newest picture left where it is.

  | Minutes ahead | Right | Found | Left where it is |
  | --- | --- | --- | --- |
  | 15 | 95% | 94% | 90% and 88% |
  | 30 | 90% | 89% | 78% and 78% |
  | 45 | 83% | 84% | 69% and 70% |
  | 60 | 77% | 78% | 64% and 65% |

- **It's better at widespread rain than at showers.** An hour ahead it was right for 87% and found 93% in widespread rain, and 70% and 67% in showers. It did better than the newest picture left where it is in 43 of the 77, about as well in 28, and worse in 6, all of them showers.
- **Measured again, it was a few points lower.** That was at 630 other random times of 2026 at the same three places, of which 246 had rain and 242 got a forecast. An hour ahead it was right for 72% and found 75%, where the newest picture left where it is had 59% and 62%. In widespread rain it had 86% and 89%, and in showers 61% and 64%. It did better than the newest picture left where it is in 141 of the 242 and worse in 25, again all showers.
- **It knows nothing of storms that grow, die down or turn.** The word forecast and the fainter rain say so, and nothing else on the card does.
- **It moves the rain too little when a band of it stands still and the rain runs along the band.** As the pictures are compared, the band counts for more than what moves in it. That happened at San Francisco on Dec 26, 2026: the rain went at about 80 km/h, and the forecast at 34. Half an hour ahead it was 22 km behind, where the newest picture left where it is was 38. Comparing how much each cell stands out from the ones around it finds 68 to 94 km/h there, still as one motion. It was tried and left out: over 242 forecasts it did no better, and an hour ahead in that storm neither way did better than the newest picture left where it is.
- **It costs NOAA three to four times the bytes**, for as many requests as before, about 660 a day: about 18 MB on a day with an empty sky, where it was 6, and up to about 215 MB in storms, where it was 60. NOAA learns nothing new, because home is still in the middle of what it's asked for.

I'd come back to this if:

- The forecast misleads us.
- NOAA's radar server gets a forecast of its own.
