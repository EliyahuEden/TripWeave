# Handoff: next steps for TripWeave

Read [AGENTS.md](../AGENTS.md) first for the layout, commands and rules. Updated December 10, 2026, before moving to a
new computer, and again December 11 (the UI review, one-day AI planning and the dish check). Check `git log` and
`git status` to see which of the December 11 work has been committed.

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
