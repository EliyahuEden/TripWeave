# Ranked improvement backlog

14 December 2026 · 7883412 · [Evidence](FUNCTIONAL_TECHNICAL_AUDIT.md) · [Gallery](SCREEN_INVENTORY.md)

P0 blocks release for privacy, data loss or core failure. P1 materially compromises trust or important functionality. P2 improves usability, scale or quality. P3 is polish. Order weighs frequency, impact, confidence, effort and dependencies. S means a localized change, M spans components or layers, L needs infrastructure or a phased rollout. Estimates include regression tests.

W/ = apps/web/app/ · A/ = apps/api/tripweave/ · E/ = apps/api/evals/ · S = apps/web/public/trip-mode-sw.js. Screenshot names refer to [screens](screens/). Confidence is high for observed results and direct code paths. Conditional consequences are hypotheses. Provider policy here refers to AGENTS.md, with no legal conclusion.

## TW01 · P0 · Settings sign-out leaves trips readable offline

**Privacy** · /settings → /today · M effort  
**Source** W/settings/travel-settings.tsx:72–78, W/studio.tsx:665–667, W/join/join-trip.tsx:73, S:18–30

**Evidence and actual behavior** Registered disposable owner opened Trip Mode, waited for worker, reloaded, signed out in Settings and disconnected. Five private cache entries remained on both devices. Reopening the URL rendered the name and itinerary (offline).

**Expected** Sign-out ends local private access on this browser. **Impact** A shared device can reveal travel plans.

**Change** Use one session teardown across all exits, invalidate private reads and pending writes before clearing, notify other tabs. Keep public assets.

**Depends on** Worker lifecycle. **Regression risk** High, offline regression.  
**Verify** Warm cache, sign out in each surface, disconnect, revisit and switch accounts. Require zero private content. Keep signed-in offline control green.

## TW02 · P1 · Parallel planning applies a major removal directly

**AI control** · /studio?ai=plan and assistant/plan-days · M effort  
**Source** A/routes/assistant.py:70–90, A/assistant.py:172–174,214–230,288–309, W/trip-assistant.tsx:430–463

**Evidence and actual behavior** Two saved Lisbon visits became zero in both API probes. Same instruction through chat kept two pending review in tests/ai/assistant.spec.ts. Direct batch test, no accidental user trigger observed.

**Expected** A populated plan gets the same protection across entry points. **Impact** An existing day can be cleared without preview. Undo may still recover it.

**Change** First restrict batch writes to initial empty scope with a revision check, including cross-day operations. Route populated work into existing preview flow.

**Depends on** Trip revision and editor rights. **Regression risk** High, partial generation.  
**Verify** Replay the paired fixture and interleave a manual addition. No existing stop changes before consent.

## TW03 · P1 · Review loses duration-only edits and source days

**AI correctness** · Chat review and proposed map · M effort  
**Source** A/change_review.py:16–66, A/itinerary_edits.py:199–209, A/assistant.py:478–500

**Evidence and actual behavior** Retiming accepts minutes and notes. Snapshot omits both, review compares only day and start for existing IDs. A move records only destination. No diff drops the copy. FakeModel returned Retimed Garden after 60 → 95 at 10:00, applied_revision null and GET still 60. Cross-day effect is source-only.

**Expected** Every material edit persists or is explicitly refused and all changed days appear. **Impact** A length change can disappear and moving out of a day can understate scope.

**Change** Compare minutes, notes and meaningful order as well as time. Record both ends, count each move once and derive preview and undo from that diff.

**Depends on** Existing review schema, additive fields. **Regression risk** High, threshold shifts.  
**Verify** Keep start, change 60 to 95, round trip notes, move between planned days, test reorder and no-op.

## TW04 · P1 · A short stream silently consumes the prompt

**Resilience** · Studio chat · M effort  
**Source** W/trip-assistant.tsx:89–102,378–426

**Evidence and actual behavior** HTTP 200 with one complete step line then EOF left a blank input and empty alert on both devices (interrupted). Reader also drops residual bytes.

**Expected** Only a terminal response completes work. **Impact** The traveller cannot tell whether retry will duplicate a save.

**Change** Preserve the request, require message or error for single turns and done for batches. On interruption reconcile history and revision first, then offer retry.

**Depends on** Stable request identity for safe retries. **Regression risk** Medium, duplicate work.  
**Verify** Inject EOF before and after save, split JSON, transport failure and a normal final line. Require one save.

## TW05 · P1 · Day completion never reaches the ready counter

**AI progress** · Multi-day creation · S effort  
**Source** A/assistant.py:229–248, W/trip-assistant.tsx:260,445–461

**Evidence and actual behavior** Probe emitted user, step ×3, itinerary, message, done. Generator consumes day_done. Only that event increments ready and UI ignores ok. Empty-day check counts any activity.

**Expected** Progress distinguishes saved, incomplete and failed days. **Impact** People may restart a running trip or miss a failed day.

**Change** Forward day_done, reconcile done.days, count unique successful days, check partial coverage against intent and retry only missing work.

**Depends on** Keep terminal summary compatible. **Regression risk** Medium, client/server rollout.  
**Verify** Delay day 2, fail day 3, complete day 1. Assert intermediate count, final failure and one retry.

## TW06 · P1 · Guide copy silently chooses dates and party

**Creation** · /explore/trips/[slug] · M effort  
**Source** W/explore/trips/[slug]/copy-guide.tsx:17–70, W/explore/page.tsx:12

**Evidence and actual behavior** Guide CTA copies an undated draft with AI off. With AI on it creates a dated trip at UTC now +30 days for two, then starts planning. Explore promises AI regardless (guide, explore).

**Expected** People choose whether to copy or generate and confirm inputs first. **Impact** Wrong weekdays can change opening checks and consume quota.

**Change** Offer Save guide as draft and Plan my dates. Confirm dates, people and capability before generation. Disable during capability lookup and retain one request key.

**Depends on** Use existing brief and draft APIs. **Regression risk** Medium, conversion.  
**Verify** Cover AI on/off, delayed capability, double click and timezone boundary. One intended trip, no premature batch.

## TW07 · P2 · Proposal map mixes two plans

**Map UX** · Studio Map tab · M effort  
**Source** W/studio-map.tsx:119–163, W/street-map.tsx:126, W/trip-assistant.tsx:214–226

**Evidence and actual behavior** proposed-390 shows two indistinguishable hollow pins, repeated proposal copy and Travel between stops (0 current estimates). Approval is on AI tab. Visible starts with saved stops.

**Expected** Compare named sequences with consistent leg context. **Impact** It is hard to identify what moves or decide while looking at geography.

**Change** Add Current/Proposed switch, numbered outline pins and synced day diff. Hide current leg tray in proposal mode. Provide Return to review with focus restored.

**Depends on** TW03 and stable IDs. **Regression risk** Medium, map alignment.  
**Verify** Test adds, removals, unmapped stops, filters, switch days, then dismiss/apply and compare pins with saved IDs.

## TW08 · P2 · Flexible stops disappear from the day summary

**Travel UX** · /today · S effort  
**Source** W/trip-mode.tsx:124–175

**Evidence and actual behavior** Two untimed Lisbon visits show no upcoming scheduled stops above map. Rows follow below fold (today). Next considers only activity_starts.

**Expected** A flexible day should show a usable first action. **Impact** A traveller may mistake a full day for an empty plan.

**Change** Show count and first unfinished flexible stop with Open location and list jump. Keep leave-by for known times only.

**Depends on** Done state. **Regression risk** Low, wording.  
**Verify** Test mixed, blank, all done, invalid local time and two untimed visits at 320.

## TW09 · P2 · Date split leaves travel unreserved

**Multi-city** · /stages · M effort  
**Source** W/trip-stages.tsx:33–52, W/journey-transfers.tsx, W/intercity-route.tsx

**Evidence and actual behavior** Japan save produced 3/3/4 stay days. Transfers remain a separate operation (japan).

**Expected** Every unreserved city change is obvious before filling days. **Impact** A full sightseeing morning can compete with a train.

**Change** Show two transfer gaps inline and link to existing estimate and commitment review. Keep times unknown until confirmed.

**Depends on** Stage and transfer identity. **Regression risk** Medium, stale dates.  
**Verify** Ten-day fixture, reorder cities, change dates, approve two blocks once and check studio and travel view.

## TW10 · P1 · Google mode controls OSM line styling

**Provider policy** · Studio travel legs · S effort  
**Source** W/studio-map.tsx:125–140, W/street-map.tsx:13,157–168,191–192

**Evidence and actual behavior** Straight segments use routed.mode as line kind. Coordinates come from stops, no Google polyline observed. Repository rule calls for Google route data as text only.

**Expected** Line geometry and styling should be independent of Google route data. **Impact** Provider presentation risk and apparent transit paths.

**Change** Style stop order neutrally, keep independent walking geometry, credited text and directions. Verify terms separately before release.

**Depends on** Source flag. **Regression risk** Low, legend changes.  
**Verify** Vary fake Google mode with identical stops. Assert identical line features, updated text and visible credits.

## TW11 · P2 · Green checks leave travel value unmeasured

**AI evaluation** · Evaluation and CI · M effort  
**Source** E/quality_eval.py:27–60,72–113,188–210, E/run_eval.py, docs/evaluation.md

**Evidence and actual behavior** 18 synthetic clean cases and 97 mutations passed. Rules shape synthetic plans. Prompt set 2 now 12/15. Paid report says preview unexercised.

**Expected** Measure actual saved multi-day plans and usefulness independently. **Impact** A grounding pass can hide missing meals, wrong duration or a repetitive day.

**Change** Freeze unseen paraphrases and use independent expected outcomes plus blinded comparisons and budget per accepted day.

**Depends on** Reviewed fixture corpus. **Regression risk** Low, scorer drift.  
**Verify** Catch TW02–05 and show uncertainty by city and intent alongside pass counts.

## TW12 · P2 · World map precedes the library even on error

**Mobile UX** · /trips · S effort  
**Source** W/planner-shell.tsx:15–28, W/trips/trip-library.tsx:145–174, W/planner.css

**Evidence and actual behavior** listview-390 spends roughly 320 px above navigation on a single pin. Empty, loading and failed screens retain map.

**Expected** Return to a trip or retry immediately. **Impact** First trip nearly falls below fold.

**Change** Put recent trip and status first on phones, offer Map toggle when points exist and fit destinations on open.

**Depends on** Preserve credits. **Regression risk** Low, layout.  
**Verify** 390×844 and 320×710 show first actionable row without scroll. Restore focus after toggle.

## TW13 · P2 · Tool headers push work down

**Responsive design** · /trips/[id]/conflicts, commitments, budget, history, overview · S effort  
**Source** W/trips/[id]/[view]/trip-dashboard.tsx:72–87, W/atlas-shell.tsx

**Evidence and actual behavior** atlas-12-conflicts-390 stacks nav, tools, breadcrumbs, heading, trip name and Open studio above day controls. atlas-state-long repeats 100 characters.

**Expected** Current day and task lead the page. **Impact** Conflicts and decisions take extra scrolling.

**Change** Compact mobile header with trip switch, section title and back link. Collapse long titles with accessible expansion.

**Depends on** Shared shell. **Regression risk** Medium, focus order.  
**Verify** Check first conflict, form label and expansion at 320, 390 and 200% zoom.

## TW14 · P2 · Three creation links appear identical

**Clarity** · /studio?start=manual, brief, import · S effort  
**Source** W/studio.tsx:234–238,376–379,633, W/forms.tsx

**Evidence and actual behavior** manual, brief and import open Create a trip over Chengdu. Import occurs only after creation.

**Expected** The chosen task and next step remain visible. **Impact** Import can look like a wrong turn.

**Change** Use task-specific headings and Continue to import, preserve setup on back and label the sample background.

**Depends on** Creation modal. **Regression risk** Low, text and locators.  
**Verify** Exercise all three deep links, cancel, then complete CSV preview.

## TW15 · P2 · Two assistant surfaces imply the same authority

**Planning UX** · Studio and /planning · M effort  
**Source** W/trip-assistant.tsx, W/trip-planning.tsx, W/planning-workspace.tsx

**Evidence and actual behavior** AI chat can save small edits immediately. atlas-10-planner has Run planner, trace and Approve and apply for a separate run.

**Expected** Users can anticipate when changes persist. **Impact** Switching surfaces breaks proposal context.

**Change** Label the second flow Schedule review, show saved vs pending and deep link its run and day from chat tools.

**Depends on** Distinct run and message IDs. **Regression risk** Medium, old links.  
**Verify** Resume a saved run after chat, verify separate approval and selected day.

## TW16 · P2 · Draft heading repeats every visit

**Clarity** · Undated studio · S effort  
**Source** W/draft-planner.tsx:413–414

**Evidence and actual behavior** draft-390 repeats four names above the same cards.

**Expected** Keep day and city scannable. **Impact** Long food descriptions crowd out stops.

**Change** Show day, city and count with optional summary. Keep full names on cards.

**Depends on** None. **Regression risk** Low.  
**Verify** Eight long names, 320 px, verify heading and first card.

## TW17 · P2 · Public screens request private data

**Performance** · /samples/[city], /explore/[place] · S effort  
**Source** W/studio-boot.ts:8–19, W/explore/discovery.tsx:44–55, W/plan/page.tsx

**Evidence and actual behavior** Anonymous samples received 401 on me, trips and settings. Place detail received 401 on catalog/saved. Public content still renders.

**Expected** Private requests run only for a possible session. **Impact** Avoidable requests and misleading error signals.

**Change** Reuse existing session hint, keep public data parallel and revalidate on login.

**Depends on** Preserve static sample caching. **Regression risk** Low.  
**Verify** Record zero private 401s anonymously, verify member saved places and copy.

## TW18 · P2 · Refreshes can arrive out of order

**Reliability** · Concurrent streaming saves · M effort  
**Source** W/trip-assistant.tsx:368–423, W/studio.tsx:290–300,831

**Evidence and actual behavior** Each itinerary event and completion can trigger independent GETs. sync sets the supplied trip. Hypothesis, stale render not reproduced.

**Expected** Rendered revisions advance monotonically within a trip. **Impact** Older cards could temporarily replace newer ones.

**Change** Coalesce refreshes and reject older revisions per active ID. Keep a final reconciliation.

**Depends on** Revision semantics. **Regression risk** Medium, undo.  
**Verify** Resolve GET N after N+1 and after navigation. Check cards and pins remain current.

## TW19 · P2 · Concurrency guard is process-local

**Operations** · Assistant under scale · L effort  
**Source** A/assistant.py:148–190, A/trips.py bump, A/operations.py:20–53

**Evidence and actual behavior** In-memory active set and per-trip locks cannot coordinate separate processes. Revision checks exist. No multi-worker incident observed.

**Expected** Concurrent sessions spend once per intended job. **Impact** Duplicate work or conflicts during scaling.

**Change** Before adding replicas use expiring job ownership with idempotent retry and revision guards, measure duplicate attempts first.

**Depends on** Redis or database lease, telemetry. **Regression risk** High, abandoned jobs.  
**Verify** Two API processes, same trip and request, interrupt one and verify bounded takeover.

## TW20 · P2 · Cache writes can mask good network responses

**Resilience** · Trip Mode offline · M effort  
**Source** S:12–60

**Evidence and actual behavior** Fetch and cache.put share a try. A rejected write enters stale fallback even after a successful network read. Activation removes unrelated cache names. Source finding.

**Expected** Good data should survive storage pressure. **Impact** Stale or missing itinerary under quota pressure.

**Change** Isolate storage failures, return fresh network response, limit cleanup to owned keys and surface offline readiness.

**Depends on** TW01. **Regression risk** Medium, offline lifecycle.  
**Verify** Force quota errors, keep unrelated cache and return new revision.

## TW21 · P2 · Preview pins lack ordinal context

**Accessibility** · Studio proposal · M effort  
**Source** W/studio-map.tsx:151–160, W/street-map.tsx:126

**Evidence and actual behavior** Preview IDs derive from names, equal saved names suppress additions, aria label says suggestion. proposed-390 shows hollow dots.

**Expected** Each change maps to a unique labelled stop. **Impact** Same-name branches can be conflated, and proposed order is hard to hear.

**Change** Pass stable IDs and ordinal through review. Label proposed day, index and name with a list alternative.

**Depends on** TW03, TW07. **Regression risk** Medium, preview compatibility.  
**Verify** Two same-name places with different coordinates, keyboard selection and spoken order.

## TW22 · P3 · Release evidence mixes snapshots

**Documentation** · Project onboarding · S effort  
**Source** PRODUCT.md:31–40, README.md:4–6, docs/evaluation.md, .github/workflows/tests.yml

**Evidence and actual behavior** Product says sample only and approval for all. Browser badge says 208. This run passed 218 including AI. Four mobile skips are not Lisbon clock skips.

**Expected** Describe current guarantees accurately. **Impact** Misleading launch expectations.

**Change** Date metrics by SHA and split documented behavior by flow. List actual skips.

**Depends on** CI output. **Regression risk** Low.  
**Verify** Compare published counts to fresh reports.

## TW23 · P1 · A clarification retires a waiting proposal

**AI control** · Chat with a held change · M effort  
**Source** A/assistant.py:438–476,478–500 and W/trip-assistant.tsx:548–555

**Evidence and actual behavior** Additional TestClient probe using tests/test_assistant.py FakeModel. Two visits, clear_day and reply created waiting at revision 3. Asking “Why did you choose that?” with reply only changed that status to refined. No successor waited. Both original stops remained.

**Expected** Questions leave the review actionable. **Impact** A traveller loses a proposed alternative by asking for context.

**Change** Preserve the old copy until an explicit refinement produces a replacement. Let questions reference the existing diff without changing its state. Give the UI a stable pending proposal ID independent of the most recent answer.

**Depends on** TW03 and existing revision checks. **Regression risk** Medium, orphan copies and stale approval.  
**Verify** Ask why, get no tools, reload, then accept or reject the same proposal. Repeat with failed provider and a genuine refinement. Rank immediately after TW04 for the chat team.
