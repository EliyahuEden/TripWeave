# Modern Travel Atlas browser gallery

Browser captures from the working application, using an isolated guest account and a Lisbon fixture. The planning example contains a deliberately overlapping visit. The worker produced a timing proposal and the screen shows it awaiting approval. The expense and reservation are test entries.

| Reference | Desktop capture |
| --- | --- |
| 01 | [Landing page](cinematic-v2/01-hero-1440.webp) ([all pictures and recordings](cinematic-v2/)) |
| 02 | [Authentication](02-sign-in.webp) |
| 03 | [My Trips](03-library.webp) |
| 04 | [Create new trip](04-create.webp) |
| 05 | [Prompt intake](05-prompt-intake.webp) · [Brief confirmation](05-prompt-confirm.webp) · [Multi-city confirmation](05-multi-city-1440.webp) |
| 06 | [Trip overview](06-overview.webp) |
| 07 | [Three-panel studio](07-signature-1440.webp) · [In-studio proposal review](07-signature-proposal.webp) |
| 08 | [Destination discovery](08-discovery.webp) |
| 09 | [Place detail](09-place.webp) |
| 10 | [AI planning workspace](10-planner.webp) |
| 11 | [Chengdu draft comparison](11-chengdu-draft.webp) · [Lisbon alternatives](11-alternatives.webp) · [Saved schedules for a Kyoto fixture](11-saved-schedules.webp) |
| 12 | [Conflict inspector](12-conflicts.webp) |
| 13 | [Commitments](13-commitments.webp) |
| 14 | [People & sharing](14-sharing.webp) · [Group shortlist](14-group-shortlist.webp) |
| 15 | [Trip Mode](15-trip-mode.webp) |
| 16 | [Trip history](16-history.webp) |
| 17 | [Trip budget](17-budget.webp) |
| 18 | [Settings & account](18-settings.webp) |

## Responsive and exceptional states

| Capture | What to inspect |
| --- | --- |
| [390 px trip library](03-library-390.webp) | Trip creation, filters and saved journeys |
| [390 px studio](07-signature-390.webp) | Day navigation and List, AI and Map controls |
| [390 px full-screen map](07-signature-map.webp) | Focused map and travel estimate panel |
| [390 px multi-city confirmation](05-multi-city-390.webp) | Date allocation, time zones and candidate selection |
| [V3 Bucharest draft](v3-bucharest-1440.webp) | Numbered days, date confirmation and sharing before dates |
| [V3 Bucharest on mobile](v3-bucharest-390.webp) | Draft controls and the List, AI and Map views |
| [V3 Bucharest street map](v3-bucharest-streets.webp) | Live street tiles with a selected marker |
| [V3 Bucharest walking preview](v3-bucharest-walk.webp) | Live walking geometry, estimated duration and source attribution |
| [1024 px studio](07-signature-1024.webp) | Day editor and map with the assistant below |
| [390 px Trip Mode](15-trip-mode-390.webp) | Local clock, selected day, first scheduled stop and travel navigation |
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

To include the Firefox and WebKit engines, install the test browsers once and enable their projects before running the suite.

```powershell
npx.cmd --no-install playwright install firefox webkit
$env:TRIPWEAVE_CROSS_BROWSER = "1"
npm.cmd run test:e2e -- --project=firefox --project=webkit --workers=2
```

The **Verify** GitHub Actions workflow also accepts the **Include Firefox and WebKit in browser verification** input on a manual run. Pushes and pull requests keep the desktop and mobile Chromium projects.

To write captures for all 18 screens and four exceptional states, set `TRIPWEAVE_SCREENSHOTS` to your output directory. Run `npm.cmd run test:e2e -- atlas-design` for the desktop and phone projects. For another viewport, set `TRIPWEAVE_REVIEW_WIDTH` to `768` or `1024` and run `npm.cmd run test:e2e -- atlas-design --project=desktop`. The checks cover viewport fit, keyboard interaction, map selection and axe's automated WCAG 2.1 A/AA rules. The default suite also covers editing, approval, undo, collaboration and persistence.
