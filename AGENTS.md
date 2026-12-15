# TripWeave: notes for coding agents

TripWeave is a trip planner: a Next.js web app (`apps/web`) and a FastAPI API (`apps/api`), with an AI assistant that
plans and edits itineraries from real place, route and weather data.

## Layout

- `apps/api/tripweave/`: FastAPI app (`main.py` builds it; the routes live in `routes/`, one module per area, each with
  `register(app, ctx)`), SQLAlchemy models (`models.py`), Alembic migrations.
  - `assistant.py`: the AI trip assistant's turn loop (OpenAI Responses API with the tools `get_itinerary`, `search_places`,
    `update_itinerary` and `reply`). Its parts: `assistant_prompt.py` (instructions and tool schemas), `assistant_model.py`
    (the OpenAI client), `assistant_turn.py` (turn state), `assistant_tools.py` (read tools), `assistant_update.py` (the
    save tool), `assistant_review.py` (checks on every save) and `assistant_fill.py` (filling empty hours and hotels).
  - `trip_changes.py`: trip-level changes the assistant may only propose (flexible dates, city stages, a booking, the budget
    target). The `propose_trip_change` tool checks and stores them with the answer; the traveller applies or dismisses each
    through `/assistant/messages/{id}/changes/{change}/apply|dismiss`, which run the same code as the screens.
  - `place_expiry.py`: Google place cards in old chat answers lose their details after 30 days (only the place id, name and
    kind stay), as Google's terms allow a short cache and place ids only. Saved stops keep their own name, category,
    coordinates and place id. The shared page therefore shows no map; its stops link out to Google Maps.
  - `place_search.py`: Google Places API (New). `day_routes.py`: Google Routes API travel times per leg, with each
    transit ride's line and stops. See `docs/routes-and-transit.md` for the walking server and the Maps Embed key.
  - `optimizer.py` + `proposals.py`: the existing "Optimize route" day reordering. `feasibility.py`: schedule checks.
  - `day_order.py`: retimes a day after a manual reorder and orders untimed days. `trip_dates.py`: moves a flexible trip from
    its placeholder dates to chosen ones; while `placeholder_dates` is set, nothing may rely on those dates.
  - `trip_prompt.py`: reads a free-text trip request (dates, group size, pace, interests).
  - `planning_style.py`: the traveller's wishes (a day's focus, kinds to avoid, parts of the day kept free, meals, mornings)
    turned into each day's soft `plan_rules`. The checks, the server's gap filling and the model all read them; hard rules
    (real places, locked stops, opening hours, overlaps) never come from there. `change_review.py`: small or major AI change.
    `assistant_preview.py`: on a trip with stops, a turn edits a private copy; a major change waits there until applied.
  - `provider_budget.py`: daily spending cap for paid APIs, whole service and per account
    (`TRIPWEAVE_PROVIDER_ACCOUNT_DAILY_MAX_MICROS`). `removal.py`: delete a trip or an account. `housekeeping.py`: hourly cleanup.
    `operations.py`: rate limits per visitor (needs `TRIPWEAVE_GATEWAY_SECRET`, see `.env.example`). `provider_http.py`: outbound HTTP helpers.
- `apps/web/app/`:
  - `studio.tsx`: the three-panel trip studio and its state. Its parts: `studio-stop.tsx` (a stop card and its travel leg),
    `studio-day-conditions.tsx` (weather and rain swap), `studio-forms.tsx`, `studio-boot.ts` (the first view's requests). `studio-map.tsx`, `street-map.tsx`, `coordinate-map.tsx`: the map (MapLibre with OpenStreetMap tiles).
  - `trip-assistant.tsx`: the AI chat panel. `plan/prompt/prompt-planner.tsx`: the "plan from a prompt" page.
  - `planner.css`: studio styles (`--tp-*` tokens). `types.ts`: shared types and the `request()` helper.

## Commands

The Python venv is at `.venv` in the repo root. On Windows use `.venv/Scripts/python`; elsewhere use `.venv/bin/python`.

```sh
# backend tests (from apps/api)
PYTHONIOENCODING=utf-8 ../../.venv/Scripts/python -m pytest -q
# web (from apps/web)
npx tsc --noEmit -p .
npm run build
PLAYWRIGHT_CHANNEL=chrome npx playwright test     # main browser suite (no AI, no Google)
PLAYWRIGHT_CHANNEL=chrome npm run test:e2e:ai     # AI + Google flows against tests/ai/fake-providers.py
# lint: `.venv/Scripts/python -m ruff check .` (apps/api), `npm run lint` (apps/web); apps/api/requirements.lock holds the
# exact versions that passed (refresh: `python -m piptools compile --strip-extras -o requirements.lock requirements.txt`)
# AI evaluation (from apps/api; free, no network). Add --real --yes-spend only with the owner's OK: it costs money.
PYTHONPATH=. ../../.venv/Scripts/python evals/run_eval.py          # also runs evals/quality_eval.py (scenarios + plan scorer)
```

All of these must pass before you call a task done. The main browser suite has an occasional flaky test, so re-run
just the failures with `--last-failed` before treating one as real.

## Rules

- **Additive API changes only.** Don't rename or remove existing routes or response fields; the web app and tests depend on them.
- **Every external call goes through the existing provider pattern:**
  - a `configured()` function that returns `None` when the key or cost limits are missing;
  - a cost charged through `provider_budget.reserve(engine, COST_KEY)` before calling;
  - a short in-memory cache;
  - `ProviderUnavailable`, turned into a 503 with a friendly message.
  - The UI must still work, using fallbacks, when a provider is off or fails.
- **Fake providers for tests.** New Google/OpenAI calls need a stand-in in `apps/web/tests/ai/fake-providers.py` and a base URL setting (see `provider_http.base_url`). Unit tests use fake provider classes and never touch the network.
- **Google's rules:**
  - Google route data must not be drawn as lines on our OpenStreetMap map. Show times as text with "Google Maps" credit, and link out to Google Maps directions.
  - Keep the map and photo credits visible.
- **Never print, log or commit API keys.** Local keys live in `apps/api/.env.local`, which is git-ignored. It is loaded only when `TRIPWEAVE_ENV_FILE` points at it.
- **Brand:** TripWeave blue/white/aqua with DM Sans. Don't copy other products' logos, images, wording or code. Use the existing `--tp-*` CSS tokens.
- **Writing style for any UI text:** short, plain words. Use real data only and never invent facts about places (opening days, prices).
- Keep functions small and match the style of the file you're editing. Comments say *why*, not *what*.
- Don't commit unless asked. One task = one focused change with its tests.
