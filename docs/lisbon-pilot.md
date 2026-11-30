# Lisbon live provider pilot

OpenAI and Google Places/Routes are approved for one initial evaluation, with a total budget of **USD 1**. The public deployment remains separate. The OpenAI portion ran against GPT-6 Luna. The Google Places portion returned live results. After the key was updated, Routes returned both requested walking directions between the matched venues.

## Local setup

Copy [lisbon-pilot.env.example](../apps/api/lisbon-pilot.env.example) to `apps/api/.env.local`. Fill in `OPENAI_API_KEY` and `TRIPWEAVE_GOOGLE_MAPS_KEY` locally. The Google key needs access to Places API (New) and Routes API. Use dedicated projects with appropriate provider restrictions and quotas. The local environment file is Git-ignored. The pilot reads only allowlisted settings and prints only which configuration groups are missing. Nothing in this setup activates the Docker worker or a hosted service.

From `apps/api` in PowerShell, preflight without sending provider requests.

```powershell
..\..\.venv\Scripts\python.exe -m tripweave.lisbon_pilot --env-file .env.local
```

For the approved one-shot run. Use `--only model` with a separate receipt and a budget of 8000 microdollars to evaluate OpenAI alone. Use `--only maps` with its own receipt if OpenAI was already evaluated.

```powershell
..\..\.venv\Scripts\python.exe -m tripweave.lisbon_pilot --env-file .env.local --live --budget-micros 1000000 --receipt lisbon.pilot-receipt.json
```

The live runner creates the receipt exclusively before its first call. Keep it if a run is interrupted. Re-running with the same receipt is blocked. The local pilot ledger counts historical receipts and blocks runs that would exceed the cumulative USD 1 reservation cap. Timeouts and rejected API requests keep their reservations. This application cap does not control other use of the key.

## OpenAI results

The initial run passed 4 of eight cases with 2 timeouts. After making the action and day instructions more explicit and increasing only the model timeout to four seconds, the revised run passed all eight. Usage reported for the successful rerun implies USD 0.0003783 at the published rate. The reported usage across both runs implies USD 0.0006285. The two timeouts supplied no usage, so their billed cost is unknown. The two runs together reserved USD 0.016 against the approved pilot ceiling.

This is a small evaluation of structured intent dispatch. The deterministic planner still controls feasibility and any change requires approval. Google results are recorded below.

## Google Maps results

On November 30, 2026, Places matched Belém Tower and Jerónimos Monastery. Both returned dated opening windows on five of the six Lisbon dates checked. On the remaining dates the adapter kept hours unknown. The garden query returned a nearby candidate with a different name. It remains unmatched pending independent identity confirmation.

The walking matrix returned HTTP 403 in both runs. A separate request with no billable route elements also returned a non-JSON 403, so the response did not establish a specific Google key or project error. Google documents that Maps Demo Keys support Compute Routes and do not support Compute Route Matrix. The TripWeave pilot uses Compute Route Matrix. Create a standard server key in a billing-linked project with Routes API and Places API (New) enabled. Restrict the key to those two APIs and use a server IP restriction when the worker has a stable outbound IP. No walking estimate was verified in those initial runs. Two Maps runs each reserved up to USD 0.255. The extra garden lookup used at most one search reservation of USD 0.04 under the pilot ceilings. Actual billing was not checked. [Set up the Routes API](https://developers.google.com/maps/documentation/routes/get-api-key)

### Recheck with the updated key

Places again matched Belém Tower and Jerónimos Monastery, with dated opening windows on five of six Lisbon dates for each. The garden remained unmatched. The walking matrix returned both valid directional estimates for the two matched venues in 236 ms. This verifies live adapter coverage for that pair. The estimates still need independent comparison before making accuracy claims.

The pilot ledger reserved another USD 0.255, bringing total reservations to USD 0.821 and leaving USD 0.179 under the USD 1 cap. Actual provider billing was not checked.

## Independent reference check

The venues' joint official visitor guide lists Monday closures for both Belém Tower and Jerónimos Monastery, with separate visiting hours for the monastery's church and cloister. November 30, 2026, was a Monday. Each Google matching result contained dated windows on five out of six days, which is consistent with the published schedule. The pilot receipt contains only aggregate counts, so it cannot identify the missing date, compare exact windows or confirm exceptional closures. A separately dated site observation or permitted reference is still needed for walking-time accuracy. Opening hours do not confirm ticket availability. [Official visitor guide](https://mosteirojeronimos.torrebelem.gov.pt/en/visitar)

In a private Lisbon itinerary, choose a day, check **Allow external planning assistance when available**, then select **Check selected day with sources**. The result shows each stop or directional leg, its date, the source category, and whether usable evidence was estimated, verified, or unknown. Review records contain coverage metadata and activity IDs. Opening windows, individual route times, provider place IDs, and geometry stay out of that record. The check does not change the itinerary. Live worker activation still requires a separate worker budget and confirmation of Google display and retention rights. The pilot ledger does not cover worker traffic.

## What the evaluation measures

Eight synthetic prompts exercise scoped checking, repair, routing, relaxed planning, ambiguity and unsupported booking or lock overrides. The runner records exact intent outcomes, reported tokens and elapsed time. It also checks the three public Lisbon starter places, counts dated opening windows over six local dates, and attempts a walking matrix for uniquely matched places. The receipt contains no prompts, API keys, raw venue records, provider place IDs, individual route durations or raw hours.

The template reserves up to USD 0.263 across eight model calls, three place searches and nine walking matrix elements. This is a conservative application reservation using unit ceilings and is not an invoice. The pricing documentation currently lists GPT-6 Luna at USD 0.10 per million uncached input tokens and USD 0.50 per million output tokens, Google Text Search Enterprise at USD 35 per thousand in the first paid tier, and route matrix tiers up to USD 15 per thousand at that tier. Confirm the actual billing account, enabled product terms and configured limits before the run. [OpenAI model pricing](https://developers.openai.com/api/docs/models/gpt-6-luna) · [Google Maps Platform pricing](https://developers.google.com/maps/billing-and-pricing/pricing)

The smoke evaluation measures adapter coverage and model dispatch quality. Independently compare venue matches and walking estimates against permitted reference observations before claiming real-world accuracy. Confirm Google retention, attribution and display compatibility before showing licensed data next to any map. [Places policies](https://developers.google.com/maps/documentation/places/web-service/policies) · [Routes policies](https://developers.google.com/maps/documentation/routes/policies)
