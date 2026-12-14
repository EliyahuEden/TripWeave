# Visual and usability audit

[Summary](EXECUTIVE_SUMMARY.md) · [Screens](SCREEN_INVENTORY.md) · [Visual review](UI_UX_VISUAL_AUDIT.md) · [AI](AI_AND_PLANNING_AUDIT.md) · [Engineering](FUNCTIONAL_TECHNICAL_AUDIT.md) · [Backlog](IMPROVEMENT_BACKLOG.md) · [Roadmap](PRIORITIZED_ROADMAP.md) · [Test gaps](TEST_COVERAGE_GAPS.md) · [Design opportunities](BEFORE_AFTER_OPPORTUNITIES.md)

The clearest visual gain is the proposal flow. The ordered list now points to a specific marker, distinguishes pending changes and places removals below the itinerary. The largest remaining gap is seeing whether every day is finished. An updated or saved trip can still contain an empty day.

Desktop sheets [1](sheet-1440-0.jpg) · [2](sheet-1440-1.jpg) · [3](sheet-1440-2.jpg). Phone sheets [1](sheet-390-0.jpg) · [2](sheet-390-1.jpg) · [3](sheet-390-2.jpg). Read left to right in the order below. Full-resolution links for both widths are in the [inventory](SCREEN_INVENTORY.md).

## Screen by screen

Screen | What the frame shows | Recommended change
---|---|---
[Home](screens/home-390.jpg) | The globe and primary action share the first screen. Navigation competes with a moving background. | Preserve reduced motion and verify contrast across rotations.
[Sign-in](screens/login-390.jpg) | Strong destination image and distinct password reveal. | Show the guide or trip that will reopen after sign-in.
[Account](screens/recover-1440.jpg) | Small functional form in a large blank area. | Reuse sign-in spacing and clarify which account action is active.
[Explore](screens/explore-390.jpg) | Repeatable photo, title and duration hierarchy. | Show date flexibility and copy behavior before opening a guide.
[Guide](screens/guide-390.jpg) | Clear daily sections. AI is absent when unavailable. | On authenticated return, identify the restored dates and next confirmation.
[Place](screens/place-1440.jpg) | Unknown hours are explicit. The map was still loading at capture. | Keep the place facts visible during map load and offer a clear fallback.
[Photography](screens/credits-390.jpg) | Long, tightly wrapped resource links. | Group credits by destination with descriptive link labels and preserve attribution.
[Sample](screens/lisbon-1440.jpg) | Readable itinerary beside a detailed base map. | Make copy versus saved status persistent as the user explores.
[Plan](screens/plan-390.jpg) | A compact sequence fits before My trips. | Explain disabled actions near the first required input.
[Prompt](screens/prompt-390.jpg) | Describe, Confirm and Compare clarify the journey. | Carry explicit exceptions into the confirmation summary.
[Studio entry](screens/base-390.jpg) | A manual creation dialog floats over a named Chengdu example. | Use a neutral backdrop when there is no real active trip.
[Trip studio](screens/studio-390.jpg) | The day and stops read clearly. Eight compact toolbar actions share a row. | Put unfinished dates next to the day selector, group infrequent actions and retain labels for assistive technology.
[Today](screens/today-390.jpg) | Readiness and a download appear above the trip identity. | Keep readiness visible alongside last saved time and make the map coverage distinction explicit.
[Overview](screens/overview-390.jpg) | Counts and first day fit. The other days require scanning. | Summarize planned, open and intentionally free dates.
[Schedule review](screens/planning-390.jpg) | The page title and timing task now have separate roles. | Focus the requested result on deep-link entry and keep its state close to the action.
[Budget](screens/budget-390.jpg) | The total and target appear early. | Show remaining daily allowance once a target exists.
[Schedule check](screens/conflicts-390.jpg) | Controls sit above day evidence. | Put unresolved transfers beside the affected pair of visits.
[Commitments](screens/commitments-390.jpg) | The empty panel has a compact disclosure. | Give one example of a fixed booking and how it affects planning.
[Sharing](screens/sharing-390.jpg) | Member and read-only actions occupy distinct panels. | Label who can edit before creating a link.
[History](screens/history-390.jpg) | Repeated revision and edit lists occupy separate areas. | Lead with the affected day and changed stops in each entry.
[Alternatives](screens/alternatives-390.jpg) | Schedule comparison and draft creation share a long page. | Explain the disabled comparison and link directly to eligible stops.
[Stages](screens/stages-390.jpg) | Splitting destinations and fixed transfers are separate. | After splitting, highlight gaps that still require travel decisions.
[Print](screens/print-390.jpg) | Empty dates read as nothing planned. | Distinguish deliberate time off and unfinished generation.
[Settings](screens/settings-390.jpg) | Profile fields and preferences share a long scroll. | Preserve section links and mark changes requiring save.
[Library](screens/library-390.jpg) | The first card is in view. The map is optional. | Add a resume action for incomplete plans.
[Shared](screens/shared-390.jpg) | Published date and read-only status are clear. | Label empty days without implying a complete plan.
[Join](screens/join-390.jpg) | Trip and viewer role are visible above the form. | Carry the inviter’s intended role through account switching.

## Accessibility and responsive behavior

The 54 baseline scans returned no axe violations in WCAG 2.0 and 2.1 A/AA tags and no document-level horizontal overflow. Nine additional measurements across Plan, Lisbon sample and Rome guide at 320, 768 and 1024 were also zero. These results do not cover a physical keyboard, every open menu or every map state. Keyboard return to the held review passed. The [retry](screens/retry-visible-390.jpg) requiring scroll is a reminder that the browser's visible predicate does not guarantee that an action is on screen.
