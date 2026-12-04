# TripWeave UI and UX refactor

## Phase 0 · Baseline audit

The starting point is `80bfb64`. The Next.js routes, FastAPI contracts, PostgreSQL and SQLite migrations, planner worker, provider adapters, and desktop and phone browser scenarios were reviewed. The existing verification run recorded 182 API cases for each database and 84 browser cases. The user’s reference images describe desired interactions and remain reference material.

- The marketing page gives Lisbon a prominent static preview. `/plan` then asks users to choose from four separate cards. The prompt and manual flows collect similar information in different forms.
- The app has three primary destinations, but an always-visible rail and a second studio header crowd the workspace. Several trip views already have working deep links and role checks.
- Desktop and tablet already support resizable panels. Phone mode already supports list, AI and map views. Drag, cross-day moves, undo and redo, reservations and contextual schedule checks are wired to real mutations.
- The map shares day and stop selection with the editor. Bundled maps cover the sample areas. Other places use the coordinate view with optional streets; walking preview depends on route availability. Walking geometry does not establish schedule feasibility.
- Dated proposals use revision checks, deterministic validation and explicit approval. Flexible draft research runs per city with a separate review. Local interpretation covers specific supported requests. The optional provider paths are budgeted and consent-gated.
- The library, overview, invitations, budget, version history and trip mode already use the existing authenticated paths. The refactor should preserve those entry points and data.

## Delivery sequence

1. Bring the navigation into a compact top bar and establish cloud, navy, blue and aqua tokens. Keep the trip utilities available through the existing routes.
2. Improve the three-panel studio in place. Strengthen day, activity and route hierarchy while keeping keyboard, pointer and mobile interactions.
3. Make `/plan` a structured, map-led entry. Reuse the existing trip brief and draft contracts. Keep `/plan/prompt` for open-ended requests and preserve import and sample access.
4. Connect assistant actions to structured, reviewable results using the existing worker and discovery services. Measure the supported local behaviors separately from provider-dependent capabilities.
5. Promote geographic discovery and route evidence without treating visual geometry as verified timing. Keep provider attribution with the map.
6. Add a route-scoped, lazy 3D hero with an accessible destination selector and a photographic static fallback. Share selected destinations with the creation flow.
7. Bring the same design language to the trip library, overview and trip mode. Check sparse, long and mobile states.
8. Run production, browser, accessibility and performance checks. Document screenshots, outcomes and remaining gaps here.

## Implementation

| Phase | Delivered in this workspace |
| --- | --- |
| 1 · Design and navigation | Cloud and navy workspace palette, compact top navigation, profile menu, and grouped trip tools. Existing tool URLs still serve their existing views. |
| 2 · Studio | More space for the map, a compact trip header, visible travel legs with uncertainty labels, inline route comparison, and activity duplication. Existing resizing, synchronized selection, drag and keyboard moves, revision checks, and undo remain part of the flow. A duplicate starts without a scheduled time or lock. |
| 3 · Creation | Direct entry at `/plan`, city and country lookup, a route map, exact or flexible dates, group size, pace, interests, and two ways to enter Planner. The prompt, import, sample, and legacy quick-create paths are accessible from the new form. GeoNames coordinates support destination preview. |
| 4 · Assistant | Standalone day-focus requests prioritize matching flexible visits within the chosen day, and the worker validates and creates a reviewable proposal. The proposal endpoint recomputes the order before applying it. Initial draft research can search multiple selected interests. Existing optional model and paid evidence providers remain configuration-dependent. |
| 5 · Geographic tools | Nearby public references can appear together on the selected day's map, and the picked reference opens a compact card. Category filters can preselect a type in the search form. Optimize Day uses the existing directional-evidence comparator. Walking previews still label their timing as an estimate. |
| 6 · Landing | Lazy Three.js Earth, atmospheric shading, great-circle flight animations, seven original miniature landmarks, pointer rotation, marker selection and camera focus. Accessible city buttons and a static poster cover reduced motion and WebGL failure. Earth imagery is from [NASA / GSFC](https://svs.gsfc.nasa.gov/2915). The planner's fallback world map uses [Natural Earth land polygons](https://www.naturalearthdata.com/downloads/110m-physical-vectors/110m-land/). |
| 7 · Secondary screens | Shared header and visual tokens across My Trips, Overview, Explore and Trip Mode. The library includes a map of recognized destination presets. Phone planning still preserves the selected day and stop when switching between List, AI and Map. |
| 8 · QA | Production build, browser and API checks. The first rendered pass found desktop header stacking, active-control contrast problems and a trip tools menu that overlaid actions. The header, contrast and menu behavior were revised before the next verification run. |

## Coverage boundaries

- Day focus reorders existing untimed visits within one day. Broader open-ended replanning and weather-triggered replacements need further implementation and evaluation. The existing scoped move, schedule, and comparison tools stay available.
- Local place research uses reference data, which can leave gaps in venues, opening hours, and category coverage. Live booking inventory, prices, and provider-backed driving and public transit remain outside this local verification.
- The library maps recognized destinations. A saved trip can still contain a manually entered destination that has no library pin.
- Trip Mode produces a portable offline HTML file. Full offline synchronization and offline map caching remain future work.

## Verification record

- The local production stack passed its health check after rebuilding from this branch.
- The final Next.js production build and standalone TypeScript check passed.
- The API suite passed 183 cases on SQLite and 183 on a disposable PostgreSQL/PostGIS database. Each run emitted an existing FastAPI TestClient dependency deprecation warning.
- The repository has no configured lint command. The Impeccable detector reported no findings on the changed UI files, and `git diff --check` passed.
- The local Edge smoke check confirmed globe drag, Bucharest camera focus and handoff, street-map loading in the creation form, and access to destination selection with WebGL disabled or reduced motion enabled. It also checked overflow at 320, 768, and 1024 CSS pixels.
- The 1440-pixel headless Edge run measured 2.73 s first contentful paint, 3.78 s largest contentful paint, 0.00025 cumulative layout shift, and 329 kB of encoded JavaScript during the landing check. SwiftShader delivered about 14.8 animation frame callbacks per second for the 574 × 487 render surface. That environment rendered in software and does not establish physical-device frame rates. The Earth texture is 173 kB. The scene caps the render surface to 600,000 pixels on hardware and 280,000 pixels when software rendering is detected.
- The cold multi-city browser case exposed a roughly five-second first load of the bundled index. The API now starts loading the index in the background on boot and avoids unnecessary Unicode work for identical or ASCII city names.
- The full Edge browser run passed 89 of 90 desktop and phone cases, including the automated accessibility reviews and the new Bucharest and day-focus scenarios. The sole cold multi-city case passed in both profiles on a fresh API after the preload change. The affected API checks passed all five cases on the updated code.
- The before-and-after gallery contains the landing, creation, studio, assistant, place discovery, mobile planner, and mobile trip mode. The gallery includes the rendered globe and the Bucharest handoff.

## Home, trip library, Explore, and itinerary follow-up

- Home ends after the globe hero. The globe uses separate mobile and desktop textures from [NASA Blue Marble Next Generation](https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/base-map/), with 19 miniature landmarks and a continent selector. Reduced motion stops automatic rotation and flight animation. The destination list also works with the static fallback.
- My Trips uses an airplane-window banner generated for TripWeave. The library bundles 19 source-attributed destination photos and checks [Wikimedia PageImages](https://www.mediawiki.org/wiki/Extension:PageImages/en) for other destinations. A neutral cover is available when matching the destination or verifying the image license fails.
- Explore includes ten original three-day itineraries. Each has two visits and lunch and dinner ideas per day, attribution, and a copy action that creates an editable draft. The original place browser and Lisbon preview are available below the collection.
- The structured Plan with AI flow combines preferences, selected places, destination guides, and nearby references. It proposes sights and two meal ideas per stay day, carries exact dates into calendar preview, and respects reserved travel days. The preview is stored for the current browser session. When place data is limited, the plan uses a flexible block or a meal search around the destination.
- Itinerary chat answers questions about the plan and proposes additions, removals, and moves in draft and dated trips. Saved edits use the existing revision checks. Manual edits remain available in both views. Chat currently uses the itinerary and supported intent patterns. Venue availability and operating hours still depend on source coverage.
- The production web image rebuilt and passed the local health check. Chrome-family desktop and mobile checks covered the globe, the Explore copy flow, destination photos, exact and flexible date drafts, chat edits, and manual removal. The 96-case browser run passed 94 cases on its first pass. Both remaining cases passed after the legacy test selector was narrowed to exclude the new Remove button.

## Globe drag and art direction

- The loading poster lets pointer input through. A drag can start on the globe or a landmark, and the scene captures the pointer once it moves far enough to distinguish a drag from a tap. The desktop and mobile regression checks reproduce the original failure and verify that a landmark can still be selected after a drag.
- The static `earth-poster.webp` comes from the rendered scene.
- The live scene colors the NASA satellite texture with brighter oceans and a cyan-to-violet atmospheric rim. Three planes circle the globe on independent glowing paths. Reduced-motion mode keeps the planes still and allows direct globe rotation.
- The 19 landmarks use original, stylized 3D geometry. Each model rests at its destination coordinates and rotates with the Earth. The scene applies perspective, occlusion, and shadows. Invisible buttons follow the projected mesh bounds for clicking, tapping, and keyboard selection.
- The three white-and-cobalt passenger jets share original 3D geometry. They follow the tangent of their flight paths, bank through turns, and pass behind the Earth. The glowing trails follow each jet’s tail.
