# Engineering and journey review

[Summary](EXECUTIVE_SUMMARY.md) · [Screens](SCREEN_INVENTORY.md) · [Visual review](UI_UX_VISUAL_AUDIT.md) · [AI](AI_AND_PLANNING_AUDIT.md) · [Engineering](FUNCTIONAL_TECHNICAL_AUDIT.md) · [Backlog](IMPROVEMENT_BACKLOG.md) · [Roadmap](PRIORITIZED_ROADMAP.md) · [Test gaps](TEST_COVERAGE_GAPS.md) · [Design opportunities](BEFORE_AFTER_OPPORTUNITIES.md)

The working tree is the uncommitted implementation over 7586a3c. The second audit documents the committed behavior. Review covered the 30-file working diff, route declarations, assistant and provider boundaries, saved-day checks, UI consumers, tests, service worker and deployment topology. This is a workflow review. It does not certify every dependency.

## Ten journeys

Journey | Current evidence | Remaining concern
---|---|---
First visit | Globe motion, fallback, destination selection, sign-in and return tests passed. [Phone](screens/home-390.jpg) | Recovery pages have a different visual rhythm from sign-in.
AI city break | Real Lisbon and Rome saved full days. The local app returned through sign-in with guide dates, four travellers and the same creation key. | No live inbox or concurrent identity switch.
Personal exception | Original Bucharest Friday empty twice, paraphrase saved four visits ending 17:00. | T01 has the strongest direct evidence of harm.
Multi-city | [Japan](screens/japan-390.jpg) split three destinations across nine dates. GET confirmed three stages. Portugal transfer estimates, approval and time zones passed. | Tokyo and Kyoto live cases were isolated, not one continuous journey.
Manual editing | Garden changed from 60 to 95 minutes, persisted through reload, duplicated and removed back to one. [Edit](screens/edit-390.jpg) · [Duplicate](screens/duplicate-390.jpg). | No physical touch or keyboard test.
AI replan | Rejection, refinement, acceptance, day undo and selecting proposal stop 2 passed. [Review](screens/review-390.jpg). | No proof of reliable handling for all same-name venues.
Collaboration | Viewer invitation, voting, promotion, editor adoption, public snapshot and revocation passed. [Access denied](screens/denied-390.jpg). | Simultaneous interactive edits on deployment infrastructure remain open.
Mobile travel | One online visit, visible readiness, new offline tab, logout across tabs, quota pressure and checkoff passed. | Offline readiness is revision-specific. Tiles and new-release asset availability require separate validation.
Recovery | A severed response after commit replays one message pair. A manual write during planning stayed intact. Reload after an unfinished day lost the recovery control. | T02 and T08.
Secondary tools | CSV approval, budget expense, calendar and print exports, history review, alternatives, old and missing schedule links passed. | Physical printing and actual inbox tokens untested.

## Architecture and reliability

19 Next page files and three route handlers front 124 textual FastAPI verb decorators. The planner worker in render.yaml runs separately. Local suites used embedded scheduling and disposable SQLite. The live assistant ran through FastAPI TestClient and real external providers. The local browser AI path used fake providers. The browser and real-provider measurements answer different questions.

- **Persistence.** assistant_turn.py checks source activities and destination dates before edits and in the shared write path. assistant_update.py preflights the raw array. Repair and gap-fill writes use the same guard. Cross-day batch edits are refused. Ordinary chat can intentionally move stops across dates. The synchronized destructive-clear regression and live two-worker example both passed.
- **Reconciliation.** assistant_job.py stores the latest 32 keyed jobs per trip with actor/payload fingerprints and answer or summary references. trip-assistant.tsx keeps an opaque key through an ambiguous response. This limits duplicate work within that window. Replaying after eviction, abandoned partial saves, storage-disabled reloads and intentional repeats need boundary tests. The client still owns a separate ephemeral list of unfinished days.
- **Privacy.** Browser sign-out invalidated private offline data. Another guest could not open the private Japan itinerary. private-session.tsx clears guide and retry drafts across listening sessions. Local role and isolation checks cannot establish deployed retention, recovery, secret management or real email delivery. Nothing was deployed.
- **Performance.** The gallery measured first-party transfer sums after DOM content, a 750 ms pause and font readiness, with a warm browser between routes. Home transferred about 1,524 KiB desktop and 1,061 KiB phone. The prior timing window was longer. Do not infer a speedup. No field LCP or interaction percentile was collected. The comparable live median rose by 5.92 seconds. Instrument time to first saved visit, final verified date and interruption recovery independently.
- **Operational readiness.** Before broad rollout, use a disposable deployment-like database to test competing workers, expiry and restart while saving, plus a real upgrade between two client builds. Validate rate limits, backup restore and queued work recovery in staging. Tests used synthetic accounts only.
