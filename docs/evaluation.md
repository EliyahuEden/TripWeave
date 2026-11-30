# Beta verification

The local end-to-end recording shows a timing conflict, the planner’s proposal and trace, explicit approval, and the preserved locked show. [Studio walkthrough](tripweave-demo.webm)

| Area | Verification |
|---|---|
| Intent | 40 authored cases cover local commands, scope, dates and unsupported actions. The optional model adapter uses strict function calling and has fixture tests for dispatch, refusal, malformed calls, timeout behavior and costs. |
| Schedule | Unit and API tests cover known conflicts, missing or stale evidence, daylight saving, locked appointments, scheduling, and undo. |
| Permissions | API and browser tests cover viewer and editor behavior, invitation races and expiry, private planning history, and anonymous snapshot revocation. |
| Accounts | Captured-mail tests cover verification, password replacement, single-use tokens and session revocation. |
| Operations | The Render Blueprint was checked against the published schema. Local Compose readiness, migration checks, and a dump-and-restore rehearsal against the test database completed. Hosted restoration and rollout still require the target environment. |

The live Lisbon venue and route benchmark, email delivery test on the hosted domain, spend monitoring, restore rehearsal, and feedback from pilot travelers remain release gates. The local suite uses fixtures for external facts and model responses.

## Planning baseline

The golden suite checks exact typed actions and dates or an explicit request for clarification. For feasibility it checks the status and diagnostic-code set. For route revisions it checks stop order, unavailable reasons, locked stops and the duration improvement when a route is available.

| Check | Cases passed |
|---|---:|
| Feasibility goldens | 22 of 22 |
| Intent goldens | 12 of 12 |
| Multi-stop route and repair goldens | 7 of 7 |
| Full API suite with SQLite | 141 of 141 |
| Full API suite with PostgreSQL/PostGIS | 141 of 141 |
| Desktop and mobile Playwright with Edge | 16 of 16 |

TypeScript checks, the production web build and local Docker Compose startup passed. The case packs run in the existing CI test jobs.

The integration suite exercises the full worker path with mocked OpenAI and Google responses. It checks consent, public-place allowlisting, safe degradation, cancellation, data minimization and explicit approval. These counts measure the authored criteria on local code and synthetic evidence. Live model quality, venue match rate, real opening hours, walking accuracy, provider latency and billed cost have yet to be measured. See the [planning safety review](planning-audit.md) for rollout risks and the provider trust boundaries.
