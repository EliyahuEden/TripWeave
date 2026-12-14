# Test record and missing evidence

[Summary](EXECUTIVE_SUMMARY.md) · [Screens](SCREEN_INVENTORY.md) · [Visual review](UI_UX_VISUAL_AUDIT.md) · [AI](AI_AND_PLANNING_AUDIT.md) · [Engineering](FUNCTIONAL_TECHNICAL_AUDIT.md) · [Backlog](IMPROVEMENT_BACKLOG.md) · [Roadmap](PRIORITIZED_ROADMAP.md) · [Test gaps](TEST_COVERAGE_GAPS.md) · [Design opportunities](BEFORE_AFTER_OPPORTUNITIES.md)

Local Windows workspace · 14 December 2026 · production Next build · Chrome desktop and emulated mobile · temporary databases.

Check | Second | Third
---|---:|---:
API pytest | 497 passed | 504 passed, 175.55 s, one existing FastAPI TestClient deprecation warning
TypeScript and build | Passed | Passed
Main browser suite | 183 passed, 3 skipped | 183 passed, 3 skipped, 1.9 min
AI browser suite | 46 passed | 54 passed, 39.0 s
Scripted mistakes and seeded quality flaws | 18/18 and 97/97 | 18/18 and 97/97
Second prompt holdout | 12/15 | 12/15

No main failures required a last-failed retry. Mobile copies, globe labels and desktop keyboard navigation are deliberate skips. The total of 741 includes only pytest and the two standard browser suites. The extra audit probes, automated scans and live requests are excluded. The 15 additional passing tests represent increased coverage.

## Additional evidence

- Captured and examined contact sheets for all 54 route/width combinations. Raw axe rule IDs and selector targets, viewport overflow and sampled transfers are in [desktop](1440.json) and [mobile](390.json). The field empty is an exploratory DOM heuristic, not an accessible-name test. Automated checks cannot establish screen-reader quality.
- Twelve additional Chrome project runs completed across six paired probes. These covered held review and pin state, unfinished-day reload twice with separate wait conditions, account and width variants, Japan and manual edits, and guide/catalog variants. Initial probes needed a temporary config working-directory correction, a dialog-scoped locator and checking expansion before clicking. These harness problems were excluded from product defects.
- In the Rome fixture wait for Retry day 3, record the saved visits, reload, wait 2.4 seconds, explicitly open AI on phone and wait for the original request to reappear. Both projects retained the same three visits across days 1–2 and had zero Retry day 3 buttons. The button appeared at y≈3806 in one initial viewport and y≈701 in the other. The second pass explicitly scrolled it into view before reload.
- In the controlled outcome test, call assistant._outcome with a committed revision, empty before, a single Sightseeing visit after and a request to fill the day completely including lunch and dinner. Result saved, delta 1. A single Food visit with a two-meal request also returned saved. These are helper-level counterexamples.
- The live harness option was tested without paid flags and rejected as unrecognized. The audit executed the evaluation source with parser registration reordered in memory and results redirected here. No tracked application or evaluation source was edited. The [real](real.json), [additional](followup.json) and [scripted](free.json) outputs are separate. The repeat result is counted as a separate trial.

## Tests to add, in order

1. Six-day rule retention after four search rounds. Simulate missing optional markets, changed revision and empty search. Assert a refreshed read precedes a missing-context refusal. Use fake providers for regression tests.
2. Persisted date outcomes on reload, second tab, expired lease and lost terminal event. Require one charge sequence, one revision per intended save, and no duplicate meal. Include disabled storage.
3. Test duplicate meals, distinct short snacks and explicit food tours. Check coverage, end times and meal windows independently. Verify that costs include optional cases and unsuccessful saves.
4. Test same-name proposal branches, one missing marker among mapped visits, keyboard focus and 200% text enlargement. Simulate a fresh deployment while an offline copy is installed. Confirm no stale readiness on a changed revision.
5. Run two-editor and worker-takeover scenarios on a production-like database. Exercise real mobile keyboards, screen readers, account linking and valid inbox links. No production outage was induced.
6. For a quality claim use several randomized matched runs per case under one rubric, fresh paraphrases and independent blinded ballots. Include disagreement, cost per accepted day and unsuccessful attempts. The old evidence lacks durations and complete rule traces. Do not present mixed-rubric rankings as a controlled trial.
