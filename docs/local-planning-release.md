# Local planning and travel management

TripWeave can now take a first-time visitor from the public landing page to a private trip, a saved Lisbon brief, a reviewed draft, and a portable itinerary. The routes, data and tests described here run without a provider account.

## Try the workflows

1. Use **Plan your journey → Start a planning brief** and set the trip dates. In the studio choose interests, must-visits, pace and whether to protect arrival day. Group size and notes are stored for trip editors. They are reference fields in this release.
2. **Save brief and generate drafts** queues the existing durable worker. Real checkpoints show when it reads the brief, loads catalog places, builds options and validates them. Select an available pace and open its map preview. A fixed three-place sample catalog can produce fewer than three distinct options. The proposed visits have no assigned time or travel estimate. Only **Approve and add visits** changes the itinerary, and the latest application can be undone.
3. **Explore** offers search, city and category filters for the Lisbon and Chengdu starter catalog. Save places to a private shortlist or open a prefilled activity in an editable trip. Venue hours and travel times remain unknown.
4. **Import visits** accepts up to 40 tab-separated text rows. Use date, local start time (or a dash), duration in minutes and place name. An optional fifth column of `fixed` locks a timed visit on approval. Rows append to each day in the order supplied. Invalid dates, duplicate lines and hard schedule conflicts block approval. Spreadsheet files and arbitrary prose or reservation emails are outside this import.
5. **Journey details** shows manually entered fixed transfers and reservations, and editor-only revision history. Enter departure/start and arrival/end dates, times and IANA timezones independently. The planner checks conflicts against the corresponding UTC interval. No bookings are made or inferred.
6. **Trip mode** can open a dedicated day view. Switch dates, inspect the next stop, open a known location, or download private HTML with trip revision, export time, activity notes and available commitments. The file is a snapshot and does not synchronize offline.

## Architecture and known limits

Alembic migrations 0009–0013 add saved briefs, worker checkpoints, starter proposals, account shortlists, budget reservations, import proposals and fixed commitments. Existing itinerary writes still use revision-checked transactions. Approval revalidates the proposed change at the current revision. Saved estimates, provider forecasts or unavailable transit information cannot override fixed commitments. Existing trips keep their identifiers and trip timezone. Cross-zone commitments protect actual time intervals. Automatic multi-city sequencing and per-city day timezones remain future work.

A shared UTC-day PostgreSQL or SQLite ledger reserves budget before any planning model, place, or route matrix request. The unit is one millionth of a US dollar. It uses a conservative operator-approved ceiling per operation and does not refund timed-out, canceled or abandoned calls. The internal metrics endpoint reports reserved microdollars. Vendor bills and actual usage are different measurements and have not been reconciled in a live pilot.

## Verification

The integrated release passed 147 API tests on SQLite and 147 on PostgreSQL/PostGIS, 34 Playwright tests across desktop and mobile Edge profiles, TypeScript, and the Next.js production build. Coverage includes worker retries, stale approvals, failed-provider fallback, budget concurrency, private saved places, commitments across timezones, import approval, revision history and offline export. Tests used fixtures for external model and travel responses.

## Gate for the first live pilot

External adapters require explicit deployment configuration and per-run consent. Before enabling any provider, approve the service, input data scope, license and attribution rules, daily ceiling, per-call ceilings and test budget. Set these keys in the worker environment only, or the API process for embedded mode.

- `TRIPWEAVE_PROVIDER_DAILY_MAX_MICROS` for the shared conservative daily ceiling
- `TRIPWEAVE_MODEL_CALL_MAX_MICROS` for the model request, including the bounded response and configured model's maximum expected input charge
- `TRIPWEAVE_PLACE_CALL_MAX_MICROS` for each place lookup with the actual requested fields
- `TRIPWEAVE_ROUTE_ELEMENT_MAX_MICROS` for each matrix element. The worker reserves for the entire matrix.

A missing, invalid or exhausted ceiling degrades to local behavior. Confirm current billing rules and set provider-side limits as a separate backstop. After approval, measure held-out place match precision, dated opening coverage, routing accuracy, model success, latency and actual cost. The map still shows sample or user coordinates and never traces an inferred route. Hosted deployment and verification require separate approval and staging checks. [Managed release plan](release.md) · [Product and provider roadmap](product-evolution.md)
