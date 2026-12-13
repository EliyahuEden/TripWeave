# Evaluation

TripWeave's AI planner is checked in two ways. A free run uses no network and no keys, so it can run on every change. A
real run calls OpenAI and Google, costs money, and only runs by hand. Both use the harness in
[`apps/api/evals`](../apps/api/evals) and write their numbers to `apps/api/evals/results/`.

```sh
# from apps/api
PYTHONPATH=. ../../.venv/Scripts/python evals/run_eval.py                   # free
PYTHONPATH=. ../../.venv/Scripts/python evals/run_eval.py --real --yes-spend # real: paid OpenAI and Google calls
```

The free run is also a test (`tests/test_evals.py`), so CI fails if a save check stops catching a mistake.

## What is measured

**Reading a trip request.** There are 25 fixed requests in [`prompt_cases.json`](../apps/api/evals/prompt_cases.json),
such as "Tokyo for a week in October with my family of four, we like parks and shopping". Each has the answers a person
would give: destinations, dates, length, group size, pace and interests. The score counts the fields read right.

**Planning a day.** There are 24 cases. Each one plans a single day through the real assistant loop: the tool calls,
the save checks, the database writes and the schedule check. In the free run, a scripted model stands in for the AI and
fake places stand in for Google. Six cases are clean plans. In the other 18, the model makes one known mistake:

| Mistake | Cases |
|---|---:|
| Adds a place it never searched for (an invented `place_ref`) | 2 |
| Adds the same place twice in one save | 2 |
| Adds stops to two days in one save | 2 |
| Books two stops at overlapping times | 2 |
| Gives times out of clock order | 2 |
| Uses a day the trip does not have | 2 |
| Adds a place in another city (Kyoto, on a Tokyo day) | 2 |
| Clears a day that holds a locked booking | 1 |
| Adds two hotels in one request | 1 |
| Never replies, so it keeps calling tools | 2 |

For every case the harness records the following:

- whether the mistake was caught, either refused with a reason the model can act on or repaired on save;
- whether every saved stop is a place the search returned ("grounded");
- whether the saved day passes the schedule check with no conflicts;
- the number of model calls, the budget held and the time taken.

## Results

The free run on 2026-12-13, at the commit that added the harness:

| Check | Result |
|---|---:|
| Planning mistakes caught (refused or repaired) | **18 of 18** |
| Days where every saved stop came from a search | **24 of 24** |
| Saved days with no schedule conflicts | **24 of 24** |
| Most model calls in one request (the model that never replies) | 14, the turn limit |
| Trip requests read fully right, without AI | **3 of 25** |
| ... destinations | 6 of 25 |
| ... start and end dates (when written) | 13 of 13 |
| ... length in days | 9 of 12 |
| ... group size | 10 of 14 |
| ... pace | 7 of 8 |
| ... interests | 14 of 25 |

What the free numbers say:

- **The save checks hold.** A model that invents places, double-books, mixes days or cities, or never stops is caught
  every time. The caught mistakes never reach the itinerary. Some are refused with a reason, and others are repaired
  on save: overlapping stops are moved after the one before, times are put in clock order, and a repeated sight is
  left out while the rest of the save goes through.
- **The request reader without AI is weak.** It gets written dates right every time, but it misses most destinations
  that are not in its short list. It also takes words like "October" or "me" for places. With AI on, the request is
  read again by the model (`prompt_model.enrich`); only the real run measures that. This reader runs only when AI is off.
- **These numbers say nothing about the AI's taste.** The scripted model's plans are written by hand. Whether real
  plans are good (sensible areas, meals at meal times, real opening hours) needs the real run.

Two expectations were corrected after the first free run, and neither change touched the app. A repeated sight is
caught by the "same visit" check, which leaves it out and saves the rest. The harness had expected only the "added
more than once" refusal. The two-hotels case had searched with a kind the API does not use.

## The real run

The real run is not done yet. It needs the owner's OK because it spends money. It plans the five days in
`plan_eval.REAL_CASES` (Lisbon, Rome, Tokyo, Kyoto, and a relaxed Lisbon day). If `TRIPWEAVE_PROMPT_MODEL=1`, it also
reads the 25 requests with the model. It reports the same grounded, conflict, call and budget numbers, plus how many
days have both lunch and dinner. Every call is charged against the server's own daily cap
(`TRIPWEAVE_PROVIDER_DAILY_MAX_MICROS`), so a run can never spend more than that cap.

## Test suites

These counts are from the same day:

| Suite | Result |
|---|---:|
| API tests (pytest, SQLite) | 411 passed |
| Browser tests without AI or Google (Playwright, Chrome) | 172 passed, 4 skipped |
| AI and Google browser flows against local fakes | 36 passed |

The 4 skipped browser tests depend on the time of day in Lisbon and skip themselves late in the evening. The TypeScript
check and the production build also pass. CI runs all of these on every push
(`.github/workflows/tests.yml`).
