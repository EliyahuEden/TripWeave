# Screen inventory and gallery

**14 December 2026 · 7586a3c · [Comparison](EXECUTIVE_SUMMARY.md)**

19 page files resolve to 27 page patterns. All 27 reviewed in code and captured again in Chrome at 1440 and 390. 26 have functional checks. Photography was visual only. See the [original inventory](../SCREEN_INVENTORY.md) for direct comparison. The counts use the same 100 states and add six distinct states below. Contact sheets cover the captures. Selected pages were inspected full size.

The original matrix now has **89 F, 6 R and 5 N**. Cold offline and profile export moved from N to F. The new total is **106 reviewed in code, 101 exercised in the browser, 95 functionally checked, six visual only and five unverified**. F includes failed interactions such as the browser's network error on cold reload. A blocked offline reopening is a checked navigation outcome, with no private page rendered. A screen state can be an interaction or result. Server-only probes and viewport permutations do not create extra states. A scripted intervening write is narrower than two live collaborators.

F = checked action, result or permission. R = rendered only. N = not verified in browser. 147 JPEGs, including extra widths and settled frames. Route scores are local reviewer judgements. V U F R mean visual quality, usability, functional completeness and reliability. Other dimensions are unverified per route and assessed by system in the [visual report](UI_UX_VISUAL_AUDIT.md). TW references identify original tests, including repaired ones.

## Route ledger

Last nine paths follow /trips/[id]/. Member includes viewer for reading. Writes require edit access, active status and sometimes ownership. Guest means a local guest session where enabled. Component names resolve below apps/web/app. Scores in order are visual, usability, functional completeness and reliability. See [rubric](UI_UX_VISUAL_AUDIT.md). All other dimensions are Not Verified unless scored separately.

Route | Access and entry | Component, data and task | V U F R | Check or issue | Captures
---|---|---|---|---|---
/ | Public, direct | landing-hero, globe/scene, landing-motion · presets → select and fly to plan | 5 4 4 4 | Globe drag, skip, reduced motion and fallback tested. Real GPU pending | [1440](screens/home-1440.jpg) · [390](screens/home-390.jpg)
/explore | Public, home | explore/page, journey-guides · browse nine itineraries | 4 4 3 4 | Collection asserted. TW06 | [1440](screens/explore-1440.jpg) · [390](screens/explore-390.jpg)
/explore/trips/[slug] | Public, Explore | CopyGuide · local guide → draft or dated from-brief | 4 4 4 3 | Rome copied both paths. TW06 | [1440](screens/guide-1440.jpg) · [390](screens/guide-390.jpg)
/explore/[place] | Public link, session to save | Discovery · sample catalog, related pins and provenance | 4 3 3 3 | Heading and unknown hours checked. TW17 | [1440](screens/place-1440.jpg) · [390](screens/place-390.jpg)
/photography | Public, credit links | photography/page · source links | 3 4 – – | Read only. External destinations unchecked | [1440](screens/credits-1440.jpg) · [390](screens/credits-390.jpg)
/samples/[city] | Public, example link | Studio · sample catalog → inspect or copy | 4 4 4 4 | Chengdu lock tested. TW17 | [1440](screens/lisbon-1440.jpg) · [390](screens/lisbon-390.jpg)
/shared | Snapshot link | shared/page · published token → browse days | 4 4 4 4 | Publish, view, revoke tested | [1440](screens/shared-1440.jpg) · [390](screens/shared-390.jpg)
/join | Invite link | join-trip · token, account → accept role | 3 4 4 4 | Viewer accepted, promoted. TW01 | [1440](screens/join-1440.jpg) · [390](screens/join-390.jpg)
/sign-in | Signed out, nav or return | sign-in/page, PasswordField · credentials and next | 4 4 4 4 | Show/hide and return tested | [1440](screens/login-1440.jpg) · [390](screens/login-390.jpg)
/account | Public, forgot password or email | AccountLinks · request, reset or verify | 3 3 3 – | Resend mode tested. No valid inbox links | [1440](screens/recover-1440.jpg) · [390](screens/recover-390.jpg)
/settings | Guest or member, account icon | TravelSettings · profile, defaults, exports and logout | 3 3 4 4 | Archive download and sign-out tested. TW01 | [1440](screens/settings-1440.jpg) · [390](screens/settings-390.jpg)
/plan | Public, home | PromptPlanner structured · session, city search, dates, preferences | 3 4 4 4 | Flexible and exact journeys. TW14 | [1024](screens/plan-1024.jpg) · [1440](screens/plan-1440.jpg) · [320](screens/plan-320.jpg) · [390](screens/plan-390.jpg) · [768](screens/plan-768.jpg)
/plan/prompt | Public, plan | PromptPlanner · prompt interpretation, brief and confirmation | 4 4 4 4 | Bucharest, ambiguous city and Rome. TW05 | [1440](screens/prompt-1440.jpg) · [390](screens/prompt-390.jpg)
/trips | Session, My trips | TripLibrary · trips, journey drafts and map | 4 4 4 4 | List, grid, retry and archive. TW12 | [1440](screens/library-1440.jpg) · [390](screens/library-390.jpg)
/studio | Public or session, advanced setup | Studio · start/auth queries, sample or last trip | 3 4 4 3 | Creation and return tested. TW14 | [1440](screens/base-1440.jpg) · [390](screens/base-390.jpg)
/trips/[id]/studio | Member, library | Studio, TripAssistant, StudioMap · trip or draft, tools, evidence | 4 4 4 3 | Manual, fake AI and map. TW02–07 | [1024](screens/studio-1024.jpg) · [1440](screens/studio-1440.jpg) · [320](screens/studio-320.jpg) · [390](screens/studio-390.jpg) · [768](screens/studio-768.jpg)
/trips/[id]/today | Member, Trip mode | TripMode · commitments, starts, weather, storage | 4 4 4 2 | Delay, checkoff and offline. TW01/08/20 | [1024](screens/today-1024.jpg) · [1440](screens/today-1440.jpg) · [320](screens/today-320.jpg) · [390](screens/today-390.jpg) · [768](screens/today-768.jpg)
/trips/[id]/print | Member, studio menu | print/page · trip, daylight and browser print | 4 4 4 4 | Print layout checked. Physical printer pending | [1440](screens/print-1440.jpg) · [390](screens/print-390.jpg)
overview | Member, trip card | TripDashboard, JourneyDetails · dates, counts and days | 4 4 4 4 | Navigation and long title. TW13 | [1440](screens/overview-1440.jpg) · [390](screens/overview-390.jpg)
stages | Member, tools | TripStages, JourneyTransfers · assign days and transfers | 3 4 4 4 | Japan split and save. TW09 | [1440](screens/stages-1440.jpg) · [390](screens/stages-390.jpg)
alternatives | Member, tools | StarterWorkspace, saved-day-options · brief and comparison | 4 3 4 4 | Draft preview and apply. TW15 | [1440](screens/alternatives-1440.jpg) · [390](screens/alternatives-390.jpg)
planning | Member, tools | TripPlanning · planner runs, trace and approval | 3 3 4 4 | Run, continue and approve. TW15 | [1440](screens/planning-1440.jpg) · [390](screens/planning-390.jpg)
conflicts | Member, tools | TripPlanning · feasibility, repair and route comparison | 3 4 4 4 | Overlap and repair. TW13 | [1440](screens/conflicts-1440.jpg) · [390](screens/conflicts-390.jpg)
commitments | Member, tools | JourneyDetails · fixed visits and transfers | 3 4 4 4 | Import, approve and travel view. TW13 | [1440](screens/commitments-1440.jpg) · [390](screens/commitments-390.jpg)
sharing | Member, tools | Collaboration, group-planning · access and votes | 3 4 4 4 | Owner links, viewer vote and add by editor | [1440](screens/sharing-1440.jpg) · [390](screens/sharing-390.jpg)
history | Owner/editor, tools | ItineraryVersions · checkpoints and revision log | 3 4 4 4 | Preview and confirmed restore. TW13 | [1440](screens/history-1440.jpg) · [390](screens/history-390.jpg)
budget | Owner/editor, tools | TripBudget · target, currency and expenses | 3 4 4 4 | Saved expense reload. TW13 | [1440](screens/budget-1440.jpg) · [390](screens/budget-390.jpg)

## Dynamic boundaries

- journey-routes.ts and trips/[id]/[view]/page.tsx constrain IDs to 1–80 lower-case letters, digits or hyphens for dashboard views. Overview, stages, alternatives, planning, conflicts, commitments, sharing, history and budget are exhaustive. Today, print and studio have their own pages. No standalone /trips/[id] page. Trip tools, Bookings, Ideas, notes and proposals are internal states.
- Both samples, lisbon and chengdu, rendered. Legacy example and trip links resolve through journey-routes.ts. Studio uses day, stop, place, ai=plan, auth and start (manual, brief, import). Today accepts day. Plan accepts destination presets. Account, join and shared use fragments. Verification and reset screenshots used syntactically shaped dummy fragments only.
- All nine Explore guide slugs passed the Save guide as draft control check on both widths. They are rome, lisbon, paris, london, new-york, tokyo, sydney, cape-town and rio. Bucharest returns the observed 404 by design (journey-guides.ts:63), although available for planning. Only Rome was copied.
- All nine catalog detail headings verified against /sample/places on both widths. IDs are pandas, wenshu, anshun, park, jinli, show, lisbon-tower, lisbon-monastery and lisbon-garden (apps/api/tripweave/catalog.py:21–33). Detail syntax accepts up to 50 lowercase alphanumerics or hyphens, catalog determines content. Gallery represents the shared layout.
- Three non-page handlers /api/destination-photo, /api/v1/[...segments] and /healthz plus manifest.ts and icon files are outside screen counts. not-found.tsx is a fallback state. [API boundaries](FUNCTIONAL_TECHNICAL_AUDIT.md).

## Gallery and state ledger

Atlas captures are an additional populated fixture or stress state. Other captures use local samples or fake providers. Desktop 1440, phone 390, additional checks 1024, 768 and 320. Map tiles can still be loading in a capture. The post-logout offline request was blocked at both widths. Base is bare /studio in a session. List and Map are studio tabs, listview is the trip library. Review and proposed share a desktop workspace. The proposed state also has later frames after the line loads at [1440](screens/settled-1440.jpg) and [390](screens/settled-390.jpg).

State | Parent key | Result | Width in CSS pixels
---|---|---|---
add | studio | F | [1440](screens/add-1440.jpg) · [390](screens/add-390.jpg)
AI | studio | F | [390](screens/AI-390.jpg)
alternatives | alternatives | F | [1440](screens/alternatives-1440.jpg) · [390](screens/alternatives-390.jpg)
atlas-07-studio | studio | F | [1440](screens/atlas-07-studio-1440.jpg) · [390](screens/atlas-07-studio-390.jpg)
atlas-10-planner | planning | F | [1440](screens/atlas-10-planner-1440.jpg) · [390](screens/atlas-10-planner-390.jpg)
atlas-11-alternatives | alternatives | F | [1440](screens/atlas-11-alternatives-1440.jpg) · [390](screens/atlas-11-alternatives-390.jpg)
atlas-12-conflicts | conflicts | F | [1440](screens/atlas-12-conflicts-1440.jpg) · [390](screens/atlas-12-conflicts-390.jpg)
atlas-13-commitments | commitments | F | [1440](screens/atlas-13-commitments-1440.jpg) · [390](screens/atlas-13-commitments-390.jpg)
atlas-15-trip-mode | today | F | [1440](screens/atlas-15-trip-mode-1440.jpg) · [390](screens/atlas-15-trip-mode-390.jpg)
atlas-16-history | history | F | [1440](screens/atlas-16-history-1440.jpg) · [390](screens/atlas-16-history-390.jpg)
atlas-17-budget | budget | F | [1440](screens/atlas-17-budget-1440.jpg) · [390](screens/atlas-17-budget-390.jpg)
atlas-state-empty | library | F | [1440](screens/atlas-state-empty-1440.jpg) · [390](screens/atlas-state-empty-390.jpg)
atlas-state-error | library | F | [1440](screens/atlas-state-error-1440.jpg) · [390](screens/atlas-state-error-390.jpg)
atlas-state-loading | library | F | [1440](screens/atlas-state-loading-1440.jpg) · [390](screens/atlas-state-loading-390.jpg)
atlas-state-long | overview | F | [1440](screens/atlas-state-long-1440.jpg) · [390](screens/atlas-state-long-390.jpg)
base | base | F | [1440](screens/base-1440.jpg) · [390](screens/base-390.jpg)
brief | base | R | [1440](screens/brief-1440.jpg) · [390](screens/brief-390.jpg)
bucharest | prompt | F | [1440](screens/bucharest-1440.jpg) · [390](screens/bucharest-390.jpg)
budget | budget | F | [1440](screens/budget-1440.jpg) · [390](screens/budget-390.jpg)
chengdu | lisbon | F | [1440](screens/chengdu-1440.jpg) · [390](screens/chengdu-390.jpg)
closing | home | R | [1440](screens/closing-1440.jpg) · [390](screens/closing-390.jpg)
commitments | commitments | F | [1440](screens/commitments-1440.jpg) · [390](screens/commitments-390.jpg)
conflicts | conflicts | F | [1440](screens/conflicts-1440.jpg) · [390](screens/conflicts-390.jpg)
credits | credits | R | [1440](screens/credits-1440.jpg) · [390](screens/credits-390.jpg)
denied | studio | F | [1440](screens/denied-1440.jpg) · [390](screens/denied-390.jpg)
draft | studio | F | [1440](screens/draft-1440.jpg) · [390](screens/draft-390.jpg)
duplicate | studio | F | [1440](screens/duplicate-1440.jpg) · [390](screens/duplicate-390.jpg)
edit | studio | F | [1440](screens/edit-1440.jpg) · [390](screens/edit-390.jpg)
expired | studio | F | [1440](screens/expired-1440.jpg) · [390](screens/expired-390.jpg)
explore | explore | F | [1440](screens/explore-1440.jpg) · [390](screens/explore-390.jpg)
guide | guide | F | [1440](screens/guide-1440.jpg) · [390](screens/guide-390.jpg)
history | history | F | [1440](screens/history-1440.jpg) · [390](screens/history-390.jpg)
home | home | F | [1440](screens/home-1440.jpg) · [390](screens/home-390.jpg)
import | base | R | [1440](screens/import-1440.jpg) · [390](screens/import-390.jpg)
interrupted | studio | F | [1440](screens/interrupted-1440.jpg) · [390](screens/interrupted-390.jpg)
japan | stages | F | [1440](screens/japan-1440.jpg) · [390](screens/japan-390.jpg)
join | join | F | [1440](screens/join-1440.jpg) · [390](screens/join-390.jpg)
library | library | F | [1440](screens/library-1440.jpg) · [390](screens/library-390.jpg)
lisbon | lisbon | F | [1440](screens/lisbon-1440.jpg) · [390](screens/lisbon-390.jpg)
List | studio | F | [390](screens/List-390.jpg)
listview | library | F | [1440](screens/listview-1440.jpg) · [390](screens/listview-390.jpg)
login | login | F | [1440](screens/login-1440.jpg) · [390](screens/login-390.jpg)
manual | base | F | [1440](screens/manual-1440.jpg) · [390](screens/manual-390.jpg)
Map | studio | F | [390](screens/Map-390.jpg)
missing | missing | F | [1440](screens/missing-1440.jpg) · [390](screens/missing-390.jpg)
offline | today | F | Both offline navigations blocked after logout. Zero retained trip entries.
online | today | F | [1440](screens/online-1440.jpg) · [390](screens/online-390.jpg)
overview | overview | F | [1440](screens/overview-1440.jpg) · [390](screens/overview-390.jpg)
place | place | F | [1440](screens/place-1440.jpg) · [390](screens/place-390.jpg)
plan | plan | F | [1024](screens/plan-1024.jpg) · [1440](screens/plan-1440.jpg) · [320](screens/plan-320.jpg) · [390](screens/plan-390.jpg) · [768](screens/plan-768.jpg)
planning | planning | F | [1440](screens/planning-1440.jpg) · [390](screens/planning-390.jpg)
print | print | F | [1440](screens/print-1440.jpg) · [390](screens/print-390.jpg)
prompt | prompt | F | [1440](screens/prompt-1440.jpg) · [390](screens/prompt-390.jpg)
proposed | studio | F | [1440](screens/proposed-1440.jpg) · [390](screens/proposed-390.jpg)
recover | recover | F | [1440](screens/recover-1440.jpg) · [390](screens/recover-390.jpg)
reset | recover | R | [1440](screens/reset-1440.jpg) · [390](screens/reset-390.jpg)
review | studio | F | [1440](screens/review-1440.jpg) · [390](screens/review-390.jpg)
settings | settings | F | [1440](screens/settings-1440.jpg) · [390](screens/settings-390.jpg)
shared | shared | F | [1440](screens/shared-1440.jpg) · [390](screens/shared-390.jpg)
sharing | sharing | F | [1440](screens/sharing-1440.jpg) · [390](screens/sharing-390.jpg)
stages | stages | F | [1440](screens/stages-1440.jpg) · [390](screens/stages-390.jpg)
studio | studio | F | [1024](screens/studio-1024.jpg) · [1440](screens/studio-1440.jpg) · [320](screens/studio-320.jpg) · [390](screens/studio-390.jpg) · [768](screens/studio-768.jpg)
today | today | F | [1024](screens/today-1024.jpg) · [1440](screens/today-1440.jpg) · [320](screens/today-320.jpg) · [390](screens/today-390.jpg) · [768](screens/today-768.jpg)
tokyo | home | F | [1440](screens/tokyo-1440.jpg) · [390](screens/tokyo-390.jpg)
verify | recover | R | [1440](screens/verify-1440.jpg) · [390](screens/verify-390.jpg)

Additional states without dedicated frames

State | Result | Evidence or blocker
---|---|---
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
cold install offline | F | First reload without a network failed at both widths
simultaneous editors during batch | N | Backend manual edit tested, no simultaneous interactive sessions
profile-only export | F | JSON parsed on both widths, email, preferences and saved_places keys
production provider failure | N | Only local service and fixture failures allowed

Conditions such as SMTP delivery and untested permutations remain explicit in the [coverage ledger](TEST_COVERAGE_GAPS.md).


## Additional states

State | Result | Evidence
---|---|---
Current versus proposed switch | F | [1440](screens/current-1440.jpg) · [390](screens/current-390.jpg)
Date, party and derived end | F | [1440](screens/dates-1440.jpg) · [390](screens/dates-390.jpg)
Simulated sign-in requirement after guide entry | F | [1440](screens/sign-required-1440.jpg) · [390](screens/sign-required-390.jpg)
Mobile library toggle and accessibility scan | F | [390](screens/expanded-map-390.jpg)
Review jump and marker pressed states | F | [1440](screens/from-review-1440.jpg) · [390](screens/from-review-390.jpg)
Current after jumping to an addition | F | [1440](screens/from-review-current-1440.jpg) · [390](screens/from-review-current-390.jpg)
