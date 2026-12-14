# Next steps for TripWeave

## December 14, 2026

T01–T10 are implemented and checked locally: see the
[third audit implementation report](product-audit/THIRD_AUDIT_IMPLEMENTATION.md). The brief they came from is the [Claude implementation handoff](../CLAUDE_HANDOFF.md). It covers T01–T10, the prior fixes to preserve, and the checks for each phase.

See the [audit implementation and verification record](product-audit/IMPLEMENTATION.md) for TW01–TW23. Upgrade the database through Alembic revision 0027 before running this version against an existing database. Rehearse worker takeover with the deployment database and run a human review of matched itinerary reports before making quality claims. The earlier snapshots below predate this work.

Read [AGENTS.md](../AGENTS.md) first for the layout, commands and rules. Updated December 10, 2026, before moving to a
new computer, and again December 11 (the UI review, one-day AI planning and the dish check). Check `git log` and
`git status` to see which of the December 11 work has been committed.

## Where things stand (December 12, 2026)

**December 13, third round (committed, one change per commit):**
- Third-party reference screenshots and the parity plan were moved out of git into `.private/` (git-ignored). They
  are still in older GitHub history; removing them there needs a history rewrite and a force-push, which the owner has
  not approved yet.
- `main.py` now only builds the app; the routes live in `tripweave/routes/`, one module per area. `assistant.py` is
  split into `assistant_prompt`, `_model`, `_turn`, `_tools`, `_review`, `_update` and `_fill`. Studio parts moved
  to `studio-stop.tsx`, `studio-day-conditions.tsx`, `studio-forms.tsx` and `studio-boot.ts`. No behaviour changed:
  same routes and OpenAPI schema, and all suites pass.
- **Evaluation harness** in `apps/api/evals` (see [evaluation.md](evaluation.md)): the free run catches 18 of 18
  scripted model mistakes, and every saved stop is grounded. It also found that the request reader without AI gets
  only 3 of 25 requests fully right: destinations 6 of 25. `tests/test_evals.py` keeps both from getting worse.
  The paid run was done on 2026-12-13: 5 real days, 36 stops, all grounded, no conflicts, about $0.60 of budget a
  day. The $3 cap ran out on the last day. Meals were measured on 2 days only (a bug in the harness, now fixed).
- New README with the pitch, the architecture diagram, the AI design and badges. There is no live link yet.
- The request reader without AI now reads 25 of 25 eval requests and 15 of 15 on the first held-out set. On a second
  held-out set it was never tuned on, it read 11 of 15 (12 after fixing "Sept"). English city names and small
  destination towns are in `city_index`. See evaluation.md.
- The flaky globe test (`globe.spec.ts:137`) is fixed: it looked up any label saying "Rome", and a fading "near" label
  can still hold that name. It now looks up the hover label only (40 of 40 repeated runs and two full suites passed).
- Next: cut the cost of a planned day (fewer searches, cached searches across days), and deploy so the README can link
  a live demo.

**December 13, second round (committed as a4ce016):** six more additions. Full runs passed: backend 409, main browser 172
(4 skipped), AI browser 36, `tsc` and the build clean.
- **Running late** (`running-late.tsx`, `POST /trips/{id}/days/{day}/delay`): in Trip mode, today only, +15/+30/+60 min
  moves the next stop and every later unlocked timed stop in one save. Locked stops keep their time. It refuses to push
  a stop past midnight, and it can be undone.
- **Check off stops** (`done-stops.ts`): ticks are kept on the device in localStorage, not in the shared trip. Once a
  stop is ticked, the next stop and "Leave by" count from it.
- **Day-trip drive time:** `trip_outline.google_drive` asks Google Routes for one drive (city to the day's main place),
  charged to `TRIPWEAVE_ROUTE_ELEMENT_MAX_MICROS`, and falls back to the straight-line estimate. The note says which.
  The later day checks (`day_trip_last_end` after a save) still use the estimate.
- **Sunrise and sunset** (`GET /trips/{id}/daylight`, `day_checks.sunrise`): worked out per day for the day's city in
  its time zone, with no API. A city missing from the offline city index gets no times. Shown in the studio day header,
  Trip mode and the print page. Kept offline by the service worker.
- **Printable itinerary** at `/trips/{id}/print`: one day per printed page, with stops, notes, bookings and sunrise
  and sunset. Linked from the studio menu and Trip mode.
- **Copy a trip or a day** (`trip_copy.py`, `copy-tools.tsx`): `POST /trips/{id}/copy` makes a new trip on new dates,
  and `POST /trips/{id}/days/{day}/copy` copies into a day of any trip you can edit (undoable). Hotels and locked
  bookings stay behind. Copied times are kept only on a day with no timed stops yet.
- The time-based Trip mode tests (`trip-mode-today.spec.ts`, leave-by) skip after 19:00 Lisbon time.

**December 13 (committed as 56cb2f5):** six additions. Full runs passed: backend 405, main browser 163 (3 skipped), AI
browser 36, `tsc` and the build clean.
- **Rainy-day swap.** `POST /trips/{id}/days/swap` swaps two days' stops in one save. Hotels stay on their nights,
  locked stops block it (409), and days in different cities can't be swapped (409). The studio offers it on a day
  with 3 mm of rain or more and two or more outdoor stops (`drySwap`, `isOutdoor` in `types.ts`). It can be undone
  with the studio's Undo. `trips.CHECKPOINTED` now also saves a version before a swap and before "Undo day N",
  which had none before. The fake MET forecast now rains on today + 3 only.
- **"Leave by" in Trip mode** (`leave-by.tsx`), today only. It uses Google's time with a credit and a directions link
  when routing is on, and otherwise a walking estimate for hops up to 25 minutes.
- **Packing hints** (`packing-hints.tsx`, `packingHints` in `types.ts`): umbrella, warm layer or sun, taken from the
  forecast only. They show in the studio overview and in Trip mode.
- **Stop cards:** one Tab stop each. Up and Down go between stops, Left and Right reach the directions and photo
  credit links, and Alt with Up or Down moves a stop (`stopKeys` in `studio.tsx`, `tests/studio-keyboard.spec.ts`).
- **Trip mode map, offline.** Trip mode shows the day's street map. The service worker saves map files while Trip
  mode is open (cache `tw-tiles-v1`, at most 800 files) and serves them when offline.
- **CI:** `.github/workflows/tests.yml` runs pytest, `tsc`, the build and both browser suites, with no secrets. It
  runs only once pushed and uses Actions minutes; superseded runs are cancelled and docs-only changes are skipped.

Everything described below is committed. The last full runs passed: backend 384, main browser 114, AI browser 28, with
`tsc` and the build clean. The most recent work is in the "Eighth round" section near the end and its sub-bullets
(day trips, the undated prompt, landmark groups, meal-time and night-park repairs, region search).

**Open, in the order I would take them**
1. **Live runs in new kinds of places.** Each city so far showed one or two new flaws. Try a beach town, a multi-city
   trip, a big city with a long stay. Two things are only checked on saved data and unit tests, not in a full live
   planning run: the meal-time and night-park repairs, and the landmark groups (Belvedere, Schönbrunn, Hofburg).
2. **Day-trip gaps.** The drive time is a straight-line estimate (no Google Routes call), there is no overnight hotel
   move, and stays under 3 days get no day trip (on several cities, day trips now stay inside their city's stay).
3. **Getting ready to share.** Restore a real daily cap (`TRIPWEAVE_PROVIDER_DAILY_MAX_MICROS` is lifted in
   `.env.local`), check billing, hosting and sign-in.
4. **Needs a real phone:** the timed Google Maps link (task 6 below).
5. **Lighthouse (mobile, production build, December 12):** home 81-88 performance / 95 accessibility, /plan 74 / 96,
   /plan/prompt 100 / 100, /explore 96-99 / 100; best practices and SEO 96-100. Added `app/icon.svg` (the missing
   favicon was a console 404 on every page). Still open (home blocking time is fixed, see item 7):
   /plan largest paint about 5.7 s (the My trips text waits for the trips request; 221 KiB unused JavaScript), globe
   pins too close together for the touch-target rule, and 401 console errors on /plan for a signed-out visitor.
   Fixed since: the destination map on /plan now waits a second before it loads its 1 MB library
   (`startWhenShown(..., 1000)` in `destination-map.tsx`), which cut /plan's simulated largest paint from 5.7 s to
   4.1 s (observed paint was already 0.3 s; the lab number is a slow-4G model). Left: four render-blocking CSS files
   (`experimental.inlineCss` would remove them but it is experimental and uncacheable), and about 125 KiB of other
   JavaScript on the page.
   Re-run: build, start the API and `tripweave-web-prod`, then `npx lighthouse http://localhost:3102/<page>`.
6. **Design skills installed in `.claude/skills/`** (not committed): `ui-ux-pro-max`, `hallmark`, `design-taste-frontend` (the
   Taste Skill; its auto-run Stop hook and 39 MB of assets were left out), and the eight `gsap-*` skills. Impeccable, the
   Vercel guidelines and the Anthropic frontend-design skill were already there. Not installed: Open Design (a desktop
   app), design-md-chrome (a Chrome extension) and UI Skills (a website and CLI that serves skills on demand). Hallmark's
   `audit` found, in `landing.css`, a purple-to-blue gradient on the hero and globe, the accented word inside the home
   `h1`, and about 60 hard-coded colours; in `planner.css`, `100vw` widths on popovers, opacity-only disabled states and
   two sticky bars at `top: 0`. Most of its other 500 findings are its own token and spacing rules, not bugs.
   Fixed from that audit: the violet tints in the home hero and globe glow are now aqua and deep blue, the home head is two
   lines with the whole second line accented (no single coloured word), disabled buttons, chips and selects now also
   change fill, ink and cursor (not only fade), the studio progress bar no longer animates width, and on screens under
   1180 px the title bar scrolls away so the List / AI / Map switch stays pinned (before, the two bars sat on top of each
   other and the switch disappeared when the list was scrolled). Left on purpose: the popovers' `100vw - 48px` widths (a
   scrollbar is never 48 px, so no overflow), the day strip's sticky rule (it did not stick in a browser check), about 60
   literal colours in `landing.css` and 300 in `planner.css` (the linter wants them as tokens; a refactor, not a bug).
   UI/UX Pro Max suggested an orange and kids-font system, which clashes with the blue/aqua DM Sans brand, so it was not used.
7. **New home page (December 13, third version): the 3D globe is back, with a flight into the planner.** Read
   [CINEMATIC_LANDING_V2.md](CINEMATIC_LANDING_V2.md) first: what was kept, how the scene works, measurements and limits. In
   short: a Three.js Earth with 19 landmarks fills the hero; choosing a city turns to it, shows its photo, and "Plan
   this trip" flies to `/plan?destination=...`; then the pinned Chengdu day, the city strip and a closing horizon. Files:
   `app/landing-hero.tsx`, `app/globe/`, `app/flight-curtain.ts`, `app/landing-motion.tsx`, `app/landing.css`. Rules it keeps:
   every section is complete without scripts, WebGL or motion; elements fade with `opacity`, never `visibility`; every
   photograph has its credit; captions use the country, because preset landmark names do not always match the photo.
   Gotchas: an `img` with width and height attributes needs `height: auto` in CSS or the attribute beats `aspect-ratio`;
   SplitText needs `words,chars` or a long headline stops wrapping; CSS custom properties do not tween from nothing, so
   the sky colours are mixed in code. Open: try it on a real mid-range phone.
8. **Days planned side by side (December 13).** When "Plan with AI" has an outline, it sends every day to
   `POST /trips/{id}/assistant/plan-days`, which runs one assistant turn per day, three at a time
   (`TRIPWEAVE_ASSISTANT_PARALLEL_DAYS`, 1-6), and streams their events tagged with the day. Saves to a trip take turns
   (`assistant._save_lock`), so repeat, hotel and meal checks still see every saved day; only model calls and searches
   overlap. Place refs come from one shared counter. Each day reads the conversation from before the batch. A day's answer is
   saved as "kept", because its saves interleave with other days' and undoing it would undo them too (version history
   still works). Days left empty are asked for again one at a time, as before. Without an outline the days still run one
   by one. Measured with a stand-in model that takes 1 s per call: 7 days in 21.4 s one by one, 9.1 s three at a time.
   Live (Rome then Florence, 5 days): 78 s, every day full, a hotel per city, no repeats, no rate limits; the same trip
   took about 8 minutes one day at a time.
   - **Also December 13:**
     - Opening hours at the planned time: `day_checks.hours_moves` moves a stop planned while closed to the nearest free
       time inside its hours (weekly hours from the cached place card); what it cannot place goes back to the model as an
       open issue. Second live run: 2 stops moved; Santa Croce at 17:45 and a 20:00 cabaret had no free slot and stayed.
     - Weather: `day_weather.py` reads MET Norway's forecast for any city (no fee, one request per city an hour) and
       `get_itinerary` gives days within 9 days `weather` (high, low, daytime rain). The prompt keeps rainy days indoors.
       Off until `TRIPWEAVE_MET_WEATHER_CONTACT` is set (MET asks for a contact address); set in the local `.env.local`.
       MET's certificate chains to a root some Windows stores lack, so the call uses certifi's roots when certifi is
       installed. Live (Dublin, Dec 16-18, 5.7 / 5.7 / 0 mm): the wet days were museums, Book of Kells, Dublinia and the
       Guinness Storehouse; Phoenix Park and the War Memorial Gardens went to the dry day. 52 s, about $3.70 reserved.
     - Cost: `get_day_routes` stops after a walk of 15 min or less, since `recommend` picks the walk anyway. Live: route
       lookups 116 -> 100 for the same trip; searches unchanged (75), so the trip still reserves about $6.20.
     - Calendar: `GET /trips/{id}/calendar` returns an .ics file of the stops; "Add to calendar" in the studio header and
       phone menu. (The web proxy only passes plain path segments, so there is no ".ics" in the path.)
     - Offline trip mode: `public/trip-mode-sw.js` keeps the trip mode page, that trip's data and the app's static files
       after one online visit; it shows an offline notice. Production builds only. Signing out drops the saved trips.
     - `/plan` and My trips ask `GET /auth/session` first, so visitors no longer cause three 401 errors per visit.
     - My trips offers "Archive empty trips" when two or more owned trips have no stops (reversible: Restore trip).
     - The studio map hides the base map's own shops and sights (transit stays), so the numbered stops are not covered.
     - Duplicate landmark pairs were already caught by `same_landmark` / `same_complex`; no repeats in either live run.
     - Price levels already show on stop cards while Google's data is cached (10 min); keeping them longer would mean
       storing Google content, so it is left as is.
     - Cost level per day: the studio day header shows "Cost level: $$ · N stops · Google Maps", the rounded average
       of the stops' Google price levels, only when two or more have one (`costLevel` in types.ts). Never a price.
     - Globe card: a chosen city with an Explore guide shows "3 days in Tokyo" and each day's first visit.
     - Globe names: up to three landmarks facing the viewer carry a quiet name (`facing()` in globe/scene.ts); hidden on
       phones and once a city is chosen.
     - Map labels: travel-time labels are decluttered by their real size against a 32 px pin box, also after a resize,
       so none covers a pin (tests/map-labels.spec.ts).
     - Budget: each assistant model call gives back what its reservation did not cost (`provider_budget.refund`,
       from the reported tokens and TRIPWEAVE_LLM_*_USD_PER_MILLION). Google reservations stay at list price.
     - Installable: app/manifest.ts, icons in public/icons, app/apple-icon.png, theme colour.
     - Colours: planner.css gained --tp-hover, --tp-wash, --tp-amber, --tp-green; landing.css --lp-white, --lp-shade.
       (Later the same day: down to 48, see below.)
     - /plan on Chrome's Slow 4G (production build): largest paint 1.75 s, about 900 KB in all. No change needed.
     - Not done: testing on a real phone; the daily spending cap in .env.local is still lifted.
   - **Later on December 13:**
     - Studio weather: each day MET covers shows "9-18 °C · 4.2 mm rain, 8 am to 8 pm · MET Norway" in its header, for
       any city (`GET /trips/{id}/weather`, `assistant.trip_weather`, the same figures the AI plans with). The older
       Lisbon-only trip mode forecast is unchanged.
     - Opening hours: a stop with no free slot at its full length is now shortened to fit, down to half its length and
       never under 45 minutes (`day_checks.SHORTEST_VISIT`); shorter than that, the AI is still asked to swap it.
     - Undo one parallel day: each day's answer records the days it changed (`planned_days`), and
       `POST .../assistant/messages/{id}/undo-day` puts back just those days. It refuses if one of them was edited
       since. The AI panel shows "Undo day 2" or "Undo days 1 and 2" under the changes.
     - Trip mode weather: the forecast card now uses the same any-city forecast ("Paris forecast · 18 °C"), fetched
       once per trip, and the offline copy keeps it. The Lisbon-only `/forecast` endpoint stays for older clients.
     - Flaky phone-menu test fixed: it tapped the loading screen's menu, which is replaced (closed) when the trip arrives.
     - Day trips on trips to several cities: a day trip now only goes on a day with a night in the same city before and
       after it (`trip_outline.stay_middle`), to an area of that city. So never on a move day, never a Rome drive on a
       Florence day, and a city whose stay has no such day is not searched for day-trip areas at all. The fallback day
       trip goes to the middle full day of the best-known area's stay. The AI's own checks already used each day's city.
       Still not done: a real Google drive time, a hotel move for a night away, day trips on stays under 3 days.
     - Lighthouse (mobile, production build, demo API): /plan 85 / 96 / 100 -> 100 / 100 / 100 (performance /
       accessibility / best practices), largest paint 4.2 s -> 1.2 s; home 92 -> 95.
       - The /plan server checks for a session cookie and, without one, renders the trip shelf's signed-out text at once
         (`signedOut` on `PromptPlanner` and `TripShelf`); it used to appear after a session request and was the late paint.
       - The destination map loads MapLibre only when it has places to show or the visitor starts using the page (tap,
         key, scroll, pointer over the map); the still map with dots shows until then.
       - "Other ways to start" links are 32 px tall (were about 18 px, 4 px apart): the failing tap-target check.
       - The 19 city photos in `public/destinations` were re-saved at WebP quality 68, same size: 2.16 MB -> 1.46 MB.
       - Left on home: the globe's own 3D code and textures (about 100 KB of unused JavaScript, 200 ms blocking time).
       Test: `tests/plan-loading.spec.ts`.
     - Colours in planner.css: 156 of 195 raw colour uses now go through `--tp-*` tokens. Exact matches use the token,
       see-through versions use `color-mix(in srgb, var(--tp-...) N%, transparent)`, and greys within 6 steps of a token
       snap to it. New tokens: `--tp-on-blue` (white text on fills), `--tp-line-bold`, `--tp-blue-line`. Screenshots of
       the studio, /plan, /trips and /plan/prompt before and after differ by at most 6 of 255 per channel. Left: 48
       one-off colours, mostly the category and status tints (pairs of fill and text colour).
9. **Small:** empty trips can now be archived together from My trips (December 13); the first page load
   after a fresh API start can need a reload.

Tips for live runs: the prompt page only plans with the AI when the prompt gives dates, or the "Decide exact dates
later" box is on (placeholder dates); the browser tests run against the built app, so run `npm run build` before
`npx playwright test`.

## Setting up the new computer

1. **Code and tools.** Clone the repo, then:
   - Python: create `.venv` in the repo root and run `pip install -r apps/api/requirements-dev.txt`.
   - Web: in `apps/web`, run `npm install` and `npx playwright install chrome` (or use `PLAYWRIGHT_CHANNEL=chrome` with an installed Chrome).
2. **API keys (not in git).** `apps/api/.env.local` is git-ignored, so copy it by hand (USB or a password manager). Never
   commit it or paste keys into chat. It sets these names:
   - AI: `TRIPWEAVE_LLM_PROVIDER`, `TRIPWEAVE_OPENAI_MODEL`, `OPENAI_API_KEY`, `TRIPWEAVE_OPENAI_REASONING_EFFORT`,
     `TRIPWEAVE_LLM_INPUT_USD_PER_MILLION`, `TRIPWEAVE_LLM_OUTPUT_USD_PER_MILLION`.
   - Google: `TRIPWEAVE_GOOGLE_MAPS_KEY`, `TRIPWEAVE_TRAVEL_PROVIDER`.
   - Cost caps (micro-dollars): `TRIPWEAVE_PROVIDER_DAILY_MAX_MICROS` (set to `100000000` = $100/day for local testing),
     `TRIPWEAVE_ASSISTANT_CALL_MAX_MICROS`, `TRIPWEAVE_MODEL_CALL_MAX_MICROS`, `TRIPWEAVE_PLACE_CALL_MAX_MICROS`,
     `TRIPWEAVE_PLACE_SEARCH_MAX_MICROS`, `TRIPWEAVE_PLACE_PHOTO_MAX_MICROS`, `TRIPWEAVE_ROUTE_ELEMENT_MAX_MICROS`.
   - Leave `TRIPWEAVE_OPENAI_URL` and `TRIPWEAVE_GOOGLE_PLACES_URL` unset unless you point at fakes.
3. **Local run config.** `.claude/launch.json` is committed but holds paths from the old computer:
   - `tripweave-api-local` (port 8150) sets `DATABASE_URL` to a SQLite file in an old temp folder, and
     `TRIPWEAVE_ENV_FILE` to the old repo path. Change both: put the database somewhere stable, e.g.
     `sqlite:///<repo>/apps/api/tripweave-local.sqlite3` (git-ignored), and point `TRIPWEAVE_ENV_FILE` at the new `apps/api/.env.local`.
   - `tripweave-web-dev` runs the web app on port 3101.
   - `tripweave-web-prod` serves the built app (`npm run build` first) on port 3102, for checking load times and the
     home splash. The dev server is much slower: its 6-second splash is compile time, not a real problem.
4. **Database.** A new database starts empty; old local trips stay on the old computer. Before starting the API, and
   after every pull that adds a migration, run from `apps/api` (with `DATABASE_URL` set):
   `../../.venv/Scripts/python -m alembic upgrade head`. Missing this caused "no such column: trips.notes" and
   "not valid JSON" errors once.
5. **Check it works:** open `http://localhost:8150/api/v1/assistant/capabilities`. You should see
   `{"available":true,"live_places":true}`. Then run the checks in AGENTS.md.

## Where things stand

Done and tested (backend 308 tests, main browser 108, AI browser 26):

- **AI planning.** `/plan` and `/plan/prompt` hand off to the studio with `?ai=plan`.
  - Flexible-date trips also plan with AI; they get a start date a month out (or the first of the chosen month).
  - Long trips are planned 1 day per request (`CHUNK_DAYS` in `trip-assistant.tsx`); task 1 has the runs that led to this.
  - The AI is told to save one day at a time; the chat shows "Day N is ready in your itinerary".
- **Assistant rules** (`assistant.py`):
  - each day has a city, and places over 60 km from it are refused;
  - each day has one lunch and one dinner, and a sight by 10:00 (late first stops are reported back to the model);
  - places already in the trip can't be added again;
  - only one AI turn runs per trip at a time;
  - tools `get_day_routes` (walk/transit/drive per leg, with a recommendation) and `get_intercity_options`.
- **Route ordering, auto city pick, place categories and the "paused until tomorrow" note** (the four tasks in the
  previous version of this file) are all done.
- **Map** (`studio-map.tsx`, `street-map.tsx`):
  - Walking days load their OSRM street route automatically, with Hide/Show buttons.
  - Other legs are straight lines styled by mode (dots = walk, thick = transit, grey = drive), labelled with Google times.
  - The route note is one compact line.
- **Directions links** (`day_routes.directions_url`) open Google Maps leaving at the planned time on the trip date.
- **Prompt page:**
  - the photo follows the city named in the prompt (19 cities have photos);
  - four example trip cards;
  - a "Picked up" line shows days, month, group and interests read from the prompt.
- **UI review (December 11).** A design pass over the studio, its dialogs and the pages outside it:
  - *Merged screens:* "Journey details" became **Commitments**; the History dialog is now **Trip history** (revisions
    plus the journey history); the separate Trip mode dialog and the menu's "AI planning" link are gone (the planner
    is in the assistant panel). Menu names match page titles.
  - *Menu* (`studio-menu.tsx`): trip links are Trip overview, Trip mode, Route & stages and Budget; the rest sit
    under a folded "More trip tools". The account link goes to `/settings` ("Account & settings"); `/account` only
    handles email recovery links.
  - *Consistency:* one brand blue everywhere (`--green`, `--wash` and `--atlas-rail` in `travel-experience.css` now
    point at the travel blue tokens); 24-hour times (`hourCycle: "h23"`); nav order My trips, Plan a trip, Explore;
    tool pages get a compact `tool-header` instead of the city photo.
  - *Forms:* Trip details destinations are removable chips plus one add box (Enter or paste adds; a place left in
    the box still saves). Time zone fields suggest IANA zones (`TimeZoneOptions` in `forms.tsx`). Passwords use
    `PasswordField` (`password-field.tsx`) with a show/hide toggle. Settings has a sticky Save bar.
  - *Studio:* revision buttons read "Revision N" (tests match `^Revision N\b`); map chips stay on one row; photo
    credits sit on the thumbnail; the map caption credits "Times: Google Maps"; the "Map focus" layout button was removed.
  - *Plan page:* fields are filled grey boxes, not bordered cards inside the card (the design checker is clean there).
  - *Place areas* (`place-area.tsx`): stops with non-Latin names show their area in English (e.g. "Higashiyama Ward,
    Kyoto"). The address comes from the photo-info call (`languageCode=en`) and lives only in the in-memory cache;
    it is never stored, per Google's terms.
  - Checked on a production build: home globe ready in about 0.6 s, trip overview and studio in about 0.15 s.
  - Trip pages were scanned signed in (December 11): the checker's `detect --cdp <port> --target <tab id>` reads a
    Chrome started with `--remote-debugging-port`, after a guest sign-in (`POST /api/v1/auth/guest`) and a sample trip
    (`POST /api/v1/trips/sample`). That pass fixed skipped headings (`JourneyDetails` and `CollaborationPanel` take
    `headingLevel`: 2 on pages, 3 in dialogs), 11.7px Trip mode notes, cards inside cards, and the last cream, olive and
    green fills. Left on purpose: the studio's compact heading sizes, and the brief card in Trip alternatives.
- **Explore:**
  - shows 9 trips, 3 per row (Bucharest is hidden in `exploreGuides`; the planner still uses it);
  - the "Explore places" section is gone;
  - with AI on, "Copy to My Trips" creates a dated trip and the AI plans every day around the guide's highlights.
- **Trip outline (December 11).** For a trip of 2 or more days with live place search, "Plan with AI" lays out the whole trip before any day is filled.
  - `trip_outline.py` and `POST /trips/{id}/assistant/outline` (NDJSON):
    - about 8 Google searches run in parallel (sights, museums, landmarks, viewpoints, neighbourhoods, plus one per interest);
    - places are scored by popularity (`rating × log10(1 + reviews)`), with fewer than 30 reviews ranked down;
    - places are grouped into map areas (k-means);
    - one model call writes one area and theme per day (`TRIPWEAVE_OPENAI_OUTLINE_EFFORT`, default `medium`).
  - The outline is saved as an assistant message (`content.outline`, with place IDs only), so there is no new table.
  - `get_itinerary` gives each day its `outline`. The days a request names also get `planned_places`; places that have left the cache come back through one Place Details call.
  - `update_itinerary` now returns `area_checks` for stops more than 4 km from the median point of their day.
  - UI: the chat shows "Laying out your trip / Day N of M" with a bar, and a strip of the best places with photos, ratings and photo credits.
  - Real runs:
    - 7-day Tokyo: places in 2 s, outline in about 24 s; days were Asakusa, Ueno, Meiji/Yoyogi, Shibuya, Roppongi, Tsukiji, Mitaka;
    - 2-day Kyoto: Higashiyama, then central Kyoto, both days filled.
  - Search replies may now be up to 640 KB, because 20 results ran past the old 128 KB cap and failed. The web proxy streams `/assistant/outline` like `/assistant/messages`.
- **Project skills (December 12).** `.claude/skills` now also holds `impeccable`, `vercel-react-best-practices`, `vercel-web-design-guidelines`, `design-accessibility-review`, `design-ux-copy` and `ux-copy-refiner`, next to the motion and UI-principle skills.
  - First use was on the assistant panel: the progress card sits outside the chat's live region (which read out every place tile), with a short status line instead; the progress bar has spoken text; ratings are spoken as "Rated 4.8 (n ratings)".
- **AI suite ledger.** The AI browser suite keeps a daily spending ledger in `apps/api/tripweave-e2e-8112.sqlite3` (git-ignored). Its cap is now 5,000 USD so repeated runs can't hit "paused until tomorrow"; if that error ever shows up in the suite, delete that file.
- **Day quality (December 12).** `day_checks.py` holds the rules; `assistant.py` runs them after each save.
  - Evenings: the prompt no longer says early starts end by 20:00. Full days run to about 21:30-22:00, with an after-dinner stop (`early_finish`).
  - `get_itinerary` gives each day a computed `sunset` and, for outline days, `pacing` (start, lunch, sunset viewpoint, dinner, after-dinner stop).
  - Repaired by code (`day_checks.repairs`, `_repair_times`): night streets before dark move after dinner, observation decks move to the hours before sunset, the hotel goes last. These show as "Moved ..." in the change list.
  - Reported once per turn (`_fresh`): `time_checks`, `variety_checks` (deck cap), `balance_checks`, `weak_stops`, `same_visit`, `book_ahead`, `outline_checks`, dishes within two days.
  - Reply gate: when a saved day still ends early, has a morning or 2-hour hole, or breaks the deck cap, the first `reply` is sent back once.
  - One hotel per city; plan requests now ask for it as the day's last stop.
  - Outline: every interest must get a pick (`cover_interests` fallback), and corridors or gates beside a sight are skipped.
  - Second round (not yet re-run against live Google and OpenAI; covered by unit and fake-provider tests only):
    - **Gap filler** (`_fill_holes`): after the model replies, a gap over 2 hours on a saved day gets one nearby sight (an outline spare first, otherwise one nearby search), saved as one extra version and shown as "Added X to day N to fill a long gap". Skipped for relaxed trips, "free time" requests and without live search.
    - **Spare places**: each outline day stores `spare_place_ids` (up to 4 good places within 2.5 km that the day doesn't use); requested days get them as `spare_places`.
    - **Deck cap in the outline** (`cap_decks`): the least popular decks beyond the cap are dropped before the outline is saved. "S View" names count as decks.
    - **Interest seeding** (`seed_interests`): a mall is no longer a shopping pick; an interest with no pick gets one search for a named district ("famous shopping district in Tokyo"), so Ginza-type places can be found.
    - **Fewer input tokens** (`_shrink_items`): before each model call, tool results older than the last 8 items are cut down to refs and names (searches) or the outline plan (itinerary reads).
  - Third round (December 12, after two live Tokyo runs):
    - Refused when saved (`_extra_deck`, `_poor_adds`): a deck over the cap, a fourth food stop in a day, a mall or low-rated shop as a shopping pick. A place the traveller names in the request is always allowed.
    - `_repeated_places` and `_doubled_places` now cover `replace` too (Skytree Town was on day 1 twice).
    - Filler (`_fill_holes`) needs 4.2+ and 300+ ratings and skips malls, tours and gates. It also adds one after-dinner stop (night view, illuminated sight) when a full day still ends before 20:30, then re-runs `_repair_times` so the hotel stays last.
    - The prompt reader now returns `themes` (Nightlife and others) and reads Shopping as an interest; the web page applies them.
    - Known: the cards the filler adds are not in the reply's `places`, so the chat shows them only in the change list.
  - Fourth round (after the third live Tokyo run):
    - Evening stop: tried with two queries (night views, then a night street) and looser limits (4.0 and 100 ratings), because a night lane is rated less often.
    - Morning: a full day whose first stop is after 10:30 gets one sight before it (`_fill_holes`, "so the day starts in the morning").
    - Hotel: when the plan request asks for a place to stay and the city's first day has none, `_add_hotel` adds the best-rated one near the day's last stop at 22:00.
    - Refused when saved: a second observation deck on the same day; a sight with under 100 ratings or under 4.0, or a side street or part of a place (`SUB_PLACE`, "Central Street", "2F", "66 Plaza"). Reported: days running past 22:15 (`late_finish`), also checked by the reply gate.
    - Prompt: a stop's note describes that stop only.
  - Fifth round (fourth live Tokyo run, plus Lisbon and Prague, 3 days each):
    - Tokyo left day 3 empty: the deck cap and the food limit refused the whole save twice. Now `_drop_refused` leaves out only the refused stop and saves the rest (result key `left_out`); a lone refused stop is still refused.
    - A bar, pub or cocktail place no longer counts as a food stop (`day_checks.DRINKS`), so a nightlife stop is not a fourth meal.
    - Wording is city-neutral: the refusal text and the night-street query no longer name Tokyo or izakaya.
    - Lisbon and Prague: every day filled, one area per day, one hotel, bars as evening stops. Known: Lisbon day 2 (Belém) ends 19:45 with no night stop, and one stop kept a note written for another time of day.
  - Sixth round (after the Tokyo rerun):
    - `day_checks.same_landmark` and `_same_landmark` in the guards: an add that repeats a stop's name within 700 m ("Tokyo Skytree" and "Tokyo Skytree Town") is left out. Adds only, so a replace can swap the twin.
    - A gap is filled with a second kind of stop when the first query has nothing usable (`DAY_QUERIES`, `_day_hole_card`); the day 3 gap of 2.5 hours had no usable park or sight nearby.
    - `PHOTO_OP` (3D, mascot, selfie, billboard, giant cat) is weak. A restaurant under 150 ratings (`MIN_FOOD_REVIEWS`) is refused. `SPREAD_METERS` is 3 km, down from 4.
    - Not fixed: Godzilla Head (4.4 from 6,500 ratings) is still allowed.
  - Seventh round (QA pass and the fifth Tokyo run):
    - Fillers: a view deck is never a daytime filler (and "city view" counts as a deck); a place that is part of a planned stop is skipped (`same_landmark` in `_usable_for_hole`); a gap of four hours or more gets two stops.
    - Web: the Add activity list only offers the trip's own city samples; the trip switcher shows dates; `app/not-found.tsx` is a branded 404; on a phone the map caption and dock sit above the map credit, which is at the bottom (`planner.css`, max-width 760px); the Keep/Return bar is one row on a phone.
    - Left as is: a manual edit retires the pending AI review (its revision no longer matches), which is by design.
    - Open from the QA: three tab stops per stop card. (The phone items below were fixed in the eighth round.)
  - Eighth round (live runs in new kinds of places, December 12). Trips planned with the real AI, no changes needed for most:
    - New York, 3 days: every day one area, 3 meals a day, a night stop on day 3. Flaw: day 2 visited Chinatown twice (2 km zigzag).
    - Ubud (Bali), 4 days, relaxed: all days full, temples and rice terraces, drives of 2-4 km between stops (fine there). "Bali" alone is not offered as a destination (only villages and unrelated towns), so use "Ubud".
    - Rome then Florence, 5 days: all days full, the move day starts at 10:00, a hotel in each city. Flaws: "Cathedral of Santa Maria del Fiore" plus "Piazza del Duomo" (and Spanish Steps plus Piazza di Spagna) as two stops; the Sistine Chapel as its own stop after the Vatican Museums (not fixed; no general rule).
    - Cesky Krumlov, 3 days, relaxed: 8, 8 and 3 stops, all in one small area. Day 3 is a short morning because the town has few places.
    - Fixed because of these runs:
      - `day_checks.same_landmark` also treats a square ("piazza", "plaza", "square", "platz", "place", "plein") within 150 m of another sight as one visit; a restaurant or hotel on it is not (`SQUARE`).
      - `assistant._drop_wrong_time_notes`: a tip written for another time of day (an "after-dark stroll" at 12:05, an "afternoon pastry" at 08:45) is dropped from an add, replace or retime before saving (`day_checks.note_fits_time`). A retime only clears the note it carries; an old note stays. Seen in Lisbon, Rome and Krumlov.
      - `trip_prompt.read_destinations`: if no "in/visit/days in" phrase is found, it reads the cities after a colon ("5 days from September 10: Rome then Florence by train") and stops at "by". Castles, palaces, cathedrals, churches and galleries count as Culture; old towns and old city as Sightseeing.
    - Phone items done: the menu has a "Trip actions" group (Commitments, Import visits, Trip details, Trip history, People & sharing) shown only at 600 px and under, because the header icons only have tooltips there (`menuAction` in `studio.tsx`, `.tp-menu-actions` in `planner.css`; test `tests/phone-menu.spec.ts`). The thumbnail photo credit is 11px (was 9px). The Google Maps links in the assistant's place cards are at least 24px tall.
    - Rome-Florence re-run (colon prompt): both cities read from the prompt, the Duomo and Spanish Steps duplicates gone. One stale tip survived ("near sunset" on a 09:00 stop), so `assistant._clean_notes` now runs once after each turn (after the fills) and clears any tip on a touched day that does not fit its final time, in one quiet save with no line in the change list.
    - Prague (balanced, castles and old towns): 3 full days, one area each, a pub as the night stop on day 2. Flaw fixed: a "Golden Pub Crawl" was picked as day 1's night stop; `day_checks.BOOKED_EVENT` (pub, bar or club crawl, party bus, booze cruise, any "crawl") is now a weak stop everywhere (`weak_stop`, adds, fillers). "Start early" and "first thing" now count as morning tips in `note_fits_time`. Not fixed: Prague Castle, St Vitus, the Old Royal Palace and Golden Lane are four stops for one complex (they are paid sights inside it).
    - Istanbul, 4 days, active: all days full, one area a day (Sultanahmet, bazaars, Galata and Beyoglu, Bosphorus), no repeats. Flaw not fixed: day 4 had a second dinner (a "Terrace & Grill" 85 minutes after dinner). It is the model's own pick, and `_meal_checks` already flags two dinners.
    - **Day trips (built December 12, after Reykjavik stayed in town).** A 3-day Reykjavik trip that likes "nature, waterfalls, hot springs" had no waterfall or hot spring: stops over 60 km from the city were refused (`FAR_FROM_CITY_METERS`), the day spread limit was 3 km, the outline searched only 20 km around the centre, and the prompt's words were not kept. Now:
      - Theme: `"Day trips"` in `schemas.TripPreferences.themes`, read by `trip_prompt.THEMES` from day trip(s), road trip(s), waterfall(s), geyser(s), glacier(s), lagoon(s), volcano, national park(s), fjord(s), countryside, safari. The web themes list (`travel-interests.ts`) has it too (it appears as a chip in the prompt planner and form).
      - Outline (`trip_outline.py`): a trip of 3+ days with the theme also searches "waterfalls, national parks and natural wonders near the city" (`INTEREST_QUERIES["Day trips"]`; `queries()` always keeps it, `MAX_QUERIES` is now 12 — the old cap of 10 also cut later themes such as Relaxation's hot springs). `outlying()` keeps the best-known places 25-150 km away (`assistant.DAY_TRIP_FROM_METERS`, `DAY_TRIP_METERS`; 500+ ratings, top 10) and they go to the model as "Day-trip areas" (up to 3 clusters). `settle_day_trips` makes each day all city or all day trip, one day trip per 3 days, one area only, title "Day trip: ...". `force_day_trip` gives the middle day to the best-known area when the model planned none (it did not on the first run). `drive_note` adds the drive (km x 1.25 at 75 km/h) to the day's theme: first stop no earlier than 08:00 + drive (at most 10:00), last ends by 21:30 - drive. `cover_interests` skips far places.
      - Per-day planner (`assistant.py`): `_far_places` allows `DAY_TRIP_METERS` for a trip with the theme; `_area_checks` allows `DAY_TRIP_SPREAD_METERS` (60 km) on a day centred more than 25 km from its city; `_fill_holes` leaves such a day alone (`_is_day_trip`); the instructions say to follow the outline's drive times and not to swap long legs.
      - Live Reykjavik (trip with the fix): day 1 and 3 in town, day 2 = Seljalandsfoss, Gljufrabui, Skogafoss, fish and chips, Kvernufoss, dinner on the way back, 10:00 to 19:40. Hot springs were still not in that run (Relaxation search was cut by the old cap; fixed afterwards, not re-run).
      - Not done: a real Routes call for the drive (the time is an estimate), a hotel move for an overnight, day trips on trips under 3 days or for a stay in several cities (the first city's centre is used per day), and a rule against two long-drive days in a row.
    - The map does fit to its pins (checked at 375 px on Rome day 1: all 10 pins in view). The earlier QA note saying otherwise was wrong. Travel-time labels do overlap pins in a dense cluster (cosmetic, not fixed).
    - The walking-route 503 in the console is the public street router failing from this machine; the UI falls back as designed. Left as is.
    - Not checked: the timed Google Maps link on a real phone (task 6 below).
  - Watch on the next live run: whether the filler picks sensible sights, input tokens per day, and whether shopping now lands on a real district.

## Next tasks (in order)

1. **Long multi-city plan: checked twice on December 10, 2026.**
   - First run: 4 of 15 days stayed empty. `retime` and timed `add` never re-sorted a day, so stop order and clock times
     disagreed (`timeline_out_of_order`). No retime could clear that, and the warning was reported for the whole trip
     on every save, so the model kept retiming (about 70 retimes) and ran out of rounds before the second day.
   - **Fixed** in `itinerary_edits.apply`: a fully timed day is put back in clock order after each change
     (`_order_by_time`), and warnings now cover only the days the change touched.
   - Second run: 14 of 15 days filled, no warnings, 17 retimes, no repeats, every day in its own city; 7 min, $0.29.
     Day 4 was still skipped once (the model saved day 3 and ran out of rounds). Watch for this; it may need a larger
     `MAX_ROUNDS` or one day per request.
   - Third run, after the tight-timings fix (task 4): 13 of 15 days filled, no warnings, 8 retimes, 8 stops moved by the
     server, no repeats; 6.5 min, $0.25. Days 4 and 12 were empty: the model again ran out of rounds on the second day of a
     2-day request (day 4 was skipped in both later runs).
   - **Fixed** in `trip-assistant.tsx`: after each planning request the app reloads the trip and, once, asks again for
     each requested day that is still empty ("Day N of my ... trip is still empty. Plan day N completely ...").
   - Fourth run: **all 15 days filled**, no warnings, no repeats; 4 follow-ups (days 2, 6, 12, 14), 12 requests, 8.5 min,
     $0.30. Twice the model said both days were planned when the second was empty; the follow-up caught both.
   - **Cost warning:** the dollar figures above are OpenAI only (the reply `usage`). Google Places and Routes calls are
     reserved separately in `provider_daily_budget`, and five 15-day runs on December 10 reserved $99.98, hitting the
     $100 daily cap (about $20 per run, at the configured maximum prices). The likely main cost is the route matrix
     checked on every save (`_review_routes`: n x (n-1) elements at `TRIPWEAVE_ROUTE_ELEMENT_MAX_MICROS`, $0.015 each).
     **Partly fixed:** the matrix was cached as whole blocks, so adding one stop re-bought every pair of the day on each
     save. `_matrix_mode` in `day_routes.py` now caches each pair (including "no route") and charges only new pairs, so
     adding a stop to an n-stop day costs about 2n elements instead of (n+1) x n. `CACHE_SIZE` is now 8192 cells.
     Not yet measured on a real run (the cap was spent); compare `provider_daily_budget.reserved_micros` before and
     after the next run. Place searches and `get_day_routes` calls are still charged as before.
   - Daily cap lifted locally (December 10): `TRIPWEAVE_PROVIDER_DAILY_MAX_MICROS=999999999999` in `.env.local`, the
     largest value `configured_micros` accepts (removing the key turns every provider off). Restore a real cap before
     any shared or production use.
   - Sixth run (after per-pair route caching, cap lifted): 15/15 days, 97 stops, 13 requests, no warnings, 9 minutes.
     Meals: no day over 3 food stops, no double lunch or dinner, no missing lunch, one day without dinner. 3 repeated
     places. OpenAI reported $0.36 (3.4M input tokens). The shared budget reserved $23.92 for the run (all providers at
     configured maximum prices, OpenAI included), so per-pair caching did not cut the total much. The budget table
     keeps no per-provider split; log `reserve` by cost key to find the main cost before cutting further.
   - Spending is now logged: `provider_budget.reserve` writes `Budget: <cost key> xN = M micros (T since start)` to the
     API log, with a running total per key since the server started. Seventh run (15/15 days, 107 stops, 15 requests,
     no repeats, 11 minutes) reserved $27.16:
     - Google route elements: $18.51 (68%). Most is the per-day travel matrix checked on saves (every pair of stops,
       in transit and, where transit has no route, drive); about $2.80 is single legs from `get_day_routes`.
     - Google place searches: $5.08 (127 searches).
     - OpenAI assistant calls: $3.52 reserved (176 calls at $0.02); OpenAI itself reported $0.47.
     - Place photos: $0.05.
     Each pair is now bought once, so the matrix cost is about n x (n-1) elements per day per mode. Next cut: check only
     consecutive legs on AI saves (n-1 per day) and keep the full matrix for "Optimize route". Prices are the configured
     maximums; check Google Cloud billing for the real figure.
   - **Done (December 10): AI saves buy only the legs.** `_review_routes` in `itinerary_edits.py` orders a day by free
     straight-line estimates (`day_matrix(..., live=frozenset())`), then asks Google only for the n - 1 legs of the final
     order (`live=legs`); `travel_matrix` takes a `live` set of pairs and estimates the rest. "Optimize route" still buys
     the full matrix. A reorder note now credits "Travel estimates"; close stops (under a 10-minute saving) are no longer
     reordered. Eighth run (15/15 days, 101 stops, 13 requests, no warnings, 9 minutes) reserved **$10.08**, down from
     $27.16: routes $2.90 (was $18.51), place searches $4.04, OpenAI calls $3.10 reserved ($0.40 actual), photos $0.05.
     Meals this run: one day over 3 food stops, two days with two lunches, four without dinner (runs vary).
   - Fifth run, with meal checks (see below): days 1-11 planned with no extra lunches, no missing lunch and one missing
     dinner (run 4: three double lunches, five days without dinner). It stopped at day 12 when the daily cap was hit;
     the planner stops cleanly on that error.
   - Plan quality to improve: some days have 3-4 food stops (day 8: lunch, a 16:00 meal and a 18:00 dinner; day 12:
     four), a sight after dinner (Fushimi Inari at 18:35), a zigzag on day 15 (Nakanoshima, Abeno Harukas, then Umeda),
     and a tourist information center added as a stop.
   - **December 11: rounds grow with saves.** `MAX_ROUNDS` (14) is now the limit only while nothing is saved; each
     applied `update_itinerary` raises it to at least 4 rounds past that save, up to `MAX_ROUNDS_WITH_SAVES` (24).
     `TURN_SECONDS` still bounds the turn. Eighth run (Tokyo/Kyoto/Osaka, 15 days): 15/15 days, 92 stops, no warnings,
     no repeats, 8 min, OpenAI $0.38; about $10.25 reserved in all (routes $3.95, place search about $3.3, assistant
     calls $2.94 at the reserve price). Days 4 and 14 were still empty after their 2-day request and were filled by the
     app's follow-up. Each request took 45-71 s, so the time limit was not the cause; the model replied "days 3-4 are
     planned" with day 4 unsaved.
   - **Done (December 11): one day per request.** `CHUNK_DAYS = 1` in `trip-assistant.tsx`; each request reads "Plan day
     N of my 15-day trip ...". Where to stay is asked only on day 1 and on the first day of each stage, so hotel searches
     aren't repeated daily. The empty-day follow-up stays as a backup.
   - Ninth run (one day per request): **15/15 days on the first try, no follow-ups**, 102 stops, no warnings, no repeats,
     8.3 min (23-57 s per request), OpenAI $0.32; about $11.15 reserved in all (routes $4.17, place search $4.04,
     assistant calls $2.90, photos $0.05). Osaka got okonomiyaki on days 11, 13 (twice) and 14, so `meal_checks`
     now also flags the same dish at two meals on one day or on neighbouring days. It reads dish words (okonomiyaki, sushi,
     ramen, tempura, pizza and so on) from the stop's name and notes, so nothing new is stored. Not yet checked with a real run.
2. ~~Save truly one day at a time~~ **Done.** `update_itinerary` now refuses a change that adds non-hotel stops to more
   than one day, and tells the model to save each day in its own call (`_days_added_to` in `assistant.py`).
3. ~~No repeats within one request~~ **Done.** A place added twice in one change is refused (`_doubled_places`; hotels
   excepted).
4. ~~Tight timings~~ **Done.** When the AI saves a day, an unlocked stop that starts before the previous stop ends plus
   the travel between them is moved later (`_make_room` in `itinerary_edits.py`), and the change list says "Moved X to
   HH:MM to leave time to get there". Stops are never pushed past midnight or moved when locked; those still get a
   schedule warning. Not yet checked with the real AI.
5. ~~Intercity directions with a time~~ **Done.** Live intercity estimates now link to Google Maps leaving at 09:00
   (`DEPART_AT`, the transfer block's departure) on the day of each planned move (`intercity.move_days`: saved stages,
   or the even split). City pairs that are not a planned move keep the untimed `api=1` link. The city-pair route check
   already passed its chosen time.
6. **Verify the timed Google Maps link on a phone.** It uses Google's undocumented `data=!…!8j<seconds>!3e<mode>` path
   form. If it stops working, fall back to the `api=1` link (no time).
7. ~~Walking routes~~ **Done.** `walking_routes.preview` retries a busy router (429, 502-504) or a dropped connection
   twice, after 0.5 s and 1.5 s; a definite error (such as a 400) is not retried. Worst case is about 17 s before
   "Street route unavailable". Not tried against the live FOSSGIS server while it was failing.
8. ~~Flaky tests~~ **Hardened; could not reproduce here.** On this computer all three passed 48 times in a row alone,
   and the full suite passed 3x, 2x and once with 8 workers. Likely causes fixed anyway:
   - `v3-journey.spec.ts`: the phone view switch used `isVisible()`, which does not wait, so a slow render skipped the
     switch; it now uses `showView` (in `studio-tools.ts`), which decides from the viewport. The draft stop count after
     Redo is polled instead of read once.
   - `atlas-design.spec.ts`: the 7 s per-action limit is now 15 s; one slow screen of 18 failed it under parallel load.
   - `travel-management.spec.ts` viewer test: waits 20 s (was 12 s) for the editor's 8-second shortlist refresh.
   Other tests still use `if (await x.isVisible())` for the view switch; move them to `showView` if they flake.

9. **Meal checks (added December 10).** After each AI save, `_meal_checks` in `assistant.py` reports days with more
   than 3 food stops, two lunches or dinners, or no lunch (11:00-14:30) or dinner (17:30-21:30) as `meal_checks`, and
   the instructions tell the model to fix them. Food stops under 45 minutes count as a café or snack, not a meal.

## Not now

Don't start these unless asked:
- flights, prices and booking inside the app (needs a booking partner);
- storing Google place data in static files, e.g. baking AI plans into Explore pages (Google's terms forbid it; only place IDs may be kept);
- drawing Google route lines on the map (Google's terms forbid it on our OpenStreetMap map).

## Notes

- **The daily spending cap is lifted on this computer** (`TRIPWEAVE_PROVIDER_DAILY_MAX_MICROS` is very high in
  `.env.local`) so long test runs don't stop. Set a real cap again before anyone else uses this setup.

- The design Stop hook flags `.ta-add-button` in `planner.css` as a "side-tab". It is the divider inside the "Add to
  day" split button, a false positive, and was left as is.
- The browser suites serve the built app in `apps/web/.next`. Run `npm run build` first, or they test a stale build.
- After merging someone else's work, run `npx tsc --noEmit -p .` in `apps/web`: a past merge left broken JSX that only
  showed up at runtime.

## Report back

For each task: what changed (files), what the tests cover, anything you couldn't verify, and any decision you made
that the brief didn't settle.
    - Reykjavik re-run (hot springs): the prompt "4 days in Reykjavik in March, relaxed pace: see the waterfalls..." read the whole sentence as three cities. A month ("in March") or a colon now ends a destination name. Without a start date the prompt page skips the AI plan (it only runs with dates), so give one. Hot springs were not picked because themes were never covered by the fallback and places have no Relaxation category: `cover_interests` now also covers theme likes, and Relaxation matches spa, lagoon, hot spring, geothermal, bath, sauna in the name (`SPA_PLACE`). The live re-run made day 2 a Golden Circle day (Thingvellir, Öxarárfoss, Friðheimar, Brúarfoss, Reykjadalur hot spring river). Not fixed: that day ends 21:05 although the drive note says 19:00; a second dinner on day 3; day 4 has only 3 stops (ends 13:05).
    - Follow-up on those three: (1) `_area_checks` now tells the model when a day trip's last stop ends after `day_checks.day_trip_last_end` (21:30 minus the rounded drive back; the same helper feeds the outline's drive note). Checked against the saved Reykjavik trip: it flags the 21:05 finish ("should end by 20:30"). Not re-run live. (2) The dinner window now starts at 17:00 (was 17:30), so a 17:25 food hall plus a restaurant is caught as two dinners. (3) Short day 4 is left as is: gap and evening fillers skip relaxed trips on purpose.
    - Ninth pass (fix-everything round):
      - Undated prompts: with "Decide exact dates later" on, the prompt page now plans with the AI too (placeholder dates, as the structured page does). Before, it silently made an empty draft and the studio said "Research unavailable". AI test `plans an undated prompt with AI`. The help line under the form no longer says "search Wikipedia" when the AI is on.
      - Duplicates: `day_checks.same_complex` treats a castle with its cathedral (Prague Castle, St Vitus), the Vatican with the Sistine Chapel, the Alhambra, Forbidden City, Acropolis, Louvre, Versailles, Topkapi, Sagrada Familia, and a district named twice (Chinatown, Old Town, ...) within 1 km as one visit. Confirmed live: Prague Castle is now one 2-hour stop.
      - Day trips: never back to back, never on the first or last day. Not done on purpose: trips under 3 days, a Google Routes call for the drive time (the estimate is within about 20 percent and a call costs money), and moving the hotel for a night away.
      - Destination search: a region name ("Bali", "Tuscany", "Texas") offers its biggest towns first (`city_index.region_hubs`). A famous city still wins ("Paris").
      - Relaxed trips: a day with 2-3 stops that is over before 15:00 gets one afternoon stop. The plan request says "Pace: relaxed", which tripped the free-time check (`NO_FILL`); `PACE_WORDING` strips that line first.
      - Map: travel-time labels that would sit on a pin or on another label are hidden and come back as the map zooms in (`street-map.tsx` declutter).
      - Left as is, with reasons: three tab stops per stop card are the select button plus the two photo-credit links (Google's attribution has to stay linked); the tablet map overlay is about 15 percent of the map at 820 px, not 40 as noted before.
      - Found by the last live Prague run, fixed in code but not re-run live: a "Czech dinner" tip on a 14:30 stop (`day_checks.repairs` now moves a meal whose tip names only dinner before 16:30 to 18:30, or one naming only lunch after 15:00 to 12:30). Still open: Vyšehrad (a park) planned 19:55-21:55 at night, and day 1 of a relaxed trip ending at 16:55 with the hotel at 22:00.
      - Tenth pass (new findings): `day_checks.repairs` moves a park, castle, museum or similar (`_daytime_place`) planned from 19:30 to the afternoon, if there is a free slot. The prompt page now says why "Plan with AI" is disabled (no city picked, no time zone, and so on) and keeps the button off until the server has said whether the AI is on (`aiKnown`), so a fast click cannot take the no-AI path. Not changed: empty drafts left by older failed attempts stay in My trips (they can be archived); no cleanup job. Day 1 of a relaxed trip ending at 16:55 was mostly the mis-timed dinner, which the earlier meal-time repair now moves. None of these were re-run on a live trip.
      - Eleventh pass (clean slate): the prompt page shows neutral wording ("Plan", "get your plan") until the server says whether the AI is on, so it no longer flashes the non-AI text. My trips labels an owned trip with no places "Empty trip" so old failed attempts are easy to spot and archive. A live Vienna run (undated, relaxed, 4 days) was clean: one area a day, dinners at 18:30, no night parks. It showed Belvedere and Schönbrunn each split into three or four stops, so the complex list gained Belvedere, Schönbrunn (with the Gloriette, Carriage Museum, Palm House) and the Hofburg group. The meal-time and night-park repairs were not re-triggered in that run, so they are covered by unit tests only.
      - Checked on saved live data (no paid calls): running `day_checks.repairs` on the saved Prague trip moves the 14:30 "Czech dinner" stop to 18:30. The 19:55 Vyšehrad stop had no free slot at full length, so a park that fits nowhere is now shortened to 90 or 60 minutes (the move carries `duration_minutes`, and `_repair_times` passes it on). Running `same_landmark` over the saved Vienna trip flags every Belvedere, Schönbrunn and Hofburg pair, and nothing in the 4-day Prague trip except Old Town Square with its Old Town Hall. These rules only refuse new adds; they do not rewrite a saved plan. Still not seen in a full live planning run.
