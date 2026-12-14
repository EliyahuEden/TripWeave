# Execution roadmap

**Decision rule** Close the private-data and saved-plan failures before optimizing conversion. Estimates in the [backlog](IMPROVEMENT_BACKLOG.md) are relative. Each change should have its own reviewable patch, no new provider dependency and additive API contracts.

Stage | Work and owner | Dependency and release gate
---|---|---
1 · Protect device data | Web and service worker · TW01, then TW20 | Start now. Every sign-out path clears private access, even with delayed writes. Signed-in offline reload still works.
2 · Make saves truthful | API and AI · TW02, TW03, TW23 | First isolate populated trips from direct batch mutation. Then compare all material changes and preserve pending proposals across questions. No unapproved change or false success in paired probes.
3 · Make long jobs recoverable | API and web · TW04, TW05, TW18 | Use Stage 2 outcome and revision semantics. Forward per-day results, reconcile after disconnect, prevent stale overwrites. A failed day remains visible and independently recoverable.
4 · Put decisions beside evidence | Map and planning · TW10, TW07, TW21, TW06, TW09 | Neutral line styling can ship independently before any public rollout. Stable diff identity precedes map comparison. Confirm guide inputs and expose transfer gaps before scheduling. A traveller can compare, decline and approve without losing day context.
5 · Shorten common mobile paths | Web and design · TW08, TW12–16, TW17 | Untimed day, compact library, creation labels and anonymous request fixes can proceed separately after Stage 1. Validate the larger navigation change against restored focus, text zoom and the actual back stack.
6 · Demonstrate repeatable quality | Evaluation and operations · TW11, TW19, TW22 | Start collecting baseline fixtures with Stage 1. Freeze independent cases before tuning. Require multi-process ownership tests before scaling, a restore rehearsal and dated results before launch.

Do not add infrastructure solely for a portfolio demonstration. A single instance with documented constraints can be adequate for local use. For public use obtain explicit spend authorization, demonstrate cap behavior and verify real mail, accessibility, data handling and deployment readiness. Stop rollout on any private-data leak, lost committed edit, unexplained duplicate save or locked booking mutation.

## Next implementation brief · TW01

**Outcome** A person who signs out can hand the browser to someone else without exposing an automatically cached itinerary. A person remaining signed in can still open Trip Mode offline after it has been cached.

**Reproduce first** Follow [test 1](TEST_COVERAGE_GAPS.md). Confirm the current Settings failure and Studio control. The observed count of five describes this fixture, not a constant. Assert absence of private content rather than a specific starting count.

**Change boundary**

- Web paths under apps/web/app are settings/travel-settings.tsx signOut, studio.tsx accountButton, join/join-trip.tsx account switch and done-stops.ts. The worker is apps/web/public/trip-mode-sw.js. Keep existing logout route, secure cookies and normal redirects. Do not redesign the trip screens.
- Centralize private-session teardown. Mark the old session inactive, stop private cache reads and writes on logout, and notify controlled tabs to clear in-memory trip state. Ensure a pending network response cannot repopulate the cache after cleanup. Use an opaque local generation or equivalent, never a copied authentication cookie.
- Remove TripWeave private cache entries and isolate or clear per-trip completion keys. Preserve unrelated origin caches, public assets and intentional file downloads. Avoid assuming Cache Storage or an active worker always exists. Handle an older installed worker and a new tab during update.
- Distinguish server logout failure from local removal failure. If server logout fails, show actionable status and retry. If local cleanup fails after successful logout, fail closed for private offline reads and make the remaining device risk clear. Restore caching only for a new confirmed session.

**Acceptance** Exercise every exit on both Chrome projects. With two tabs, a delayed response, offline revisit, browser back and account B, no account A title, notes, stop IDs, bookings or progress may reappear. A signed-in control keeps offline access. Normal online editing, invitation redemption and logout still work. Test quota denial separately. Rerun pytest, free eval, TypeScript, production build and both browser suites with fake providers. Rollback must retain private-cache invalidation even if offline saving must be temporarily disabled.

## First follow-on brief · AI integrity

Use the exact batch, same-time duration and clarification fixtures in [tests 2–4](TEST_COVERAGE_GAPS.md). At the transaction boundary, refuse edits outside the empty batch scope or route them through the existing held-copy policy. Preserve single-turn manual and small-change behavior. Return reviewable before/after fields and both source and destination dates. Derive change descriptions and undo scope from persisted outcomes. Keep the previous proposal alive until a replacement exists. No schema removal, blanket new approval for every addition or duplicate processing of the same day.
