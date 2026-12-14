# Test evidence and remaining gaps

## Run record · December 14, 2026 · 7883412

From the repository root use .venv/Scripts/python, with commands run in the directories below. Only local test databases, disposable accounts and provider stand-ins. No real paid model or Places runs. Public basemap tiles loaded in some captures.

Directory | Command and environment | Observed
---|---|---
apps/api | PYTHONIOENCODING=utf-8, python -m pytest -q | 492 passed, 2 warnings, 146.33 s
apps/api | PYTHONPATH=., python evals/run_eval.py | 18/18 faults, 97/97 synthetic flaws, 12/15 second prompt holdout. [Analysis](AI_AND_PLANNING_AUDIT.md)
apps/web | npx tsc --noEmit -p . | Clean
apps/web | npm run build | Next 16.4.6 production build succeeded
apps/web | PLAYWRIGHT_CHANNEL=chrome npx playwright test | 174 passed, 4 skipped, 1.9 min
apps/web | PLAYWRIGHT_CHANNEL=chrome npm run test:e2e:ai | 44 passed, 35.9 s, scripted providers

No main failures required --last-failed. Four skipped mobile cases were copy.spec.ts, globe.spec.ts facing labels, studio-keyboard.spec.ts and map-labels.spec.ts. Time-dependent Trip Mode cases ran. CI and README historical numbers are not today's run. Shipped tests and the separate audit probes are counted independently.

**Additional checks** Two gallery passes by viewport, paired signed-out offline experiment, short HTTP stream, proposal comparison, batch parity, password visibility, account archive, Japan and manual CRUD, nine guide and nine catalog URLs per viewport, draft copying and list view. Reran atlas-design.spec.ts captures with axe and width assertions. Separate fake-model probes observed duration and clarification failures. Temporary fixtures used observation assertions such as a recorded count, so test-process success can coexist with product defects. Initial custom runs corrected an ambiguous duration selector and guide label casing. Bucharest was excluded from the positive guide loop after its deliberate 404 was confirmed. No shipped test was changed.

## Reproduction recipes for permanent regression tests

1. **TW01, TW20** Extend tests/trip-mode-offline.spec.ts. Register a random example.com user, POST /api/v1/trips/sample/lisbon, open /today, await worker.ready then reload. Verify the heading while offline, reconnect, sign out via Settings, wait for /sign-in and disconnect again. Revisit the same URL. Today the private cache has five entries and the heading still appears. Assert no private page, API data, trip names or notes can be restored. Repeat for Studio, switch-account, two tabs, delayed PUT into Cache Storage, denied quota and failed logout. Keep a control for user-saved exports.
2. **TW02** Use the plannedTrip fixture from tests/ai/assistant.spec.ts twice. For one call chat. For the other POST assistant/plan-days with days containing day 1 and text “Please clear day 1”. Compare fresh GET IDs before any decision. Current chat keeps two, batch leaves zero. Test a partially occupied trip and an intervening user edit. The endpoint should refuse or stage the change before writes.
3. **TW03** Use tests/test_assistant.py app, start_trip and use with FakeModel. Add one unlocked manual Nature stop at 10:00 for 60 minutes. Return get_itinerary, update_itinerary retime with its activity_id, same time and 95 minutes, then reply. Require persisted 95, revision, matching change and undo. Also change notes only, move a stop to another occupied day, reorder untimed stops, and assert no-op produces no success claim.
4. **TW23** At base revision 3, two unlocked stops, return clear_day and reply then ask why with reply only. The observed history went from waiting to refined with no new waiting item. Require a stable pending ID through questions, provider errors and reload. Test a second editor and stale revision refusal separately.
5. **TW04, TW05, TW18** Intercept POST messages and fulfill one complete JSON line with type step and label Working followed by EOF. Expect recoverable text and terminal error, not a blank composer. Run a real local generator transcript through the consumer, split a multibyte character, reorder revision fetches, delay a sibling, fail a day, end a stream after the first save and reconnect. Require terminal counters to equal distinct day outcomes. A retry may not duplicate activities.
6. **TW06–10, TW21** Verify guide copy with delayed capability and double tap. Snapshot actual MapLibre features separately from text. Test equal names, removal-only proposals, a partially geocoded trip, keyboard traversal, mapped sequence after apply/undo and disabled routing. Use fake modes and compare source features for stability. Add a two-city transfer conflict and test an untimed day after all scheduled visits are finished.
7. **TW11, TW19** Add the exact three travel briefs and multi-user scenarios to a frozen independent evaluation. Include matching saved delta, elapsed time, stopped work and usage. Run concurrency and recovery against isolated PostgreSQL and Redis workers before horizontal scaling.
8. **TW12–17, TW22** Add layout assertions for first actionable content at 320, tablet day changes, assistant/keyboard occlusion, library sorting with drafts, long localized names, import return and anonymous request counts. Generate release results directly from the suites.

## What remains unverified

- The [100-state matrix](SCREEN_INVENTORY.md) counts 87 checked, six rendered only and seven unrendered. A component can have additional untested branches. The counts do not imply every link, locale, role combination, transient animation frame or error permutation was exercised.
- No physical phone, field navigation, native app handoff, tuned OSRM instance, browser-specific storage eviction, fresh first-visit airplane-mode guarantee, device heat, sustained memory, offline upgrade or 200% zoom audit. Run iOS Safari with VoiceOver, Android Chrome with TalkBack and desktop keyboard/screen reader. Test reduced motion, focus retention, forced colors, contrast on map labels and soft keyboard actions.
- No external mail or linking completion, confirmed hosted provider quotas, real reviewer judgments, calendar-client imports, archive round trip, live train or reservation availability. Profile-only export, reset and verification delivery, account ownership transition and archive completeness need separate integration checks. No account-deletion flow was established.
- No production or staging checks, load test, backup drill or formal licensing determination. Verify deployment, alert routing, actual budget ceilings, access revocation and retention before inviting real groups. The checks above are defensive acceptance criteria for an isolated environment.
