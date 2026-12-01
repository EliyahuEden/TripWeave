# Modern Travel Atlas browser gallery

Browser captures from the working application, using an isolated guest account and a Lisbon fixture. The planning example contains a deliberately overlapping visit. The worker produced a timing proposal and the screen shows it awaiting approval. The expense and reservation are test entries.

| Reference | Desktop capture |
| --- | --- |
| 01 | [Landing page](01-landing.webp) |
| 02 | [Authentication](02-sign-in.webp) |
| 03 | [My Trips](03-library.webp) |
| 04 | [Create new trip](04-create.webp) |
| 05 | [Trip onboarding](05-brief.webp) |
| 06 | [Trip overview](06-overview.webp) |
| 07 | [Itinerary studio](07-studio.webp) |
| 08 | [Destination discovery](08-discovery.webp) |
| 09 | [Place detail](09-place.webp) |
| 10 | [AI planning workspace](10-planner.webp) |
| 11 | [Trip alternatives](11-alternatives.webp) |
| 12 | [Conflict inspector](12-conflicts.webp) |
| 13 | [Commitments](13-commitments.webp) |
| 14 | [People & sharing](14-sharing.webp) |
| 15 | [Trip Mode](15-trip-mode.webp) |
| 16 | [Trip history](16-history.webp) |
| 17 | [Trip budget](17-budget.webp) |
| 18 | [Settings & account](18-settings.webp) |

## Responsive and exceptional states

| Capture | What to inspect |
| --- | --- |
| [390 px trip library](03-library-390.webp) | Trip creation, filters and saved journeys |
| [390 px studio](07-studio-390.webp) | Day rail and list/map switch |
| [390 px Trip Mode](15-trip-mode-390.webp) | Local clock, selected day, first scheduled stop and travel navigation |
| [768 px studio](07-studio-768.webp) | Tablet map and timeline |
| [1024 px planning workspace](10-planner-1024.webp) | Request, tool count and approval boundary |
| [Library states and long trip overview](library-states.webp) | Loading, unavailable service, empty library and a 100-character trip name |

Widths are CSS pixels. The mobile capture uses device pixel scaling. City and place photographs are attributed on the application's Photography page.

## Reproduce the review

Start the local workspace from the repository root with `docker compose up -d --build`. Open [TripWeave](http://localhost:3000) or the [Lisbon sample](http://localhost:3000/samples/lisbon).

The browser suite starts its own FastAPI and Next.js servers against a separate SQLite database. Follow the Python virtual environment and web dependency setup in the [project README](../../README.md). Run the following in PowerShell from the repository root.

```powershell
Set-Location apps/web
npm.cmd ci
npm.cmd run build
npm.cmd run typecheck
$env:PLAYWRIGHT_CHANNEL = "msedge"
npm.cmd run test:e2e -- --workers=3
```

To write captures for all 18 screens and four exceptional states, set `TRIPWEAVE_SCREENSHOTS` to your output directory. Run `npm.cmd run test:e2e -- atlas-design` for the desktop and phone projects. For another viewport, set `TRIPWEAVE_REVIEW_WIDTH` to `768` or `1024` and run `npm.cmd run test:e2e -- atlas-design --project=desktop`. The checks cover viewport fit, keyboard interaction, map selection and axe's automated WCAG 2.1 A/AA rules. The default suite also covers editing, approval, undo, collaboration and persistence.
