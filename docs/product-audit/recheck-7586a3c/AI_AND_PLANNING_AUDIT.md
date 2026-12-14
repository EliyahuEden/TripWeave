# Planning intelligence and control

## Live provider sample

One authorized harness run used the repository's configured OpenAI and Google Places providers, a temporary database and a $3 reservation ceiling. Prompt parsing remained local. [Live JSON](real.json) · [Free JSON](free.json). Cases ran separately. The seven requests do not form one holiday. There was no live Google Routes or weather benchmark.

Request | Visits | Seconds | Net reserved USD | Lunch / dinner in scorer window | Additional warnings
---|---:|---:|---:|---|---
Lisbon day 1 | 9 | 58.95 | 0.624612 | Yes / Yes | None
Rome day 2 | 9 | 27.48 | 0.504016 | Yes / Yes | Geography 1
Tokyo day 1 | 7 | 23.54 | 0.446404 | Yes / Yes | Schedule 2
Kyoto day 3 | 8 | 41.58 | 0.537279 | Yes / No | Geography 1, variety 1
Relaxed Lisbon day 2 | 5 | 29.75 | 0.335914 | Yes / Yes | Geography 1, variety 1
Bucharest Friday | 4 | 20.28 | 0.271555 | Yes / No | Preferences 1
Bucharest rephrased | 5 | 15.45 | 0.278839 | Yes / No | None

**47 visits across seven nonempty plans, 42 place searches, 217.03 seconds summed, 27.48 seconds median, $2.998619 reserved.** Reservations are the app's budget accounting. The invoice is unknown. Live model call counts are null, so no token-efficiency claim follows. Four of five requests asking for dinner passed both windows. The two Friday requests should not be penalized for leaving evenings free. Kyoto has a food visit at 17:45, fifteen minutes before the dinner classifier starts. That deserves inspection before calling dinner missing.

Every case passed the harness provider-ID membership test and had zero hard feasibility conflicts. Only Lisbon day one and the second Friday had zero additional quality flags. The harness records counts, so attributing a flag to a specific venue would be speculation. It checks IDs on stops that have provider IDs. This does not certify every detail, opening hour, ticket, walk or event.

- **Lisbon** fills 09:00 through a final 20:00 start. The relaxed variant has five visits and a noon meal followed by a 15:00 viewpoint. A gap between starts cannot establish a long lunch. Preserve durations for independent review.
- **Rome** includes the requested ancient sites and meals. Nine visits and a geography warning warrant a route review before claiming the sequence minimizes travel.
- **Japan** saved Tokyo and Kyoto on their expected dates. Tokyo has two schedule warnings even though the conflict count is zero. Kyoto mentions temples and a park. These isolated cases cannot test continuity of accommodation or a city transfer.
- **Bucharest** both variants contain one explicitly shopping-labelled stop and no museum-labelled stops. Last starts are 15:00 and 16:15. The first includes a Christmas market, whose seasonal availability was not verified. End times, actual rest and whether the day is mostly shopping cannot be certified from the saved summaries.

The [historical paid sample](../../evaluation.md) used five cases and reported 36 stops in roughly 162 seconds. This run's first five total 38 visits and 181.30 seconds. Different provider responses, time, configuration and incomplete historical meal scoring prevent a causal speed or quality comparison. No human ballots were collected.

## Free regression and architecture

The three local prompt sets scored 25/25, 15/15 and 12/15 again. The remaining mismatches were Amalfi added alongside Naples, an extra Culture label for Bruges/Ghent and Sightseeing instead of Culture for Fez/Chefchaouen. These include taxonomy ambiguities. Adjudicate wording before changing rules. All three new frozen field checks and both persisted Lisbon morning-and-lunch checks passed. Wednesday stayed open. The scripted multi-day case still raised two preference and two balance warnings, illustrating how an intentionally light brief can disagree with a generic day scorer.

The web prompt flow calls the brief reader and generates an outline for longer trips. The assistant's Responses loop exposes search, itinerary reads, edits and structured replies. The server validates references, locks, time and distance, repairs gaps and may add meals. Existing-trip turns use a private copy. A major review waits for explicit action. Batch workers share place references, a write lock, a revision and a lease. That protects against competing jobs and manual revisions. It does not establish ownership of each worker's date. The deterministic schedule worker remains a separate preview and approval path.

The controlled worker experiment and the clarification-only experiment are stronger evidence for R01 and R02 than a generic model critique. The intervention test preserved the manual visit but still reported success. A pending proposal also survived a question, a genuine improvement. The [next phase](PRIORITIZED_ROADMAP.md) should change the server contract before increasing parallelism or spending on model comparisons.
