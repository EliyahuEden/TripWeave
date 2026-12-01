# TripWeave system architecture and delivery plan

## 1. Product and system boundaries

The PRD targets independent travelers coordinating multi-day plans around reservations, place availability and transit. The first release must demonstrate a saved, editable plan and an approval workflow that preserves locked commitments. Milestone A concentrates on the editing workflow. The Chengdu fixture gives travelers an immediate way to explore it.

Use a modular monolith with three deployable processes when planning ships. Next.js serves the responsive workspace and same-origin API gateway. FastAPI owns policy, writes, validation and planning contracts. The Python planner claims durable jobs from PostgreSQL. Redis supplies a bounded wake signal and the worker continues polling the database if Redis is unavailable. PostgreSQL backs shared environments, with PostGIS for spatial searches once a licensed dataset makes them useful. Use SQLite for single-machine development.

```mermaid
flowchart LR
    Browser --> Next[Next.js workspace and gateway]
    Next --> API[FastAPI]
    API --> DB[(PostgreSQL / PostGIS)]
    API -. wake signal .-> Redis[(Redis)]
    Redis -. wake signal .-> Worker[Python planning worker]
    Worker -.-> DB
    Worker -.-> Providers[Approved model and travel providers]
```

## 2. Repository structure

| Location | Responsibility |
|---|---|
| apps/web | App Router, typed API client, accessible workspace, local map and browser tests |
| apps/api/tripweave | HTTP, authentication, persistence, schemas and deterministic domain code |
| apps/api/tests | API, policy and deterministic checks |
| apps/api/migrations | Alembic schema changes |
| docs | Architecture and delivery gates |
| .github/workflows | Automated verification |
| compose.yaml | Local container topology |

## 3. Database schema

Milestone A uses relational accounts, sessions, trips, memberships, ordered destinations, dated itinerary days, trip-scoped places, activities, and audit events. A trip owns its date range, IANA timezone and integer revision. A day belongs to exactly one trip/date. Activities use a day, position, duration in minutes, optional local start, notes and lock state. Place coordinates are optional and constrained as a pair. Their origin is sample or manual, and hours remain unknown. Audit rows record the actor, revision and mutation kind. Production uses migrations as a separate release step.

| Phase | Entity | Keys and policy |
|---|---|---|
| A | User / Session | Unique normalized email, password hash, revocable hashed opaque token and expiration |
| A | Trip / TripMember | Trip revision and archive state, unique trip/user association, owner/editor/viewer policy |
| A | Destination / TripDay | Ordered named destinations, unique trip/date |
| A | Place / Activity | Trip-scoped coordinate and source record, ordered activity tied to a day |
| A | AuditEvent | Unique trip/revision, actor and action metadata |
| B | PlanProposal / trip limits / manual estimates | Stored deterministic diff and optional route day, base revision, approver, daily limits, dated directional legs and opening windows with source and expiry |
| B | PlaceDataSnapshot / TravelLeg | Individual fact source, observed time, effective time, expiry, confidence and license-controlled cache |
| B | Reservation / Constraint | Fixed instant and source timezone, activity reference, typed versioned hard/soft constraints |
| C | PlanningRun | Trip, private actor, revision, queued state and lease, typed intent and timed tool outcomes |
| C | PlanProposal / PlanRevision | Validated diff and diagnostics, base/result revision, approval identity and immutable apply history |
| D | TripInvitation / ShareGrant | Hashed bearer tokens, one-time registered-user redemption, expiry and revocation. One published snapshot per trip. |

## 4. API architecture

Version JSON resources at /api/v1 and expose OpenAPI from FastAPI. Owner/editor can write trip data, viewer can read, and unrelated accounts receive 404. The Next.js gateway keeps browser calls same-origin. Unsafe requests check the browser Origin. Session cookies are HttpOnly and SameSite, with Secure enabled outside local development. The local guest creates an isolated account and can load the example.

Trip create/list/detail, metadata update/archive, activity create/update/delete/move and sample catalog are the initial surfaces. Compare and increment the expected trip revision in the same transaction as writes and audit insertion. Stale writes return 409 and reload current state. Later, introduced async commands should accept idempotency keys scoped to user and route. Planning runs report queued, running and terminal states through polling. Reconnectable server events can follow when longer provider-backed work requires them. The studio polls a lightweight trip revision and role, then refreshes the itinerary when either changes. Edits and membership changes share the same revision guard. Presence and push-based collaboration are future work.

## 5. Agent orchestration

Use a single bounded coordinator. Parse to versioned intent, request clarification for materially ambiguous input, resolve places and facts through typed research adapters, fetch a directional travel matrix, generate candidates, validate independently, then persist a preview. Explanations cite tool facts and diagnostics. The coordinator receives scoped trip context and explicit preference inputs. Provider content is untrusted. Tool registry entries define schemas, permissions, timeouts, retry budgets and trace metadata. Apply is a separate authenticated command. In one transaction it verifies current role, expected revision, proposal eligibility and fresh deterministic validation. Cancellation and retries are explicit. Provider adapters own expiry, licensing, quotas and secret handling.

The current coordinator parses a small English command grammar into version 1 intent and calls the saved-evidence checker, repairer or day optimizer. It stores the execution outcomes and timings with the run. An unsupported or ambiguous request returns clarification. The assistant can prepare a proposal but itinerary writes use the existing approval endpoint. Workers use short database leases and conditional completion to discard abandoned or cancelled work. A partial unique index permits one active run per trip. An account-level window limits routine submissions. Local development uses an embedded worker, and Compose runs a separate worker with Redis wakeups. This release uses saved trip evidence and makes zero external model or travel calls.

## 6. Optimization and validation

Build an independent pure validator for fixed starts, overlaps, durations, opening windows, daily caps, transit and locks. Use local dates with IANA zones and explicitly resolve ambiguous or nonexistent wall times. Consume dated, directional travel facts only from approved sources or explicit fixtures. Unknown, expired and estimated facts produce a partially verified plan when critical. A confirmed hard conflict takes precedence. Begin with bounded deterministic insertion and local reorder over unlocked activities, rank by transit, preference and pacing, and compare to a time-window solver only after benchmarking. Leave gaps or unassigned activities when evidence cannot support a placement.

The schedule check uses saved trip limits and dated evidence. A hard daily limit counts activity minutes. The preferred duration produces a pacing advisory. Manual evidence carries its source, recorded time and expiry, and can only produce estimated or stale status. An estimated conflict yields an advisory while a verified conflict yields a hard error. Hours entered for a different trip timezone are treated as stale. The repair preview shifts overlapping unlocked starts and stops if a hard conflict remains.

The route optimizer checks one day with up to ten distinct scheduled starts. A bitmask dynamic program finds the lowest transit total within those slots using directional, current travel evidence. Locked stops retain their slots. Activity durations, available opening windows and transit gaps constrain the search. Both the original route and the proposed route need evidence for every leg to report a comparison. Applying a preview reruns the calculation and validation within the revision and audit workflow. The schedule builder proposes new start times on already assigned days around fixed activities and evidence-backed transit. Undo restores the latest applied proposal with a revision guard. Cross-day reassignment remains later work.

The intercity comparison operates on destination names and explicitly entered directional estimates. A bounded bitmask search enumerates the three lowest estimated alternative orders for up to ten distinct cities, optionally holding the endpoints fixed. Each path requires current estimates for all of its legs. Estimates inform order comparison. Scheduled transfers retain their local departure and arrival zones and protect their actual UTC intervals. Saving a new city order rechecks the selected evidence and trip revision and requires a trip without saved stages, activities or commitments.

Stage time zones anchor local activities and opening-hour evidence to calendar dates. The trip zone is the fallback. The validator compares UTC intervals across both activities and fixed transfers. Across itinerary days it also checks chronological order. Saved timed activities block changes to their effective zone until their starts are cleared. Checkpoints retain each activity date's zone and reject restores that would reinterpret prior wall times.

A planning follow-up persists the prior run identifier and typed intent at the current revision. The API checks trip access and prior run ownership at admission. The worker resolves supported follow-ups locally, and each resulting proposal goes through the existing validation and approval path. Migration 0020 adds the optional run context without changing previous runs.

## Trip access and public snapshots

The trip owner can issue single-use viewer/editor links that expire in seven days. A registered user accepts an invitation from a separate page. The API stores token hashes and atomically claims invitations. Membership changes are revision-checked, prevent owner removal, and immediately govern server-side permissions. The studio refreshes on focus or after 15 seconds of visible use, with refresh paused during dialogs, focused forms and writes.

Publishing creates a fixed projection containing the itinerary name, destinations, dates, timezone, and stop names, times, categories and durations. The share grant excludes private notes, coordinates, membership, evidence and planning history. It stays fixed across edits. Replacement, revocation and archive invalidate the published link. Both link types carry their secrets in URL fragments and redeem them in no-store JSON requests. The app only displays the raw link when issued, and the owner handles its distribution.

### Pilot provider decision

The candidate pilot is Lisbon. Its starter itinerary is available from the trip selector. The [managed release plan](release.md) records provider candidates, attribution and data retention checks, and release gates. The original Chengdu fixture remains available for regression tests and the locked-reservation demonstration.

## 7. Frontend architecture

Use a studio with trip switcher, destination banner, day tabs, timeline and coordinate map. Synchronize map and activity selection, support drag-and-drop and keyboard controls, and display a revision conflict with refreshed server state. Responsive columns stack without changing the reading order. Add discovery, revision previews and a planning pane when their backend flows are available. Centralize design tokens and preserve space for RTL labels. The local map needs no external account or tiles. A real tile strategy requires provider approval.

## 8. Testing and operations

Run deterministic unit tests, HTTP integration checks on SQLite and PostgreSQL, build/type checks, and browser tests covering create, edit, move, map selection and persistence. Add permission and concurrency rows as each policy ships. The local evaluation suite exercises supported commands, ambiguity and access boundaries. Before model rollout, gate a fixed model evaluation set on zero known hard violations labeled feasible and explicit unknown-data handling. Record model, prompt, tool and solver versions, success, latency, retries and tokens. CI should reject migration or deployment failures. Include readiness, request correlation, redacted traces, job duration and cost instrumentation. Add provider budgets, rate limits, alert routing, backups and restoration drills before opening public access.

## 9. Roadmap and risks

1. **A — Planning studio.** Local sign-in, trips, dates and destinations, activity management, map and persistence.
2. **B — Feasibility.** Formalize facts and reservations, build validation and candidate generation, and validate the Chengdu locked-show repair workflow. Spike timezone edges and a licensed travel matrix before committing to provider coverage.
3. **C — Planning assistant.** Queue, typed intent and tools, validation, proposal diff, transactional approval and golden evaluation suite.
4. **D — Public beta.** Production OAuth/email verification, invitation and share management, abuse controls, accessibility review, monitored deploy and backup recovery. Live presence follows beta per the PRD.
5. **E — Pilot and P1.** Compare variants, offline trip view, consented booking imports and preference features, prioritized using pilot evidence. Purchases remain outside the planned MVP.

Open product decisions include approved geography and providers, data retention and account recovery, precise trip-role transitions, sharing defaults, cost caps, deployment environment, and who owns operational incident response. Resolve usage rights, caching limits, map compatibility and verification semantics at the provider gate. The initial product requires no service keys.

## 10. First milestone acceptance

Create a private trip, save its dates/destinations/timezone, add a sample or manual activity, move or reorder it, inspect the map, and reload the saved state in the same account. The trip remains private across sessions owned by different users. Unknown hours and travel estimates remain visibly unknown. Start with a coordinate-based map and local email/password plus isolated guest mode. The public launch gates are listed separately because local credentials and fixture data are sufficient for the first milestone.

## Stack references

- [Next.js App Router](https://nextjs.org/docs/app)
- [FastAPI relational database guidance](https://fastapi.tiangolo.com/tutorial/sql-databases/)
- [PostGIS container versions](https://github.com/postgis/docker-postgis)
- [OR-Tools routing with time windows](https://developers.google.com/optimization/routing/vrptw)
