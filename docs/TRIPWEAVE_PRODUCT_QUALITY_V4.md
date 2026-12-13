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
