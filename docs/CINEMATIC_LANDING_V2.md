# Cinematic landing page, version 2

Built on 12 and 13 December 2026 on top of commit `c0b6ad7`. The home page is now one journey: explore the world, choose
a place, fly there, plan it.

Pictures and recordings: [design-review/cinematic-v2](design-review/cinematic-v2/) (`00-before-*` is the page as it was).

## What changed

| | |
|---|---|
| **Preserved** | The headline rising letter by letter (SplitText), the magnetic buttons, the pinned Chengdu day with its clock and sky, the strip of eight city photographs and its `/plan?destination=...` links, every photo credit, the server-rendered markup, the 3 s failsafe for the copy, and the still version for reduced motion. The planner, the API and every other page are unchanged. |
| **Improved** | The pinned day is shorter (1,700 px of scrolling instead of 2,600), opens with its first stop in place, has a dawn that mixes without turning grey, and its sun no longer crosses the headline. Each section starts in the colour the one before it ends in. The header lies over the sky instead of cutting it off. |
| **Repositioned** | The headline sits beside the Earth on wide screens and below it on tablets and phones. "Explore trips" moved from the hero to the closing call to action. |
| **Replaced** | The five floating photographs and the glowing thread by the globe; the marquee of city names by the same Earth seen from close by. |
| **Added** | The 3D Earth with 19 landmarks and aircraft, choosing a place on it or from a row of names, the place card, the flight into the planner, Skip, and the still-picture fallback. |

## How it is put together

- `app/landing-hero.tsx` is the first screen: React state, the place card, the GSAP timeline of the flight, and the one
  ticker that draws the scene. `data-globe` is `loading`, `ready` or `still`.
- `app/globe/scene.ts` is the scene. It knows nothing about the page. `mountGlobe()` returns a controller
  (`focusDestination`, `startFlightTransition`, `setFlight`, `setScroll`, `dispose` and so on), or null without WebGL.
- `app/globe/earth.ts`: ground, sea, clouds, air and stars. `landmarks.ts` and `model.ts`: the buildings. `aircraft.ts` and
  `flights.ts`: the planes and their paths. `geo.ts`: latitude and longitude to positions.
- `app/flight-curtain.ts` is the city photograph that covers the cut. It lives outside React, because the home page
  unmounts half way through.

**Where the globe sits is decided by CSS.** `.globe-frame` is a square in the layout; the camera's field of view and view
offset are worked out so that the Earth fills it exactly. The still poster sits in the same square, so the live scene takes
over without a jump.

**Earth.** One standard material over a NASA Blue Marble picture, with small shader additions: the sea is told from land by
colour and gets its own shine, clouds cast shadows, and the air brightens towards the edge. The glow is worked out
in a shader and is not a post-processing pass.

**Landmarks.** All 19 are drawn in code from simple shapes and are original; nothing was downloaded or bought. Each is one mesh with
painted vertices, standing upright at the city's coordinates in `destination-presets.ts`. London and Paris are nudged
apart, because their models are wider than the distance between them. They are far larger than life and are symbols, not scale models.

**Aircraft.** An original airliner flies great circles between real pairs of cities and banks into its turns. This is
decoration: no live flights, and the page does not say so either. The flight into the planner starts from nowhere in
particular, so it does not suggest that we know where the visitor is.

**Flight.** About three seconds: the Earth comes closer, the camera follows the plane down until the landmark stands against the
horizon, the city photograph takes over, and the router opens the real `/plan?destination=...` underneath. Skip and
Escape go there at once. The plain link is used for modified clicks, reduced motion, no WebGL, and when the scene has not loaded yet. If
the router has not left the page after four seconds, the link is opened as a normal page load.

## Performance

Production build, median of five runs, Chrome with a desktop graphics card (AMD RX 9070 XT). "Mobile" is a 390 px screen with the processor slowed
four times and a 1.6 Mbps connection; it does **not** slow down the graphics card, so it says nothing about a weak phone GPU.

| | Desktop before | Desktop after | Mobile before | Mobile after |
|---|---|---|---|---|
| First paint (FCP) | 488 ms | 464 ms | 1,352 ms | 1,216 ms |
| Largest paint (LCP) | 700 ms | 668 ms | 4,032 ms | 1,764 ms |
| Layout shift (CLS) | 0.0006 | 0.0019 | 0.0066 | 0.0006 |
| Blocking time | 0 ms | 5 ms | 42 ms | 123 ms |
| Longest task | under 50 ms | 55 ms | 88 ms | 88 ms |
| Frames per second | 86 | 101 | 102 | 102 |
| Live globe ready | none | 2.3 s | none | 7.7 s |
| Scripts | 218 KB | 374 KB | 218 KB | 374 KB |
| Pictures and globe textures | 1,135 KB | 1,643 KB | 575 KB | 763 KB |

- three.js and the scene load after the page has finished and the browser is idle. The first paint does not wait for them.
- Nothing is drawn while the hero is out of view (0 draw calls measured) or the tab is hidden.
- The picture is drawn with fewer pixels when frames arrive late. Phones get smaller textures and no shadows.
- With no graphics card at all (SwiftShader) the scene settled at about 33 frames a second, at a low resolution.
- Going back and forth between the home page and the planner keeps the number of DOM nodes flat, and every WebGL context is given back.

## Accessibility

- The globe is hidden from screen readers. The row of 19 city buttons does everything the globe does.
- The focus goes to "Plan this trip" after "Explore the world", to Skip in flight, and back when a place is closed.
- With reduced motion the Earth stands still and can still be turned by hand; choosing a place cuts to it and the planner opens without a flight.
- Vertical swipes always scroll the page; only sideways ones turn the Earth.

## Tests

`tests/globe.spec.ts` runs at 1440 px and 390 px: start, no WebGL, failed download, lost context, slow download, choosing and camera, dragging
and picking on the globe, the flight, double click, skip, keyboard, modified click, Back, WebGL cleanup, reduced motion, four screen
sizes and axe. It also passes in Firefox and WebKit (`TRIPWEAVE_CROSS_BROWSER=1`).

Two existing specs were changed because the markup they named is gone. In `itinerary-collection.spec.ts` the
credit check now covers the place card, the day photo and the NASA credit, and "no canvas" became "no canvas that screen readers can see".
`atlas-design.spec.ts` waits for the new hero before its audit.

## Making the pictures again

Both scripts are run from `apps/web`. The stills must be made again when the look of the Earth or a landmark changes.

```sh
node scripts/build-globe-textures.mjs                       # Earth and clouds, from the NASA source in git history
node scripts/render-globe-stills.mjs http://localhost:3101  # poster and closing horizon, from the running page
```

## Known limits

- Not tried on a real phone or a low-end graphics card; only on emulated screens and a slowed processor.
- The landmarks are stylised. Some are hard to make out until their city is chosen.
- Without WebGL, the map on `/plan` leaves about 137 DOM nodes behind per visit. This was there before and is in the planner.
