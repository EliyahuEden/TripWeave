# Release sequence and implementation brief

Scope and acceptance criteria are in the [ranked findings](IMPROVEMENT_BACKLOG.md). Use independent gates. Shipping UI polish cannot compensate for a failed save invariant.

Phase | Work | Dependency | Exit evidence
---|---|---|---
1. Protect saved work | R01 worker scope, R02 outcomes, R04 retry identity | Begin with failing tests. Share the committed change set between scope checks and outcomes. Introduce keyed result lookup before enabling retry. | Sibling edits refused atomically, manual edits preserved, empty days stay incomplete, replay produces one save.
2. Make travel available offline | R03 first-use installation and readiness | Can run alongside 1. Preserve TW01 and TW20 regression cases. | Clean-profile reopening succeeds after one online visit and explicit readiness. Sign-out and cache pressure tests still pass.
3. Make review unambiguous | R05 selection, R09 final order, R10 zero-pin state | Use ordered proposal data and stable IDs. Keep current and proposed view state separate. | Keyboard and touch agree on selected branch. Current contains no proposed suggestions. Approval and discard reconcile correctly.
4. Reduce handoff friction | R07 guide return, R08 schedule naming and stale links | Guide restoration must respect session teardown. No dependency on paid providers. | No input loss or duplicate trip after auth. Correct run or explicit unavailable state.
5. Establish travel value | R06 richer saved evidence and reviewed paired cases | Start defining the rubric now. Collect fresh samples only after phases 1 and 3. | Publish requested-day coverage, time, reviewer agreement, cost per accepted day and regression results. Record how many cases remain ambiguous.

## Next implementation brief · Protect each day during generation

**Goal** Preserve every completed sibling day and every manual edit while retaining concurrent searches. A traveller should be able to trust each day marked ready.

**First change** Turn the [controlled sibling example](TEST_COVERAGE_GAPS.md#controlled-worker-fixture) into a failing regression in apps/api/tests/test_assistant.py. Add a passing companion for two nonoverlapping saves. Use a synchronization event instead of waiting a fixed time.

**Server contract**

1. Pass the assigned date to each batch Turn. Capture the home revision and owner as today. Do not narrow ordinary user-requested chat moves.
2. Resolve affected dates from the actual stored activities and destination dates inside the transaction. Apply the same guard to automatic repair, gap fill and hotel changes. Reject a whole mixed operation before any write. Keep the shared revision and database-owner checks.
3. Record the persisted per-day difference and any explicit rest or travel intent. Emit an additive result with outcome, requested date, committed revision, stop delta and a stable reason. Preserve current message, day_done and done fields. Separate a reply from successful coverage.
4. In trip-assistant.tsx count unique committed or deliberately free dates. Reconcile after reload before offering only unfinished dates. Never silently resubmit a completed job. Associate an ambiguous retry with the original job and payload before permitting replay.
5. Validate undo, activity positions, locked visits, stale owner, mixed-date rejection, no-op replies, clarification, early stream close and two simultaneous clients. Exercise SQLite locally and the deployment database in disposable staging. Keep live calls off for regression tests.

**Out of scope** New providers, a model swap, an application-wide redesign and changes to existing route names. If a safe concurrent implementation needs more time, temporarily use scoped sequential generation and still enforce the same date guard. Release only when persisted itinerary, event stream, map, history and undo agree.
