# Execution order

[Summary](EXECUTIVE_SUMMARY.md) · [Screens](SCREEN_INVENTORY.md) · [Visual review](UI_UX_VISUAL_AUDIT.md) · [AI](AI_AND_PLANNING_AUDIT.md) · [Engineering](FUNCTIONAL_TECHNICAL_AUDIT.md) · [Backlog](IMPROVEMENT_BACKLOG.md) · [Roadmap](PRIORITIZED_ROADMAP.md) · [Test gaps](TEST_COVERAGE_GAPS.md) · [Design opportunities](BEFORE_AFTER_OPPORTUNITIES.md)

## Phase 1 · Keep a day recoverable

Start with T05 instrumented tool outcomes and option parsing, then T01 context recovery, T03 explicit day requirements and T02 persisted recovery. T08 can ship immediately using the existing unfinished state. Avoid changing providers during diagnosis.

**Next implementation brief.** Reproduce the original Friday request in a six-day synthetic Bucharest trip. Return four searches, no verified market, and an older itinerary large enough to compact. Preserve date, city, weekday, active constraints and revision. If the current stop set is absent, refresh once before concluding that the trip is unavailable. Retain lock checks, revision validation, day ownership, charging and the existing review boundary. An optional missing market must not block verified shopping suggestions. Do not invent events.

Persist a per-date outcome containing revision, saved IDs or delta, unmet requirements and the next safe action. Expose the latest applicable batch through the existing authorized history or an additive read endpoint. Reconcile against current visits on entry and after interruption. No automatic paid replay. An explicit retry must own the requested date and recheck the latest revision.

Acceptance tests must cover a missing meal, one saved sight, a requested free day, clarification with no question mark, a stale edit, interrupted delivery and reload. Require one logical job, no duplicate charge for recovery, no change to sibling IDs, correct undo and a visible next action on both widths. Check with a fresh browser context and disabled storage. Track empty-day rate, context refreshes, first saved date and terminal state. Stop rollout on sibling mutation or false complete.

## Phase 2 · Improve the saved itinerary

T04, T06 and T07 depend on explicit intent and reliable evidence. Add duplicate-meal warnings, category-aware checks and route evidence for suspicious transfers. Handle paid-provider limits through existing fallbacks. Use the Tokyo meal pair, Kyoto focus and Lisbon Tuesday as permanent stress cases. Keep an unseen geography and preference set for evaluation.

## Phase 3 · Verify before broader release

T09 should follow T05 so failures, repeated cases and additional calls have stable denominators. T10 can proceed independently. Run the same blinded comparison on repeated samples, record reviewer agreement and include failed attempts in reserved cost per accepted day. Exercise upgrade, logout, competing jobs, deployment database and worker restart. Evaluate real phone reachability before changing the rest of the visual system.
