# Handoff: remaining trip planner work

Read [AGENTS.md](../AGENTS.md) first for the layout, commands and rules. Do the tasks **in order**, one at a time.
Each task lists what's wrong today, what to build, where the code is, and what "done" means. Finish one task, with
all checks passing, before starting the next.

## Where things stand (December 2026)

Already done and committed (see `docs/trip-planner-parity-plan.md` for the full plan):

- **AI planning from a prompt:** `/plan/prompt` → studio with `?ai=plan`. The AI plans every day using real Google places.
- **AI chat that searches and edits:** changes apply at once, then **Keep new version** / **Return to previous version**.
- **AI feedback from the server:** `assistant._update_itinerary` reports free gaps over 60 minutes (`_gaps`) and places closed on that weekday (`_closures`), and refuses to add more than one hotel.
- **Real travel times per leg** (`day_routes.py`, `GET /api/v1/trips/{id}/day-routes?day=`):
  - walk up to 1.5 km, otherwise transit, otherwise drive;
  - shown in the day plan with a Directions link;
  - in-memory cache for 10 minutes; each leg charges `TRIPWEAVE_ROUTE_ELEMENT_MAX_MICROS`.

---

## Task 1: Order each day's stops to cut travel (main task)

**Problem.** AI-planned days still zigzag. Example from a live Rome plan, day 2: Vatican Museums → lunch → St Peter's
→ Castel Sant'Angelo → café → dinner → Janiculum Hill (a 30-minute bus at night). The existing **Optimize route**
button (`studio.tsx`, `compareDayRoute` → `POST /trips/{id}/schedule-proposals` with `route_day` → `proposals.draft`
→ `optimizer.optimize_day`) usually can't run. It returns `unavailable: "missing_travel"` because it only uses saved
`TransitEstimate` rows from the older evidence flow, and it needs every stop to have a start time.

**Build:**

1. **Travel minutes from `day_routes`.** Add a backend helper that returns travel minutes between every ordered pair of stops on a day.
   - Use the Google Routes **matrix** endpoint (`distanceMatrix/v2:computeRouteMatrix`, see `travel_research.py` for an existing parser) with the same walk/transit rule as `day_routes`, or fall back to the straight-line walking estimate when Google is off.
   - Charge the budget per matrix element and cache like `day_routes`.
   - Keep the matrix at 12 stops or fewer.
2. **Make `optimize_day` usable with those minutes.** Feed it this matrix when no saved `TransitEstimate` exists, so "missing_travel" stops happening for mapped stops.
3. **Ordering rules:**
   - Locked stops and stops with a fixed start keep their slot.
   - Meals stay near meal times: Food stops stay roughly 11:30–14:30 for lunch and 18:30–21:30 for dinner.
   - The first and last stop may move.
   - After reordering, recompute start times: previous start + visit length + travel minutes, rounded up to 5 minutes. Stops must not overlap.
4. **Run it after AI plans.** After the AI's `update_itinerary` adds 3 or more stops to a day, run the optimizer on that day inside the same AI change, so **Return to previous version** still undoes everything in one step.
   - Add a line to the change list, e.g. "Reordered day 2 to cut travel from 2 h 10 min to 1 h 25 min".
   - Only reorder if it saves at least 10 minutes.
5. **Tell the AI about real travel.** In the `update_itinerary` result, next to `free_time_over_an_hour`, add `long_travel` for any leg over 25 minutes (from the matrix), so the model can swap far-away stops. Add one line about it to the `INSTRUCTIONS` planning bullets in `assistant.py`.
6. **Manual button.** The **Optimize route** button in the studio should now work for any mapped day. Keep its current compare-then-apply UI.

**Done when:**

- Unit tests cover:
  - a zigzag day gets reordered with locked and timed stops kept in place;
  - meal windows are respected;
  - no reorder happens when the saving is under 10 minutes;
  - straight-line fallback works when Google is off;
  - the budget is charged per element and the cache is reused.
- An AI test (`tests/test_assistant.py`) shows an AI plan being reordered and undone in one step.
- An AI browser test in `apps/web/tests/ai/assistant.spec.ts` uses a fake matrix answer in `fake-providers.py`.
- All checks in AGENTS.md pass.

## Task 2: Pick the obvious city automatically

**Problem.** On `/plan/prompt`, typing "4 days in Rome…" still makes the user choose "Rome, Lazio, Italy" from a
list before **Plan with AI** works (`prompt-planner.tsx`: the `found` / `lookup` state and the `wherePanel` list).

**Build:** when the city lookup returns matches for the destination read from the prompt, pick the first match
automatically if either:
- it is the only match; or
- its name equals the typed text (ignoring case and accents) and no other match has that exact name.

Show the choice as a removable chip, as if the user had clicked it. The user can still change it. If the pick is
ambiguous (for example, two "Valencia" matches), keep today's list.

**Done when** a browser test covers both cases: "Rome" is picked automatically and the AI hand-off starts, and an
ambiguous name still shows the list. Existing prompt-page tests still pass.

## Task 3: Better categories for AI-added places

**Problem.** A cooking class was saved as "Sightseeing". Google places that are not museums, parks, food or hotels
all fall back to kind "attraction" (`place_search._kind`), and `itinerary_edits.CATEGORY` maps "attraction" to
"Sightseeing".

**Build:** use Google's `primaryType` / `types` to map more cases to TripWeave's existing categories. Look at the
`Category` type in `apps/web/app/types.ts` and the categories `itinerary_edits` allows, and don't add new ones unless
the UI already supports them. Examples:
- cooking classes and workshops → the closest existing category (likely "Culture");
- markets → "Shopping" or "Food";
- viewpoints and gardens → "Nature".

Keep the mapping in one table.

**Done when** unit tests cover the new mappings and unknown types still fall back to "Sightseeing".

## Task 4: Say when live travel times are paused

**Problem.** When the daily cap (`TRIPWEAVE_PROVIDER_DAILY_MAX_MICROS`) is spent, `day-routes` returns 503 and the
studio silently falls back to rough estimates.

**Build:** return a clear reason, without changing the 503 status:
- When `provider_budget.reserve` fails because the cap is spent, raise a distinct error (a subclass or a `reason` on `ProviderUnavailable`).
- Have the endpoint answer `{"detail": "Live travel times are paused until tomorrow (daily limit reached)."}`.
- In `studio.tsx`, where the day-routes request fails, show one small muted note above the day's stops: "Live travel times paused until tomorrow. Showing estimates." Show it only for this reason, not for other failures.

**Done when** a backend test covers the spent-cap message and the browser shows the note. Use a fake provider, or a
cap of 1 in the AI browser test config.

---

## Not now

Don't start these unless asked:
- prices and booking inside the app (needs a booking partner);
- a trip budget estimate;
- multi-city routing;
- drawing Google route lines on the map (Google's terms forbid it on our OpenStreetMap map).

## Report back

For each task: what changed (files), what the tests cover, anything you couldn't verify, and any decision you made
that the brief didn't settle.
