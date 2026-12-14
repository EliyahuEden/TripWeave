# Screen-by-screen design review

The strongest visual handoff is globe → chosen destination → planning form. The weakest is proposed change → map → approval on a phone. A traveller must remember the proposal while interpreting an unnumbered alternative route. Prioritize that decision over another landing redesign.

## Evidence and scoring

[Route scores, frames and access](SCREEN_INVENTORY.md) · [Effort and acceptance checks by issue](IMPROVEMENT_BACKLOG.md). Observations from current Chrome captures at 1440×900 and 390×844 plus targeted 1024, 768 and 320 widths. Initial and settled captures distinguish loading from missing functionality. Historical 07-signature-1440 and v3-bucharest-1440 in docs/design-review show older rail-based layouts. Current frames supersede them. Trip.Planner is used as the requested standard for direct manipulation, imagery and clarity. No comparative competitor testing or asset copying.

1 = unsafe or fails the tested purpose, 2 = major obstacles, 3 = usable with consequential friction, 4 = effective on tested paths with limited gaps, 5 = exceptional execution in observed scope. Scores are review judgements, never user satisfaction metrics. Dash = **Not Verified**. Route scores apply to baseline layout and tested behavior. AI, performance, accessibility and maintainability are assessed at system level where evidence exists. No arithmetic average can offset a privacy failure.

System | Visual | Usability | Function | AI | Reliability | Accessibility | Performance | Maintainability
---|---|---|---|---|---|---|---|---
Globe and landing |5|4|4|–|4|4|–|4
Discovery and guide copy |4|3|3|–|3|3|–|3
Intake and preferences |4|4|4|4|4|4|–|3
Library |3|3|3|–|4|4|–|4
Manual studio |4|4|4|–|4|4|–|3
Map and routing |4|3|4|–|3|3|–|3
AI chat and preview |4|3|2|2|2|3|–|3
Parallel planning |–|2|2|2|2|–|–|2
Schedule review worker |3|3|4|–|4|3|–|3
Evaluation |–|–|3|3|4|–|–|3
Account and permissions |3|3|4|–|3|3|–|3
Sharing and collaboration |3|3|4|–|4|3|–|3
Travel and offline |3|3|3|–|1|3|–|2
Budget, history and export |3|3|4|–|4|3|–|3
API and database |–|–|4|–|4|–|–|4
Operations and CI |–|–|3|–|–|–|–|3

The AI scores concern deterministic interpretation and edit fidelity only. Live recommendation quality and production performance are Not Verified throughout. Performance evidence is limited to request traces, payload sampling and source. Accessibility scores reflect sampled automation, semantics and keyboard paths only.

## Discovery, access and planning

Screen | Observed hierarchy and interaction | Decision
---|---|---
[Home](screens/home-1440.jpg) · [phone](screens/home-390.jpg) | Globe and two-scale headline dominate. Primary aqua action survives the narrow layout. The city strip gives a non-drag route. [Tokyo](screens/tokyo-390.jpg) adds image, itinerary and CTA below globe. [Closing](screens/closing-1440.jpg) returns to the same intent. | Keep motion skip, static alternative and country/photo credits. No evidence that more animation would improve completion.
[Explore](screens/explore-1440.jpg) | Legible three-column destination cards, consistent imagery and credits. Banner promises AI even in provider-off session. | TW06. Match headline to available workflow.
[Guide](screens/guide-390.jpg) | Strong cover, day groups and meal cues. One button hides a material choice of dates and generation. | TW06. Show the conditions before saving.
[Place](screens/place-1440.jpg) | Photograph and location map are adjacent. Unknown opening hours are visible. [Phone](screens/place-390.jpg) facts lead the map. | Preserve provenance. TW17 removes background authentication noise.
[Photography](screens/credits-390.jpg) | Compact, link-heavy reference, text wraps without clipping. | Keep credit access and ordinary text flow.
[Samples](screens/chengdu-1440.jpg) · [Lisbon](screens/lisbon-390.jpg) | Read-only header and copy action explain ownership. Numbered stops match pins. Missing street routing has a visible fallback. | TW17. Keep explicit sample and estimate labels.
[Shared](screens/shared-390.jpg) · [Join](screens/join-390.jpg) | Green snapshot and day tabs distinguish reading from accepting access. Join names trip and role with account choices. | Preserve separation of link types. Apply TW01 on identity changes.
[Sign-in](screens/login-1440.jpg) · [recovery](screens/recover-390.jpg) | Lisbon crop and compact form on sign-in. Recovery, [reset](screens/reset-390.jpg) and [verification](screens/verify-390.jpg) use a quieter link shell. Visibility toggle works. | Real delivery untested. Keep role and destination context on return.
[Settings](screens/settings-1440.jpg) | Profile and travel defaults share the first row, privacy below. Guest sees account upgrade. | TW01 takes precedence over cosmetic alignment.
[Denied](screens/denied-390.jpg) · [404](screens/missing-390.jpg) | Different titles and escape links correctly separate access and wrong URL. | Keep gate free of private trip detail.
[Plan](screens/plan-1440.jpg) · [320](screens/plan-320.jpg) | Structured card gives destination priority and explains disabled actions. Desktop reserves substantial space for the world map. At 320 the actions stack and the form remains in view. | Retain hierarchy. TW14 clarifies alternate starts.
[Prompt](screens/prompt-390.jpg) · [confirmation](screens/bucharest-390.jpg) | Examples help express intent. City image follows the request on desktop. Confirmation shows an exact-date question alongside Decide exact dates later. | Keep the editable interpretation. TW06 should reuse the same confirmation instead of inventing another form.
[Advanced](screens/manual-390.jpg) · [brief](screens/brief-390.jpg) · [import](screens/import-390.jpg) | Three apparently identical dialogs over a different city's sample. | TW14. Label purpose and what happens after creation.
[My trips](screens/library-1440.jpg) · [list](screens/listview-390.jpg) | Grid and list exist, with status filters and sort. No trip-name search input in TripLibrary. A world map precedes the phone header even for [retry](screens/atlas-state-error-390.jpg). | TW12. Put the next useful action above the map. Search demand is unmeasured.

## Working on a trip

Screen | Observed hierarchy and interaction | Decision
---|---|---
[Studio](screens/studio-1440.jpg) | Simultaneous assistant, itinerary and credited map. Compact dated cards, visible durations and connectors. Resizable separators, focus modes and full map preserve control. | Keep the three coordinated views. TW04/05 ensure that the visible state reflects saves.
[Tablet](screens/studio-768.jpg) · [1024](screens/studio-1024.jpg) | List and map coexist, assistant lower down, switch still visible. At [320](screens/studio-320.jpg) cards narrow and action names wrap. | Preserve selected day and focus through mode changes. Validate with touch and zoom before altering breakpoints.
[Phone list](screens/List-390.jpg) · [AI](screens/AI-390.jpg) · [Map](screens/Map-390.jpg) | View switch is clear. Header icons and an additional Ideas/Bookings row consume space. Walking failure, credit and retry are distinct. | TW07/21 make cross-tab decisions possible without memorizing stops.
[Add](screens/add-390.jpg) · [Edit](screens/edit-390.jpg) · [Duplicate](screens/duplicate-390.jpg) | Modal makes optional coordinates explicit. The shorter edit form pairs time and length. Duplicate appears untimed and selected, with move controls. | Keep non-drag actions. Test real keyboard occlusion before changing form layout.
[Undated](screens/draft-390.jpg) | Four names repeat in a multi-line title above the actual cards. | TW16. Shorten only the heading.
[AI review](screens/review-390.jpg) · [settled map](screens/settled-390.jpg) | Review distinguishes pending work, but the assistant prose in this fixture says the day has changed already. Map has two hollow markers and two pending notices. The dashed aqua connector is visible after load. | TW03/07/21. Derive status from the saved result and review in place.
[Overview](screens/overview-1440.jpg) | Scenic header and day summary work at normal lengths. [Stress case](screens/atlas-state-long-390.jpg) pushes useful content below fold. | TW13. Preserve full accessible title.
[Stages](screens/stages-390.jpg) | Manual split and fixed transfers exist separately. Saved stay fields occupy multiple screens on a longer trip. | TW09. Show the two unreserved boundaries in a compact summary.
[Alternatives](screens/atlas-11-alternatives-390.jpg) | Three photographic pace cards and day preview make comparison tangible. Narrow cards wrap to a second row. | TW15. Retain choice and distinguish draft comparison from a schedule repair.
[Planner](screens/atlas-10-planner-1440.jpg) | Trace and approval are valuable. Large prompt and assistant label resemble chat despite different persistence. | TW15. Name the outcome, preserve the run and day.
[Conflicts](screens/atlas-12-conflicts-390.jpg) | Desktop aligns day, evidence and map. Phone reaches first conflict after repeated navigation. | TW13. Lead with the selected day and conflict count.
[Commitments](screens/atlas-13-commitments-390.jpg) | Reservation, local times and removal are clear once reached. | TW13. Surface fixed status while reducing surrounding header space.
[Sharing](screens/sharing-1440.jpg) | Invite and snapshot are adjacent with different explanatory text. Shortlist sits below. | Retain the role explanation and revocation path.
[History](screens/atlas-16-history-390.jpg) | Revision list and separate detail support confirmation. Detail follows selection on phone. | TW13. Keep the selected revision visible.
[Budget](screens/atlas-17-budget-390.jpg) | Summary, category bars and expense rows correspond to a real saved expense. Currency restriction explained. | TW13. Preserve amounts as text.
[Trip Mode](screens/atlas-15-trip-mode-390.jpg) · [untimed](screens/today-390.jpg) | Timed stop gets a clear clock and location link. Untimed day has an empty-sounding message, then map and fixed dock. | TW08. Start with the next useful action. TW01 protects offline content.
[Print](screens/print-1440.jpg) | Plain day hierarchy and minimal ink, with daylight and notes. | Keep separate from interactive chrome. Long multipage output remains unverified.

## Accessibility and visual consistency

Atlas uses axe WCAG 2.0/2.1 A and AA tags and overflow assertions at capture points. Both projects passed. Studio keyboard suite checks arrow navigation and Alt reorder on desktop. Modal Escape and focus return, separator arrow keys, reduced motion and globe fallback were exercised. A settled proposal DOM sample found no visible buttons with offset width or height under 24 CSS pixels at 390 and 1440. That check excludes links, spacing, overlap and physical touch accuracy. Automated contrast checks do not establish readability over every photograph or basemap. Screen reader output, 200% zoom, forced colors, external keyboard on mobile and native soft keyboard are Not Verified.

Use the existing DM Sans, blue, white and aqua tokens. Keep photography concentrated at discovery and trip identity, use short status text plus icon or shape for uncertain data, and preserve credits at every breakpoint. No new design system is warranted.
