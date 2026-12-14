# Live AI and itinerary quality

[Summary](EXECUTIVE_SUMMARY.md) · [Screens](SCREEN_INVENTORY.md) · [Visual review](UI_UX_VISUAL_AUDIT.md) · [AI](AI_AND_PLANNING_AUDIT.md) · [Engineering](FUNCTIONAL_TECHNICAL_AUDIT.md) · [Backlog](IMPROVEMENT_BACKLOG.md) · [Roadmap](PRIORITIZED_ROADMAP.md) · [Test gaps](TEST_COVERAGE_GAPS.md) · [Design opportunities](BEFORE_AFTER_OPPORTUNITIES.md)

[Second audit](../recheck-7586a3c/real.json) · [Third audit](real.json) · [Follow-up calls](followup.json) · [Free evaluation](free.json)

## Matched comparison

All seven request strings and case IDs match. These are single runs of separate trips, through the real assistant messages endpoint on temporary local databases with real OpenAI and Google Places calls. No production user data. Prompt reading stayed local. The seven calls are not seven days of a continuous itinerary. The provider reservation ceilings were $3 then $5. The earlier run nearly exhausted its allowance. Concurrent local testing, provider variation, caching and model sampling prevent causal claims. No new live Routes, weather, opening-hours verification or transit benchmark.

Case | Stops before → now | Seconds before → now | Current search calls | Current reserved USD | Current evidence
---|---|---|---:|---:|---
Lisbon | 9 → 9 | 58.95 → 42.78 | 5 | 0.531852 | Pass. The 09:50–22:10 plan has two five-minute connections. Confirm transfer time before treating it as ready to follow.
Rome | 9 → 8 | 27.48 → 33.40 | 7 | 0.519462 | Pass. Ancient sites and two meals. Only five minutes from lunch to the Forum. Ticket availability unknown.
Tokyo | 7 → 9 | 23.54 → 45.81 | 5 | 0.470541 | Review. Two long food stops from 12:00 to 14:20 with a five-minute gap. Estimated 3.9 km versus 2.7 km. Skytree and the information center both appear as Nature.
Kyoto | 8 → 7 | 41.58 → 44.34 | 10 | 0.630982 | Review. Dinner at 18:00. Three sightseeing stops flagged after excluding meals. A temple-heavy request makes the warning ambiguous. No clearly identified garden in the saved names.
Relaxed Lisbon | 5 → 4 | 29.75 → 13.78 | 3 | 0.214612 | Pass. Two viewpoints, a 120-minute lunch and dinner. The prior report did not store durations.
Bucharest | 4 → 0 | 20.28 → 17.36 | 5 | 0.207750 | No evidence. No saved Friday and no hard conflicts. The latter means very little on an empty day.
Bucharest rephrased | 5 → 4 | 15.45 → 30.57 | 4 | 0.336077 | Pass. Lunch lasted 120 minutes, one shopping stop, no museum category, last end at 17:00. Mostly shopping remains a judgement call.

**Seven-case totals.** 47 → 41 visits, 42 → 39 searches, 217.03 → 228.04 seconds (+5.1%), median 27.48 → 33.40 (+21.5%). Reservations fell 2.9% from $2.998619 to $2.911276. Including the empty result, cost per nonempty case rose from $0.4284 to $0.4852 (+13.3%). Both meal windows passed on 4/5 → 5/5 requests asking for both. Tokyo illustrates why presence does not establish meal quality.

Coverage dropped from seven nonempty cases on requested dates to six. The old provider check passed seven, the stricter one passed all six populated cases. No hard feasibility conflicts among the populated results in either run. Two of seven prior cases and four of six populated new cases had no quality warnings. The meal rules and evidence thresholds changed. Direct comparison of pass rates would mislead. No accepted-day cost or reviewer agreement is available without independent ballots.

## Follow-up experiments

- The original Bucharest wording produced zero stops again in a fresh trip after four searches. Its reply reported unavailable rules and existing-stop context and a failed market search. That statement is model output, not verified provider telemetry. In a separate controlled six-day example, assistant.py:304–329 reduced a 2,277-character tool result after eight later items. Day 3 lost weekday, plan_rules and stops. Only day, date and city survived. The compaction note asks for another read. This is a plausible mechanism, not a confirmed root cause. Instrument tool transitions and test re-reading before a refusal. Never bypass locked stops or invent an event.
- The extra live Lisbon request used normal chat. Both mornings had distinct sights and lunches and Wednesday stayed open. Tuesday allowed 30 minutes for 5.7 km from Jerónimos Monastery to O Português Chiado. Both the independent date test and the travel warning are meaningful. The scripted version had no warning. Live time 19.50 seconds, two searches, $0.176559.
- A second Lisbon experiment used two separate day workers, each with a scoped request. Both reported saved with two added visits each, revisions 2 and 3. Four visits persisted, Wednesday remained free. Tuesday now had 100 minutes for that connection. Live transit was unavailable in this probe. The worker request wording differed, so this is an integration check only.
- Reservations for the Bucharest repeat and the parallel Lisbon test were $0.162311 and $0.290636. All live work together reserved **$3.540782** across 52 place searches and model work. The follow-up used an isolated $1.80 ceiling within the remaining allowance. Reservations are internal accounting, not an invoice.

## System assessment

The turn loop charges before provider work, searches grounded references, serializes writes, previews larger edits and can repair gaps before answering. Day isolation and retry identity now protect the saved data. Completeness still relies on category and request regexes. A controlled call to assistant._outcome with one sightseeing stop and an explicit full-day lunch and dinner request returned saved. One Food visit also passed a lunch-and-dinner request. Since day_done maps saved to ok, progress can still overstate coverage. Verify the final schedule against explicit per-day requirements and report missing items.

Scoring now retains warnings, dates, end times and durations. run_eval.py:45–46 parses before registering --multi-day. The shipped CLI rejected the option. I moved that registration before parsing in memory and redirected output to this folder. The source remains unchanged. The seven-case summary omits the optional multi-day cost. plan_eval.py derives live refused saves from model.seen, which is absent on the real client. Null calls and zero refusals cannot prove that no attempts failed. Keep a sanitized ledger of step type, response class, elapsed time and result. Avoid saving raw provider conversations.

The free harness caught 18/18 scripted mistakes and 97/97 seeded quality flaws. All 18 clean scorer examples passed. The 24 tool cases include deliberate errors. Under v2 there were 13 covered, 12 grounded, three review, 11 fail and ten no-evidence cases. No unconditional passes. The separate scripted Lisbon case passed. Prompt all-field scores stayed 25/25, 15/15 and 12/15. Holdout examples have been seen. Freeze fresh requests before tuning.
