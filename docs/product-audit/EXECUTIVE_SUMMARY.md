# TripWeave product audit

**14 December 2026 · 7883412 · Local production build · Audit only**

TripWeave is a credible working planner with a distinctive discovery experience. **Hold a public launch until private offline data and AI edit fidelity are fixed.** The biggest gap is trust at the moment a traveller asks “what changed?” The product already has most of the interface needed to answer.

## What earned confidence

- The [globe selection](screens/tokyo-1440.jpg) carries a destination into planning. The browser suite covers manual rotation, skip and fallback. The [studio](screens/studio-1440.jpg) keeps a selectable itinerary and map together, with keyboard alternatives and manual edits that survive reload.
- The Friday exception was interpreted correctly, including a late start, no museums and an unfilled evening. A ten-day Japan split saved three ordered stays. The existing mock-provider tests check place grounding, preview, weather, transit, role changes and rollback.
- A real local offline reload succeeded, as did the travel-day delay and checkoff tests. The same offline feature exposed the most urgent defect.

## What changes the release decision

1. Settings sign-out left five private cache entries in each browser project. The [offline itinerary](screens/offline-390.jpg) reopened afterwards.
2. Chat held a two-stop removal. The batch endpoint applied the same requested removal immediately. This was a direct authenticated fixture, not evidence of an unsolicited live deletion.
3. The fake assistant reported a duration change while a fresh GET still showed 60 instead of 95 minutes. A separate reply-only question retired a pending proposal. A short stream also lost a prompt without an alert.
4. Real destination quality remains unproven. Free evaluation caught 18/18 scripted faults and 97/97 injected scoring flaws. The second prompt holdout passed 12/15. Synthetic data cannot establish that a family would enjoy a six-day trip.

## Top ten by user impact

Rank | ID | Problem or change | User consequence | Effort
---|---|---|---|---
1 | TW01 | Settings sign-out leaves trips readable offline | A shared device can reveal travel plans. | M
2 | TW02 | Parallel planning applies a major removal directly | An existing day can be cleared without preview. Undo may still recover it. | M
3 | TW03 | Review loses duration-only edits and source days | A length change can disappear and moving out of a day can understate scope. | M
4 | TW04 | A short stream silently consumes the prompt | The traveller cannot tell whether retry will duplicate a save. | M
5 | TW23 | Keep proposals through clarification | The user can ask why without losing the alternative. | M
6 | TW05 | Day completion never reaches the ready counter | People may restart a running trip or miss a failed day. | S
7 | TW06 | Guide copy silently chooses dates and party | Wrong weekdays can change opening checks and consume quota. | M
8 | TW07 | Proposal map mixes two plans | It is hard to identify what moves or decide while looking at geography. | M
9 | TW08 | Flexible stops disappear from the day summary | A traveller may mistake a full day for an empty plan. | S
10 | TW09 | Date split leaves travel unreserved | A full sightseeing morning can compete with a train. | M

S = localized change, M = coordinated change across components or layers. TW10, an independent provider presentation check, should also precede release. The [23-item backlog](IMPROVEMENT_BACKLOG.md) includes evidence, risk and verification.

## Coverage

19 page files expand to 27 screen routes. Reviewed and rendered all 27, checked functionality on 26. Of 100 named states, 93 rendered and 87 were functionally checked. Six were visual only, seven unrendered. 138 current screenshots. Local suites passed 492 backend tests, 174 main Chrome cases with four skips and 44 fake-provider cases. Type checking, build and free evaluation passed. No real paid evaluation, deployment, physical-device session or live inbox test.

## Read next

- [Route and screenshot index](SCREEN_INVENTORY.md) · [Visual review and scores](UI_UX_VISUAL_AUDIT.md) · [Before and proposed after](BEFORE_AFTER_OPPORTUNITIES.md)
- [AI and evaluation](AI_AND_PLANNING_AUDIT.md) · [Architecture and ten journeys](FUNCTIONAL_TECHNICAL_AUDIT.md) · [Reproduction recipes and limits](TEST_COVERAGE_GAPS.md)
- [Prioritized roadmap and first implementation brief](PRIORITIZED_ROADMAP.md)

Start with a shared sign-out path. Follow with saved-plan integrity and recoverable planning. Improve the comparison map and mobile return flows after those outcomes are reliable.
