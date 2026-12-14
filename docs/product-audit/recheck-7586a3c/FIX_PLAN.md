# Implementation plan for R01–R10

Baseline 7586a3c. Keep public API fields and normal chat edits compatible. Use temporary databases and fake providers for regressions.

1. R01, R02 and R04. Reproduce foreign writes and empty successes, enforce per-date scope in the transaction, publish persisted outcomes, and reuse durable job identity on ambiguous retries. Verify undo, mixed operations, interrupted replies and duplicate keys.
2. R03. Prepare the document, app assets and current trip under the service worker on first use. Test fresh profiles, a new offline tab, quota pressure and logout.
3. R05, R09 and R10. Pass review identities to the map, use one ordered snapshot for review and pins, and show locations missing from the map. Check selection, current/proposed separation, keyboard return and approval.
4. R07 and R08. Restore guide setup after authentication with explicit reconfirmation. Show only the requested schedule run or an unavailable state.
5. R06. Score requested days, save diagnostic evidence and meal windows, and support a matched multi-day evaluation and blind review. Keep paid calls off during implementation.
6. Run the complete API, free evaluation, TypeScript, production build and both Chrome suites. Document any remaining external validation separately.

## Implementation record · December 14, 2026

| Finding | Change | Local evidence |
| --- | --- | --- |
| R01 | The batch worker checks each source activity and destination date before filtering and again at the write boundary, including repairs. Ordinary chat keeps cross-day editing. | A synchronized foreign clear leaves the sibling visit intact. Mixed move, retime, replacement and removal fail the scope check. Undo keeps sibling days. |
| R02 | Day events and batch summaries carry a date, outcome, reason, saved revision and stop delta. Rest and travel stages skip generation. The client reconciles saved visits and offers explicit retries. | Clarification, conflicting manual save, lodging only, meal tour, rest and travel, failed worker and retry tests. |
| R03 | Trip mode warms its page, assets, trip and commitments and checks the revision before confirming offline readiness. A download remains available. | A fresh Chrome profile opens another tab offline after one connected visit. The suite also exercises quota failure and logout. |
| R04 | The browser keeps an opaque request key until a definitive response. The server binds it to the trip, actor and payload and returns the prior answer or batch result. | A cut stream after a real local commit yields one message pair and unchanged visits on retry. A completed batch replays twice without model calls. |
| R05 | Review links pass proposal, date and stop identity to the map. Current hides proposal suggestions. | The second proposed pin becomes selected, the Current view stays separate and keyboard focus returns to review. |
| R06 | Versioned scoring checks requested dates, meal windows and supporting evidence. The optional live fixture matches the scripted multi-day request. Blind scoring supports two ballots. | [Free report](../../../apps/api/evals/results/free.json) and [review procedure](../../evaluation.md). Tests include an early dinner, protected evening, missing evidence and reviewer disagreement. |
| R07 | The guide preserves dates, party and creation key in a single-use tab draft for 15 minutes. A returning traveller confirms before generation. Logout clears drafts. | Browser tests force sign-in and return through local account creation with the selected inputs intact. Confirming sends the same creation key and returns the selected start date. |
| R08 | Schedule review fetches a requested run outside recent history. Missing results display an unavailable state. The result identifies the day, run and applied revision with a route back. | A missing run alongside an unrelated result offers no unrelated approval. An older run outside recent history shows its own ID, stale state and return link. Existing scheduling tests cover review and application. |
| R09 | The proposal labels approval status independently of model prose. It shows ordered visits separately from removals, edits and repair history. | Review order matches the pin numbers. Tests cover pending status, refinement, rejection and approval. |
| R10 | The map reports missing locations, counts mapped visits and links to the itinerary by saved ID. | Current shows zero mapped visits out of two instead of prompting the traveller to select a nonexistent pin. |

## Final local verification

- API suite passed 504 tests. FastAPI emitted one existing TestClient dependency deprecation warning.
- TypeScript and the production Next.js build passed.
- Chrome passed 183 main tests and 54 AI tests with stand-in providers. Three mobile cases intentionally skip copy forms, globe labels and keyboard navigation. Their desktop counterparts ran.
- The free evaluation finished and `git diff --check` passed.

## Interpretation and release checks

The free run caught all 18 injected planning faults. The separate quality scorer flagged 97 of 97 seeded flaws and passed all 18 clean examples. The scripted Lisbon request passed both mornings and lunches and left Wednesday open. The prompt reader matched all fields in 25/25, 15/15 and 12/15 examples across the three splits.

The 24 scripted tool cases deliberately include 18 fault injections. Under the new saved-day rubric, 13 cover their requested dates and 12 also have grounding evidence. Three need review, 11 fail and 10 have no saved evidence. None earns an unconditional pass. Even the six cases labelled clean for tool use have repetitive sightseeing or lack requested meal evidence. This distinguishes safe tool behavior from itinerary quality. It is not a live-model acceptance rate. Earlier results used different criteria.

The replay window covers the latest 32 keyed jobs per trip. Clarification detection uses a question at the end of an otherwise unchanged reply. Meal-only intent uses request wording. These heuristics can miss unusual phrasing. Offline readiness applies to the checked revision and itinerary assets. Map tile availability still depends on prior downloads.

Release verification still needs disposable deployment-database concurrency tests, an actual service-worker upgrade across builds and the funded matching live cases with two independent human ballots. The implementation run used local SQLite, Chrome and stand-in providers. No production deployment or paid provider calls were made.
