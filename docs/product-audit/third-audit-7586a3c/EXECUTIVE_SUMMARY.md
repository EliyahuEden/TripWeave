# TripWeave · Third audit · December 14, 2026

**Eight of the ten second-audit findings are resolved in the tested scope. Two remain partial.** The implementation makes saved work safer and proposals easier to understand. The product is suitable for a supervised planning pilot. The live evidence does not support promising that every requested day will be ready to follow.

[Summary](EXECUTIVE_SUMMARY.md) · [Screens](SCREEN_INVENTORY.md) · [Visual review](UI_UX_VISUAL_AUDIT.md) · [AI](AI_AND_PLANNING_AUDIT.md) · [Engineering](FUNCTIONAL_TECHNICAL_AUDIT.md) · [Backlog](IMPROVEMENT_BACKLOG.md) · [Roadmap](PRIORITIZED_ROADMAP.md) · [Test gaps](TEST_COVERAGE_GAPS.md) · [Design opportunities](BEFORE_AFTER_OPPORTUNITIES.md)

## What changed

The [second audit](../recheck-7586a3c/EXECUTIVE_SUMMARY.md) reviewed commit 7586a3c. This audit tested the uncommitted working tree over the same commit. The 80% figure counts findings equally. It does not measure user satisfaction or overall app improvement.

Measure | Second | Third
---|---:|---:
API tests passed | 497 | 504
Chrome tests passed | 229 | 237
Intentional mobile skips | 3 | 3
First-visit offline reopen | Failed at both widths | Passed both
Review action selected correct proposed marker | Neither width | Both
Nonempty live requests | 7/7 | 6/7
Both meal windows where requested | 4/5 | 5/5
Hard conflicts among populated cases | 0/7 | 0/6
Saved visits | 47 | 41
Median live time | 27.48 s | 33.40 s
Seven-case reservations | $2.998619 | $2.911276
Reserved per nonempty case | $0.4284 | $0.4852
Second prompt holdout | 12/15 | 12/15

The live results include four passes, two needing review and one empty result under the new rubric. The original Bucharest Friday request failed to save twice. Its alternate wording saved four visits. Parallel Lisbon workers saved both mornings and lunches and left Wednesday open. The separate chat plan for Lisbon flagged a 5.7 km transfer with 30 minutes available. Total live reservations including follow-ups were $3.540782. No invoice was checked. [Detailed comparison](AI_AND_PLANNING_AUDIT.md)

## Resolution ledger

ID | Assessment | Evidence
---|---|---
R01 | Resolved | Controlled foreign clear and mixed-source edits refused. Two live workers preserved both dates.
R02 | Partial | Empty replies and manual intervening saves stopped counting as ready. One sight can still satisfy a full-day request. Retry disappears after reload.
R03 | Resolved | First connected visit followed by a new offline tab passed. Storage pressure and logout passed.
R04 | Resolved | After a lost terminal reply, one key produced one saved conversation pair and no additional stops. Limited to the recent job window.
R05 | Resolved | Correct second marker selected at both widths, Current free of the proposal suggestion.
R06 | Partial | Dates, durations, warnings and ballots improved. The documented multi-day CLI fails until parser registration is reordered. Summary denominators and live tool traces remain incomplete.
R07 | Resolved | Guide returned from local account creation with dates, four travellers and the same creation key. No silent generation.
R08 | Resolved | Old run displayed correct ID, date and stale state. Missing run did not expose an unrelated approval.
R09 | Resolved | Pending status, sequence and removals agree with proposal pins.
R10 | Resolved | Two unmapped visits identified, with itinerary links and a zero-of-two count.

## Where to invest

The [ranked backlog](IMPROVEMENT_BACKLOG.md) covers ten actions. First restore missing planning context, keep recovery across reload and distinguish saved visits from fulfilled requests. Then prevent duplicate meals, repair evaluation accounting, flag uncertain transfers and improve place categories. Make recovery visible, separate empty cases in scoring and help users supply missing coordinates. The latter three include inexpensive improvements that can run alongside reliability work.

27/27 routes rendered at both widths, 26 functionally checked. Of 110 tracked states, 99 had functional checks, six were rendered only and five remain unverified. 97 screenshots plus six contact sheets. No deployed database, inbox, physical phone, real time provider outage or independent human panel was tested. No app changes, deployment or commit during this audit.
