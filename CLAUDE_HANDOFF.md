# TripWeave implementation handoff

**Start here.** Implement the ten outstanding findings from the third audit, in the order below. This is an implementation assignment. Use the audit as evidence, write regression tests, change the app and run the checks. Continue through all locally executable phases. If an external check is unavailable, record it separately and continue independent work.

## Establish the starting point

1. Read [next steps](docs/next-steps.md), [repository rules](AGENTS.md) and [web rules](apps/web/AGENTS.md). Before web code changes, consult the relevant installed Next.js guides as directed there.
2. Run `git status --short`, `git log -3 --oneline` and `git diff --stat 7586a3c..06ebf64 -- apps`. The handoff was prepared on December 14, 2026 at **06ebf64**, “Harden AI planning and trip recovery”. The third audit describes the working tree before that commit. Review later changes if HEAD has advanced. Preserve existing work and audit evidence.
3. Read the [prior fix record](docs/product-audit/recheck-7586a3c/FIX_PLAN.md), then the third audit’s [summary](docs/product-audit/third-audit-7586a3c/EXECUTIVE_SUMMARY.md), [ranked findings](docs/product-audit/third-audit-7586a3c/IMPROVEMENT_BACKLOG.md) and [live analysis](docs/product-audit/third-audit-7586a3c/AI_AND_PLANNING_AUDIT.md). The backlog gives file references, impact, risks and verification for each ID.
4. Use [real.json](docs/product-audit/third-audit-7586a3c/real.json), [followup.json](docs/product-audit/third-audit-7586a3c/followup.json) and [free.json](docs/product-audit/third-audit-7586a3c/free.json) as immutable baselines. They contain the exact requests and saved results. Reproduce with synthetic fixtures first. Never encode fixes keyed to a city, venue, case ID or test phrase in production.

**Preserve the previous gains.** Eight of the ten second-audit findings passed within the tested scope. Keep transactional day ownership, ordinary chat’s intentional cross-day edits, per-day undo, locked visits, durable request replay, first-visit offline readiness, logout invalidation, sign-in return, schedule run identity, and ordered proposal-to-pin selection. R02 and R06 remained partial. The active IDs below are **T01–T10**.

## Working agreement

- Use one focused change and its tests at a time. Start with a failing regression or a documented reproduction. Run affected tests after each change and the complete suite before final handoff. Keep a short progress record in this file or a linked implementation log so another session can resume.
- Keep API changes additive. Reuse provider budgets, caches, timeouts, fake providers, role checks and fallbacks. Never log keys, raw prompts, provider payloads or private itinerary contents in telemetry. Use disposable local databases. If persistence requires a migration, test upgrade and rollback on disposable data.
- Use existing blue, white and aqua tokens, DM Sans, plain UI copy and visible credits. Google route data must stay off OpenStreetMap line geometry. Preserve keyboard and viewer access.
- The previous live audit already ran. Use free checks by default. Follow AGENTS.md for explicit owner approval before any new paid run. Do not deploy, modify production data, commit or push unless asked.
- For each phase record IDs, changed files, tests and results, observed behavior, remaining risks and the next task. Mark an item complete only when its acceptance checks pass. Separate local verification from paid, staging and human checks.

## Phase 1 — Make failures measurable

**T05 first, then T09.** Start in `apps/api/evals/{run_eval,plan_eval,travel_outcomes}.py`, `apps/api/tests/test_evals.py` and [evaluation instructions](docs/evaluation.md).

- [ ] **T05** Register `--multi-day` before parsing. The previous audit reordered registration in memory. The committed command still fails. Test help, free mode, rejection of unconfirmed paid mode and a fake-provider multi-day run. Report base, optional and whole-run reservations separately. Count model calls, searches, tool result classes, refusals, elapsed time and missing evidence. Report unknown values explicitly.
- [ ] **T09** Calculate requested-date coverage and eligible conflict-free rates. Reject ballot credit for unrequested dates and dates without visits. Include failed attempts in cost totals. Retain reviewer disagreements, handle zero accepted days and version changed scoring semantics.

**Exit check.** Feed the prior seven cases through a test fixture. Six had saved visits and one was empty. Show zero conflicts among six populated plans and one no-evidence case. The old seven-case total was 2,911,276 micros. Including the optional Lisbon case gives 3,087,835 micros. Keep the two follow-up trials separate. Verify reporting without contacting a provider.

## Phase 2 — Keep planning context and verify saved results

**T01 and T03.** Start in `apps/api/tripweave/assistant.py` at `_shrink_output`, `_shrink_items`, `_outcome` and `plan_days`. Review `assistant_tools.py`, `assistant_turn.py`, `assistant_update.py`, `assistant_prompt.py`, `planning_style.py` and `apps/api/tests/test_assistant.py`.

- [ ] **T01** Recreate the six-day Bucharest Friday fixture. Use four searches, an unavailable optional market, a locked stop and enough later tool items to trigger compaction. The original wording saved nothing twice. The paraphrase saved four visits. Compaction demonstrably discarded rules and stops. Its role in the live failure is still a hypothesis. Capture sanitized tool transitions to distinguish context loss, missing results, provider errors and valid refusals.
- [ ] Keep the assigned date, weekday, city, current rules and revision available. If required stop context is missing, permit one bounded fresh read before refusing. Revalidate before writing. A missing optional attraction should still allow grounded shopping suggestions. Never invent an event or bypass locks.
- [ ] **T03** Derive explicit daily requirements from the traveller’s intent, stages and preferences. Compare them with the committed visits. Preserve existing event fields. Provide status, revision, delta, unmet requirements and a safe next action. Distinguish saved, free, partial, waiting, unchanged and failed. Keep a saved partial itinerary available.

**Exit check.** One sight cannot complete an explicit full day with two meals. One food stop cannot satisfy two requested meals. Test a deliberate food tour, free day, missing hotel, clarification without a question mark, provider failure, external edit, sibling write rejection and undo. Assert that persisted state, streamed progress and terminal results agree.

## Phase 3 — Make unfinished trips recoverable

**T02 and T08.** Inspect `assistant_job.py`, `routes/assistant.py`, `apps/web/app/trip-assistant.tsx`, `studio.tsx`, `planner.css` and `apps/web/tests/ai/assistant.spec.ts`. Compare [before scrolling](docs/product-audit/third-audit-7586a3c/screens/retry-390.jpg), [retry visible](docs/product-audit/third-audit-7586a3c/screens/retry-visible-390.jpg) and [after reopening](docs/product-audit/third-audit-7586a3c/screens/reloaded-ai-390.jpg).

- [ ] **T02** Reproduce the Rome guide fixture. Leave day 3 empty, record saved IDs, reload and reopen AI. The retry control previously disappeared at both widths. Restore the latest applicable generation outcomes from authorized server state, including interrupted runs. Reconcile against current dates, edits and revision on entry, reconnect and completion. Avoid reviving deliberately cleared or superseded plans.
- [ ] Keep recovery reads free of generation calls. An ambiguous retry must reuse its original key. An intentional new attempt should target only the selected day, preserve other dates and respect the review boundary for existing trips. Handle disabled storage, stale revisions and collaborator changes.
- [ ] **T08** Put a compact progress summary and a date-specific action within the initial viewport. Show why a date needs attention. Offer an answer, review or retry as appropriate. Keep the composer reachable and avoid stealing focus.

**Exit check.** Test 390×844 and 1440×900, a long history, a second tab, reload, disabled storage, keyboard navigation and 200% text. Assert the action is in the viewport. After a cut stream following commit, reconnect twice and verify one logical save, one charge sequence and unchanged sibling IDs. A completed or free date must not prompt a retry.

## Phase 4 — Make the saved itinerary practical

**T04, T06 and T07.** Review `assistant_review.py`, `assistant_fill.py`, `day_routes.py`, `place_search.py`, `apps/api/evals/quality.py`, `plan_eval.py`, `studio-stop.tsx` and the proposal review components.

- [ ] **T04** Reproduce Tokyo’s 75-minute and 60-minute food stops separated by five minutes. Distinguish a substantial meal from coffee, snacks and intentional tastings. Surface unresolved duplicates and offer an alternative. Preserve booked meals and align runtime and evaluator expectations.
- [ ] **T06** Reproduce the Tuesday Lisbon connection with 30 minutes for 5.7 km. Show the affected pair, available time, evidence source and uncertainty before approval. Prefer existing route evidence. When unavailable, offer a later meal or closer place without asserting that an estimate is a timetable.
- [ ] **T07** Separate primary place type from broad interests. Test visitor centers, observation decks, parks, mixed destinations and a temple-focused itinerary. Check for missing requested categories and account for deliberate repetition. Review the Kyoto example without tailoring the rule to Kyoto.

**Exit check.** Validate deliberate exceptions, locked bookings, late departures, missing evidence, provider limits and fallback behavior. Use the original stress cases plus fresh synthetic variants. No silent deletion or unapproved major change.

## Phase 5 — Resolve missing map locations

**T10.** Start in `apps/web/app/{studio-map,coordinate-map,studio}.tsx`. Review the [zero-pin screen](docs/product-audit/third-audit-7586a3c/screens/locations-390.jpg) and [selected proposal pin](docs/product-audit/third-audit-7586a3c/screens/pin-390.jpg).

- [ ] Lead with the affected saved rows when no visits can be mapped. Let editors search for a match, review its identity and confirm. Keep viewer controls read-only. Preserve notes, time, duration, lock and activity identity. Keep current and proposed map state separate.

**Exit check.** Cover zero, mixed and full coordinate coverage, same-name branches, cancelled matches, stale revisions, keyboard focus, map credits and persistence after reload. Verify both desktop and phone layouts. Capture before and after evidence.

## Phase 6 — Verify and report

Run from the repository root in PowerShell. Check each exit code individually. Keep the browser suites sequential. The free evaluator writes a tracked results file. Inspect its diff and retain intentional changes only. Keep historical audit reports unchanged.

```powershell
$env:PYTHONIOENCODING = "utf-8"
Push-Location apps/api
../../.venv/Scripts/python -m pytest -q
$env:PYTHONPATH = "."
../../.venv/Scripts/python evals/run_eval.py
Pop-Location

Push-Location apps/web
npx.cmd tsc --noEmit -p .
npm.cmd run build
$env:PLAYWRIGHT_CHANNEL = "chrome"
npx.cmd playwright test
# If the main suite fails, rerun its failures here before the AI suite
# npx.cmd playwright test --last-failed
npm.cmd run test:e2e:ai
Pop-Location
git diff --check
git status --short
```

The baseline was 504 API tests, 183 main browser tests, 54 AI browser tests and three deliberate mobile skips. Free checks caught 18/18 scripted faults and 97/97 seeded flaws. Prompt splits scored 25/25, 15/15 and 12/15. Retain meaningful assertions and explain any count or rubric changes.

**External validation when available.** Use a disposable deployment-like database for worker takeover and simultaneous edits, test a service-worker upgrade between builds, and check real mobile keyboard, screen reader, account linking and inbox flows. With fresh paid approval and an explicit total budget, repeat matched requests using the repaired harness. Include failed attempts and label repeats separately. Have two people independently score blinded ballots. Report disagreements, empty-day rate, median time and cost per accepted requested day. No quality uplift claim from a single sample or incompatible rubrics.

**Final deliverable.** Report each T ID with status, changed files, regression evidence and remaining risk. Include test totals, skipped checks, screenshots, budget used and next external checks. Link the [coverage gaps](docs/product-audit/third-audit-7586a3c/TEST_COVERAGE_GAPS.md) and [visual opportunities](docs/product-audit/third-audit-7586a3c/BEFORE_AFTER_OPPORTUNITIES.md). Keep unrelated redesigns and new providers outside this assignment.
