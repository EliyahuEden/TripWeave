# TripWeave product quality V4: progress

Work log for the V4 brief (personalized planning, quality evaluation, AI edit review, discovery, reliability, pilot).
Baseline: `main` at `b1523fb`, 13 December 2026. Each phase lists what changed, how it was checked, and what is left.
Nothing here was tested with real travellers, and no paid provider was called while doing this work.

## Phase 1: personalized planning

### What was wrong

- **Every day was given the same shape.** The assistant's instructions and the save checks required lunch and dinner every
  day, flagged gaps over an hour, flagged any day that ended before 20:30, flagged more than two shopping stops, and wanted
  three sights on every full day. When the model did not fill the day, the server added its own evening stop.
- **The request text was lost.** The plan page turned the request into structured fields (pace, interests, group size)
  and dropped the rest. "Friday should be mostly shopping, leave the evening free" had nowhere to go.
- **The reader misread two common phrasings.** "With three friends" was read as 3 travellers. "We don't want museums"
  was read as an interest in culture.

### What changed

- **`planning_style.py` (new)** reads the traveller's own words into wishes for the whole trip and for named days:
  - a day's focus ("mostly shopping and relaxing") and kinds of place to avoid ("no museums on Friday", "no nightlife");
  - parts of the day to keep free ("leave the evening free", "free afternoons", "keep the mornings free");
  - late or early mornings, quiet evenings, flexible meals, little walking, children, and wanting free time.

  Days are named by weekday, "day 3", "the last day" or "the weekend". "The evening" in the sentence after one about
  Friday means Friday's evening. A later request wins over an earlier one, so "add an evening stop on day 2" undoes
  "no evening activities" for day 2 only. The reading is plain pattern matching, so the same words always give the same rules.
- **Hard rules and defaults are now separate.** `day_rules()` turns the wishes into each day's soft rules:
  - start time and evening (after-dinner stop, optional, quiet, or free from 18:00);
  - meals (lunch and dinner, lunch only, or flexible);
  - number of stops, the shop limit and the minimum number of sights;
  - whether long gaps may be filled, plus the kinds to avoid and the parts to keep free.

  With no wishes, the rules are exactly the old defaults, so the existing tests and evals still pass unchanged.
  Hard rules (real places, locked stops, opening hours, no overlaps, the day's city) are not part of `day_rules()` and are unchanged.
- **Where the wishes come from.** `get_itinerary` reads them from the trip request (now saved as the brief's `notes`),
  the "Other needs" field, and the traveller's last 12 chat requests. It gives the model each day's `plan_rules` and a
  plain `traveller_wishes` list.
- **The checks and the server's gap filling read the same rules:**
  - an evening kept free is never flagged as "ends too early" and never gets an evening stop from the server;
  - a shopping day may have any number of shops and needs no sights;
  - a free afternoon is not a gap;
  - meals are only required when they are planned;
  - the server's own time fixes never move a stop into a part the traveller keeps free.
- **New `wish_checks`** report a stop that goes against the day's wishes: an avoided kind (a museum on the no-museum
  Friday), or a stop inside a part kept free. Locked bookings are never reported.
- **The assistant's instructions** now start with the hard rules, then say that the meal, evening, gap and shopping
  rules are defaults that each day's `plan_rules` override. A duplicated paragraph about opening hours was removed.
- **The plan page** sends the request text with the trip and shows "How you want your days" on the confirm step
  (for example "Friday: mostly rest and shopping, no museums, evening kept free").
- **Request reader fixes:**
  - "with three friends" is 4 travellers, while "five friends in Berlin" is still 5;
  - a negated interest or theme ("no museums", "no nightlife") is no longer read as wanted.

### The Bucharest acceptance request

"I am traveling to Bucharest for six days with three friends. We enjoy Christmas markets, restaurants and shopping. We
want a balanced trip, but Friday should be mostly shopping and relaxing. We don't want museums on Friday and we prefer
to leave the evening free."

| | Before | After |
|---|---|---|
| Travellers | 3 | **4** |
| Interests | Culture, Food, Shopping | **Food, Shopping** (museums were a "no") |
| Theme, pace, length | Christmas markets, balanced, 6 days | same |
| Friday | same rules as every day | start 10:30, 3-4 stops, lunch only, no shop limit, no sights needed, gaps left alone, no museums, nothing from 18:00 |
| Other days | | unchanged: lunch, dinner, an after-dinner stop, at most two shops |
| A museum or a 21:00 club saved on Friday | not flagged | reported in `wish_checks` for the model to fix |
| Friday ending at 18:00 with three shops | flagged twice; the server added an evening stop | not flagged, nothing added |

`tests/test_planning_style.py` checks all of this. `tests/test_day_checks.py` checks it end to end through an assistant
turn, with a scripted model and fake places.

### Not done in phase 1

- **"Friday" on an undated trip.** Such a trip uses placeholder dates, so its weekdays are placeholders too. A weekday
  wish only means something once real dates are set.
- **What the live model does with `plan_rules` has not been measured.** That needs a paid run, which needs the owner's
  OK. The deterministic parts (reading, rules, checks, server filling) are tested.
- **Wishes not read yet.** Accessibility needs beyond "little walking" and step-free access, and must-visit or
  must-avoid lists naming specific places, are not read from free text yet.

## Phase 2: quality evaluation

### What existed

`evals/run_eval.py` already checked technical validity: grounded places, refused saves, conflicts, the city, locked
stops and request reading. For every case it also recorded model calls, seconds and budget reserved. Nothing measured
whether a plan fits the traveller or is laid out well.

### What changed

- **`evals/quality.py` (new)** scores a planned trip on five dimensions. Each one lists the problems it found, so a
  failure can be read and argued with. Nothing is blended into one number.

  | Dimension | What it checks (deterministic) |
  |---|---|
  | Preferences | no avoided kinds, nothing in a part kept free, required meals present, a shopping day has shops, an evening when the day should run past dinner |
  | Geography | the day's path against a nearest-neighbour order from the same first stop (flagged over 1.35x), long walks for travellers who walk little |
  | Schedule | overlaps, time to get between stops (straight line at walking speed, capped at 40 min), visit lengths per category |
  | Balance | activities against the day's planned range |
  | Variety | the same place on two days, three stops of one kind in a row (unless the day is about it) |
  | Sources | counted only: live search, sample catalogue, manual |

  **Not scored:** whether a place is worthwhile, and whether the days work together as a trip. Those need a person, or
  a model grader checked against a person. The free run has neither, and the doc does not pretend otherwise.
- **`evals/quality_scenarios.json` (new)** holds 18 scenarios: the 15 from the brief plus "Bucharest: Friday is an
  exception", "Mornings kept free" and "No preferences at all". They are split 6 development, 6 regression and 6
  holdout. Each scenario says which day rules its request must produce.
- **`evals/quality_eval.py` (new)** does two things:
  1. **Understanding:** it reads each request the way the app does and compares every day's rules with the expected ones.
  2. **The scorer itself:** it builds a clean synthetic plan from each scenario's rules, then copies with one known flaw
     each (a zig-zag, an overlap, an avoided kind, a stop in a free part, no lunch, too many stops, the same place
     twice). The scorer must pass the clean plan and catch every flaw. The places and coordinates are made up, so this
     measures the scorer, not TripWeave's choice of places.
- **`plan_eval` rows now also record**
  - place searches that reached the provider;
  - quality problems per dimension, so a paid run scores real plans with the same functions.
- **`tests/test_evals.py`** fails if any scenario's rules are misread, the scorer raises a false alarm, or it misses a flaw.

### Results (free run, 13 December 2026)

| | First measure | After fixes |
|---|---:|---:|
| Development scenarios, all rules right | 5 of 6 | 6 of 6 |
| Regression scenarios, all rules right | 5 of 6 | 6 of 6 |
| **Holdout scenarios, all rules right** | **6 of 6** (measured before any fix, not used for fixes) | 6 of 6 |
| Scorer: clean plans with no false alarm | 15 of 18 | 18 of 18 |
| Scorer: injected flaws caught | 96 of 96 | 97 of 97 |

The two development and regression misses were real reader bugs, now fixed:
- "Saturday is for shopping and Sunday should be relaxed" gave both days both wishes;
- "keep the afternoon of day 2 free" was not read.

The three false alarms were bugs in the synthetic plan builder, not the scorer: it put too few shops on a shopping
day, and three sights in a row.

Unchanged: request reading 25 of 25, first held-out 15 of 15, second held-out 12 of 15; scripted fault cases 18 of 18
caught.

**Label change.** "Munich ... with five friends" (`h05`) was relabelled from 5 to 6 travellers. The brief defines "with
three friends" as four travellers, and the reader now follows that.

**Caveats.**
- One author wrote the scenarios, the expectations and the reader, so a holdout of 6 of 6 is a weak signal. Real
  requests will show misses these did not.
- The quality of plans the live model produces under the new rules is not measured. That needs `--real --yes-spend`,
  which costs money and needs the owner's OK.

## Phase 3: reviewing big AI changes

### What existed

Every assistant turn saves its changes as one new itinerary version. The chat then offers "Keep new version" or
"Return to previous version". The undo restores the version from before the turn, with a revision check, so it never
overwrites a later edit. Locked stops can't be changed by the assistant. What was missing: a way to tell a small tweak
from a rework of the plan, and a clear picture of what a rework did.

### What changed

- **`change_review.py` (new)** compares the trip's stops before and after a turn. It lists per day what was added,
  removed and moved (with old and new times), and which locked bookings stayed put. A change is **major** when it
  removes 2 or more stops, moves 3 or more, reworks 2 or more days that were already planned, or changes the place to
  stay. Filling empty days is always small, because nothing the traveller had is touched. Each answer carries the result as `review`.
- **The chat** shows a major change as a day-by-day list: Added, Moved (from → to), Removed (struck through) and Kept
  (booked). An added or moved stop has a map button that selects it on the map. The decision bar becomes
  "Review these changes" with the reasons and three actions:
  - **Keep my current plan:** the existing undo, with its revision check;
  - **Refine:** puts "Keep these changes, but " in the message box and focuses it;
  - **Keep changes.**

  Small changes keep the old, lighter bar.

![The review of a change that cleared a planned day](images/v4-change-review.png)

### Tests

- `tests/test_change_review.py` covers the classification and the diff.
- `tests/test_day_checks.py` checks it through an assistant turn: planning a day is small, removing two planned stops is major.
- `tests/ai/assistant.spec.ts` covers the review in the browser on desktop and phone: the list, Refine, and "Keep my
  current plan" restoring both stops.

### Not done: a preview that never touches the saved trip

The brief asks for a preview that does not change the saved trip until it is approved. That is **not** what this does.
The change is saved first, as a version that can be undone, and the review shows what it did. A collaborator who opens
the trip before the traveller decides sees the change.

A true preview needs two things:
- the assistant's turn running against a full copy of the trip (locked stops, hotels and commitments included; the
  existing `trip_copy` leaves those out on purpose);
- the copy's diff replayed onto the real trip when the traveller approves, with a revision check.

That is a larger change to the turn loop and was left out of this pass rather than done halfway. Also not done:
- drawing the proposed route as a separate overlay on the map;
- automatically refining a proposal while keeping the traveller's other choices. A refine request is an ordinary
  follow-up turn, guided by `plan_rules`.
