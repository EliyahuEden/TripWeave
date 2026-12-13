# TripWeave

[![Tests](https://github.com/EliyahuEden/TripWeave/actions/workflows/tests.yml/badge.svg)](https://github.com/EliyahuEden/TripWeave/actions/workflows/tests.yml)
![API tests](https://img.shields.io/badge/API%20tests-492%20passing-2f7de1)
![Browser tests](https://img.shields.io/badge/browser%20tests-208%20passing-2f7de1)
[![AI eval](https://img.shields.io/badge/AI%20eval-18%2F18%20mistakes%20caught-1fb5a8)](docs/evaluation.md)

TripWeave is a trip planner with an AI assistant that builds and edits real itineraries. You describe a trip in plain
words, such as "4 days in Lisbon in May, food and viewpoints, relaxed". The assistant searches Google Places for real
venues and checks opening hours, travel times and the weather. It then saves each day to a shared, editable timeline.
Every AI change passes the same checks a careful person would make: no invented places, no double bookings, no stop in
the wrong city, nothing on top of a locked booking. Each change can be undone. Once the trip starts, Trip mode works
offline on a phone. It shows the next stop, when to leave, the forecast, and what to do when you are running late.

**Live demo:** not deployed yet. See [Run locally](#run-locally).

## Architecture

```mermaid
flowchart LR
    subgraph Browser
        UI["Next.js app<br/>studio · plan page · Trip mode"]
        SW["Service worker<br/>offline Trip mode"]
    end
    UI --> GW["Next.js API gateway<br/>(same origin, streams)"]
    GW --> API["FastAPI<br/>routes/ · one module per area"]
    API --> DB[("PostgreSQL<br/>(SQLite in dev)")]
    API --> AI["Assistant loop<br/>tools + save checks"]
    AI --> OpenAI["OpenAI<br/>Responses API"]
    AI --> Places["Google Places"]
    AI --> Routes["Google Routes"]
    API --> MET["MET Norway<br/>weather"]
    API -. wake .-> Redis[(Redis)] -. wake .-> Worker["Planner worker"]
    Worker --> DB
    Budget{{"Daily spending cap<br/>provider_budget"}} -.- AI
    UI --> Tiles["OpenFreeMap tiles<br/>(MapLibre)"]
```

| Part | Where |
|---|---|
| Web app: studio, plan-from-a-prompt page, Trip mode, print view | [`apps/web/app`](apps/web/app) |
| API: auth, trips, versions, sharing, planning, places | [`apps/api/tripweave/routes`](apps/api/tripweave/routes) |
| AI assistant: loop, prompt, tools, save checks, gap filling | [`apps/api/tripweave/assistant*.py`](apps/api/tripweave) |
| Paid providers and their budget | `place_search.py`, `day_routes.py`, `assistant_model.py`, `provider_budget.py` |
| Evaluation harness | [`apps/api/evals`](apps/api/evals) |

## AI design

**A tool loop with four tools.** The assistant runs on the OpenAI Responses API and has four tools:

- `get_itinerary` reads the trip;
- `search_places` searches Google Places;
- `update_itinerary` saves changes;
- `reply` gives the answer the traveller sees.

The loop has a turn limit. A model that never replies is stopped and made to answer.

**The model can only add places it has found.** Search results reach the model as short references (`P1`, `P2`, …),
not as names it could retype. A save can only use those references. So every stop in the itinerary is a real Google
place, with its id, location, rating and hours.

**Every save is checked by code, not by the prompt.** Before anything is written, `assistant_update` and
`assistant_review` refuse or repair any change that:

- uses an unknown reference;
- adds the same place twice, or a place that is already in the trip;
- adds stops to two days at once;
- uses a day the trip does not have;
- puts a place far from that day's city;
- touches a locked booking;
- adds more than one hotel.

Overlapping times are moved apart, and times are put in clock order. A refusal goes back to the model as a reason it
can act on. After a save, the review reports closing days, long gaps, missing meals and the same dish twice, so the
model can fix them in its next round.

**Long trips are planned in parallel.** The trip is first outlined, with one area and theme per day. Then each day is
planned as its own turn, side by side, and can be undone on its own. Long empty stretches the model leaves in a day, and
a missing hotel, are filled from real search results.

**Cost is capped before each call.** Every OpenAI and Google call first reserves its cost against a daily cap stored in
the database. A model call reserves its maximum and gives back what its tokens did not use. When the cap is reached, the
assistant stops cleanly and keeps the edits it already made. With no keys set, the app still works without AI.

**Tested without the network.** Unit tests use fake providers. The browser tests that cover AI flows run against a local
stand-in for OpenAI, Google Places and Google Routes
([`fake-providers.py`](apps/web/tests/ai/fake-providers.py)). The [evaluation](docs/evaluation.md) runs 24 planning
cases in which the model makes known mistakes; all 18 mistakes are caught. It also scores how 25 trip requests are
read. A paid run with the real model saved 36 stops over 5 days, all real searched places with no schedule conflicts,
at about $0.60 of budget a day.

**Google's terms.** Google route data is shown only as text with a "Google Maps" credit, never drawn as lines on the
OpenStreetMap map. Each stop links out to Google Maps for directions.

## Run locally

### Docker Compose

```sh
docker compose up --build
```

Open [TripWeave](http://localhost:3000). The API serves [OpenAPI docs](http://localhost:8000/docs). Compose runs the
migrations, then starts the API and the planner worker. It also starts PostgreSQL and Redis.

### Without Docker

Use Python 3.12 and Node.js 24. From the repository root:

```sh
python -m venv .venv
.venv/Scripts/python -m pip install -r apps/api/requirements-dev.txt   # .venv/bin/python on macOS and Linux
cd apps/api && ../../.venv/Scripts/python -m alembic upgrade head
../../.venv/Scripts/python -m uvicorn tripweave.main:app --reload
```

In a second terminal:

```sh
cd apps/web && npm ci && npm run dev
```

The app runs without any keys. Sample trips, manual planning, the map and the schedule checks all work. To turn on the
AI assistant and live place search, put the OpenAI and Google settings in `apps/api/.env.local`, using
[`lisbon-pilot.env.example`](apps/api/lisbon-pilot.env.example) as the template, and set `TRIPWEAVE_ENV_FILE` to point at
it. Keep the spending cap (`TRIPWEAVE_PROVIDER_DAILY_MAX_MICROS`) low.

## Tests

```sh
# from apps/api
PYTHONIOENCODING=utf-8 ../../.venv/Scripts/python -m pytest -q        # 492 API tests
PYTHONPATH=. ../../.venv/Scripts/python evals/run_eval.py               # AI evaluation (free, no network)
# from apps/web
npx tsc --noEmit -p .
npm run build
npx playwright test          # 172 browser tests, no AI or Google
npm run test:e2e:ai          # 36 AI and Google flows against local fakes
```

CI runs all of these on every push.

Chengdu photo by Travel Coffee Book, CC0. [Photo source](https://commons.wikimedia.org/wiki/File:Anshun_Bridge_at_night.jpg).
