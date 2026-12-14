# Functional and technical audit · 7586a3c

## Repository boundaries

The working tree was clean at entry. The change since 7883412 touched 49 files under apps. Rechecked the route tree, changed components, provider and persistence boundaries, browser tests, API tests, evaluation output, PRODUCT, DESIGN, README, agent rules, UI progress, product quality V4, deployment manifests and CI. The [screen ledger](SCREEN_INVENTORY.md) traces page files and dynamic variants. This is a system and workflow review, not a line-by-line certification of every dependency.

19 Next page files, three route handlers and 124 textual FastAPI route decorators remain. The nine allowed dashboard views expand one dynamic page to 27 page patterns overall. FastAPI registration separates accounts, trips, itinerary writes, planning, assistant, collaboration, catalog, providers and operations. Web requests use types.ts and the Next API proxy. Streaming turns have separate parsing, interruption and refresh logic. The service worker sits outside both. That distinction explains why an API success can coexist with failed offline navigation.

## Ten journey replays

Journey | Result | Evidence and outstanding work
---|---|---
1. First visit | Passed locally | Globe turn, keyboard, reduced motion, fallback, skip and city handoff exercised. [Tokyo](screens/tokyo-390.jpg). Physical GPU coverage remains open.
2. AI city break | Partial | [Bucharest](screens/bucharest-1440.jpg) reached brief review. The six-day flexible workflow used fixtures. Live tests planned individual days only.
3. Personal exception | Partial | Both live Friday variants excluded museum-labelled stops and had no starts after 18:00. The first had a preference warning. End times unavailable.
4. Japan | Passed for stage assignment | [Japan](screens/japan-390.jpg) saved three stays. Separate Portugal assertions checked two gaps and one remaining after confirmation. The split does not reserve an invented transfer.
5. Manual plan | Passed | Added Garden at 11:15, reloaded, edited to 12:00 for 95 minutes, duplicated, removed one and read back one. Studio checks cover map selection, movement and persistence.
6. AI replanning | Partial | Populated batch refused, proposal held, apply and undo tested. The review jump selected neither pin. An initially empty batch lost a sibling's new stop. R01, R05.
7. Collaboration | Passed for tested roles | Invite, viewer restrictions, promotion, group vote and adoption, snapshot publish and revocation passed. A manual API write during generation survived. Two separate editors interacting in browsers during a batch remain untested.
8. Mobile travel | Partial | Flexible visits and leave-by controls, checkoff and running late passed. Warm offline works. Cold offline failed. Settings logout denied private replay.
9. Failure recovery | Partial | Retry, unavailable providers, quota failure and expired session exercised. A truncated response preserved the prompt. New retry keys remain a risk.
10. Secondary tools | Passed for tested outputs | Archive and profile downloads, list layout, import preview, locked bookings, history restore, alternatives, expense reload, calendar and print checks ran. No physical print or SMTP delivery.

## Release controls

- **State and durability.** SQLAlchemy revision checks and selected checkpoints remain the foundation. Migration 0027 adds owner, expiry and key history. Upgrade before serving new workers. SQLite exercised separate connections and stale release. Test PostgreSQL contention, process interruption and a rolling migration before scaling. A database lease fences trip writes, while model calls can still be wasted on failed or stale work.
- **Resilience.** AssistantStream explicitly closes the generator on disconnect. Single-flight refreshes and the active-trip guard at studio.tsx:158–164,299–306 protect the UI. Replay with request identity is still missing. Pending proposal history can scan all prior assistant rows with null state in assistant.py:460–466,599–604. Profile long conversations before adding indexing or a new projection.
- **Privacy and access.** The three sign-out surfaces share private-session.tsx. Explicit logout, cleared private cache, cross-tab exit and denial of an old URL passed. This does not prove removal of downloaded archives, offline server-side revocation or removal on OS account change. Restrict claims to explicit session cleanup. Protected-route 401s remained on the intentionally missing private studio. No offensive security work, deployed configuration validation or third-party terms review was performed.
- **Runtime and operations.** Local FastAPI plus SQLite and embedded schedule processing differ from render.yaml's separate planner worker, shared services and production account settings. Validate worker queue latency, request cancellation, daily budget exhaustion, secret configuration, backup recovery and production email delivery in a staging environment. Nothing deployed. The CI workflow runs backend and browser checks. Live spending and human quality comparisons are separate release evidence.
- **Performance.** Chrome resource transfer sums after a roughly 2.4-second home observation changed from 1,550 to 1,551 KiB desktop and 1,060 to 1,061 KiB mobile. That is effectively flat. These are partial network samples, not field latency. The 2.1-minute main run overlapped other tests. Its duration should not be used as a product speed metric. Measure mobile time to first actionable card, map readiness, first saved day and last trustworthy outcome separately.
- **Maintenance.** The missing link between per-day writes, review and final progress is higher priority than splitting files for size. Introduce a typed result at the transaction boundary and consume it from events, UI, undo and evaluation. Preserve all routes and existing event fields.
