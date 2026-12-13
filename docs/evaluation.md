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
| Trip requests read fully right, without AI | 24 of 25 (see below) |

What the free numbers say:

- **The save checks hold.** A model that invents places, double-books, mixes days or cities, or never stops is caught
  every time. The caught mistakes never reach the itinerary. Some are refused with a reason, and others are repaired
  on save: overlapping stops are moved after the one before, times are put in clock order, and a repeated sight is
  left out while the rest of the save goes through.
- **The request reader without AI was weak, and is better now.** See the next section.
- **These numbers say nothing about the AI's taste.** The scripted model's plans are written by hand. Whether real
  plans are good (sensible areas, meals at meal times, real opening hours) needs the real run.

Two expectations were corrected after the first free run, and neither change touched the app. A repeated sight is
caught by the "same visit" check, which leaves it out and saves the rest. The harness had expected only the "added
more than once" refusal. The two-hotels case had searched with a kind the API does not use.

## Reading requests without AI

This reader runs when AI is off. With AI on, the model reads the request again (`prompt_model.enrich`).

The first run found it weak: only 3 of 25 requests were read fully right. It found destinations only after words like
"trip to", and it took "October" or "me" for places. It was then improved using only the misses in those 25 requests:

- it finds cities named anywhere, from the offline city index;
- it reads trip length in weeks and nights, and group sizes like "three of us" or "2 kids and 2 adults";
- it knows more words for interests and pace.

Before any change, 15 more requests were written in
[`prompt_cases_holdout.json`](../apps/api/evals/prompt_cases_holdout.json). They were never used for tuning, so they
show how much of the gain carries over to requests the reader was not fitted to.

| Field | Tuned set (25), before → after | Held-out set (15), before → after |
|---|---:|---:|
| **Every field right** | **3 → 24** | **0 → 3** |
| Destinations | 6 → 24 | 3 → 13 |
| Start and end dates (when written) | 13 → 13 | 6 → 6 |
| Length in days | 9 → 12 | 5 → 8 |
| Group size | 10 → 14 | 6 → 8 |
| Pace | 7 → 8 | 1 → 2 |
| Interests | 14 → 25 | 3 → 4 |

What the held-out set shows:

- **Destinations, length and group size carry over.** Looking cities up in the index works on new requests too.
- **Interests do not.** The held-out requests say "tapas", "dim sum", "fjords", "harbour views" or "lakes and
  mountains", and a word list only knows the words it was given. This needs a different approach, such as reading
  interests with the model or matching against place types, not a longer list.
- **The city index lacks some English names.** It has "Luzern" but not "Lucerne", "Sevilla" but not "Seville", and no
  "Marrakech". Adding alternate names when the index is built would fix these; the tuned set's one remaining miss
  (Marrakech) is this.

Two false positives turned up in the tests and are now guarded:
- a landmark named after a city ("Belém Tower": Belém is also a city in Brazil);
- an everyday word that starts a sentence ("Nice weather…").

`tests/test_evals.py` fails if either score drops below these numbers.

## The real run

The paid run on 2026-12-13 used OpenAI `gpt-6-luna` (reasoning effort `none`) and Google Places. It planned the five
days in `plan_eval.REAL_CASES`, with the daily cap set to $3.00 for the run. The requests were read locally, without
the model, because `TRIPWEAVE_PROMPT_MODEL` was off.

| Day planned | Stops saved | All from a search | Schedule conflicts | Lunch and dinner | Budget held | Time |
|---|---:|:-:|---:|:-:|---:|---:|
| Lisbon, day 1 | 7 | yes | 0 | yes | $0.74 | 42 s |
| Rome, day 2 | 9 | yes | 0 | not measured | $0.66 | 36 s |
| Tokyo, day 1 | 8 | yes | 0 | yes | $0.77 | 35 s |
| Kyoto, day 3 | 7 | yes | 0 | not measured | $0.51 | 33 s |
| Lisbon, relaxed day 2 | 5 | yes | 0 | not measured | $0.32 | 16 s |
| **Total** | **36** | **5 of 5** | **0** | **2 of 2** | **$3.00** | |

What the real numbers say:

- **Every stop the real model saved was a Google place it had searched for, and no day had a schedule conflict.** The
  save checks refused none of its saves. That is the same result the scripted run shows when there is nothing to catch.
- **A planned day costs about $0.50–0.77 of budget** and takes about 35 seconds. This "budget held" is what the server
  reserved minus what it gave back. Searches are charged at the configured cap ($0.04 each), so the real bill is at or
  below these figures. Bringing this down is the next cost task: fewer searches per day, and cached searches across
  days.
- **The run reached its $3.00 cap** ($2.997 held). The relaxed Lisbon day was last; it finished with 5 stops in
  16 seconds and probably stopped when the cap ran out. That is the cap working as designed: the turn stops and keeps
  what it saved.
- **Meals were measured for only 2 of the 5 days.** The first version of the harness checked the trip's first day for
  lunch and dinner, even when the case planned day 2 or 3. It now checks the planned day and keeps the saved stops in
  the results file, so the next paid run will measure all five. On the two day-1 cases, both meals were planned.

Every call is charged against the server's daily cap (`TRIPWEAVE_PROVIDER_DAILY_MAX_MICROS`), so a run cannot spend more
than the cap allows. To run it again:

```sh
# from apps/api; a $5 cap covers the five days with room to spare
TRIPWEAVE_ENV_FILE=.env.local TRIPWEAVE_PROVIDER_DAILY_MAX_MICROS=5000000 PYTHONPATH=. \
  ../../.venv/Scripts/python evals/run_eval.py --real --yes-spend
```

## Test suites

These counts are from the same day:

| Suite | Result |
|---|---:|
| API tests (pytest, SQLite) | 428 passed |
| Browser tests without AI or Google (Playwright, Chrome) | 172 passed, 4 skipped |
| AI and Google browser flows against local fakes | 36 passed |

The 4 skipped browser tests depend on the time of day in Lisbon and skip themselves late in the evening. The TypeScript
check and the production build also pass. CI runs all of these on every push
(`.github/workflows/tests.yml`).
