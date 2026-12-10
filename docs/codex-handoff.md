# Handoff: next steps for TripWeave

Read [AGENTS.md](../AGENTS.md) first for the layout, commands and rules. Updated December 10, 2026, before moving to a
new computer. Everything below is committed on `main` (latest: "Improve AI trip planning and route guidance").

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
4. **Database.** A new database starts empty; old local trips stay on the old computer. Before starting the API, and
   after every pull that adds a migration, run from `apps/api` (with `DATABASE_URL` set):
   `../../.venv/Scripts/python -m alembic upgrade head`. Missing this caused "no such column: trips.notes" and
   "not valid JSON" errors once.
5. **Check it works:** open `http://localhost:8150/api/v1/assistant/capabilities`. You should see
   `{"available":true,"live_places":true}`. Then run the checks in AGENTS.md.

## Where things stand

Done and tested (backend 287 tests, main browser 104, AI browser 26):

- **AI planning.** `/plan` and `/plan/prompt` hand off to the studio with `?ai=plan`.
  - Flexible-date trips also plan with AI; they get a start date a month out (or the first of the chosen month).
  - Long trips are planned 2 days per request (`CHUNK_DAYS` in `trip-assistant.tsx`).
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
- **Explore:**
  - shows 9 trips, 3 per row (Bucharest is hidden in `exploreGuides`; the planner still uses it);
  - the "Explore places" section is gone;
  - with AI on, "Copy to My Trips" creates a dated trip and the AI plans every day around the guide's highlights.

## Next tasks (in order)

1. **Check a long multi-city plan end to end.** Plan 15 days in Tokyo, Kyoto and Osaka from `/plan` with the real AI.
   Confirm every day is filled in the right city, days appear as they finish, nothing repeats, and the run time and cost
   are acceptable. The 2-days-per-request change has only been checked on 3-day trips.
2. **Save truly one day at a time.** In a real Tokyo run the AI still saved two days in one `update_itinerary`. Consider
   rejecting or splitting an update that adds stops to more than one day when planning, so each day shows up on its own.
3. **No repeats within one request.** `_repeated_places` only blocks places saved by an earlier change; two days in the
   same update can still share a restaurant. Extend the check to the same batch (hotels excepted).
4. **Tight timings.** Some plans put stops back to back (e.g. a 40-minute stop at 16:30 and the next at 17:00). Make the
   server reject or fix overlaps using visit length + travel time before saving.
5. **Intercity directions with a time.** `intercity.py` still builds "leave now" links; pass the chosen departure time
   to `day_routes.directions_url` like the day plan does.
6. **Verify the timed Google Maps link on a phone.** It uses Google's undocumented `data=!…!8j<seconds>!3e<mode>` path
   form. If it stops working, fall back to the `api=1` link (no time).
7. **Walking routes.** The public OSRM server (routing.openstreetmap.de) sometimes answers 503, so the map shows
   "Street route unavailable · Try again". Consider retry with backoff, or another free router.
8. **Flaky tests to stabilise:** `v3-journey.spec.ts` "plans six flexible Bucharest days", `atlas-design.spec.ts`
   "reviews all atlas screens", and the mobile viewer test in `travel-management.spec.ts`. They pass on re-run.

## Not now

Don't start these unless asked:
- flights, prices and booking inside the app (needs a booking partner);
- storing Google place data in static files, e.g. baking AI plans into Explore pages (Google's terms forbid it; only place IDs may be kept);
- drawing Google route lines on the map (Google's terms forbid it on our OpenStreetMap map).

## Notes

- The design Stop hook flags `.ta-add-button` in `planner.css` as a "side-tab". It is the divider inside the "Add to
  day" split button, a false positive, and was left as is.
- After merging someone else's work, run `npx tsc --noEmit -p .` in `apps/web`: a past merge left broken JSX that only
  showed up at runtime.

## Report back

For each task: what changed (files), what the tests cover, anything you couldn't verify, and any decision you made
that the brief didn't settle.
