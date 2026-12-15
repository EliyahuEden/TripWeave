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

## Three real runs, 15 December 2026

Seven days, run three times each (21 planned days), with the same model and providers. Budget held per run: $3.37, $3.31
and $3.45 ($10.13 in all; the real bill is lower because searches are reserved at a cap price). A day takes about 36 seconds.

| Run | pass | review | fail | lunch and dinner where both asked |
|---|---:|---:|---:|---:|
| 1 | 2 | 4 | 1 | 4 of 5 |
| 2 | 1 | 6 | 0 | 5 of 5 |
| 3 | 2 | 5 | 0 | 5 of 5 |

- **The same request gives different days.** Rome went pass, review, pass; Lisbon (relaxed) went review, review, pass. One
  run of one request says little, so quote all three.
- **Routes waste walking.** Where a day had 3 or more located stops, the planned route was 1.0 to 2.4 times the best order
  (most often 1.4 to 1.6). Cheap to fix: reorder a saved day with the existing route tool.
- **Nothing was ungrounded and no day had a conflict**; the rubric's "review" marks small issues (one preference, one
  schedule or geography note), not broken plans.
- Not done: scoring by people. Blinded human ratings of day pairs still need two raters.

## What is measured

**Requests it has not seen.** [`prompt_cases_holdout3.json`](../apps/api/evals/prompt_cases_holdout3.json) holds 20 more
requests, worded differently, one of them in Spanish. They were read once and never tuned on, so the free reader scores
**8 of 20 fully right** on them (against 25 of 25 on the sets it was tuned on). That gap is the honest number. The real
assistant reads requests with a model on top of this reader, so the gap is smaller in the app.

**Route efficiency.** Each saved plan reports `route_efficiency`: the kilometres between its stops in the planned order,
the kilometres of the best order (every order tried, for days of 3 to 8 located stops), and their ratio. 1.0 is a perfect route.

**Reading a trip request.** There are 25 fixed requests in [`prompt_cases.json`](../apps/api/evals/prompt_cases.json),
such as "Tokyo for a week in October with my family of four, we like parks and shopping". Each has the answers a person
would give: destinations, dates, length, group size, pace and interests. The score counts the fields read right.

**Planning a day.** There are 24 cases. Each one plans a single day through the real assistant loop: the tool calls,
the save checks, the database writes and the schedule check. In the free run, a scripted model stands in for the AI and
fake places stand in for Google. Six cases are clean plans, and each must pass the plan rubric. In the other 18, the model makes one known mistake:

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
| Trip requests read fully right, without AI | 25 of 25, and 12 of 15 never tuned on (see below) |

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

## Plan quality

`evals/quality_eval.py` checks two things. Does each of 18 travel scenarios produce the day rules the request asks for?
And does the plan scorer (`evals/quality.py`) pass clean plans and catch known flaws?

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

What the first held-out set showed: destinations, length and group size carried over, but interests did not. A word list
only knows the words it was given, and the city index lacked some English names ("Lucerne", "Seville", "Marrakech").

### Second round

Before the second round, a second set of 15 requests was written in
[`prompt_cases_holdout2.json`](../apps/api/evals/prompt_cases_holdout2.json). It was then left alone. The first
held-out set became a development set, and the reader was improved on its misses and the tuned set's:

- **English city names** (`city_index.ENGLISH_NAMES`). Each one points at one index entry, so "Seville" finds Sevilla,
  Spain, with its time zone, and never Sevilla, Colombia. It also covers old names (Bombay, Saigon, Peking) and a few
  areas with a main town (Santorini, Cinque Terre).
- **Small destination towns** (`city_index.DESTINATION_TOWNS`), such as Amalfi, Positano, Zermatt and Kotor. They
  count even though they are under the 20,000-person size a name otherwise needs.
- **Interest words** for dishes, sights and activities (tapas, dim sum, fjords, ruins, souks, whale watching). Drinks
  stay out on purpose.
- **Pace words** (laid-back, gentle, unhurried, action-packed) and **group sizes from people named** ("with my
  parents" is 3, "my sister and I" is 2). With "my wife and kids" the size is not guessed, because the number of
  children is unknown.
- **Country names** give way to the cities named in them ("Peru: Lima and Cusco"). **Leftover words** like "me" in
  "my partner and me" are no longer read as places.

| Set | First reader | After round 1 | After round 2 |
|---|---:|---:|---:|
| Tuned set (25) | 3 | 24 | **25** |
| First held-out set (15), a development set in round 2 | 0 | 3 | **15** |
| **Second held-out set (15), never tuned on** | 0 | — | **11**, then 12 |

The second held-out set is the honest measure of round 2: **11 of 15**, with destinations 14 of 15 and interests 13 of
15. One miss was a real bug: "Sept" was not read as September. It was fixed after the measurement, which gives 12. The
other three are judgement calls where the reader and the label disagree:

- "Naples and the Amalfi coast" also lists Amalfi.
- "Medieval squares" also adds Culture.
- "Medina" is counted as sightseeing, not culture.

Caveats:
- **One author.** The same person wrote the reader, the word lists and both held-out sets. So the second set is not
  as independent as requests from real travellers would be. Expect real requests to score lower.
- **Word lists still miss words they don't have.** A request that names an interest none of the lists knows is still
  missed. With AI on, the model reads the request again.

Three false positives turned up in the tests and are now guarded:
- a landmark named after a city ("Belém Tower": Belém is also a city in Brazil);
- an everyday word that starts a sentence ("Nice weather…");
- a leftover word that matches a tiny village ("me").

`tests/test_evals.py` fails if any of the three scores drops: 25 of 25, 15 of 15 and 12 of 15.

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

### Second paid run, with the V4 planning rules (2026-12-13)

Same model and providers. The cap was $5 (`.env.local`). This run added a sixth day: the Bucharest acceptance request,
asking for Friday only.

| Day planned | Stops | All from a search | Conflicts | Meals as asked | Quality problems (quality.py) | Budget held | Time |
|---|---:|:-:|---:|:-:|---|---:|---:|
| Lisbon, day 1 | 7 | yes | 0 | yes | 1 preferences, 1 schedule | $0.59 | 41 s |
| Rome, day 2 | 7 | yes | 0 | **no** (lunch 14:45, no dinner) | 2 preferences, 1 geography, 1 variety | $0.69 | 43 s |
| Tokyo, day 1 | 9 | yes | 0 | yes | none | $0.69 | 43 s |
| Kyoto, day 3 | 7 | yes | 0 | yes | none | $0.76 | 41 s |
| Lisbon, relaxed day 2 | 4 | yes | 0 | yes | none | $0.21 | 12 s |
| **Bucharest Friday** (shopping and rest, no museums, evening free) | 4 | yes | 0 | yes (lunch only, as asked) | none | $0.45 | 30 s |
| **Total** | **38** | **6 of 6** | **0** | **5 of 6** | | **$3.41** | |

The Bucharest Friday the live model planned:
- 10:30 Hanul cu Tei (shopping)
- 12:30 Vatra (lunch)
- 14:00 Cișmigiu Garden (rest)
- 15:30 The Grand Avenue (shopping)

It has no museum, no dinner booked and nothing in the evening: the day the traveller asked for. One run of one request
is a single example, not a rate.

The Rome day missed both meals. Lunch was at 14:45 (the window ends at 14:30), and the evening went to a cabaret
instead of dinner. The meal check reports this to the model, which did not fix it. Since this run, the server fixes it
itself after the turn (`assistant_fill._fix_meals`). A meal just outside its window is moved into it, and a missing
one is added from a restaurant search near the stop closest to mealtime, in a free slot. It only does this for meals
the day's rules plan: a lunch-only day never gets a dinner. This fix has been tested with scripted turns, not yet in a
paid run. It is also why this table counts the Bucharest day's missing dinner as correct: that traveller
asked for the evening free.

The whole run reserved $3.41 for 6 days, with 45 place searches. The relaxed Lisbon day finished this time; in the
first run the cap ran out during it.

### Third paid run, after the meal fix and the review preview (2026-12-13)

Same model and providers, approved by the owner. The day's earlier run had used $3.41 of the $5 cap. For this run only,
the cap was raised to $8.50 on the command line, so the run itself could not spend more than $5. `.env.local` was not
changed. A second Bucharest Friday request, worded differently, was added so the result is not one lucky answer.

| Day planned | Stops | Meals as asked | Quality problems (quality.py) | Budget held | Time |
|---|---:|:-:|---|---:|---:|
| Lisbon, day 1 | 8 | yes | 1 variety | $0.48 | 32 s |
| Rome, day 2 | 7 | **yes** (13:05 lunch, 19:00 dinner) | 1 geography | $0.52 | 28 s |
| Tokyo, day 1 | 9 | yes | 1 geography | $0.66 | 36 s |
| Kyoto, day 3 | 7 | dinner at 17:30 (see below) | 1 geography | $0.49 | 24 s |
| Lisbon, relaxed day 2 | 5 | yes | 1 variety | $0.43 | 26 s |
| Bucharest Friday | 5 | yes (lunch only, as asked) | 1 schedule | $0.52 | 36 s |
| Bucharest Friday, other words | 5 | yes (lunch only, as asked) | 1 geography | $0.28 | 13 s |
| **Total** | **46** | | | **$3.38** | |

All 46 stops were places from a search, and no day had a schedule conflict.

- **Rome had both meals this time.** In the second run, Rome had a 14:45 lunch and no dinner. This run cannot tell
  whether the model got it right or the server's new meal fix stepped in; the results file keeps the saved stops, not
  who placed them.
- **Kyoto's dinner was at 17:30.** The server's dinner window starts at 17:00, so the meal check passed it. This harness
  counts dinner from 18:00, so the table marks it.
- **Both Bucharest Fridays kept the wishes.** Neither planned a museum or a dinner, and nothing started after 17:10:
  - The first: Bucur Obor and Târg LOTT for shopping, lunch at Caru' cu bere, University Square, then the Christmas
    market at 17:10.
  - The second: Stavropoleos church, Hanul cu Tei, the same lunch, Macca-Villacrosse Passage and the Old Town, ending at
    16:00.

  That is 3 of 3 Fridays across the two runs. It is still a small sample.
- **The new review preview was not exercised.** It only applies to trips that already have stops, and every case here
  starts empty.

Every call is charged against the server's daily cap (`TRIPWEAVE_PROVIDER_DAILY_MAX_MICROS`), so a run cannot spend more
than the cap allows. To run it again:

```sh
# from apps/api; a $5 cap covers the six days with room to spare
TRIPWEAVE_ENV_FILE=.env.local TRIPWEAVE_PROVIDER_DAILY_MAX_MICROS=5000000 PYTHONPATH=. \
  ../../.venv/Scripts/python evals/run_eval.py --real --yes-spend
```

## Checking saved days with rubric v3

Reports labelled `saved-days-v3` evaluate dates declared by each fixture. A covered case has at least one visit other than lodging on each requested date. Grounding also requires every saved place to come from the recorded search results. A scripted refusal can correctly catch a fault and leave no itinerary to evaluate. Read fault detection and saved-day quality separately.

Each row records visit times, durations, meal evidence, extra dates and the reasons behind quality warnings. A missing requested meal or hard conflict fails the case. A dinner starting from 17:30 to 17:59, a requested long lunch under 90 minutes or a Friday visit ending after 18:00 needs review. These thresholds are evaluation choices. Only the second Friday prompt requests lunch. The first requests no specific meal. A completely empty itinerary has no evidence. The Lisbon two-morning case also requires distinct places and a free Wednesday.

**Totals.** `eligible_cases` counts cases with a visit on a requested date. Conflict-free plans are counted over those only
(`conflict_free_eligible`); the rest show up in `no_evidence_rate`, because an empty day cannot clash with anything.
`requested_dates` and `covered_dates` give coverage, and `reserved_micros_per_covered_date` divides everything reserved,
failed attempts included, by the covered dates. `reservations` keeps the base cases, the optional multi-day case (`null`
when it did not run) and the whole run apart. v2 reports counted an empty day as conflict-free, so do not compare the two.

**Diagnostics.** Each row holds the number of model calls, failed calls, place searches, elapsed time and a count of tool
results by class (`applied`, `refused`, `found`, `empty`, `unavailable`, `error`). Only names and classes are kept, never
what was said. A value that could not be observed is `null` or listed under `missing_evidence`, not reported as zero. A
case that fails to run stays in the report with an `error` field and its cost, and the command exits with status 1.

The seven paid fixtures remain the default real run. With budget approval add `--multi-day` to `--real --yes-spend` for the extra Lisbon fixture. The free run always includes its scripted counterpart. Compare only reports from the same rubric. A report from the earlier audit needs a fresh run to supply missing fields.

## Independent travel checks

The free run now includes three frozen request paraphrases and one scripted Lisbon trip. The new scorer reads persisted visits on Monday and Tuesday, checks for distinct places, a morning visit and lunch each day, and checks that Wednesday stayed open. Only the listed request fields are scored. The script supplies the candidate stops. These cases become regression fixtures once seen.

To compare two reports from this version with matching cases, run these commands from `apps/api` in separate steps.

```sh
python evals/travel_outcomes.py compare first.json second.json review
# After a reviewer has filled in review/ballot.json
python evals/travel_outcomes.py score first.json second.json review
```

Give the reviewer only `ballot.json`. Keep `key.json` private. For each side, list the unique YYYY-MM-DD dates in `accepted_dates` that the reviewer would use without edits. Consider the request, suitable visits, pacing, meals, repetition and travel feasibility. Leave uncertain dates out. Use the original reports in the same order for scoring. The result includes median and p95 case times and total reserved micros divided by accepted days, including the cost of failures. Zero accepted days yields null. A date can only be accepted when it was requested and holds a visit other than lodging. Each side also reports its empty cases, requested and covered dates and the total reserved. Reservations may differ from invoiced cost. The ballot contains the saved stop summaries and prompt only. Verify hours and transit separately before accepting a plan for travel.

For two independent reviews, give each reviewer a fresh copy of the same blank ballot and keep their answers separate. Save the first as `review/ballot.json` and the second as `review/second.json`. Run `python evals/travel_outcomes.py score first.json second.json review --second review/second.json`. The score uses only the matching requests in the ballot, reports disagreements by ballot number and date, and counts only dates accepted by both reviewers in the cost denominator. The tool checks that the request and saved visits are unchanged.

## Test suites

The preceding results describe historical runs. CI status is linked in the README. Browser skips depend on the project, local clock and access to map tiles.
