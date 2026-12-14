# Screen inventory · December 14, 2026

[Summary](EXECUTIVE_SUMMARY.md) · [Screens](SCREEN_INVENTORY.md) · [Visual review](UI_UX_VISUAL_AUDIT.md) · [AI](AI_AND_PLANNING_AUDIT.md) · [Engineering](FUNCTIONAL_TECHNICAL_AUDIT.md) · [Backlog](IMPROVEMENT_BACKLOG.md) · [Roadmap](PRIORITIZED_ROADMAP.md) · [Test gaps](TEST_COVERAGE_GAPS.md) · [Design opportunities](BEFORE_AFTER_OPPORTUNITIES.md)

The 19 Next page files expand to **27 route patterns** including nine dashboard views. All 27 reviewed in code and rendered at 1440 × 900 and 390 × 844 CSS pixels. 26 had behavioral checks. Photography was read only. File counts exclude API handlers, metadata and the missing-page state. Dynamic examples exercise a shared layout, not every catalog record.

The second audit’s 106 states were traced again. This pass adds four recovery and deep-link states. F means a checked interaction or outcome, including observed failures. R means rendered only. N means unverified in a browser. Repeated widths and automated test counts are separate. Of 110 states reviewed in code, 105 were exercised in Chrome, including 99 functional and six visual only. Five remain unverified. A blocked navigation counts as an exercised outcome.

## Route gallery

Rows below use original access and component descriptions where unchanged. The nine short names are under /trips/[id]/. A member can read, an editor may change an active trip, and certain settings require ownership. Local guest mode was available. Technical observations are in the [functional report](FUNCTIONAL_TECHNICAL_AUDIT.md).

Route | Access and entry | Component and purpose | Status | Desktop | Phone
---|---|---|---|---|---
/ | Public, direct | landing-hero, globe/scene, landing-motion · presets → select and fly to plan | F | [1440](screens/home-1440.jpg) | [390](screens/home-390.jpg)
/explore | Public, home | explore/page, journey-guides · browse nine itineraries | F | [1440](screens/explore-1440.jpg) | [390](screens/explore-390.jpg)
/explore/trips/[slug] | Public, Explore | CopyGuide · local guide → draft or dated from-brief | F | [1440](screens/guide-1440.jpg) | [390](screens/guide-390.jpg)
/explore/[place] | Public link, session to save | Discovery · sample catalog, related pins and provenance | F | [1440](screens/place-1440.jpg) | [390](screens/place-390.jpg)
/photography | Public, credit links | photography/page · source links | R | [1440](screens/credits-1440.jpg) | [390](screens/credits-390.jpg)
/samples/[city] | Public, example link | Studio · sample catalog → inspect or copy | F | [1440](screens/lisbon-1440.jpg) | [390](screens/lisbon-390.jpg)
/shared | Snapshot link | shared/page · published token → browse days | F | [1440](screens/shared-1440.jpg) | [390](screens/shared-390.jpg)
/join | Invite link | join-trip · token, account → accept role | F | [1440](screens/join-1440.jpg) | [390](screens/join-390.jpg)
/sign-in | Signed out, nav or return | sign-in/page, PasswordField · credentials and next | F | [1440](screens/login-1440.jpg) | [390](screens/login-390.jpg)
/account | Public, forgot password or email | AccountLinks · request, reset or verify | F | [1440](screens/recover-1440.jpg) | [390](screens/recover-390.jpg)
/settings | Guest or member, account icon | TravelSettings · profile, defaults, exports and logout | F | [1440](screens/settings-1440.jpg) | [390](screens/settings-390.jpg)
/plan | Public, home | PromptPlanner structured · session, city search, dates, preferences | F | [1440](screens/plan-1440.jpg) | [390](screens/plan-390.jpg)
/plan/prompt | Public, plan | PromptPlanner · prompt interpretation, brief and confirmation | F | [1440](screens/prompt-1440.jpg) | [390](screens/prompt-390.jpg)
/trips | Session, My trips | TripLibrary · trips, journey drafts and map | F | [1440](screens/library-1440.jpg) | [390](screens/library-390.jpg)
/studio | Public or session, advanced setup | Studio · start/auth queries, sample or last trip | F | [1440](screens/base-1440.jpg) | [390](screens/base-390.jpg)
/trips/[id]/studio | Member, library | Studio, TripAssistant, StudioMap · trip or draft, tools, evidence | F | [1440](screens/studio-1440.jpg) | [390](screens/studio-390.jpg)
/trips/[id]/today | Member, Trip mode | TripMode · commitments, starts, weather, storage | F | [1440](screens/today-1440.jpg) | [390](screens/today-390.jpg)
/trips/[id]/print | Member, studio menu | print/page · trip, daylight and browser print | F | [1440](screens/print-1440.jpg) | [390](screens/print-390.jpg)
overview | Member, trip card | TripDashboard, JourneyDetails · dates, counts and days | F | [1440](screens/overview-1440.jpg) | [390](screens/overview-390.jpg)
stages | Member, tools | TripStages, JourneyTransfers · assign days and transfers | F | [1440](screens/stages-1440.jpg) | [390](screens/stages-390.jpg)
alternatives | Member, tools | StarterWorkspace, saved-day-options · brief and comparison | F | [1440](screens/alternatives-1440.jpg) | [390](screens/alternatives-390.jpg)
planning | Member, tools | TripPlanning · planner runs, trace and approval | F | [1440](screens/planning-1440.jpg) | [390](screens/planning-390.jpg)
conflicts | Member, tools | TripPlanning · feasibility, repair and route comparison | F | [1440](screens/conflicts-1440.jpg) | [390](screens/conflicts-390.jpg)
commitments | Member, tools | JourneyDetails · fixed visits and transfers | F | [1440](screens/commitments-1440.jpg) | [390](screens/commitments-390.jpg)
sharing | Member, tools | Collaboration, group-planning · access and votes | F | [1440](screens/sharing-1440.jpg) | [390](screens/sharing-390.jpg)
history | Owner/editor, tools | ItineraryVersions · checkpoints and revision log | F | [1440](screens/history-1440.jpg) | [390](screens/history-390.jpg)
budget | Owner/editor, tools | TripBudget · target, currency and expenses | F | [1440](screens/budget-1440.jpg) | [390](screens/budget-390.jpg)

## Dynamic boundaries

- journey-routes.ts and trips/[id]/[view]/page.tsx constrain IDs to 1–80 lower-case letters, digits or hyphens for dashboard views. Overview, stages, alternatives, planning, conflicts, commitments, sharing, history and budget are exhaustive. Today, print and studio have their own pages. No standalone /trips/[id] page. Trip tools, Bookings, Ideas, notes and proposals are internal states.
- Both samples, lisbon and chengdu, rendered. Legacy example and trip links resolve through journey-routes.ts. Studio uses day, stop, place, ai=plan, auth and start (manual, brief, import). Today accepts day. Plan accepts destination presets. Account, join and shared use fragments. Verification and reset screenshots used syntactically shaped dummy fragments only.
- All nine Explore guide slugs passed the Save guide as draft control check on both widths. They are rome, lisbon, paris, london, new-york, tokyo, sydney, cape-town and rio. Bucharest returns the observed 404 by design (journey-guides.ts:63), although available for planning. Only Rome was copied.
- All nine catalog detail headings verified against /sample/places on both widths. IDs are pandas, wenshu, anshun, park, jinli, show, lisbon-tower, lisbon-monastery and lisbon-garden (apps/api/tripweave/catalog.py:21–33). Detail syntax accepts up to 50 lowercase alphanumerics or hyphens, catalog determines content. Gallery represents the shared layout.

## Replayed states

State | Status | Parent or evidence
---|---|---
add | F | studio
AI | F | studio
alternatives | F | alternatives
atlas-07-studio | F | studio
atlas-10-planner | F | planning
atlas-11-alternatives | F | alternatives
atlas-12-conflicts | F | conflicts
atlas-13-commitments | F | commitments
atlas-15-trip-mode | F | today
atlas-16-history | F | history
atlas-17-budget | F | budget
atlas-state-empty | F | library
atlas-state-error | F | library
atlas-state-loading | F | library
atlas-state-long | F | overview
base | F | base
brief | R | base
bucharest | F | prompt
budget | F | budget
chengdu | F | lisbon
closing | R | home
commitments | F | commitments
conflicts | F | conflicts
credits | R | credits
denied | F | studio
draft | F | studio
duplicate | F | studio
edit | F | studio
expired | F | studio
explore | F | explore
guide | F | guide
history | F | history
home | F | home
import | R | base
interrupted | F | studio
japan | F | stages
join | F | join
library | F | library
lisbon | F | lisbon
List | F | studio
listview | F | library
login | F | login
manual | F | base
Map | F | studio
missing | F | missing
offline | F | today
online | F | today
overview | F | overview
place | F | place
plan | F | plan
planning | F | planning
print | F | print
prompt | F | prompt
proposed | F | studio
recover | F | recover
reset | R | recover
review | F | studio
settings | F | settings
shared | F | shared
sharing | F | sharing
stages | F | stages
studio | F | studio
today | F | today
tokyo | F | home
verify | R | recover
flight | F | globe.spec · animation, Skip, arrival
still globe | F | globe.spec · WebGL fallback
flexible confirmation | F | v3-journey.spec · draft dates
multi-city search failure | F | v3-journey.spec · retry/edit
ambiguous city | F | ai/assistant.spec · explicit selection
fullscreen map | F | studio.spec · Escape
resizing and panel focus | F | studio.spec · separator keyboard and mouse
Ideas search | F | studio.spec and ai/assistant.spec · map then add
proposal rejection | F | ai/assistant.spec · state unchanged
proposal approval | F | ai/assistant.spec · read back saved state
day undo | F | ai/assistant.spec · multiple affected days
locked booking | F | studio.spec · disabled movement
viewer studio | F | studio.spec · no Add
promoted editor | F | studio.spec · Add visible
revoked snapshot | F | studio.spec · link unavailable
group shortlist | F | travel-management.spec · vote and adopt
archive | F | trip-library-tidy.spec · bulk empty trips
copy day and trip | F | copy.spec · desktop only
calendar | F | phone-menu.spec · download
CSV preview | F | travel-management.spec · approval
running late | F | trip-mode-today.spec · shift and undo
completed stop | F | trip-mode-today.spec · device persistence
quota fallback | F | ai/assistant.spec · daily limit
rain swap | F | ai/assistant.spec · swap and undo
registration | F | studio.spec · invitation signup
phone menu | F | phone-menu.spec · open actions
step-free warnings | F | ai/assistant.spec · known and unknown entrance
leave by | F | ai/assistant.spec · credited link
real email completion | N | No SMTP or valid inbox token used
account link from guest | N | Settings link inspected, migration of guest ownership untested
soft keyboard open | N | Emulation does not reproduce a physical keyboard
cold install offline | F | Fresh worker, explicit readiness, open another tab offline
simultaneous editors during batch | N | Backend manual edit tested, no simultaneous interactive sessions
profile-only export | F | Profile download via travel-management.spec
production provider failure | N | Only local service and fixture failures allowed
Current and Proposed | F | ai/assistant.spec
Guide dates and party | F | ai/assistant.spec
Sign-in required | F | local sign-up return
Mobile library toggle | F | trip-mode-offline.spec
Review to pin | F | second pin pressed
Current after jump | F | no leaked idea
Retry after committed reply loss | F | one pair of messages
Retry after reload | F | retry disappeared on both widths
Older linked run | F | stale ID and date checked
Missing linked run | F | no unrelated approval

## Additional captures

These include detail views, stress widths and repeated frames. The trailing 390 in width-test filenames indicates the originating project. The width after "width" gives the actual CSS viewport.

- [closing-1440](screens/closing-1440.jpg)
- [closing-390](screens/closing-390.jpg)
- [confirm-1440](screens/confirm-1440.jpg)
- [confirm-390](screens/confirm-390.jpg)
- [denied-1440](screens/denied-1440.jpg)
- [denied-390](screens/denied-390.jpg)
- [duplicate-1440](screens/duplicate-1440.jpg)
- [duplicate-390](screens/duplicate-390.jpg)
- [edit-1440](screens/edit-1440.jpg)
- [edit-390](screens/edit-390.jpg)
- [expired-1440](screens/expired-1440.jpg)
- [expired-390](screens/expired-390.jpg)
- [import-1440](screens/import-1440.jpg)
- [import-390](screens/import-390.jpg)
- [japan-1440](screens/japan-1440.jpg)
- [japan-390](screens/japan-390.jpg)
- [lisbon-width1024-390](screens/lisbon-width1024-390.jpg)
- [lisbon-width320-390](screens/lisbon-width320-390.jpg)
- [lisbon-width768-390](screens/lisbon-width768-390.jpg)
- [locations-1440](screens/locations-1440.jpg)
- [locations-390](screens/locations-390.jpg)
- [pin-1440](screens/pin-1440.jpg)
- [pin-390](screens/pin-390.jpg)
- [plan-width1024-390](screens/plan-width1024-390.jpg)
- [plan-width320-390](screens/plan-width320-390.jpg)
- [plan-width768-390](screens/plan-width768-390.jpg)
- [reloaded-1440](screens/reloaded-1440.jpg)
- [reloaded-390](screens/reloaded-390.jpg)
- [reloaded-ai-1440](screens/reloaded-ai-1440.jpg)
- [reloaded-ai-390](screens/reloaded-ai-390.jpg)
- [resend-1440](screens/resend-1440.jpg)
- [resend-390](screens/resend-390.jpg)
- [reset-1440](screens/reset-1440.jpg)
- [reset-390](screens/reset-390.jpg)
- [retry-1440](screens/retry-1440.jpg)
- [retry-390](screens/retry-390.jpg)
- [retry-visible-1440](screens/retry-visible-1440.jpg)
- [retry-visible-390](screens/retry-visible-390.jpg)
- [review-1440](screens/review-1440.jpg)
- [review-390](screens/review-390.jpg)
- [rome-width1024-390](screens/rome-width1024-390.jpg)
- [rome-width320-390](screens/rome-width320-390.jpg)
- [rome-width768-390](screens/rome-width768-390.jpg)
