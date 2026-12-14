# Ranked findings · Third audit

[Summary](EXECUTIVE_SUMMARY.md) · [Screens](SCREEN_INVENTORY.md) · [Visual review](UI_UX_VISUAL_AUDIT.md) · [AI](AI_AND_PLANNING_AUDIT.md) · [Engineering](FUNCTIONAL_TECHNICAL_AUDIT.md) · [Backlog](IMPROVEMENT_BACKLOG.md) · [Roadmap](PRIORITIZED_ROADMAP.md) · [Test gaps](TEST_COVERAGE_GAPS.md) · [Design opportunities](BEFORE_AFTER_OPPORTUNITIES.md)

Ranked by harm, reach and evidence. P1 affects trip completion or reliance on saved plans. P2 affects quality, clarity or development decisions. S means localized, M crosses components, L requires a shared protocol or data model. No critical P0 observed. A = apps/api/tripweave, E = apps/api/evals, W = apps/web/app. [Live cases](real.json), [repeats](followup.json) and [test record](TEST_COVERAGE_GAPS.md).

## 1 · T01 · P1 · AI planning · Restore context before abandoning a day · M

A/assistant.py:304–329,396–405, A/assistant_tools.py:87–120,148–157, A/assistant_prompt.py:34–53. Chat generation should save a feasible shopping day or explain the exact blocker. A six-day Bucharest trip yielded no Friday stops twice. The alternate wording worked. The second response cited unavailable rules. A synthetic compaction removed rules and stops. The cause of the original refusal is unconfirmed.

Record whether the assistant had current day rules at each attempted save. Keep scoped rules and revision visible and allow one bounded fresh read if essential context was omitted. Offer verified alternatives when an optional search fails. Depends on T05 telemetry. Risk includes increased tokens and unrequested edits. Verify with a six-day fixture, four searches, no market result, locked visits and a genuinely unavailable provider. Require a saved compatible day or a precise blocker, with no silent retry.

## 2 · T02 · P1 · Recovery · Restore unfinished days on reopen · M

W/trip-assistant.tsx:334,510–561,681–700 and A/assistant.py:280–294,493–503. After auto-generation the traveller should be able to return to the same recovery options. Both projects lost Retry day 3 on refresh while day 3 remained empty. [Before](screens/retry-visible-390.jpg) · [After](screens/reloaded-ai-390.jpg).

Rebuild unfinished dates from the latest generation result and current trip on mount, including interruptions. Show them beside the trip header and affected dates. Depend on T03 for partial reasons. Avoid resurrecting abandoned plans or duplicating work after collaborator edits. Verify reload, fresh tab, history truncation, free days and explicit single-day retry with unchanged sibling IDs.

## 3 · T03 · P1 · AI integrity · Distinguish a saved change from a fulfilled request · L

A/assistant.py:246–270,337–352, W/trip-assistant.tsx:528–560,681–700. One sight satisfied the outcome helper for a full day with lunch and dinner. A single Food visit also passed an explicit two-meal request. The UI reduces non-success outcomes to a generic button even when the reason is a clarification. Users can trust a progress count that overstates coverage.

Derive per-date expectations from explicit intent and stages, then compare with committed visits, categories and windows. Keep revision and delta. Offer answer, retry or review according to reason. Depends on saved-day scope, with shared rules for T04. Risk is over-scheduling intentional rest. Test one sight, two meals, food tours, partial saves, missing hotel, a question without a question mark, rest and manual changes.

## 4 · T04 · P1 · Travel quality · Resolve competing meal slots · M

A/assistant_review.py:107–131, A/assistant_fill.py, E/plan_eval.py:241–245,279–311. The live Tokyo plan includes 75 and 60 minutes at two restaurants at noon and 13:20. The planner asks for exactly one lunch. The scorer only verifies presence. A traveller may be left choosing which visit to delete.

Persist unresolved review warnings and flag duplicate substantial meals in the evaluator. Offer one as an alternative without silently deleting a booking. Use T03 intent. Food tours and snacks are exceptions. Verify two long lunches, short coffee, deliberate tasting tour, locked lunch and Kyoto’s 17:45 boundary.

## 5 · T05 · P2 · Evaluation · Make the live run reproducible and totals complete · S

E/run_eval.py:43–47,87–104, E/plan_eval.py:311–361,387–405. The documented --multi-day option exits during argument parsing. Seven-case totals exclude the optional case. Live call counts are null and absence of recorded tool outputs can produce misleading zero refusal counts. This impairs cost tracking and diagnosis.

Register arguments first. Publish base, optional and whole-run totals with explicit unknowns and sanitized counters. No provider change needed. Preserve the paid opt-in and never log keys or raw payloads. Test option parsing with fake providers, denial without spending confirmation, and totals equal to the sum of all selected rows.

## 6 · T06 · P2 · Itinerary feasibility · Surface uncertain transfers before approval · M

E/quality.py:86–122, A/day_routes.py, W/studio-stop.tsx. Tuesday in the live two-day Lisbon request allows 30 minutes over 5.7 km. The independent day test passed while the schedule heuristic warned. A hard conflict count does not establish travel feasibility.

Show the pair and uncertainty beside the proposed stop. Use existing route evidence when available, retain provider credit and allow a later lunch or closer option. Depends on evidence freshness and budget limits. Avoid treating straight-line estimates as timetables. Test transit unavailable, delayed departure, locked lunch and paid-provider fallback.

## 7 · T07 · P2 · Place relevance · Improve category and preference evidence · M

A/place_search.py:43,148, E/quality.py:134–150, E/plan_eval.py:279–351. Tokyo’s information center and Skytree appear under Nature. Kyoto’s temple request received a generic repetition warning. The first makes filters confusing and the second can penalize requested focus.

Preserve primary place type separately from broad interest tags. Report missing requested categories and calibrate repetition by intent. Depends on provider type mapping. Avoid special cases for named venues. Verify synthetic observation decks, a park, visitor centers, museum-only days and varied generic plans.

## 8 · T08 · P2 · Mobile navigation · Keep the recovery action within reach · S

W/trip-assistant.tsx:644–700, W/planner.css. The Retry control was at y≈3,806 in one of two replay contexts despite being considered visible by the test. The conversation can begin several screens above recovery. [Opening view](screens/retry-390.jpg). Users can miss the next action even without reloading.

Place a compact progress and recovery link above the conversation. Keep the composer and last stop accessible. Can ship before T02. Risk is focus theft. Assert in-viewport status on completion, keyboard reachability, zoom and a long history.

## 9 · T09 · P2 · Evaluation · Account for empty and wrong-date outcomes · S

E/plan_eval.py:279–350,387–405 and E/travel_outcomes.py:83–121. The summary gives 7 conflict-free cases for six populated requests. Ballots validate dates against saved stops but do not require that they were requested. Product decisions can be distorted.

Publish eligible counts, explicit no-evidence rate and costs per covered and accepted requested date. Preserve failure costs in the numerator. Depends on T05 identifiers. Avoid excluding unsuccessful cases. Verify a wrong-day-only plan, two reviewer disagreements and an empty run.

## 10 · T10 · P2 · Studio map · Help travellers supply a missing location · S

W/studio-map.tsx:153–174,201–216, W/coordinate-map.tsx and W/studio.tsx. The new [zero-pin view](screens/locations-390.jpg) correctly lists both visits but spends much of the phone on an empty grid. Its actions return to the itinerary. Direct resolution still takes extra navigation.

Lead with the affected rows when no saved marker exists. Offer editors a place match with explicit confirmation and give viewers a readable list. Depends on activity IDs and role checks. Avoid overwriting notes or selecting same-name branches. Test zero, mixed and full coverage and confirm map credits remain visible.
