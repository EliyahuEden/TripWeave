# Audit implementation plan

Baseline 7883412. Each group keeps existing routes, test fixtures and provider limits. No live provider or deployment work.

1. TW01, TW20, TW17. Centralize private session cleanup, separate successful network results from cache failures and avoid anonymous private requests. Verify warmed offline access, logout and account switching.
2. TW02, TW03, TW19, TW23. Guard assistant work across processes, protect existing days, preserve proposals and make the persisted difference authoritative. Exercise duration, order, cross-day moves and clarification.
3. TW04, TW05, TW18. Require terminal events, reconcile interrupted work, forward day outcomes and serialize refreshes. Test partial streams and failed days.
4. TW07, TW10, TW21. Separate the two map states, identify pins by ID and order, and separate provider timing from line styling. Check keyboard and phone transitions.
5. TW06, TW08, TW09, TW12–16. Confirm guide inputs, expose flexible visits and transfer gaps, compact mobile navigation and distinguish planning workflows. Verify across widths.
6. TW11, TW22. Add independent outcome checks and comparison tooling, update release evidence and run all suites. Record limits separately from passing checks.

## What changed

| Findings | Behavior and evidence |
|---|---|
| TW01, TW20 | Studio, settings and join use one sign-out function. The worker invalidates old reads, removes private trip storage and preserves unrelated caches. Browser checks cover two open tabs, offline reload, local completion flags, failed writes and an unrelated cache. A user gets a warning if local cleanup fails. |
| TW02, TW19 | Batch generation requires an empty trip. An existing plan goes through chat review. Writes check expected revision and lease ownership. SQLite tests cover populated-trip refusal, duplicate keys and stale lease release. A separate two-process experiment using a temporary SQLite file produced one winner, blocked a replay and allowed a new request after expiry. |
| TW03, TW23 | The review compares persisted times, durations, notes and relative order, including both ends of a move. Refinements work on another copy. A question can leave the previous proposal available through reload and discard. See test_change_review.py and test_assistant.py. |
| TW04, TW05, TW18 | The client checks terminal events and restores interrupted prompts while fetching history and itinerary. It coalesces reads and rejects stale revisions. Day progress counts distinct successes. The saved-day check excludes rest and travel stages, offers a scoped retry for days with only meals or lodging, and leaves successful visits alone. The check measures visit coverage. A traveller still decides how full a day should be. |
| TW06 | Guide copy saves a draft. AI generation requires a separate choice, start date and party size. The guide length determines the end date. The form rechecks availability and retries creation with the same key. See itinerary-collection.spec.ts and ai/assistant.spec.ts. |
| TW07, TW10, TW21 | Current and proposed day views have separate pins and routes. Proposed stops use IDs, numbers and spoken day and position labels. The list includes visits without coordinates. Return to review restores focus. Neutral dashed lines indicate stop order. Google times remain credited text. Independent walking geometry can still appear on the current map. |
| TW08, TW09 | Trip Mode exposes unfinished flexible visits with a list jump. A split multi-city trip flags unconfirmed transfers and links to estimates and commitments. A confirmed transfer removes the matching gap. No journey length or departure time is invented. |
| TW12, TW13, TW16 | Small screens prioritize saved trips with an optional map, compact headers and expandable long names. Draft headings leave the visit names on their cards. Chrome exercised desktop and phone layouts. |
| TW14, TW15 | Creation explains the next step and preserves setup when returning from sign-in. Schedule review has its own label, run and day links. See journey.spec.ts and travel-management.spec.ts. |
| TW17 | Anonymous sample and place views check the session before loading private data. A 320 px Chrome probe observed zero 401 responses on /samples/lisbon and /explore/lisbon. Those pages, My trips, stages and import setup all fit the viewport. |
| TW11, TW22 | The free evaluator adds frozen field expectations and checks persisted visits independently of the rule parser. The blind review tool separates reviewer ballots from answer keys. See [evaluation](../evaluation.md#independent-travel-checks). README links to dated results, and PRODUCT.md separates immediate saves from approval flows. |

## Local verification on December 14, 2026

Results cover the uncommitted changes on top of `7883412`.

| Check | Result |
|---|---|
| API on SQLite | 497 passed. One Starlette TestClient deprecation warning. |
| TypeScript and Next.js production build | Passed |
| Main Chrome suite | 183 passed, 3 skipped. Mobile skips cover copy forms, globe landmark names and desktop keyboard navigation. Map labels passed at both sizes. |
| AI Chrome suite with fake providers | 46 passed. Two earlier failures during SQLite contention cleared after explicit stream cleanup. |
| Free evaluation | 18/18 scripted faults caught across 24 plans, 18/18 rule scenarios and 97/97 injected flaws. Prompt sets scored 25/25, 15/15 and 12/15. |
| Added travel outcomes | 3/3 paraphrases on the listed fields. Two saved mornings included different sights and lunch, and Wednesday stayed open. Human acceptance and actual cost remain unmeasured. |

## Mobile evidence

These [My trips](after/library-390.png), [Route and stages](after/stages-390.png), [Trip Mode](after/flexible-390.png) and [Import setup](after/import-390.png) screenshots show the first viewport at 390 × 844 in Chrome. The baseline screenshots remain in the original audit.

A separate account-switch check warmed Lisbon on the first account, signed out in Settings, signed in with a second account and warmed Chengdu. The second offline cache contained no Lisbon trip ID, and the old URL did not display the first trip while offline.

## Rollout and limits

- Apply Alembic revision 0027 before serving this code against an existing database. Drain old workers when switching versions. Only disposable test databases were migrated. SQLite upgrade, downgrade to 0026 and re-upgrade all passed.
- A single-turn lease lasts five minutes and a batch lease lasts 35 minutes. The most recent 32 keyed requests per trip are retained, including interrupted work. A repeated key is refused. Inspect saved state before deliberately starting another request. Unguarded older clients cannot deduplicate sequential requests without sending keys.
- Rehearse cancellation, takeover and database contention with the deployment database before adding replicas. Local tests used SQLite. No production traffic was sent.
- No paid providers, human travel ratings, live data quality claims or external terms review were part of this run. A human reviewer still needs to assess matched reports. Keep the second prompt regression set visible at 12/15.
