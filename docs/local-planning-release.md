# Local planning and travel management

TripWeave can now take a first-time visitor from the public landing page to a private trip, a saved Lisbon brief, a reviewed draft, and a portable itinerary. The routes, data and tests described here run without a provider account.

## Try the workflows

1. Use **Plan your journey → Start a planning brief** and set the trip dates. In the studio choose interests, must-visits, pace and whether to protect arrival day. Group size and notes are stored for trip editors. They are reference fields in this release.
2. **Save brief and generate drafts** queues the existing durable worker. Real checkpoints show when it reads the brief, loads catalog places, builds options and validates them. Select an available pace and open its map preview. A fixed three-place sample catalog can produce fewer than three distinct options. The proposed visits have no assigned time or travel estimate. Only **Approve and add visits** changes the itinerary, and the latest application can be undone.
3. **Explore** offers search, city and category filters for the Lisbon and Chengdu starter catalog. Save places to a private shortlist or open a prefilled activity in an editable trip. Venue hours and travel times remain unknown.
4. **Import visits** accepts up to 40 tab-separated text rows. Use date, local start time (or a dash), duration in minutes and place name. An optional fifth column of `fixed` locks a timed visit on approval. Rows append to each day in the order supplied. Invalid dates, duplicate lines and hard schedule conflicts block approval. A small TSV or text file can be loaded into the same preview. Reservation emails and spreadsheet formats remain outside this import.
5. **Journey details** shows manually entered fixed transfers and reservations, and editor-only revision history. Enter departure/start and arrival/end dates, times and IANA timezones independently. The planner checks conflicts against the corresponding UTC interval. No bookings are made or inferred.
6. **Trip mode** can open a dedicated day view. Switch dates, inspect the next stop, open a known location, or download private HTML with trip revision, export time, activity notes and available commitments. The file is a snapshot and does not synchronize offline.

7. **Trip overview** links to individual days and dedicated pages for commitments, people, route stages, history and budget.
8. **Route & stages** assigns non-overlapping date ranges to saved destinations. Travelers can split dates evenly as a starting point and mark dates as travel or rest days. The scheduler leaves new visits unscheduled on those dates. For international transfers, add a fixed commitment with the actual start and end time zones.
9. **Journey history** shows up to 25 itinerary checkpoints, recorded before activity or proposal changes. Review a checkpoint against current constraints and confirm a restore to create a new revision. The audit list still includes older revisions. Older edits from before migration 0015 have audit records but cannot be reconstructed.
10. **Budget** records a target and up to 200 expenses in one supported currency. Expenses can be edited or removed. Amounts use integer minor units. Owners and editors can access the budget. A separate revision prevents concurrent budget writes from silently overwriting each other. Itinerary proposals do not include expenses.
11. **Settings** saves a display name, bio and default pace, currency and time zone. A profile export downloads the account email, saved preferences and bookmarked place IDs. Currency defaults to the saved preference when starting a budget. Pace defaults the Lisbon brief and timezone defaults manual trip creation.
12. **Explore** opens a dedicated sample place page with the sample coordinates, unknown opening-hours state and nearby catalog options. The bundled Belém street map uses [OpenStreetMap data](https://www.openstreetmap.org/copyright) and works without a paid provider request. Other locations use the coordinate view.

13. **AI planning** and **Schedule check** have dedicated trip pages. The AI workspace uses the same run history, validation and approval endpoint as the studio. Schedule check uses the full itinerary and offers a route comparison for the selected day when eligible.
14. **Commitments** supports category, location and private notes. A lodging entry represents a timed check-in window. Trip Mode and the downloaded private itinerary can include commitment details.

## Architecture and known limits

Alembic migrations 0009–0013 add saved briefs, worker checkpoints, starter proposals, account shortlists, budget reservations, import proposals and fixed commitments. Existing itinerary writes still use revision-checked transactions. Approval revalidates the proposed change at the current revision. Saved estimates, provider forecasts or unavailable transit information cannot override fixed commitments. Migrations 0014 through 0017 add private budget and account fields, itinerary checkpoints, trip stages and commitment details. Existing trips keep their identifiers and trip timezone. Cross-zone commitments protect actual time intervals. Destination stages protect travel and rest days from new automatic scheduling. Live intercity routing, automatic city sequencing and per-city time zones remain future work.

A shared UTC-day PostgreSQL or SQLite ledger reserves budget before any planning model, place, or route matrix request. The unit is one millionth of a US dollar. It uses a conservative operator-approved ceiling per operation and does not refund timed-out, canceled or abandoned calls. The internal metrics endpoint reports reserved microdollars. Vendor bills and actual usage are different measurements and have not been reconciled in a live pilot.

### Optional Lisbon weather

Trip Mode can show an upcoming Lisbon forecast at noon, with a six-hour precipitation amount when the source provides it. It displays only readings within a five-day window from a recently updated provider response. Weather provides context alongside the itinerary. The planner never schedules or moves a visit based on the forecast.

The adapter requires both Redis and an operator contact in the API environment via `TRIPWEAVE_MET_WEATHER_CONTACT`. Leave it unset to disable outbound weather calls. The shared cache honors the upstream expiry and conditional requests, with a minimum three-hour interval for the Lisbon location. Provider tests use a mocked response. [MET Norway terms](https://docs.api.met.no/doc/TermsOfService.html) · [Locationforecast documentation](https://docs.api.met.no/doc/locationforecast/HowTO.html)

## Verification

The atlas release passed 162 API tests on SQLite and 162 on PostgreSQL/PostGIS, 50 Playwright tests across desktop and mobile Edge profiles, TypeScript and the Next.js production build. The focused planning, model and weather run passed 54 tests. The local Docker stack upgraded to migration 0017. Paid model and routing responses use fixtures in automated tests. Forecast responses are mocked and the local stack leaves the weather provider disabled.

The browser checks cover the existing trip flows plus dedicated sign-in, saved budget edits, account export, protected travel days, authorized checkpoint restore, place details, the local basemap and dedicated planning and conflict views.

## Gate for the first live pilot

External adapters require explicit deployment configuration and per-run consent. Before enabling any provider, approve the service, input data scope, license and attribution rules, daily ceiling, per-call ceilings and test budget. Set these keys in the worker environment only, or the API process for embedded mode.

- `TRIPWEAVE_PROVIDER_DAILY_MAX_MICROS` for the shared conservative daily ceiling
- `TRIPWEAVE_MODEL_CALL_MAX_MICROS` for the model request, including the bounded response and configured model's maximum expected input charge
- `TRIPWEAVE_PLACE_CALL_MAX_MICROS` for each place lookup with the actual requested fields
- `TRIPWEAVE_ROUTE_ELEMENT_MAX_MICROS` for each matrix element. The worker reserves for the entire matrix.

A missing, invalid or exhausted ceiling degrades to local behavior. Confirm current billing rules and set provider-side limits as a separate backstop. After approval, measure held-out place match precision, dated opening coverage, routing accuracy, model success, latency and actual cost. The map shows sample or user coordinates over the bundled Belém basemap within its bounds. No map view traces an inferred route. Hosted deployment and verification require separate approval and staging checks. [Managed release plan](release.md) · [Product and provider roadmap](product-evolution.md)
