"""The trip outline: look at everything a city offers first, then give each day one area and a theme.

Planning day by day, the model only ever sees the days already saved, so it picks areas as it goes and the trip
zigzags across the city. The outline runs once before the days are filled:

1. A handful of Google searches per city run in parallel (top sights plus the traveller's interests), so the
   traveller sees real places within seconds.
2. The places are scored for popularity (rating weighted by how many people rated it) and grouped into map areas.
3. One model call, with more reasoning, assigns areas and must-see places to days.

The outline is saved as an assistant message. Only place ids and the model's own titles describe the days in it;
the place cards beside them are the same ones every assistant answer keeps.
"""

import json
import math
import os
import re
import unicodedata
from collections.abc import Callable, Iterator
from concurrent.futures import ThreadPoolExecutor
from difflib import SequenceMatcher

from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session

from . import assistant, day_checks, day_routes, itinerary_edits, place_search, provider_budget, trips
from .models import AssistantMessage, Trip
from .provider_http import ProviderUnavailable

OUTLINE_SECONDS = 90.0
SEARCH_LIMIT = 20
CITY_RADIUS_METERS = 20_000
MIN_REVIEWS = 30           # fewer ratings than this says too little about how good a place is
PLACES_PER_DAY = 7         # how many candidates per day of the city go to the model
MAX_POOL = 60
MAX_PLACES_PER_DAY = 5     # sights an outline day may fix in advance; meals and extras come later
MAX_MUST_SEE_PER_DAY = 3
DAY_TRIP_MIN_REVIEWS = 500   # a place worth a day of driving is known by many people
DAY_TRIP_POOL = 10
MAX_QUERIES = 12           # searches per city: the base ones, then one for each interest and theme the traveller picked

# What every city is searched for, then extra searches for what the traveller likes.
BASE_QUERIES = [
    ("top tourist attractions", "attraction"),
    ("famous landmarks", None),
    ("best museums", "museum"),
    ("parks and gardens", "park"),
    ("famous markets and shopping streets", None),
    ("viewpoints and observation decks", None),
    # Neighbourhoods give the outline enough distinct areas: without them a week runs out of central days.
    ("best neighborhoods to explore", None),
    ("famous districts and historic streets", None),
]
INTEREST_QUERIES = {
    "Food": ("famous food markets and food streets", None),
    "Culture": ("historic temples, shrines and old quarters", None),
    "Nature": ("nature walks and scenic spots", None),
    "Shopping": ("best shopping districts", None),
    "Sightseeing": ("must see sights", "attraction"),
    "Nightlife": ("nightlife areas and live music", "nightlife"),
    "Entertainment": ("entertainment and shows", None),
    "Scenic views": ("best sunset views", None),
    "Adventure": ("outdoor activities and adventures", None),
    "Relaxation": ("hot springs, spas and quiet gardens", None),
    "Christmas markets": ("christmas markets", None),
    "Day trips": ("waterfalls, national parks and natural wonders near the city", None),
}

INSTRUCTIONS = """You are TripWeave's trip planner. You get a trip (its days, each day's city and the traveller's
preferences) and, for each city, real places found on Google Maps grouped into map areas. Each place has a
popularity score (its rating weighted by how many people rated it) and the traveller interests it matches.

Write the trip outline by calling reply once:
- Give every day one area (or two neighbouring areas) of its city, so the day's walks stay short. Different days
  cover different parts of the city; never send two days to the same area unless the city is small.
- Choose 2-5 sights per day from that day's areas, by place_refs. Prefer the most popular places and the ones that
  match the traveller's interests; balance a day (a landmark, a museum or temple, a park or viewpoint, a market).
- The most famous sights of a city come first: put them on the earliest days that cover their area, and spread them
  so each day has a highlight. Leave out places that are minor, repetitive (a third similar shrine) or far from
  every other place, and say briefly in left_out what you skipped and why.
- must_see: if a sight the city is famous for is missing from the list, name it (its proper name) on the day whose
  area it belongs to, at most 3 per day. Use this when the list runs short of good areas: a week in a big city has
  more famous neighbourhoods than any search returns. Never name restaurants; meals are planned later.
- Every day has at least two sights in one walkable area. Never build a day around one park or sight far from the
  centre; a quieter day is a calm central neighbourhood with a garden, not a long trip to the city's edge. The one
  exception is a day trip (next point).
- Day trips: when the list has "Day-trip areas" (the traveller likes waterfalls, national parks or other nature a drive
  from the city), give ONE day to ONE of those areas: 2-4 places from that same area, a title that says it is a day trip
  ("Golden Circle day trip"), only on a day of the city the area is listed under, and never the first or last day of
  that city's stay (those days arrive or leave). Every other day stays in the city. Never mix a day-trip area with city areas on one day. Pick the area with the best-known places.
- Interests: every interest of the traveller gets at least one real pick on some day (shopping: a shopping district such
  as Ginza or Akihabara, not a mall corridor; food: a market or food street). Where the list has none for an interest,
  name one in must_see. Meals themselves are planned later, so don't spend a day's sights on restaurants.
- Observation decks and tall-tower views: at most 2 in the whole trip (3 for a trip of 7 days or more), each on a day
  whose area it belongs to. Choose other kinds of views (a hill shrine, a garden, a riverside) for the rest.
- Skip stops that are only a corridor of shops, a station mall, or a gate or statue beside a sight that is already
  there: they are part of that sight's visit.
- Pace: relaxed 2-3 sights a day, balanced 3-4, packed 4-5. Leave room for meals and a café.
- A travel day between cities gets the arrival city's central area and lighter plans.
- title: the area names and theme in a few words ("Asakusa & Ueno: old Tokyo"). theme: one sentence on why the
  day works. summary: two sentences on how the trip is laid out. Use plain words, no invented facts about places."""

OUTLINE_SCHEMA = {
    "type": "object", "additionalProperties": False, "required": ["summary", "days", "left_out"],
    "properties": {
        "summary": {"type": "string"},
        "left_out": {"type": "string"},
        "days": {"type": "array", "items": {
            "type": "object", "additionalProperties": False,
            "required": ["day", "title", "area", "theme", "place_refs", "must_see"],
            "properties": {
                "day": {"type": "integer"}, "title": {"type": "string"}, "area": {"type": "string"},
                "theme": {"type": "string"}, "place_refs": {"type": "array", "items": {"type": "string"}},
                "must_see": {"type": "array", "items": {"type": "string"}},
            },
        }},
    },
}
TOOLS = [{"type": "function", "name": "reply", "strict": True,
          "description": "The trip outline. Call it once.", "parameters": OUTLINE_SCHEMA}]


def popularity(place: place_search.PlaceCandidate) -> float:
    """Rating weighted by the number of ratings: 4.6 from 80,000 people beats 5.0 from 12."""
    if place.rating is None or not place.rating_count:
        return 0.0
    return round(place.rating * math.log10(1 + place.rating_count), 1)


def queries(preferences: dict) -> list[tuple[str, str | None]]:
    likes = [*(preferences.get("interests") or []), *(preferences.get("themes") or [])]
    extra = [INTEREST_QUERIES[like] for like in likes if like in INTEREST_QUERIES]
    found = list(dict.fromkeys([*BASE_QUERIES, *extra]))[:MAX_QUERIES]
    # The cap would cut it behind the interests, and without it the outline never sees a place outside the city.
    trip_query = INTEREST_QUERIES["Day trips"]
    if "Day trips" in likes and trip_query not in found:
        found[-1] = trip_query
    return found


def _meters(a: tuple[float, float], b: tuple[float, float]) -> float:
    lat = math.radians((a[0] + b[0]) / 2)
    return math.hypot((a[0] - b[0]) * 111_320, (a[1] - b[1]) * 111_320 * math.cos(lat))


def areas(points: list[tuple[float, float]], count: int) -> list[int]:
    """Group places into `count` map areas (k-means, seeded from the first point and then the farthest ones).

    Deterministic, so the same places always give the same areas. Returns each point's area index.
    """
    if not points:
        return []
    count = max(1, min(count, len(points)))
    centers = [points[0]]
    while len(centers) < count:
        centers.append(max(points, key=lambda point: min(_meters(point, center) for center in centers)))
    groups = [0] * len(points)
    for _ in range(12):
        groups = [min(range(len(centers)), key=lambda index: _meters(point, centers[index])) for point in points]
        moved = []
        for index, center in enumerate(centers):
            members = [point for point, group in zip(points, groups) if group == index]
            moved.append((sum(p[0] for p in members) / len(members), sum(p[1] for p in members) / len(members))
                         if members else center)
        if moved == centers:
            break
        centers = moved
    return groups


def _city_days(trip: dict) -> dict[str, list[int]]:
    found: dict[str, list[int]] = {}
    for day in trip["days"]:
        if day["city"]:
            found.setdefault(day["city"], []).append(day["day"])
    return found


def gather(turn: "assistant.Turn", trip: dict, engine: Engine) -> dict[str, list[place_search.PlaceCandidate]]:
    """Every city's candidate places, searched in parallel. Budget is reserved for every search first, in one go,
    because reserving from many threads at once would contend for the same budget row."""
    provider = turn.places_provider
    jobs = []
    for city in _city_days(trip):
        center = assistant._city_point(city)
        point = place_search.Point(latitude=center.latitude, longitude=center.longitude) if center else None
        for query, kind in queries(trip["trip"]["preferences"]):
            text = f"{query} in {city}"[:120]
            jobs.append((city, place_search.PlaceSearch(query=text, kind=kind, limit=SEARCH_LIMIT,
                                                        radius_meters=CITY_RADIUS_METERS), point))
    provider_budget.reserve(engine, place_search.SEARCH_COST, len(jobs))

    def run(job):
        city, request, point = job
        try:
            return city, place_search.search(provider, request, point, lambda _key: None)
        except ProviderUnavailable:
            return city, []

    found: dict[str, list[place_search.PlaceCandidate]] = {}
    with ThreadPoolExecutor(max_workers=min(8, len(jobs) or 1)) as pool:
        for city, places in pool.map(run, jobs):
            found.setdefault(city, []).extend(places)
    return found


def choose(places: list[place_search.PlaceCandidate], days: int, center: tuple[float, float] | None,
           likes: set[str]) -> list[place_search.PlaceCandidate]:
    """The candidates worth a model's attention: sights (not meals or hotels), near the city, well rated, best first."""
    seen, kept = set(), []
    for place in places:
        if place.provider_id in seen or place.category in ("Food", "Stay"):
            continue
        if center and _meters(center, (place.latitude, place.longitude)) > assistant.FAR_FROM_CITY_METERS:
            continue
        seen.add(place.provider_id)
        kept.append(place)
    rated = [place for place in kept if (place.rating_count or 0) >= MIN_REVIEWS] or kept
    rated.sort(key=lambda place: (popularity(place) + (3 if place.category in likes else 0)), reverse=True)
    return rated[:min(MAX_POOL, max(12, days * PLACES_PER_DAY))]


def outlying(places: list[place_search.PlaceCandidate], center: tuple[float, float] | None) -> list[place_search.PlaceCandidate]:
    """The best well-known places a drive from the city (waterfalls, hot springs, national parks) for a day-trip trip.

    Only for trips that like them: they sit beyond the city's own radius and would otherwise be cut by `choose`."""
    if not center:
        return []
    seen, kept = set(), []
    for place in places:
        distance = _meters(center, (place.latitude, place.longitude))
        if (place.provider_id in seen or place.category in ("Food", "Stay") or (place.rating_count or 0) < DAY_TRIP_MIN_REVIEWS
                or not assistant.DAY_TRIP_FROM_METERS < distance <= assistant.DAY_TRIP_METERS):
            continue
        seen.add(place.provider_id)
        kept.append(place)
    return sorted(kept, key=popularity, reverse=True)[:DAY_TRIP_POOL]


DriveTime = Callable[[tuple[float, float], place_search.PlaceCandidate], int | None]


def drive_note(places: list[place_search.PlaceCandidate], center: tuple[float, float], drive: DriveTime | None = None) -> str:
    """What the drive means for the day: how long it takes each way, so the stops start later and end earlier.

    `drive` gives Google's drive time from the city to the day's main place when routing is on; without it (or when it
    has no answer) a straight-line distance stretched for roads at a country road speed, and the note says so."""
    km = sum(_meters(center, (place.latitude, place.longitude)) for place in places) / max(1, len(places)) / 1000
    real = drive(center, places[0]) if drive and places else None
    minutes = real or day_checks.drive_minutes(km * 1000)
    first = min(10 * 60, 8 * 60 + (minutes + 29) // 30 * 30)
    last = day_checks.day_trip_last_end(km * 1000, real)
    clock = lambda total: f"{total // 60:02d}:{total % 60:02d}"
    source = "by Google Maps" if real else "a straight-line estimate"
    return (f" The drive is about {minutes // 60} h {minutes % 60:02d} min each way from the city ({source}): the first stop starts "
            f"no earlier than {clock(first)} and the last one ends by {clock(last)}, so the way back is not at night.")


def google_drive(turn: "assistant.Turn") -> DriveTime | None:
    """Google's drive time for a day trip, charged to the routes budget; None when routing is off. A failure or a spent
    budget gives no answer, so that day falls back to the estimate."""
    provider = turn.routes_provider
    if provider is None:
        return None

    def drive(center: tuple[float, float], place: place_search.PlaceCandidate) -> int | None:
        try:
            found = day_routes.drive_time(provider, day_routes.Stop(id="city", latitude=center[0], longitude=center[1]),
                                          day_routes.Stop(id=place.provider_id, latitude=place.latitude, longitude=place.longitude),
                                          lambda key, count=1: provider_budget.reserve(turn.engine, key, count))
        except (ProviderUnavailable, provider_budget.DailyLimitReached):
            return None
        return found.minutes if found else None
    return drive


def stay_middle(day: int, total: int, day_cities: dict[int, str] | None, city: str | None = None) -> bool:
    """A day with a night in the same city before and after it: not the day of arrival or departure, not a day that moves
    between cities, and (given `city`) a day in that city. Only such a day has room for a long drive out and back."""
    if not 1 < day < total:
        return False
    if not day_cities:
        return True
    here = day_cities.get(day)
    return bool(here) and day_cities.get(day - 1) == here == day_cities.get(day + 1) and (city is None or here == city)


def settle_day_trips(plan: dict, outlying_areas: dict[str, str], pool: dict[str, place_search.PlaceCandidate] | None = None,
                     centers: dict[int, tuple[float, float]] | None = None, day_cities: dict[int, str] | None = None,
                     area_cities: dict[str, str] | None = None, drive: "DriveTime | None" = None) -> list[int]:
    """Make every day all city or all day trip, and keep the day trips to one in three days.

    A day trip keeps only the places of its main area (a drive to two far places in opposite directions is no day), and its
    title says so, because the planner reads that. `outlying_areas` maps a ref to its day-trip area; on a trip to several
    cities `day_cities` and `area_cities` keep each area to a day in its own city (a Rome drive on a Florence day is
    dropped). Returns the day trips."""
    taken, found = 0, []
    allowed = max(1, len(plan["days"]) // 3)
    for day in plan["days"]:
        refs = day["place_refs"]
        far = [ref for ref in refs if ref in outlying_areas]
        if not far:
            continue
        # Never two long drives in a row, never the day of arrival or departure, and only from the city the day is in.
        spaced = not found or day["day"] - found[-1] > 1
        main = max(set(outlying_areas[ref] for ref in far), key=[outlying_areas[ref] for ref in far].count)
        home = (area_cities or {}).get(main)
        if len(far) * 2 > len(refs) and taken < allowed and spaced and stay_middle(day["day"], len(plan["days"]), day_cities, home):
            day["place_refs"] = [ref for ref in far if outlying_areas[ref] == main][:MAX_PLACES_PER_DAY]
            day["must_see"] = []
            if "day trip" not in day["title"].casefold():
                day["title"] = f"Day trip: {day['title']}"[:90]
            if pool and centers and day["day"] in centers:
                day["theme"] = (day["theme"] + drive_note([pool[ref] for ref in day["place_refs"]], centers[day["day"]], drive))[:600]
            taken += 1
            found.append(day["day"])
        else:
            day["place_refs"] = [ref for ref in refs if ref not in outlying_areas]
    return found


def backfill_empty_days(plan: dict, pool: dict[str, place_search.PlaceCandidate], outlying: set[str], had: set[int]) -> list[int]:
    """A day that had places and lost them all gets the best-known unused ones of the city, close together, and a title that says so.

    A day the model left empty is left to the day's own planning. This happens when the model planned two day trips (one is allowed) and the second lost all its far places: it would
    keep a title about a drive and nothing to do. Returns the days it filled."""
    filled = []
    for day in plan["days"]:
        if day["place_refs"] or day["day"] not in had:
            continue
        used = {ref for other in plan["days"] for ref in other["place_refs"]}
        options = sorted((ref for ref, place in pool.items() if ref not in used and ref not in outlying
                          and not day_checks.is_view_deck(place.name)), key=lambda ref: popularity(pool[ref]), reverse=True)
        if not options:
            continue
        first = pool[options[0]]
        near = [ref for ref in options[1:] if _meters((first.latitude, first.longitude), (pool[ref].latitude, pool[ref].longitude))
                <= SPARE_RADIUS_METERS]
        day["place_refs"] = [options[0], *near[:MAX_PLACES_PER_DAY - 1]][:MAX_PLACES_PER_DAY]
        day["title"] = f"More of the city: {first.name} and nearby"[:90]
        day["theme"] = "The city's other best-known places, kept close together so the day stays walkable."
        day["must_see"] = []
        filled.append(day["day"])
    return filled


def force_day_trip(plan: dict, pool: dict[str, place_search.PlaceCandidate], outlying_areas: dict[str, str],
                   centers: dict[int, tuple[float, float]] | None = None, day_cities: dict[int, str] | None = None,
                   area_cities: dict[str, str] | None = None, drive: DriveTime | None = None) -> int | None:
    """When the traveller likes day trips and the model planned none, the middle day becomes a day trip to the best-known area.

    The model is asked to do this itself, but a city-only outline is the easy answer, and the nature the traveller asked
    for lives outside the city. Returns the day it changed, or None."""
    days = len(plan["days"])
    if not outlying_areas or days < 3 or any(day["title"].startswith("Day trip") for day in plan["days"]):
        return None
    best: dict[str, list[str]] = {}
    for ref, label in outlying_areas.items():
        best.setdefault(label, []).append(ref)
    top = {label: sorted(refs, key=lambda ref: popularity(pool[ref]), reverse=True)[:4] for label, refs in best.items()}
    # The best-known area whose city has a day with room for it, on the middle such day of that stay.
    for label in sorted(top, key=lambda name: sum(popularity(pool[ref]) for ref in top[name]), reverse=True):
        free = [number for number in range(1, days + 1) if stay_middle(number, days, day_cities, (area_cities or {}).get(label))]
        if free:
            break
    else:
        return None
    day = plan["days"][free[(len(free) - 1) // 2] - 1]
    day["place_refs"] = top[label]
    day["must_see"] = []
    day["title"] = f"Day trip: {pool[top[label][0]].name} and nearby"[:90]
    day["area"] = label
    day["theme"] = "A drive out of the city to the best-known places of this kind, with the day built around them."
    if centers and day["day"] in centers:
        day["theme"] += drive_note([pool[ref] for ref in day["place_refs"]], centers[day["day"]], drive)
    return day["day"]


def _line(ref: str, place: place_search.PlaceCandidate, likes: set[str]) -> str:
    parts = [ref, place.name, place.category or place.kind]
    if place.rating is not None:
        parts.append(f"{place.rating:.1f} from {place.rating_count or 0:,} ratings")
    parts.append(f"popularity {popularity(place)}")
    if place.category in likes:
        parts.append("matches interests")
    if place.summary:
        parts.append(place.summary[:90])
    return " | ".join(parts)


def _card(place: place_search.PlaceCandidate, source: str) -> dict:
    return place.model_dump(mode="json", exclude={"weekly_windows", "wheelchair_entrance"}) | {"source": source}


def run(engine: Engine, trip_id: str, actor_id: str, model: "assistant.ChatModel",
        places: place_search.PlacesProvider, *, charge: Callable[[], None] | None = None) -> Iterator[dict]:
    """Stream the outline: progress steps, the candidate places as soon as they are found, then the saved message."""
    if trip_id in assistant._active_trips or not (owner := assistant.assistant_job.acquire(engine, trip_id)):
        yield {"type": "error", "message": "The assistant is still working on this trip. Wait for it to finish, then ask again."}
        return
    assistant._active_trips.add(trip_id)
    try:
        yield from _run(engine, trip_id, actor_id, model, places, charge or (lambda: provider_budget.reserve(engine, assistant.CALL_COST)))
    finally:
        assistant._active_trips.discard(trip_id)
        assistant.assistant_job.release(engine, trip_id, owner)


def _run(engine, trip_id, actor_id, model, places, charge) -> Iterator[dict]:
    turn = assistant.Turn(engine, trip_id, actor_id, places)
    turn.use_outline = False
    with Session(engine, expire_on_commit=False) as db:
        turn.load_history(db)
        trip_row = db.get(Trip, trip_id)
        cities = ", ".join(trips.destination_names(db, trip_row))
        day_count = len(itinerary_edits.trip_days(db, trip_row))
        question = AssistantMessage(trip_id=trip_id, actor_id=actor_id, role="user", created_at=trips.now(),
                                    content={"text": f"Outline my {day_count}-day trip to {cities}: one area and theme per day."})
        db.add(question)
        db.commit()
    yield {"type": "user", "message": assistant.view(question)}
    trip = assistant._get_itinerary(turn)
    likes = set(trip["trip"]["preferences"].get("interests") or [])
    yield {"type": "step", "label": f"Finding the best of {cities}"}
    try:
        found = gather(turn, trip, engine)
    except provider_budget.DailyLimitReached:
        yield {"type": "error", "message": "The AI assistant is paused until tomorrow (daily limit reached)."}
        return
    except ProviderUnavailable:
        yield {"type": "error", "message": "Place search is unavailable right now. Try again in a moment."}
        return

    city_days = _city_days(trip)
    lines, pool_cards, by_ref = [], [], {}
    day_trips = "Day trips" in (trip["trip"]["preferences"].get("themes") or []) and len(trip["days"]) >= 3
    outlying_areas: dict[str, str] = {}
    area_cities: dict[str, str] = {}
    day_cities = {day["day"]: day["city"] for day in trip["days"] if day["city"]}
    for city, numbers in city_days.items():
        center = assistant._city_point(city)
        chosen = choose(found.get(city, []), len(numbers), (center.latitude, center.longitude) if center else None, likes)
        groups = areas([(place.latitude, place.longitude) for place in chosen], max(2, min(8, len(numbers) + 1)))
        lines.append(f"\nCity: {city} (days {', '.join(map(str, numbers))})")
        for index in sorted(set(groups)):
            members = [place for place, group in zip(chosen, groups) if group == index]
            lines.append(f"Area {city[:12]}-{index + 1} ({len(members)} places):")
            for place in members:
                card = _card(place, places.name)
                ref = turn.remember(card, assistant._ref_from_card(card))
                by_ref[ref] = place
                lines.append("  " + _line(ref, place, likes))
                pool_cards.append(turn.cards[ref] | {"area": f"{city}-{index + 1}", "popularity": popularity(place)})
        # Only a stay with a full day between arriving and leaving has room for a drive out and back.
        room = any(stay_middle(number, len(trip["days"]), day_cities, city) for number in numbers)
        far = outlying(found.get(city, []), (center.latitude, center.longitude)) if day_trips and center and room else []
        if far:
            lines.append(f"\nDay-trip areas from {city} (each is a drive; use at most one as a whole day trip):")
            far_groups = areas([(place.latitude, place.longitude) for place in far], min(3, len(far)))
            for index in sorted(set(far_groups)):
                members = [place for place, group in zip(far, far_groups) if group == index]
                label = f"{city}-trip-{index + 1}"
                area_cities[label] = city
                km = round(sum(_meters((center.latitude, center.longitude), (place.latitude, place.longitude)) for place in members)
                           / len(members) / 1000)
                lines.append(f"Day-trip area {label} ({len(members)} places, about {km} km from {city}):")
                for place in members:
                    card = _card(place, places.name)
                    ref = turn.remember(card, assistant._ref_from_card(card))
                    by_ref[ref] = place
                    outlying_areas[ref] = label
                    lines.append("  " + _line(ref, place, likes))
                    pool_cards.append(turn.cards[ref] | {"area": label, "popularity": popularity(place)})
    if not by_ref:
        yield {"type": "error", "message": "No places were found for this trip. Try again in a moment."}
        return
    pool_cards.sort(key=lambda card: card["popularity"], reverse=True)
    yield {"type": "pool", "places": pool_cards[:24], "count": len(pool_cards), "areas": len({c["area"] for c in pool_cards})}
    yield {"type": "step", "label": f"Grouping {len(pool_cards)} places into day plans"}

    brief = {key: trip["trip"][key] for key in ("name", "start_date", "end_date", "preferences", "brief")}
    days = [{"day": day["day"], "date": day["date"], "weekday": day["weekday"], "city": day["city"]} for day in trip["days"]]
    items = [{"role": "user", "content": json.dumps({"trip": brief, "days": days}, ensure_ascii=False) + "\n" + "\n".join(lines)}]
    thinker = model.with_effort(os.getenv("TRIPWEAVE_OPENAI_OUTLINE_EFFORT", "medium")) if hasattr(model, "with_effort") else model
    try:
        charge()
        output, usage = thinker.respond(INSTRUCTIONS, items, TOOLS, True, OUTLINE_SECONDS)
    except provider_budget.DailyLimitReached:
        yield {"type": "error", "message": "The AI assistant is paused until tomorrow (daily limit reached)."}
        return
    except ProviderUnavailable:
        yield {"type": "error", "message": "The assistant is unavailable right now. Try again in a moment."}
        return
    call = next((item for item in output if item.get("type") == "function_call" and item.get("name") == "reply"), None)
    try:
        raw = json.loads(call.get("arguments") or "{}") if call else {}
    except ValueError:
        raw = {}
    plan = clean(raw, len(trip["days"]), set(by_ref))
    centers = {day["day"]: (point.latitude, point.longitude) for day in trip["days"] if day["city"]
               and (point := assistant._city_point(day["city"]))}
    drive = google_drive(turn)
    had_places = {day["day"] for day in plan["days"] if day["place_refs"]}
    settle_day_trips(plan, outlying_areas, by_ref, centers, day_cities, area_cities, drive)
    if day_trips:
        force_day_trip(plan, by_ref, outlying_areas, centers, day_cities, area_cities, drive)
    backfill_empty_days(plan, by_ref, set(outlying_areas), had_places)
    cover_interests(plan, by_ref, [*(trip["trip"]["preferences"].get("interests") or []),
                                   *(theme for theme in trip["trip"]["preferences"].get("themes") or [] if theme not in NO_PICK_THEMES)],
                    set(outlying_areas))
    yield {"type": "step", "label": "Adding well-known sights the search missed"}
    seed_interests(turn, plan, by_ref, trip, engine)
    _add_must_sees(turn, plan, trip, engine)
    cap_decks(plan, turn.cards)
    dropped = dedupe_landmarks(plan, turn.cards)
    add_spares(plan, by_ref)
    promote_spares(plan, dropped)

    content = message_content(turn, plan, assistant.outline_fit(trip["days"]), model.name, usage)
    with Session(engine, expire_on_commit=False) as db:
        answer = assistant.save_answer(db, trip_id, actor_id, content, None, None)
        db.commit()
    yield {"type": "message", "message": assistant.view(answer)}


def clean(raw: dict, day_count: int, refs: set[str]) -> dict:
    """The model's outline, kept to real days and refs: every day once, every place on one day only."""
    used: set[str] = set()
    days = {}
    for entry in raw.get("days") or [] if isinstance(raw, dict) else []:
        if not isinstance(entry, dict) or type(entry.get("day")) is not int or not 1 <= entry["day"] <= day_count:
            continue
        if entry["day"] in days:
            continue
        listed = entry.get("place_refs")
        chosen = [ref for ref in dict.fromkeys(listed if isinstance(listed, list) else []) if isinstance(ref, str) and ref in refs
                  and ref not in used][:MAX_PLACES_PER_DAY]
        used.update(chosen)
        named = entry.get("must_see")
        must = [str(name).strip()[:80] for name in (named if isinstance(named, list) else []) if str(name).strip()][:MAX_MUST_SEE_PER_DAY]
        days[entry["day"]] = {"day": entry["day"], "title": str(entry.get("title") or "")[:90].strip() or f"Day {entry['day']}",
                              "area": str(entry.get("area") or "")[:80].strip(), "theme": str(entry.get("theme") or "")[:300].strip(),
                              "place_refs": chosen, "must_see": must}
    ordered = [days.get(number) or {"day": number, "title": f"Day {number}", "area": "", "theme": "", "place_refs": [], "must_see": []}
               for number in range(1, day_count + 1)]
    return {"summary": str(raw.get("summary") or "")[:600] if isinstance(raw, dict) else "",
            "left_out": str(raw.get("left_out") or "")[:600] if isinstance(raw, dict) else "", "days": ordered}


FOOD_PLACE = re.compile(r"\b(market|food (street|hall|alley|court)|yokoch[oō]|arcade|depachika|izakaya (street|alley))\b", re.IGNORECASE)
MALL = day_checks.MALL
# What a missing interest is searched for by name, so it lands on a famous district and not on the first shop.
DISTRICT_QUERIES = {"Shopping": "famous shopping district or street", "Food": "famous food market or food street",
                    "Nightlife": "famous nightlife district", "Culture": "famous historic old town district"}
SPARES_PER_DAY = 4
# Not a kind of place: day trips have their own day and Christmas markets are seasonal.
NO_PICK_THEMES = {"Day trips", "Christmas markets"}
SPARE_RADIUS_METERS = 2500


# Places have no Relaxation category, so a spa or hot spring is told apart by its name.
SPA_PLACE = re.compile(r"\b(spa|lagoon|hot springs?|geothermal|thermal|baths?|onsen|hammam|sauna)\b", re.IGNORECASE)


def covers(place: place_search.PlaceCandidate, like: str) -> bool:
    """Whether a place is a real pick for an interest. Meals are planned later, so Food means a market or food street."""
    if like == "Food":
        return bool(FOOD_PLACE.search(place.name))
    if like == "Shopping":
        return place.category == like and not MALL.search(place.name)
    if like == "Relaxation":
        return bool(SPA_PLACE.search(place.name))
    return place.category == like


def _card_popularity(card: dict) -> float:
    rating, count = card.get("rating"), card.get("rating_count")
    return rating * math.log10(1 + count) if rating and count else 0.0


def cap_decks(plan: dict, cards: dict[str, dict]) -> list[str]:
    """Keep observation decks to the trip's cap: after it, the least popular ones are dropped from their days.

    A deck costs a ticket and a clear sky, and a fourth in a week is the same view again. The model is asked to keep
    to the cap; this is what holds it when it doesn't. Returns the names it dropped."""
    decks = [(day, ref) for day in plan["days"] for ref in day["place_refs"]
             if ref in cards and day_checks.is_view_deck(cards[ref]["name"])]
    cap = day_checks.deck_cap(len(plan["days"]))
    dropped = []
    for day, ref in sorted(decks, key=lambda pair: _card_popularity(cards[pair[1]]), reverse=True)[cap:]:
        day["place_refs"].remove(ref)
        dropped.append(cards[ref]["name"])
    return dropped


def dedupe_landmarks(plan: dict, cards: dict[str, dict]) -> dict[int, int]:
    """Keep one of two places that are the same visit ("Tel Aviv Port" and its market): the later one is dropped from its day.

    Left in, the day is told to visit both and the save then refuses one as a repeat. Returns how many each day lost."""
    kept: list[dict] = []
    lost: dict[int, int] = {}
    for day in plan["days"]:
        for ref in list(day["place_refs"]):
            card = cards.get(ref)
            if card is None:
                continue
            if any(day_checks.same_landmark(card, other) for other in kept):
                day["place_refs"].remove(ref)
                lost[day["day"]] = lost.get(day["day"], 0) + 1
            else:
                kept.append(card)
    return lost


def promote_spares(plan: dict, lost: dict[int, int]) -> None:
    """A day that lost a place to `dedupe_landmarks` takes its best spare in the place, so it keeps as many places as it had."""
    for day in plan["days"]:
        for _ in range(lost.get(day["day"], 0)):
            if day.get("spare_refs"):
                day["place_refs"].append(day["spare_refs"].pop(0))


def add_spares(plan: dict, pool: dict[str, place_search.PlaceCandidate]) -> None:
    """For each day, the best unused places within walking range of its sights: what fills a gap without a new search."""
    used = {ref for day in plan["days"] for ref in day["place_refs"]}
    for day in plan["days"]:
        spots = [(pool[ref].latitude, pool[ref].longitude) for ref in day["place_refs"] if ref in pool]
        day["spare_refs"] = []
        if not spots:
            continue
        center = (sum(s[0] for s in spots) / len(spots), sum(s[1] for s in spots) / len(spots))
        options = []
        for ref, place in pool.items():
            distance = _meters(center, (place.latitude, place.longitude))
            card = place.model_dump(mode="json")
            if (ref in used or distance > SPARE_RADIUS_METERS or day_checks.is_view_deck(place.name)
                    or day_checks.NIGHT_PLACE.search(place.name) or day_checks.ENTRANCE.search(place.name)
                    or day_checks.MALL.search(place.name) or day_checks.TOUR.search(place.name) or day_checks.weak_stop(place.name, card)):
                continue
            options.append((popularity(place) - distance / 500, ref))
        day["spare_refs"] = [ref for _, ref in sorted(options, reverse=True)[:SPARES_PER_DAY]]


def uncovered(plan: dict, pool: dict[str, place_search.PlaceCandidate], likes: list[str]) -> list[str]:
    """Interests that still have no real pick after the model's outline and the pool fallback."""
    used = [pool[ref] for day in plan["days"] for ref in day["place_refs"] if ref in pool]
    return [like for like in dict.fromkeys(likes) if like in DISTRICT_QUERIES and not any(covers(place, like) for place in used)]


def cover_interests(plan: dict, pool: dict[str, place_search.PlaceCandidate], likes: list[str],
                    skip: frozenset[str] | set[str] = frozenset()) -> list[str]:
    """Make sure every interest has a pick: the best unused place for it goes to the day whose sights are nearest.

    The model is asked to do this itself; this is the fallback for when it didn't. Returns the interests it had to cover.
    """
    used = {ref for day in plan["days"] for ref in day["place_refs"]}
    added = []
    for like in dict.fromkeys(likes):
        if any(covers(pool[ref], like) for ref in used if ref in pool):
            continue
        options = sorted((ref for ref in pool if ref not in used and ref not in skip and covers(pool[ref], like)),
                         key=lambda ref: popularity(pool[ref]), reverse=True)
        for ref in options[:1]:
            spot = (pool[ref].latitude, pool[ref].longitude)
            open_days = [day for day in plan["days"] if 0 < len(day["place_refs"]) < MAX_PLACES_PER_DAY]
            if not open_days:
                break
            nearest = min(open_days, key=lambda day: min(_meters(spot, (pool[r].latitude, pool[r].longitude))
                                                         for r in day["place_refs"] if r in pool))
            nearest["place_refs"].append(ref)
            used.add(ref)
            added.append(like)
    return added


def _add_must_sees(turn: "assistant.Turn", plan: dict, trip: dict, engine: Engine) -> None:
    """Search the famous places the model named and missed, in parallel, and put the best match on its day."""
    cities = {day["day"]: day["city"] for day in trip["days"]}
    jobs = [(day, name) for day in plan["days"] for name in day["must_see"]
            if len(day["place_refs"]) < MAX_PLACES_PER_DAY and cities.get(day["day"])]
    if not jobs:
        return
    try:
        provider_budget.reserve(engine, place_search.SEARCH_COST, len(jobs))
    except ProviderUnavailable:
        return

    def run(job):
        day, name = job
        center = assistant._city_point(cities[day["day"]])
        point = place_search.Point(latitude=center.latitude, longitude=center.longitude) if center else None
        request = place_search.PlaceSearch(query=f"{name} {cities[day['day']]}"[:120], limit=1, radius_meters=CITY_RADIUS_METERS)
        try:
            found = place_search.search(turn.places_provider, request, point, lambda _key: None)
        except ProviderUnavailable:
            return day, None, center
        return day, (found[0] if found else None), center

    with ThreadPoolExecutor(max_workers=min(6, len(jobs))) as pool:
        results = list(pool.map(run, jobs))
    taken = {turn.cards[ref].get("provider_id") for day in plan["days"] for ref in day["place_refs"]}
    for (day, name), (_, place, center) in zip(jobs, results):
        if place is None or place.provider_id in taken or place.category in ("Food", "Stay") or not _same_sight(name, place.name):
            continue
        if center and _meters((center.latitude, center.longitude), (place.latitude, place.longitude)) > assistant.FAR_FROM_CITY_METERS:
            continue
        if len(day["place_refs"]) >= MAX_PLACES_PER_DAY:
            continue
        card = _card(place, turn.places_provider.name)
        day["place_refs"].append(turn.remember(card, assistant._ref_from_card(card)))
        taken.add(place.provider_id)


def seed_interests(turn: "assistant.Turn", plan: dict, pool: dict[str, place_search.PlaceCandidate], trip: dict,
                   engine: Engine) -> list[str]:
    """One search per interest that has no pick yet ("famous shopping district in Tokyo"); the best district goes to the
    day whose sights are nearest. Returns what it added."""
    likes = uncovered(plan, pool, list(trip["trip"]["preferences"].get("interests") or []))
    days_by_city: dict[str, list[dict]] = {}
    for day in trip["days"]:
        if day["city"]:
            days_by_city.setdefault(day["city"], []).append(plan["days"][day["day"] - 1])
    jobs = [(like, city) for like in likes for city in list(days_by_city)[:2]]
    if not jobs or turn.places_provider is None:
        return []
    try:
        provider_budget.reserve(engine, place_search.SEARCH_COST, len(jobs))
    except ProviderUnavailable:
        return []

    def run(job):
        like, city = job
        center = assistant._city_point(city)
        point = place_search.Point(latitude=center.latitude, longitude=center.longitude) if center else None
        request = place_search.PlaceSearch(query=f"{DISTRICT_QUERIES[like]} in {city}"[:120], limit=8, radius_meters=CITY_RADIUS_METERS)
        try:
            return like, city, place_search.search(turn.places_provider, request, point, lambda _key: None)
        except ProviderUnavailable:
            return like, city, []

    with ThreadPoolExecutor(max_workers=min(4, len(jobs))) as executor:
        results = list(executor.map(run, jobs))
    taken = {turn.cards[ref].get("provider_id") for day in plan["days"] for ref in day["place_refs"]}
    added = []
    for like, city, found in results:
        if like in added:
            continue
        good = [place for place in found if place.provider_id not in taken and covers(place, like)
                and (place.rating_count or 0) >= 1000 and not day_checks.weak_stop(place.name, place.model_dump(mode="json"))]
        open_days = [day for day in days_by_city[city] if len(day["place_refs"]) < MAX_PLACES_PER_DAY and day["place_refs"]]
        if not good or not open_days:
            continue
        place = max(good, key=popularity)
        spot = (place.latitude, place.longitude)
        nearest = min(open_days, key=lambda day: min(_meters(spot, (turn.cards[r]["latitude"], turn.cards[r]["longitude"]))
                                                     for r in day["place_refs"] if r in turn.cards))
        card = _card(place, turn.places_provider.name)
        nearest["place_refs"].append(turn.remember(card, assistant._ref_from_card(card)))
        taken.add(place.provider_id)
        added.append(like)
    return added


def _plain(text: str) -> str:
    """Lower case without accents, so "Sensō-ji" and "Senso-ji" match."""
    return "".join(ch for ch in unicodedata.normalize("NFKD", text.casefold()) if not unicodedata.combining(ch))


def _words(text: str) -> set[str]:
    return set(re.findall(r"[^\W_]{3,}", _plain(text)))


def _same_sight(asked: str, found: str) -> bool:
    """Whether a search hit is the sight the model named, so an invented name can't add an unrelated place."""
    a, b = _plain(asked).strip(), _plain(found).strip()
    if a in b or b in a:
        return True
    wanted, got = _words(asked), _words(found)
    if wanted and len(wanted & got) / len(wanted) > 0.5:
        return True
    return SequenceMatcher(None, a, b).ratio() >= 0.7


def message_content(turn: "assistant.Turn", plan: dict, fit: dict, model_name: str, usage: "assistant.Usage") -> dict:
    # The chat already labels a section with its day, so the title is just the area and theme.
    sections = [{"title": day["title"],
                 "body": day["theme"], "place_refs": day["place_refs"], "time_blocks": [], "day": day["day"]}
                for day in plan["days"]]
    if plan["left_out"]:
        sections.append({"title": "Left out", "body": plan["left_out"], "place_refs": [], "time_blocks": [], "day": None})
    used = {ref for day in plan["days"] for ref in day["place_refs"]}
    return {
        "text": plan["summary"] or "Here is how your trip is laid out, one area per day. I'll fill each day next.",
        "sections": sections, "suggestions": [],
        "places": {ref: card for ref, card in turn.cards.items() if ref in used},
        # What later day requests read: the model's own titles and Google place ids only.
        "outline": {"fits": fit, "days": [{"day": day["day"], "title": day["title"], "area": day["area"], "theme": day["theme"],
                              "place_ids": [turn.cards[ref].get("provider_id") for ref in day["place_refs"]],
                              "spare_place_ids": [turn.cards[ref].get("provider_id") for ref in day.get("spare_refs") or []
                                                  if ref in turn.cards]}
                             for day in plan["days"]]},
        "generated_by": model_name, "changes": [], "warnings": [],
        "usage": usage.model_dump() | {"estimated_usd": assistant._estimate_cost(usage.input_tokens, usage.output_tokens)},
    }
