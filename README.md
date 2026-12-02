# TripWeave

TripWeave is a planning studio for building a multi-day itinerary around places, dates and scheduled commitments. The homepage includes an interactive Lisbon preview. Open the Lisbon or Chengdu sample, make a private copy, or start with your own dates and destinations.

Watch the [local walkthrough](docs/tripweave-demo.webm) or see the [verification coverage](docs/evaluation.md).

See the [local planning and travel management guide](docs/local-planning-release.md) for prompt-to-trip drafting in Lisbon and Chengdu, the sample place shortlist, import, fixed commitments, and Trip Mode. See the [planning safety review](docs/planning-audit.md) for provider configuration and data boundaries. See the [managed release plan](docs/release.md) for the Render recommendation, Lisbon provider evaluation, and hosted configuration. See the [architecture and roadmap](docs/architecture.md) for the schema, API design, validation and optimization approach, agent workflow, and remaining release gates.

## Run locally

### Docker Compose

Start Docker Desktop or a Linux Docker daemon, then run from the repository root.

```sh
docker compose up --build
```

Open [TripWeave](http://localhost:3000). The API exposes [OpenAPI docs](http://localhost:8000/docs) and a [readiness endpoint](http://localhost:8000/readyz). Compose runs the migration before starting the API and planner worker. It stores PostgreSQL data in a named volume and uses Redis to wake the planner. `docker compose down` stops the stack while keeping saved trips.

### Without Docker

Use Python 3.12 and Node.js 24. Run the following in PowerShell from the repository root.

```powershell
python -m venv .venv
.\.venv\Scripts\python -m pip install -r apps/api/requirements-dev.txt
Set-Location apps/api
..\..\.venv\Scripts\python -m alembic upgrade head
..\..\.venv\Scripts\python -m uvicorn tripweave.main:app --reload
```

In a second terminal from the repository root.

```powershell
Set-Location apps/web
npm.cmd ci
npm.cmd run dev
```

On macOS or Linux, use `.venv/bin/python`, `../../.venv/bin/python`, and `npm` in the corresponding commands. The local API writes SQLite data to `apps/api/tripweave.sqlite3` and starts an embedded planner worker by default. The browser gateway defaults to `http://127.0.0.1:8000`. Set `TRIPWEAVE_API_URL` on the web process to change it. Set `TRIPWEAVE_ORIGINS` on the API when serving the browser on another origin. Hosted HTTPS environments also require `TRIPWEAVE_SECURE_COOKIE=1` and a migrated PostgreSQL `DATABASE_URL`.

## Try the workflow

1. Open [TripWeave](http://localhost:3000) and choose **Plan your journey** or **Explore a sample**. Manual creation and sample copies start a private guest session when the environment allows it. In production, sign in to save private work. Open **My trips** to return to a saved itinerary. Legacy sample and trip links redirect to their stable routes.
2. Enter destinations, dates and an IANA timezone. Use **Trip details** to update them later.
3. Add places from the sample catalog or enter them manually. Add both coordinates to map a manual place.
4. Select a pin or timeline row to inspect the same stop. On mobile, use **List** and **Map** to switch views without losing your selection. Drag a row by its handle or use the row controls to reorder activities or move one to another day.
5. Refresh the page or open **My trips** to find saved work. Use **Save account** to keep your guest trips under an email/password login that can be used from another browser.
6. Use **Check schedule** to find timing conflicts and see which facts remain unverified.
7. If activities overlap, use **Preview timing changes** and review the diff. **Apply timing changes** saves the revision after checking it again. The repair preserves locked starts and reports missing hours and transit data.
8. In **Schedule check**, set **Daily limits** and open **Planning evidence** to enter dated hours or directional travel estimates from your own sources. Entries are labeled estimated and expire after 30 days.
9. Choose **Compare day route** to see whether reassigning unlocked activities to the existing start times saves transit. Supply current estimates for the existing route and any alternatives you want considered. The preview shows the estimated change and waits for approval.
10. In **Planning assistant**, try **Check the schedule**, **Fix overlaps for day 2**, or **Compare route for this day**. The local interpreter supports these planning commands and asks for clarification on other requests. Review the run’s tool trace and approve a current proposal if you want to apply it. Use **Build a relaxed plan** to propose start times for unscheduled visits on their existing days. The planner preserves commitments and leaves visits open when the evidence cannot support an insertion. **Undo proposal** restores the schedule when that proposal is still the latest trip change. Recent runs are private to the account that started them. **Allow external planning assistance when available** grants consent for that run. The standard setup uses local rules and the trace indicates when optional research is unavailable.
11. As a trip owner, open **People & sharing** to generate a one-time viewer or editor invitation. The recipient signs in and accepts the link. You can change a member’s role, remove access, or revoke unused invitations.
12. Use **Publish shared link** to create a separate read-only snapshot. The link can be opened without an account. Share links include the trip name, destinations, dates and scheduled stops. Private notes, location coordinates, members and planning history stay in the private trip. Copy links when they are created. A link generated on localhost is only reachable from the same machine. Replacing a shared link invalidates the old one. Archiving a trip revokes its shared link and pending invitations.
13. Open **Trip mode** for the next stop in the trip's timezone. **Download itinerary** saves an offline HTML copy with notes.

The map plots coordinates locally. The Chengdu catalog and scheduled example are illustrative. Hours, routing and travel durations are unknown. Local email/password and guest sessions are available for development. Public deployment requires the release controls in the architecture plan.

## Run checks

```powershell
Set-Location apps/api
..\..\.venv\Scripts\python -m pytest -q
Set-Location ../web
npm.cmd run build
npx.cmd playwright install chromium
npm.cmd run test:e2e
```

The browser tests start independent servers and a test SQLite database. Set `PLAYWRIGHT_CHANNEL=msedge` to use an existing Edge installation. Override conflicting test ports with `TRIPWEAVE_E2E_API_PORT` and `TRIPWEAVE_E2E_WEB_PORT`. The CI suite also runs the API tests against a dedicated PostgreSQL database. Use `TRIPWEAVE_TEST_DATABASE_URL` only with a disposable test database because the suite resets its schema.

Chengdu photo by Travel Coffee Book, CC0. [Photo source](https://commons.wikimedia.org/wiki/File:Anshun_Bridge_at_night.jpg).
