# Third audit: implementation report (T01–T10)

December 14, 2026, on commit 06ebf64. Plan: [CLAUDE_HANDOFF.md](../../CLAUDE_HANDOFF.md). Evidence:
[third audit](third-audit-7586a3c/EXECUTIVE_SUMMARY.md), [coverage gaps](third-audit-7586a3c/TEST_COVERAGE_GAPS.md),
[visual opportunities](third-audit-7586a3c/BEFORE_AFTER_OPPORTUNITIES.md). The historical reports were not edited.

**Pushed to `main` as `da2f334` and `ccc53dd`; not deployed.** `da2f334` alone is missing one line in
`evals/plan_eval.py`, which `ccc53dd` restores. All ten items are implemented and checked locally, with scripted models and
stand-in providers. One paid run with real OpenAI and Google followed, with the owner's approval (see "Live run").
The CI result for the push has not been checked.

## Results

| Check | Before | After |
|---|---:|---:|
| API tests | 504 passed | 558 passed |
| Main browser suite | 183 passed, 3 skipped | 181 passed, 7 skipped |
| AI browser suite | 54 passed | 72 passed |
| TypeScript and production build | passed | passed |
| Scripted mistakes / seeded quality flaws caught | 18/18, 97/97 | 18/18, 97/97 |
| Prompt splits (all fields right) | 25/25, 15/15, 12/15 | 25/25, 15/15, 12/15 |

The four extra skips are the two Trip mode tests (on both widths) that skip after 19:00 Lisbon time; the final run was at
19:15. They passed in the earlier run. Rerun them in the daytime.

**Existing assertions that changed, and why**
- `test_assistant.py`: the side-by-side helper now asks for "a food tour", because its stand-in saves one food stop and that
  no longer completes a full day. The exact capabilities response gained the new, empty `unfinished` list.
- `test_evals.py`: `no_conflicts == 24` became `conflict_free_eligible == eligible_cases` (conflicts are still asserted to be
  zero on every row). The ballot fixture now states its requested dates.

## Each finding

### T05 · Evaluation is reproducible and totals are complete — done
- **Changed:** `evals/{run_eval,plan_eval}.py`, new `tripweave/assistant_trace.py`.
- `--multi-day` parses. Base, optional and whole-run reservations are separate. Each row counts model calls, searches, tool
  result classes, refusals and time. Unobserved values are `null` or listed as missing. A case that crashes stays in the
  report with its cost, and the command exits 1. New `--out` option.
- **Tests:** `test_evals.py` (help, refused paid run, stand-in multi-day run, failing case).
- **Live:** the paid path ran all seven cases with no errored case.

### T09 · Empty and wrong-date outcomes are counted — done
- **Changed:** `evals/{plan_eval,travel_outcomes}.py`, `docs/evaluation.md`. Rubric is now `saved-days-v3`.
- The earlier seven cases report 6 eligible, 6 conflict-free, 1 with no evidence, 2,911,276 micros; with the optional case
  3,087,835. Ballots reject dates that were not requested or have no visit.
- **Tests:** `tests/fixtures/eval_seven_cases.json`, `test_evals.py`.
- **Risk:** v3 numbers cannot be compared with v2.

### T01 · Planning context survives many searches — done; live cause unconfirmed
- **Changed:** new `assistant_compact.py`, `assistant.py`, `assistant_prompt.py`, `assistant_tools.py`.
- Shortened reads keep the planned day's date, weekday, city, rules and stops, the revision, fixed bookings and locked
  stops. If the model gives up without trying to save, it gets one fresh read of the day (at most one per turn, so one extra
  model call). The server log records each tool's result class and whether day rules were in context.
- **Tests:** six-day Bucharest Friday with four searches, no market and a locked stop (`test_day_requirements.py`).
- **Risk:** the original live refusal was never reproduced with a real model. In the live run Friday saved on the first
  try without the extra read, so that path is still tested only with a scripted model. The API accepted the new
  `needs_answer` field.

### T03 · A saved change is not a finished day — done
- **Changed:** new `day_requirements.py`, `assistant.py`.
- Each requested day is judged on meals, visits and a requested place to stay. Outcomes carry status, revision, delta, what
  is missing, the next step and the saved ids, and the stream, answer and history agree.
- **Tests:** `test_day_requirements.py` (one sight, one food stop, food tour, light days, hotel, question without "?",
  provider down, partial save).
- **Risk:** more days are now shown as unfinished than before. "Full day" means two visits besides meals; that is a choice.

### T02 · Unfinished days survive reload — done
- **Changed:** new `assistant_recovery.py`, `assistant_job.py`, `routes/assistant.py`, `trip-assistant.tsx`.
- `GET /assistant` adds `unfinished`, worked out from saved requests and current stops with no model call. It leaves out days
  that were finished, undone, declined, dismissed, turned into rest days, or whose stops you removed. Retrying changes only
  that day and is judged against the first request. New optional `day` and `queued_days` fields, and a dismiss endpoint.
- **Tests:** `test_assistant_recovery.py`, `tests/ai/recovery.spec.ts` (reload, second tab, storage off, lost reply).
- **Risk:** if the page closes while the trip outline is still being laid out, no day has been requested yet, so none is
  listed. A request that failed with a provider error reads "Planning was interrupted".

### T08 · The next action is on screen — done; no physical phone
- **Changed:** new `assistant-unfinished.tsx`, `planner.css`.
- A panel above the conversation shows the count, each date, why, and Retry / Finish / Answer / Review. Empty days come
  first. It stays pinned on phones.
- **Tests:** in-viewport checks at both widths, long history, keyboard, and half-size viewports (the 200% zoom case).
- **Risk:** on phones the panel is in the AI tab only; the List tab shows nothing about unfinished days.
- **Screens:** [phone](third-audit-implementation-screens/unfinished-390.png) ·
  [desktop](third-audit-implementation-screens/unfinished-1440.png)

### T04 · Competing meals are surfaced — done
- **Changed:** new `itinerary_checks.py`, `assistant_review.py`, `routes/planning.py`, `studio-stop.tsx`, `evals/quality.py`.
- Two sit-down meals in one mealtime are flagged on the stop, on a held proposal and in the answer, with an offer to find
  something else. Nothing is deleted. Coffee, snacks, bars and food tours are left alone. The evaluator now uses the same
  rule and the same 17:00 dinner start.
- **Tests:** `test_itinerary_checks.py`, `tests/day-checks.spec.ts`.
- **Risk:** "food tour" written anywhere in recent requests silences the warning for the whole trip.

### T06 · Uncertain transfers are shown before approval — done
- **Changed:** `itinerary_checks.py`, `assistant_update.py`, `studio-stop.tsx`, `trip-assistant.tsx`.
- A hop with too little time for its distance shows the pair, minutes, distance and "not checked". Where the studio already
  has a Google time, that decides and is credited.
- **Tests:** the Lisbon 30-minute, 5.8 km case, plus quiet cases (enough time, next door, overlap, unmapped).
- **Risk:** outside the studio's own legs the evidence is straight-line only.

### T07 · Primary place type decides the category — done
- **Changed:** `place_search.py`, `itinerary_checks.py`, `evals/quality.py`.
- Visitor centres and temples are sights even when tagged "park"; tower viewing decks are sights, hillside viewpoints stay
  nature. Temples, gardens or museums asked for and missing are named. Asked-for repetition is not a variety fault.
- **Tests:** eight type combinations and the temple request in `test_itinerary_checks.py`.
- **Risk:** stops already saved keep their old category. Matching a requested kind reads the stop's name.

### T10 · Missing map locations can be added — done
- **Changed:** new `location-finder.tsx`, `studio-map.tsx`, `studio.tsx`, `routes/itinerary.py`, `schemas.py`.
- With no pins, the visits replace the empty grid. Editors search, review the address and confirm; time, length, notes,
  lock and id are kept. New `PUT .../activities/{id}/location`. Viewers get a read-only list.
- **Tests:** `test_activity_location.py` (stale, repeat, viewer), `tests/ai/location.spec.ts` (keyboard, cancel, stale,
  mixed coverage, reload, credit).
- **Risk:** this stores a Google match's coordinates with a traveller's own stop, as AI-found places already do. Check this
  against Google's caching terms. A wrong pick cannot be changed from the map afterwards.
- **Screens:** [phone](third-audit-implementation-screens/locate-390.png) ·
  [desktop](third-audit-implementation-screens/locate-1440.png) (before: [audit](third-audit-7586a3c/screens/locations-390.jpg))

## Live run

December 14, 2026, real OpenAI and Google Places, the seven `REAL_CASES` once each:
[results](live-run-2026-12-14/real.json). Reserved $2.93 at the configured maximum prices; no invoice was checked.

| Measure | Third audit | This run |
|---|---:|---:|
| Requested days with visits | 6 of 7 | 7 of 7 |
| Both meals where asked | 5 of 5 | 5 of 5 |
| Hard schedule conflicts | 0 | 0 |
| Verdicts | 4 pass, 2 review, 1 empty | 4 pass, 3 review |
| Visits saved | 41 | 47 |

One run of each request shows what happens, not a rate, and the rubric changed, so no quality gain is claimed.

Seen working live: the original Bucharest Friday saved (it failed twice before), the missing Kyoto garden was named, and
Tokyo Skytree came back as a sight, not nature.

Flaws in the saved days, outside T01–T10:
- **Fixed:** Tokyo had one place twice, "Matsuchiyama Shoden" and "Matsuchiyamashoden Park". Name matching now ignores
  spacing, hyphens and accents.
- **Fixed:** parts of a sight were saved as their own stops (Senso-ji's Hozomon Gate, "Kenninji Temple main entrance"). A
  gate or statue carrying its sight's name now counts as that visit, and a stop named as an entrance or exit is refused.
- **Not fixed:** Lisbon and Tokyo zig-zag (3.8 km where 2.0 would do; 4.4 where 3.2 would do).

The two fixes are tested with stand-ins (565 API tests pass), not with another paid run.

The run does not record day outcomes or exercise the panel, retry or map changes; those rest on the local tests.

## Still to check outside this machine

1. Repeat the matched requests several times and have two people score blinded ballots.
2. A disposable deployment database: worker takeover, simultaneous edits, restart while saving.
3. A service-worker upgrade between two builds.
4. A real phone (keyboard, screen reader, the pinned panel), account linking and inbox flows.

## Suggested next steps

- Check that the GitHub Actions run for the push is green.
- Run the Trip mode tests before 19:00 Lisbon time.
- Show unfinished days next to the day selector on the phone's List tab.
- Let a saved location be corrected, not only added.
