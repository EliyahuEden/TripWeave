# TripWeave product evolution

**Status** Proposed for approval. The baseline is [audited separately](product-audit.md). Visual and interaction decisions are in the [Modern Travel Atlas specification](product-design.md). All phases below are proposed.

## Product requirements

TripWeave helps independent travelers, couples and friend groups turn a travel idea into a plan they can use together and take with them. The first core audience plans a multi-day city trip with fixed commitments and limited time. A complex international trip with transfers is a later scope with different constraints.

**Primary value** Plan days around real geography, timing, preferences, and commitments. Explain when a plan is provisional, then let travelers inspect and change it. The first useful outcome is a saved journey with a coherent day, an explicit evidence summary, and a clear next action.

| Priority | Capability | User value |
|---|---|---|
| Must-have | Public entry, sample preview, account recovery, My Trips and safe deep links | Visitors understand the workflow and returning users resume it reliably. |
| Must-have | Structured travel brief, short clarification, manual and sample starts | Travelers start planning without a compulsory questionnaire or provider account. |
| Must-have | Starter generation and schedule review | Travelers get a coherent draft from supported place facts and priorities, can see uncertainty, and approve exact changes. |
| Must-have | Map/list studio, editable timeline, locks and conflict inspector | Travelers can see where a day goes, judge whether it fits and fix problems directly. |
| Must-have | Private invitations, roles, public snapshot controls and useful offline itinerary | Groups coordinate safely and retain essential trip information on the road. |
| Must-have before live pilot | Provider terms and evidence checks, global budgets and retention controls | The product can show trustworthy facts and operate within costs and privacy commitments. |
| High-value | Discovery, saved places, real routes, comparative plans and scoped replanning | Travelers replace the repetitive work of searching, comparing and rescheduling. |
| High-value | Reservations, multi-city segments, import review, readable history and improved trip mode | Longer trips can account for real commitments and recover changes before departure. |
| High-value after core travel evidence | Weather-aware alternatives, budget and cost insights, versioned offline packs | Travelers see practical choices when plans change and track costs they entered. |
| Future | Presence, comments/votes, full-network transit, route globe and additional providers | Add when the pilot shows sufficient value and the data, touch performance and collaboration model support them. |

The first release continues to support manual planning when model or data integrations are absent. Booking, purchases and automatic changes to reservations are outside this roadmap. Budget values are user limits or entered costs until a licensed source supplies reliable pricing. Weather, admission and availability are separate evidence types.

## User journeys

1. **First visit.** Open the landing page, see a real sample-day preview, and choose **Plan your journey** or **Explore a sample**. The sample opens in the current studio as read-only. Copying requires the existing account behavior for that environment. Return to the intended trip or start flow after sign-in. An unavailable link shows a reason and recovery actions within privacy boundaries.
2. **Start a new trip.** Choose a brief, destinations, import or sample. Destinations and dates link directly to manual creation. A brief can start with text, then show editable structured values. Initial import scope is paste-only, with every extracted detail reviewed before it becomes a constraint. Upload and document extraction are a separate release.
3. **AI-assisted planning.** Confirm dates, timezone, destinations, priorities and fixed commitments. The system asks only questions that affect feasibility. It runs real, named stages that can be resumed or canceled. Open the proposal, review the suggested stops and sources, then explicitly apply the selected draft or leave the itinerary as it is.
4. **Manual studio editing.** Select a trip/day, add a saved or manual place, adjust time or move it with drag or row controls. Map and timeline share the same selection. Show relevant uncertainty or hard conflicts in context. On a conflicting concurrent revision, preserve unsaved input for review against the latest state and prevent silent overwrite.
5. **Compare and refine.** Select a balanced, relaxed or active objective. Compare differing stops, daily load, supported travel and open issues. Preview a variant on the same map and days. Combining parts or using a follow-up creates a fresh validated proposal. Applying an old variant requires a new preview after any conflicting revision.
6. **Collaborate.** Send a private viewer/editor link. The recipient signs in and returns to the intended invite. Editors see refreshed itinerary changes and attributed history in later milestones. A public read-only snapshot shows a preview of exactly what will be public. Rotate or revoke the link from the trip.
7. **Travel day.** Open the trip’s mobile Today view. See local date, next stop, directions handoff, time and reservations. Switch days even during the trip. An explicitly saved offline copy includes its revision and saved time. An offline itinerary remains readable while route and weather updates show unavailable.

## Architecture

Retain Next.js App Router, TypeScript, FastAPI and SQLAlchemy. Next continues to proxy calls privately with cookies and same-origin controls. PostgreSQL owns trip revisions, authorization-backed writes and job claims. Redis keeps its wake/abuse-control role. Add PostGIS only where spatial search or proximity filtering has a measured need, with a real migration and a portable fixture path for SQLite tests. Keep provider keys in server-side processes and structure new FastAPI routes by domain. Avoid a cross-repo frontend state rewrite, CRDTs and extra queues until the existing revision model or measured throughput warrants them.

Keep existing IDs and API behavior while creating module boundaries for trip discovery and drafts. Add a versioned planning brief scoped to account, trip and revision, a typed progress event stream in the job store, reusable evidence references with retention metadata, and versioned proposal variants. Add destination date ranges, reservations and transfer segments in later additive migrations. Existing trip date and timezone remain the fallback for legacy records. A multi-zone transfer stores endpoint wall time, IANA timezone and resolved instant, with confirmation for ambiguous times. Reservation details are private and copied to offline packs only with explicit user action.

### AI and optimization

| Stage | Responsibilities and constraints |
|---|---|
| Clarify and scope | One coordinator interprets typed intent, resolves only IDs visible to the actor, identifies missing essentials, and binds work to the current trip/brief revision. Treat prompt, imported text and retrieved text as untrusted input. |
| Find candidates | Query allowlisted place/search adapters, normalize names and geographic bounds, match only sufficiently unambiguous candidates, and return evidence references with coverage. Use the chosen provider’s rules for display and retention. Keep raw credentials, private notes, booking identifiers and raw vendor responses out of model context and logs. |
| Assemble directional facts | Fetch dated hours when available and route costs by mode only for narrowed candidates. Use geographic distance to prune candidate pairs, never as a displayed travel duration. A failed or expired fact yields a typed unknown/stale result. |
| Build and rank | Keep the existing same-day insertion and route solver as baselines. Partition by day, city, immutable reservations and transfer windows. Use bounded candidate reduction, feasible insertion and short local improvement passes. Rank on hard feasibility first, then priority coverage, schedule slack/pacing and comparable routing cost. Treat missing route times as uncertainty, never zero. Compare an exact or CP-SAT time-window solver on small reference cases before adding it. |
| Produce alternatives and explanations | Vary objective weights, protected free time and eligible stops. Measure meaningful differences using stop-set overlap, per-day load and comparable legs. Return one defensible candidate when facts support only one. Generate explanations from typed changes, constraint reasons and evidence IDs. Optional model wording must preserve those facts. |
| Validate and stage | A separate pure engine verifies locks, overlapping stops, travel gaps, opening windows, budgets only where costs exist, revision and data freshness. Return diagnostics and proposed differences. Missing evidence yields provisional results. Confirmed hard violations block approval. |
| Approve and apply | Explicit user action runs fresh auth, lock checks and deterministic validation against the current revision. Commit atomically and write the actor/revision audit event. Revalidate combinations and follow-ups. Model tools have no itinerary-write or booking permission. |

The first draft can run entirely with curated samples and manual place data. In production, reserve provider spend atomically before dispatch, record reconciliation independently from proposal completion, and enforce account and global quotas, daily reset rules, vendor spending caps and a kill switch. Use only approved pricing configuration. Audit redaction and failure recovery independently of provider success. Keep cooperative cancellation, short call deadlines and fenced writes, and expose actual checkpoint progress rather than simulated reasoning.

### Data and provider strategy

| Area | Local capability and candidates | Evaluation and activation gate |
|---|---|---|
| Basemap and globe | Coordinate view offline. MapLibre is the candidate renderer for a tile-backed map and optional lazy globe. Renderer, tile source and routing source are separate choices. | Select a licensed tile source and style, verify mobile GPU/memory, attribution, allowed caching and usage caps. OSMF public raster service is best-effort with a separate usage policy and excludes offline/implicit prefetch. [MapLibre globe](https://maplibre.org/roadmap/maplibre-gl-js/globe-view/) · [OSMF policy](https://operations.osmfoundation.org/policies/tiles/) |
| Places and dated hours | Starter catalog and manual estimates work locally. Google Places adapter is fixture-tested and disabled. Direct venue sources or a curated licensed dataset are alternatives for the Lisbon pack. | Compare pilot coverage, match precision, dated exceptions, operator limits and actual field costs. Review billing-region display and retention rules before using vendor content with any map. Never infer ticket availability from hours. [Places reference](https://developers.google.com/maps/documentation/places/web-service/reference/rest/v1/places) · [Places policies](https://developers.google.com/maps/documentation/places/web-service/policies) · [EEA product rules](https://developers.google.com/maps/comms/eea/places) |
| Walking and driving | Saved directional estimates work now. Existing Google matrix adapter covers walking in the fixture flow. Compare an approved OSM-based routing service with Google for production. | Test representative and ambiguous place pairs, direction, mode, disconnected routes and cost per matrix element. Validate terms for storage and geometry display with the chosen tile source. [Routes modes](https://developers.google.com/maps/documentation/routes/quick-reference) · [Routes policies](https://developers.google.com/maps/documentation/routes/policies) |
| Transit | Manual transfer segments first. Lisbon Metro and Carris Metropolitana publish GTFS feeds. | GTFS is an input to a transit router. Verify operator scope, update frequency, accessibility fields and supported real-time feeds before offering departures as suggestions. [Metro Lisboa](https://www.metrolisboa.pt/dados-abertos/) · [Carris Metropolitana](https://backoffice.carrismetropolitana.pt/opendata/) |
| Weather | No active weather integration. IPMA is a Portugal pilot candidate. | Scope forecast date, location, freshness and data rights. Show forecasts only within the provider’s horizon. Apply indoor alternatives only after validation and user approval. [IPMA open API](https://api.ipma.pt/) |
| Language model | Local rules and mocked strict OpenAI tool calling are verified. | A live model requires separate approval, controlled scope, a cap and a held-out evaluation. Compare quality and cost to the rules baseline. Keep external assistance optional. [OpenAI function calling](https://developers.openai.com/api/docs/guides/function-calling) |

**Pilot scope** Continue with Lisbon, with Chengdu kept as a regression and familiar demonstration. Render Frankfurt remains the managed-host recommendation from the previous release plan, subject to provisioning approval and current terms. The sample-first path can ship locally before any provider choice. [Managed release plan](release.md)

## Implementation roadmap

| Phase | Scope and user value | Difficulty, dependency and risk | Definition of done |
|---|---|---|---|
| 0. Baseline and product decisions | Audit actual behavior, establish user journeys, design spec, data boundaries and acceptance tests. | Low. Distinguish shipped and proposed work. | Baseline tests run, eighteen screen specifications mapped, decisions documented. |
| 1. Entry to working studio | Public Modern Travel Atlas homepage, real sample previews, **Plan your journey**, a private My Trips entry, studio deep links, smooth mobile list/map switch and dialog focus. | Medium. No schema migration. Route split can break old links or sign-in continuation. Preserve existing editor and flows. | Test old entry URLs, public sample, sign-in/recovery continuation, inaccessible trip state, manual create/reload, day and stop persistence, keyboard focus and mobile layout. |
| 2. First useful plan | Saved Lisbon brief, targeted clarification, truthful job stages, deterministic sample/manual draft, arrival-time and must-visit constraints where supported. Add proposal explanation and retry/approval controls. | High. Brief and progress migrations, stage-aware recovery, expanded job contracts. Keep fixture limits clear. | From a blank brief, generate a valid editable draft, leave uncertain facts labeled and prove via tests that locks/access/revision remain protected. |
| 3. Travel evidence and alternatives | Search and saved places, map adapter, choose among distinct pace options, evidence-aware local edits, benchmark providers and add global spend controls. | High. Licensed data and approvals, route/places compatibility, goal diversity and cost. Feature flag paid paths. | Run offline and mocked integration gates. If approved, publish a separate held-out live evaluation and rollback thresholds. Verify merge/refine revalidates. |
| 4. Multi-city and travel management | Dated destinations, reservations, transfers, import review, history and practical offline trip mode with notes and directions. | High. Timezone transitions, safe imports, private reservation data and old-trip migrations. | A cross-zone itinerary preserves endpoints, locks and old data. Confirm imports before application, exercise stale offline state and privacy redaction. |
| 5. Public beta readiness | Usability pilot, accessibility and device checks, monitored staging, verified mail, alerting, retention, backups, rehearsed rollback and spend response. | High. Release authorization and operational owners required. | Staging smoke, restore and rollback rehearsals, provider budget reconciliation and formal approval before public rollout. |

### First implementation proposal

**Build the journey from the public homepage to a usable private or sample itinerary.** Ship it in three reviewable increments.

1. Move the existing studio behind a stable route and add explicit route states. Keep legacy `/?trip=…` and Lisbon sample links working, enforce server access, and preserve safe return targets. Use existing APIs unchanged.
2. Add the photographic landing, sample preview, start choices for manual and sample, and a My Trips view. Represent provisional or unavailable entry methods honestly until phase 2/4 implements them.
3. Introduce shared tokens, mobile List/Map control, retained selection, accessible dialog focus and compact trip context. Keep fixture labels and the coordinate map. Run the existing flow suite and add regressions for the new surfaces.

The first milestone leaves the core solver and proposal schema alone. It exercises an end-to-end workflow, puts the design in front of users, and provides a stable destination for the first AI-generated itinerary. The trade-off is that model and map realism arrive later, with clear verification gates. An optional globe can be reconsidered after the first-load and low-power device budgets are measured.

## Verification and release

**Baseline rerun** At local and remote default-branch commit `ed653eb`, 141 API tests passed on SQLite and 141 on PostgreSQL, including 41 golden cases within each run. TypeScript checks and the production build passed. Sixteen Playwright tests passed across desktop and mobile Edge profiles. No live provider or production rollout was tested. [Existing baseline criteria](evaluation.md)

**Per milestone** Use fixture goldens, API contract and access tests, disposable database migration and rollback tests, production build, desktop/mobile browser flows and keyboard checks. Measure long-trip data volume, route CPU/time, render cost and page transfer on 1, 14 and 60-day contexts. Test reduced motion, zoom, RTL readiness, keyboard reordering and offline behavior where relevant. Run a mobile device staging check for GPU, scroll behavior and network recovery before activating richer maps.

| Evaluation layer | Measures and candidate thresholds |
|---|---|
| Deterministic | Zero known hard violations labeled feasible, no lock mutations, exact stale/unknown diagnostics, high-quality fixture candidates, deterministic ordering and agreement with exact small cases. Include multi-city and DST fixtures, transfer boundaries, budget gaps, old revisions, collaborator edits and conflicting reservations. |
| Mocked provider | Tool schema/authorization correctness, ambiguous place selection, invalid matrices, unavailable weather, withheld facts, unsupported booking requests, output poisoning, cancellation, retries, quotas and no secret/usage loss. |
| Live model after approval | Held-out goal and clarification correctness, supported task completion, valid proposal rate, outcome by request class, model/tool latency and token/cost reports. Compare to local rules. Review failures manually and record model/prompt/solver versions. |
| Live travel data after approval | Place match precision (correct matches / accepted matches), evidence coverage (fresh relevant facts / requested facts), city/mode/time-window route checks, latency, failures and audited vendor invoices. Report sample size and uncertainty. |
| Pilot user experience | Time to first saved usable day, proposal acceptance (accepted / reviewed options, with scope), undo/stale rejection counts, offline open success and qualitative usability. Set public launch thresholds after a small observed pilot. |

## Decisions for approval

- **Now.** Approve phase 1 as the first implementation. It adopts the Modern Travel Atlas direction, keeps Lisbon as the pilot, gives the studio stable deep links and makes the sample path prominent.
- **Before enabling providers.** Approve provider/licensing terms, data retention, scope of transmitted information, budget and operational owner. Decide whether to offer provider-backed photos and content alongside the chosen map.
- **Before adding sensitive imports or hosted users.** Approve reservation retention and deletion policy, whether offline private details should be included, managed resources/domain and release authority. Separate approval is required before paid services or public deployment.
