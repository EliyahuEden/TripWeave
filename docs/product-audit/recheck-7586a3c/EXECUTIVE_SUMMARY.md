# TripWeave reassessment · 14 December 2026

**7586a3c compared with 7883412 · Local production build · Audit only**

**Continue a controlled beta. Hold broad rollout of parallel AI planning and the one-visit offline promise.** Explicit sign-out, preserving existing itineraries, small AI edits and proposal continuity all improved. The biggest remaining risk is an apparently successful generation that leaves a day empty. The first connected Trip Mode visit also failed to prepare a reliable offline return.

## How much changed

Measure | Baseline | Recheck
---|---|---
Prior findings | 23 | 15 resolved within scope, 8 partial
Private cache entries after Settings logout per project | 5 | 0, offline navigation blocked
Existing stops after a batch clear | 0 of 2 | 2 of 2
Duration after same-time edit to 95 min | 60 | 95
Proposal after a reply-only question | Retired | Waiting
Truncated prompt | Lost silently | Restored with alert
Phone position of first library card | ~675 px | ~341 px
Phone position of budget summary | ~473 px | ~288 px
API tests | 492 passed | 497 passed
Chrome checks including scripted AI | 218 passed, 4 skipped | 229 passed, 3 skipped
Second prompt holdout | 12/15 | 12/15
Free fault detection | 18/18 and 97/97 | Unchanged

**65% is the fraction of earlier findings closed.** It gives a small documentation item the same weight as a privacy defect. It cannot measure satisfaction or the percentage improvement in the app. The most consequential gain is the explicit logout fix. The stronger evidence concerns product control and mobile access. There is no measured uplift in prompt accuracy, live travel quality or loading performance.

## Original finding ledger

Resolved means the scoped complaint is addressed in the reviewed code or replay. Partial means a material part of the requested behavior remains. References to R numbers lead to the [new ranked backlog](IMPROVEMENT_BACKLOG.md).

ID | Result | Evidence and remaining limits
---|---|---
TW01 | Resolved | Settings logout removed all private entries at both widths. The two-tab test also passed. A first-install issue is tracked separately in R03.
TW02 | Partial | Existing trips refuse batch writes. A sibling worker can still remove a newly saved stop during the same job. R01.
TW03 | Resolved | Persisted 95 minutes, revision and edited detail observed. Reorder and both ends of a move covered by API regression tests.
TW04 | Partial | Short stream restored the text and alert. Retrying generated a fresh key. R04.
TW05 | Partial | Day events arrive and distinct outcomes are counted. A reply with zero visits still reports ready. R02.
TW06 | Partial | Draft and explicit dates plus party paths work. Guide setup is lost across an authentication return. R07.
TW07 | Partial | Current, Proposed and keyboard return work. A review jump can contaminate Current. R05.
TW08 | Resolved | Two flexible Lisbon visits, first name, location and list jump visible before map.
TW09 | Resolved | Three stays triggered two gaps in the Portugal test. One confirmed transfer left one gap. No times fabricated.
TW10 | Resolved | Neutral stop-order lines in source with credited timings. Live provider terms outside scope.
TW11 | Partial | Frozen prompts, persisted Lisbon case and ballot tools added. Live multi-day evaluation and human acceptance remain open. R06.
TW12 | Resolved | Recent card visible without scrolling. Toggle opens map. Loading, error and empty states captured.
TW13 | Resolved | Shorter tool header, mobile two-line long name with disclosure. Desktop stress title still tall.
TW14 | Resolved | Distinct actions and sample explanation. Production-style sign-in interruption preserved the setup on Back in the browser regression.
TW15 | Partial | Schedule review route accepts day and run. Inner heading and missing run behavior remain ambiguous. R08.
TW16 | Resolved | Rome draft shows count instead of repeating the four visit names above the cards.
TW17 | Resolved | Anonymous public samples and place detail produced no private 401s in the replay. Protected missing studio did.
TW18 | Resolved | Serialized refresh, active ID and revision checks in source. The exact reordered network race remains a test gap.
TW19 | Resolved | Database ownership, expiry and keyed replay rejection exercised with separate connections. Real multi-replica behavior unverified. Client retry identity is R04.
TW20 | Resolved | Forced quota errors preserved the online response and unrelated cache. Alert visible in both projects.
TW21 | Partial | Ordered, named, numbered markers exist. Neither was selected by the review jump. R05.
TW22 | Resolved | README points to dated evidence. Product copy distinguishes immediate and held edits. This run records exact skips.
TW23 | Resolved | “Why” retained the waiting review and two original stops. Reload and discard regression passed.

## Read the evidence

[Screen ledger and gallery](SCREEN_INVENTORY.md) · [UI and scores](UI_UX_VISUAL_AUDIT.md) · [Visual comparisons](BEFORE_AFTER_OPPORTUNITIES.md) · [AI and live plans](AI_AND_PLANNING_AUDIT.md) · [Engineering and journeys](FUNCTIONAL_TECHNICAL_AUDIT.md) · [Ranked fixes](IMPROVEMENT_BACKLOG.md) · [Execution brief](PRIORITIZED_ROADMAP.md) · [Coverage and limitations](TEST_COVERAGE_GAPS.md)

The baseline [audit](../EXECUTIVE_SUMMARY.md) and [implementation plan](../IMPLEMENTATION.md) are preserved. No fixes were made during this review.
