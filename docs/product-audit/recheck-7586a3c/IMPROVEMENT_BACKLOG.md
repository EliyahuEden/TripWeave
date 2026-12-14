# What remains after 7586a3c

[Verdict](EXECUTIVE_SUMMARY.md) · [Priorities](PRIORITIZED_ROADMAP.md) · [Proof and probes](TEST_COVERAGE_GAPS.md)

Ranked by harm, reach, confidence, effort and dependencies. P0 means critical harm, P1 means a substantial correctness or user-control problem, P2 means consequential friction, and P3 means minor polish. No confirmed P0 in this run. S means localized work, M means coordinated behavior and tests, L means a new cross-layer contract. A = apps/api/tripweave, E = apps/api/evals, W = apps/web/app. All locations refer to 7586a3c.

## R01 · P1 · Protect each day's writes · L

**AI integrity · POST /trips/{id}/assistant/plan-days · TW02**  
A/assistant.py:211–259, A/assistant_turn.py:69–84, A/assistant_update.py:26–97, A/trips.py:209–226.

**Observed** An existing two-stop trip retained both visits when a batch requested a clear. A second experiment began empty. Day one saved Cervejaria Ramiro. A controlled second worker then emitted clear_day for day one. Both returned true, with zero activities left. The lease covers the whole job, and the shared revision advances after each worker saves. This demonstrates a possible model error, not evidence that the live model made it.

**Expected and impact** A traveller can trust that later workers preserve completed days. A silent removal forces a rebuild. Preflight each worker's entire write set against its assigned date, including source and destination of moves, existing activity IDs, clear operations and automatic repairs. Reject the transaction if any affected date belongs to another worker. Use explicit review for cross-day intentions.

**Dependency and risk** Existing single-day turns can intentionally span days. Limit the guard to batches. Preserve ordinary chat and per-day undo. **Verify** Synchronize a save and a second worker's foreign clear, move, replace, retime and mixed operation. Require unchanged first-day IDs, one refusal and no partial write.

## R02 · P1 · Report the saved outcome · M

**AI progress · Studio generation · TW05**  
A/assistant.py:228–260, W/trip-assistant.tsx:488–534,650–666.

**Observed** A clarification-only batch emitted day_done ok and done true with zero stops. A rejected edit after an intervening manual save also returned true. The UI labels successful replies as ready. The later retry heuristic counts any non-food, non-stay visit as adequate and treats a deliberately culinary day as unfinished. The last two cases are source findings.

**Expected and impact** Count only usable saved outcomes, so a traveller does not restart successful work or assume an empty day is finished. Preserve existing event fields. Add outcome, saved revision and reasons. Derive them from the committed delta, stage and intent. Distinguish unchanged, waiting, partial, failed and deliberately free. Reconcile all requested dates on done and interruption.

**Dependency and risk** Share the R01 write set. Prevent duplicate meal retries. **Verify** Clarification, accommodation-only, meal tour, empty rest day, external edit and provider failure. Match the progress count, persisted visits and retry targets.

## R03 · P1 · Make the first offline visit dependable · M

**Travel reliability · /trips/[id]/today · New**  
W/trips/[id]/today/today-view.tsx:20–42, apps/web/public/trip-mode-sw.js:11–18,84–108, apps/web/tests/trip-mode-offline.spec.ts:3–21.

**Observed** Fresh contexts loaded Lisbon, waited for service worker readiness plus 1.5 seconds and saw three private cache entries each. The first offline reload failed on both widths. The shipped warmer reloads online after installation. A traveller following the one-visit guidance can lose access in transit.

**Expected and impact** After a first connected visit, show whether this trip is actually usable offline. Warm the navigation document, critical assets and current trip data after the worker controls the page. Confirm the cached revision before indicating readiness. Provide a download while incomplete or under storage pressure.

**Dependency and risk** Preserve logout invalidation and avoid caching other accounts or unrelated routes. **Verify** New browser profile, exactly one online visit, wait for visible readiness, disable network and reopen in another tab. Repeat with quota failure, deployment update and logout. Require offline denial after logout.

## R04 · P1 · Reconcile before replaying a change · M

**Recovery and cost · Studio chat · TW04 and TW19**  
W/trip-assistant.tsx:402–464, A/assistant_job.py:14–42, A/routes/assistant.py:59–97.

**Observed** A short HTTP 200 restores the prompt and shows a warning. Sending the same restored request twice produced two distinct request keys per viewport. The backend recognizes the last 32 keys, but the browser regenerates the key. Duplicate spend or edits after a lost final event remain a risk, not a measured charge.

**Expected and impact** Give a single intended action one key and a retrievable result. Retain the key through an ambiguous response, bind it to trip, user and payload, and resolve from job state or saved messages. Let an intentional new request start afresh. Distinguish active, completed and abandoned work instead of returning the same busy message.

**Dependency and risk** Requires a durable outcome record. Avoid permanent suppression of intentional repeats. **Verify** Cut the connection after commit and before terminal delivery. Reconnect twice. Require one revision, one provider reservation sequence and the original answer.

## R05 · P1 · Link the review to the correct pin · M

**Map and accessibility · Studio proposal · TW07 and TW21**  
W/trip-assistant.tsx:173–194, W/studio.tsx:610–624, W/studio-map.tsx:145–163,187–208,259–264.

**Observed** Selecting Castle Viewpoint from the review left both proposed markers aria-pressed=false at both sizes. Switching to Current then showed the proposed Castle as a suggestion. [Jump](screens/from-review-390.jpg) · [Current](screens/from-review-current-390.jpg). The review still resolves by name and prefers a saved visit's coordinates. A same-name branch could point to the wrong location.

**Expected and impact** A reviewer needs to know which place they are approving. Send proposal ID, date and stop ID through a dedicated selection callback. Select the ordered proposal marker, clear unrelated suggestion state and hide proposal-only material in Current. Show a text-only location when coordinates are missing.

**Dependency and risk** Support old reviews without IDs without matching the wrong branch. **Verify** Two same-name stops at distinct coordinates, mouse and keyboard selection, day change, Current, Proposed, reject and focus restoration.

## R06 · P1 · Make travel quality failures actionable · L

**AI evaluation · Free and live harness · TW11**  
E/plan_eval.py:240–247,268–313, E/quality.py:177–210, E/travel_outcomes.py:17–48, E/run_eval.py:70–104.

**Observed** Seven live fixtures passed the hard conflict check. Five produced separate quality warnings. The report stores counts without the triggering stop pairs or rule explanations. It derives a planned date from the busiest day, treats empty provider subsets as grounded and checks dinner by a fixed start window. Kyoto's 17:45 food stop misses that cutoff. The two Friday requests explicitly protect evenings.

**Expected and impact** A green summary should describe real request satisfaction. Persist sanitized diagnostic reasons, durations, end times and requested dates. Separate missing evidence, warning and failure. Score only requested meals. Require coverage before assigning grounding credit. Use the same independent multi-day fixture for real and scripted comparisons when funded.

**Dependency and risk** Version the rubric before comparing runs. Avoid tuning on the latest holdout. **Verify** Empty plan, wrong day, early dinner, free evening, long lunch, repetitive day and two independent blinded reviews. Report disagreements and reserved cost per accepted day.

## R07 · P2 · Restore guide inputs after sign-in · S

**Creation · /explore/trips/[slug] · TW06**  
W/explore/trips/[slug]/copy-guide.tsx:12–33,45–62,96–114.

**Observed** After December 10 and four travellers, simulated sign-in requirements hid the form. Returning by fresh load showed both values blank. The return URL retains the slug only. [Entered](screens/dates-390.jpg) · [Blocked](screens/sign-required-390.jpg). This was a controlled 401 and reload, without a real inbox flow.

**Expected and impact** Preserve corrections and prevent accidental duplicate creation. Carry a short-lived tab-scoped draft keyed by guide, retain its creation key, recheck capability and ask for confirmation after authentication. Clear on success, cancellation, expiration or account change.

**Dependency and risk** Coordinate with session cleanup. **Verify** Require authentication, return, submit once, then switch accounts. Confirm correct dates, party and a single trip with no cross-account carryover.

## R08 · P2 · Finish separating schedule review from chat · S

**Navigation · /trips/[id]/planning and Studio tools · TW15**  
W/planning-workspace.tsx:43–60,144–155, W/trip-planning.tsx:15–25.

**Observed** [Schedule review](screens/planning-390.jpg) still nests a Planning assistant heading. A run query absent from the loaded list falls back to the first run by inspection. No live stale-link misapplication observed.

**Expected and impact** Avoid reviewing the wrong run. Use one schedule-review heading and explicit day, state and applied revision. Fetch a requested run by ID or show unavailable before enabling preview. Keep a clear route back to that day.

**Dependency and risk** Keep existing approvals and accessible landmarks. **Verify** Link to an older run, a stale run and a missing run. Check displayed ID, date, focus and disabled actions.

## R09 · P2 · Show the final proposal in travel order · S

**AI copy and review · Studio chat · New**  
W/trip-assistant.tsx:173–217, A/change_review.py:40–83, A/assistant.py:414–453.

**Observed** [Review](screens/review-390.jpg) says “Day 1 is all sights now” above a pending change. The change list puts 19:20 before 14:00. The [map](screens/settled-390.jpg) numbers the 14:00 visit first. This wording came from the fake provider. The client permits it.

**Expected and impact** Travellers should not infer approval or use the wrong sequence. Use a deterministic proposed heading, render visits from the final ordered snapshot and place removals and repair history separately. Keep a model explanation subordinate to the saved status.

**Dependency and risk** Keep duration and note differences visible and support older message formats. **Verify** Save a morning addition shifted to evening, then clarify and reject. Ordinals, time order and status should agree on each surface.

## R10 · P2 · Explain why the map has no saved pins · S

**Map comprehension · Studio Current · New**  
W/studio-map.tsx:131–163,187–211, W/coordinate-map.tsx:109–144, [Current fixture](screens/current-390.jpg).

**Observed** Both original manual visits lacked coordinates. Current had no usable marker and still invited the traveller to select a pin. The empty map can be mistaken for lost stops. Proposed already offers a list alternative.

**Expected and impact** Count saved visits and mapped visits separately. When none can be mapped, list missing locations and link to the corresponding editable stop or read-only itinerary. Do not imply that the trip is empty.

**Dependency and risk** Reuse saved activity IDs and respect viewer permissions. **Verify** Zero, partial and full location coverage on both maps, with and without a pending change.
