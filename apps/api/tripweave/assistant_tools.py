"""The assistant's read tools: the itinerary, travel times between stops and cities, and place search."""

import re
from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import day_checks, day_weather, planning_style, city_index, commitments, day_routes, itinerary_edits, place_search, provider_budget, trips
from .catalog import CATALOG
from .feasibility import unique_instant
from .models import Activity, AssistantMessage, Place, Trip
from .provider_http import ProviderUnavailable
from .assistant_turn import (
    DAY_TRIP_METERS,
    FAR_FROM_CITY_METERS,
    MAX_COMPARED_LEGS,
    Turn,
    _city_point,
    _day_cities,
    _ref_from_card,
)

def _repeated_places(turn: Turn, operations: list) -> list[str]:
    """Added places already saved in the itinerary by an earlier change. Hotels are not counted."""
    with Session(turn.engine) as db:
        known = {pid: name for pid, name in db.execute(select(Place.provider_place_id, Place.name).where(
            Place.trip_id == turn.trip_id, Place.provider_place_id.is_not(None)))}
    found = []
    for op in operations:
        ref = turn.refs.get(str(op.get("place_ref"))) if isinstance(op, dict) and op.get("action") in ("add", "replace") else None
        pid = ref.provider_place_id if ref else None
        if not pid or ref.kind == "hotel":
            continue
        if pid in known:
            found.append(ref.name)
    return found


def _doubled_places(turn: Turn, operations: list) -> list[str]:
    """Places added more than once in this one change. Hotels are not counted: one stay can span several nights."""
    seen, found = set(), []
    for ref in _added_refs(turn, operations, ("add", "replace")):
        pid = ref.provider_place_id
        if not pid or ref.kind == "hotel":
            continue
        if pid in seen and ref.name not in found:
            found.append(ref.name)
        seen.add(pid)
    return found


def _added_refs(turn: Turn, operations: list, actions: tuple = ("add",)) -> list[itinerary_edits.PlaceRef]:
    return [ref for op in operations if isinstance(op, dict) and op.get("action") in actions
            and (ref := turn.refs.get(str(op.get("place_ref")))) is not None]


def _days_added_to(turn: Turn, operations: list) -> list[int]:
    """Days that get new non-hotel stops, so each planned day can be saved, and shown, on its own."""
    days = {op.get("day") for op in operations if isinstance(op, dict) and op.get("action") == "add"
            and not ((ref := turn.refs.get(str(op.get("place_ref")))) and (ref.kind == "hotel" or ref.category == "Stay"))}
    return sorted(day for day in days if type(day) is int)


def _far_places(turn: Turn, operations: list) -> list[str]:
    """Added places that are far from the city their day belongs to (a Kyoto restaurant on a Tokyo day)."""
    with Session(turn.engine) as db:
        trip = db.get(Trip, turn.trip_id)
        days = itinerary_edits.trip_days(db, trip)
        cities = _day_cities(trips.destination_names(db, trip), trip.stages, days)
        # A traveller who likes waterfalls or national parks gets days a drive away; others keep to the city.
        limit = DAY_TRIP_METERS if "Day trips" in ((trip.preferences or {}).get("themes") or []) else FAR_FROM_CITY_METERS
    found = []
    for op in operations:
        if not isinstance(op, dict) or op.get("action") != "add":
            continue
        number, ref = op.get("day"), turn.refs.get(str(op.get("place_ref")))
        if type(number) is not int or not 1 <= number <= len(cities) or ref is None or not ref.latitude:
            continue
        center = _city_point(cities[number - 1])
        if center and day_routes.meters_between(center, day_routes.Stop(id="p", latitude=ref.latitude, longitude=ref.longitude)) > limit:
            found.append(f"{ref.name} is far from {cities[number - 1]}, where day {number} is")
    return found


def _get_itinerary(turn: Turn) -> dict:
    with Session(turn.engine) as db:
        trip = db.get(Trip, turn.trip_id)
        destinations = trips.destination_names(db, trip)
        days = itinerary_edits.trip_days(db, trip)
        rows = db.execute(select(Activity, Place).join(Place, Place.id == Activity.place_id)
                          .where(Activity.trip_id == trip.id).order_by(Activity.day, Activity.position)).all()
        by_day: dict = {}
        for activity, place in rows:
            by_day.setdefault(activity.day, []).append({
                "activity_id": activity.id, "name": place.name, "category": place.category,
                "start_time": activity.start_time.strftime("%H:%M") if activity.start_time else None,
                "duration_minutes": activity.duration_minutes, "locked": activity.locked,
                **({"notes": activity.notes[:160]} if activity.notes else {}),
            })
        brief = trip.starter_brief or {}
        focused = next((dict(stop, day=days.index(day) + 1, intent=turn.context.intent)
                        for day, stops in by_day.items() for stop in stops
                        if turn.context and stop["activity_id"] == turn.context.activity_id and day in days), None)
        style = traveller_style(db, trip, turn.request_text, turn.home_id)
        chosen = bool(trip.start_date) and not trip.placeholder_dates
        return {
            "trip": {"name": trip.name, "destinations": destinations, "timezone": trip.timezone, "revision": trip.revision,
                     "start_date": str(trip.start_date) if trip.start_date else None,
                     "end_date": str(trip.end_date) if trip.end_date else None, "days": len(days),
                     "preferences": trip.preferences or {}, "brief": {k: v for k, v in brief.items() if k in (
                         "pace", "interests", "themes", "companions", "budget", "notes", "travelers")},
                     "stages": trip.stages or [], **({"sample_dates": True} if trip.placeholder_dates else {}), **({"traveller_wishes": wishes} if (wishes := planning_style.summary(style)) else {}),
                     # Places the traveller named that no day has yet: plan each on a day near it, or say why not.
                     **({"must_see_not_planned": missing} if (missing := [name for name in style.must_see if not any(
                         planning_style.mentions(stop["name"], (name,)) for stops in by_day.values() for stop in stops)]) else {})},
            "days": _with_outline(turn, db, trip.preferences or {}, _with_rules(style, trip.preferences or {}, brief, [
                {"day": index + 1, "date": str(day), "weekday": day.strftime("%A") if chosen else None, "city": city,
                 **({"sunset": dusk} if chosen and (dusk := _sunset(city, day, trip.timezone)) else {}),
                 **({"weather": sky} if chosen and (sky := _weather(city, day, trip.timezone)) else {}), "stops": by_day.get(day, [])}
                for index, (day, city) in enumerate(zip(days, _day_cities(destinations, trip.stages, days)))])),
            "fixed_commitments": [
                {"title": row.title, "from": row.start_zone and f"{row.starts_at.replace(tzinfo=UTC).astimezone(ZoneInfo(row.start_zone)):%Y-%m-%d %H:%M}",
                 "to": f"{row.ends_at.replace(tzinfo=UTC).astimezone(ZoneInfo(row.end_zone)):%Y-%m-%d %H:%M}"}
                for row in commitments.rows(db, trip.id)][:30],
            "live_place_search": not turn.sample_only,
            # A draft has no days until it has dates: nothing can be planned on one, so the model asks for them.
            **({"dates_needed": True} if trip.start_date is None else {}),
            **({"focused_stop": focused} if focused else {}),
        }


RECENT_REQUESTS = 12  # the traveller's latest chat requests that still shape the plan ("keep the mornings free")


def traveller_style(db: Session, trip: Trip, request_text: str = "", home_id: str | None = None) -> planning_style.Style:
    """What the traveller asked of their days: the trip request, their notes, then their recent chat requests in order."""
    brief, preferences = trip.starter_brief or {}, trip.preferences or {}
    asked = db.scalars(select(AssistantMessage.content).where(AssistantMessage.trip_id == (home_id or trip.id), AssistantMessage.role == "user")
                       .order_by(AssistantMessage.created_at.desc()).limit(RECENT_REQUESTS)).all()
    texts = [str(brief.get("notes") or ""), str(preferences.get("instructions") or "")]
    texts += [str((content or {}).get("text") or "") for content in reversed(asked)]
    if request_text and (not texts or texts[-1] != request_text):
        texts.append(request_text)
    return planning_style.for_texts(texts)


def _with_rules(style: planning_style.Style, preferences: dict, brief: dict, days: list[dict]) -> list[dict]:
    """Each day's soft rules after the traveller's wishes: the checks and the model read the same ones."""
    pace = preferences.get("pace") or brief.get("pace") or ""
    # A trip without dates has placeholder days: "Friday" names no day yet, so its wishes wait for real dates.
    waiting = [key.capitalize() for key in style.days if key in planning_style.WEEKDAYS] if days and days[0]["weekday"] is None else []
    for day in days:
        day["plan_rules"] = planning_style.day_rules(style, weekday=day["weekday"] or "", number=day["day"], count=len(days),
                                                     pace=pace, rhythm=preferences.get("rhythm") or "")
        if waiting:
            day["plan_rules"]["weekday_wishes_waiting"] = waiting
    return days


def trip_weather(db: Session, trip: Trip, role: str) -> list[dict]:
    """The forecast for each trip day MET covers, in the city the day is in: the same figures the AI plans with."""
    if trip.placeholder_dates:
        return []
    destinations = trips.destination_names(db, trip)
    days = itinerary_edits.trip_days(db, trip)
    return [{"date": str(day), "city": city, **sky}
            for day, city in zip(days, _day_cities(destinations, trip.stages, days))
            if (sky := _weather(city, day, trip.timezone))]


def trip_daylight(db: Session, trip: Trip, role: str) -> list[dict]:
    """Sunrise and sunset for every trip day, in the city the day is in and its local time. Worked out, not fetched."""
    if trip.placeholder_dates:
        return []
    destinations = trips.destination_names(db, trip)
    days = itinerary_edits.trip_days(db, trip)
    zones = trips.stage_zones(trip.stages)
    found = []
    for day, city in zip(days, _day_cities(destinations, trip.stages, days)):
        point = _city_point(city)
        zone = zones.get(day, trip.timezone)
        if point:
            found.append({"date": str(day), "city": city,
                          "sunrise": day_checks.sunrise(point.latitude, point.longitude, day, zone),
                          "sunset": day_checks.sunset(point.latitude, point.longitude, day, zone)})
    return found


def _sunset(city: str | None, day: date, zone: str | None) -> str | None:
    point = _city_point(city)
    return day_checks.sunset(point.latitude, point.longitude, day, zone) if point else None


def _weather(city: str | None, day: date, zone: str | None) -> dict | None:
    if day_weather.configured() is None or not zone:
        return None
    point = _city_point(city)
    return day_weather.day_forecast(point.latitude, point.longitude, ZoneInfo(zone), day) if point else None


OUTLINE_LOOKBACK = 80  # messages searched for the trip's latest outline


def outline_fit(days: list[dict]) -> dict:
    return {"start": days[0]["date"] if days else "", "cities": [day["city"] for day in days]}


def latest_outline(db: Session, trip_id: str) -> dict | None:
    rows = db.scalars(select(AssistantMessage).where(AssistantMessage.trip_id == trip_id, AssistantMessage.role == "assistant")
                      .order_by(AssistantMessage.created_at.desc()).limit(OUTLINE_LOOKBACK))
    return next((row.content["outline"] for row in rows if isinstance((row.content or {}).get("outline"), dict)), None)


def other_day_places(turn: Turn, days: list[dict], number: int) -> set[str]:
    """Provider ids of the places the outline gives to the other days. Days are planned side by side, so a day that took
    another day's anchor (the port, a market) would leave that day unable to add it. A single-day turn races nobody."""
    if turn.counter is None:
        return set()
    with Session(turn.engine) as db:
        outline = latest_outline(db, turn.home_id) if turn.use_outline and not turn.context else None
    if not outline or outline.get("fits") != outline_fit(days):
        return set()
    return {place_id for entry in outline.get("days") or [] if isinstance(entry, dict) and entry.get("day") != number
            for place_id in entry.get("place_ids") or [] if isinstance(place_id, str)}


DAY_MENTION = re.compile(r"\bdays? (\d{1,2})(?:\s*(?:-|–|to)\s*(\d{1,2}))?((?:\s*(?:,|and|&)\s*\d{1,2})*)", re.IGNORECASE)
PLAN_REQUEST = re.compile(r"^\s*(plan|fill)\b|still empty", re.IGNORECASE)


def _mentioned_days(text: str) -> set[int]:
    named: set[int] = set()
    for first, last, rest in DAY_MENTION.findall(text):
        named.update(range(int(first), int(last) + 1) if last else [int(first)])
        named.update(int(number) for number in re.findall(r"\d+", rest))
    return named


def _requested_days(turn: Turn, days: list[dict]) -> set[int]:
    """The days this request is about: "day 3", "days 1-3", "days 4 and 5". A request that names none and asks
    for a plan is about the first empty day; any other chat message is about no day in particular."""
    named = _mentioned_days(turn.request_text)
    if named:
        return named
    if not PLAN_REQUEST.search(turn.request_text):
        return set()
    empty = next((day["day"] for day in days if not day["stops"]), None)
    return {empty} if empty else set()


def _outline_place(turn: Turn, place_id: str) -> str | None:
    """A ref for an outline place: from this conversation, the short cache, or one Place Details lookup."""
    for ref, card in turn.cards.items():
        if card.get("provider_id") == place_id:
            return ref
    if turn.places_provider is None:  # live search is off, so there is no source to name on the card
        return None
    place = place_search.cached_place(place_id)
    if place is None:
        try:
            place = place_search.details(turn.places_provider, place_id, lambda key: provider_budget.reserve(turn.engine, key))
        except ProviderUnavailable:
            place = None
    if place is None:
        return None
    card = place.model_dump(mode="json", exclude={"weekly_windows", "wheelchair_entrance"}) | {"source": turn.places_provider.name}
    ref = turn.remember(card, _ref_from_card(card))
    turn.searched_refs.add(ref)
    return ref


def _pacing(day: dict, preferences: dict) -> dict:
    """When this day's parts should fall, so the first save is already right: sunset, dinner, an evening stop."""
    rules = day.get("plan_rules") or {}
    late = str(preferences.get("rhythm") or "").casefold().startswith("late")
    start = rules.get("start", planning_style.DEFAULT_START)
    pacing = {"start": "10:30" if late else start if start != planning_style.DEFAULT_START else "08:30-09:00", "lunch": "12:00-13:30"}
    if rules.get("meals", "lunch_and_dinner") == "lunch_and_dinner":
        pacing["dinner"] = "18:30-19:30"
    if rules.get("evening", "after_dinner" if preferences.get("pace") != "relaxed" else "optional") == "after_dinner":
        pacing["after_dinner_stop"] = "20:00-21:45 (a night view, illuminated sight, izakaya or night street, show or night market)"
    elif rules.get("evening") == "free":
        pacing["free_from"] = "18:00"
    if day.get("sunset"):
        pacing["sunset"] = day["sunset"]
        pacing["viewpoint"] = f"start about {day_checks.clock(max(0, day_checks.minutes(day['sunset']) - 75))} so the view covers sunset"
    return pacing


def _with_outline(turn: Turn, db: Session, preferences: dict, days: list[dict]) -> list[dict]:
    outline = latest_outline(db, turn.home_id) if turn.use_outline and not turn.context else None
    # An outline describes the days it was written for; once the dates or cities change it no longer fits.
    if not outline or outline.get("fits") != outline_fit(days):
        return days
    planned = {entry.get("day"): entry for entry in outline.get("days") or [] if isinstance(entry, dict)}
    wanted = _requested_days(turn, days)
    for day in days:
        entry = planned.get(day["day"])
        if not entry:
            continue
        day["outline"] = {key: entry.get(key, "") for key in ("title", "area", "theme")}
        if day["day"] in wanted:
            day["outline"]["pacing"] = _pacing(day, preferences)
            refs = [_outline_place(turn, place_id) for place_id in entry.get("place_ids") or [] if isinstance(place_id, str)]
            day["outline"]["planned_places"] = [{"ref": ref, "name": turn.cards[ref]["name"]} for ref in refs if ref]
            # Good places in walking range that the day does not use yet: what fills a gap without another search.
            spare = [_outline_place(turn, place_id) for place_id in entry.get("spare_place_ids") or [] if isinstance(place_id, str)]
            day["outline"]["spare_places"] = [{"ref": ref, "name": turn.cards[ref]["name"]} for ref in spare if ref]
    return days


def _minutes(start) -> int | None:
    return start.hour * 60 + start.minute if start else None


def _estimate_leg(a: day_routes.Stop, b: day_routes.Stop) -> dict:
    meters = day_routes.meters_between(a, b)
    walk = meters <= day_routes.WALK_METERS
    leg = {"straight_line_km": round(meters / 1000, 1), "estimate": True}
    if walk:
        leg |= {"mode": "walk", "minutes": max(1, round(meters * day_routes.WALK_DETOUR / day_routes.WALK_METERS_PER_MINUTE))}
    else:
        leg |= {"mode": "unknown", "note": "Too far to walk. No transit or driving data, so travel time is not known."}
    return leg


def _get_day_routes(turn: Turn, args: dict) -> dict:
    """Legs of one day with their slack, from Google routes when on, else a labelled straight-line estimate."""
    try:
        number = int(args.get("day"))
    except (TypeError, ValueError):
        return {"error": "day must be a number."}
    with Session(turn.engine) as db:
        trip = db.get(Trip, turn.trip_id)
        days = itinerary_edits.trip_days(db, trip)
        if not 1 <= number <= len(days):
            return {"error": f"This trip has {len(days)} days."}
        day = days[number - 1]
        zone = ZoneInfo(trips.stage_zones(trip.stages).get(day, trip.timezone))
        rows = db.execute(select(Activity, Place).join(Place, (Place.trip_id == Activity.trip_id) & (Place.id == Activity.place_id))
                          .where(Activity.trip_id == trip.id, Activity.day == day).order_by(Activity.position)).all()
        mapped = [(activity, place) for activity, place in rows if place.latitude is not None and place.longitude is not None]
        info = {activity.id: (place.name, _minutes(activity.start_time), activity.duration_minutes) for activity, place in mapped}
        stops = []
        for activity, place in mapped:
            start = unique_instant(day, activity.start_time, zone) if activity.start_time else None
            stops.append(day_routes.Stop(id=activity.id, latitude=place.latitude, longitude=place.longitude,
                                         departs=start + timedelta(minutes=activity.duration_minutes) if start else None))
    if len(stops) < 2:
        return {"day": number, "legs": [], "note": "Fewer than two mapped stops, so there is no travel to measure."}
    found: dict[tuple[str, str], dict] = {}
    source, note = "Straight-line estimate", None
    if turn.routes_provider is not None:
        try:
            for a, b in list(zip(stops, stops[1:]))[:MAX_COMPARED_LEGS]:
                options = day_routes.leg_options(turn.routes_provider, a, b, day, zone,
                                                 lambda key: provider_budget.reserve(turn.engine, key), stop_at_short_walk=True)
                picked = day_routes.recommend(options)
                if picked:
                    best, why = picked
                    found[(a.id, b.id)] = {
                        "mode": best.mode, "minutes": best.minutes, "lines": best.lines, "typical_schedule": best.typical,
                        "estimate": False, "why": why,
                        "options": [{"mode": o.mode, "minutes": o.minutes, **({"lines": o.lines} if o.lines else {})} for o in options],
                        "fare": "not available: do not state a price"}
            source = day_routes.SOURCE
        except ProviderUnavailable:
            note = "Live travel times are unavailable right now, so the rest are straight-line estimates."
    else:
        note = "Live travel times are not set up on this server, so these are straight-line estimates."
    legs = []
    for a, b in zip(stops, stops[1:]):
        leg = found.get((a.id, b.id)) or _estimate_leg(a, b)
        (from_name, from_start, from_length), (to_name, to_start, _) = info[a.id], info[b.id]
        entry = {"from": from_name, "to": to_name, **leg}
        if from_start is not None and to_start is not None and leg.get("minutes") is not None:
            entry["slack_minutes"] = to_start - (from_start + (from_length or 0)) - leg["minutes"]
        legs.append(entry)
    return {"day": number, "date": str(day), "source": source, "legs": legs, **({"note": note} if note else {})}


def _get_intercity_options(turn: Turn, args: dict) -> dict:
    """Public transport and driving between two of the trip's cities, from the route provider; flights are not covered."""
    with Session(turn.engine) as db:
        trip = db.get(Trip, turn.trip_id)
        names = trips.destination_names(db, trip)
        zone = ZoneInfo(trip.timezone)
        day = trip.start_date
    origin = next((n for n in names if n.casefold() == str(args.get("origin") or "").casefold()), None)
    destination = next((n for n in names if n.casefold() == str(args.get("destination") or "").casefold()), None)
    if not origin or not destination or origin == destination:
        return {"error": "Use two different cities from the trip: " + ", ".join(names)}
    a, b = _city_point(origin), _city_point(destination)
    if a is None or b is None:
        return {"error": "These cities could not be located."}
    base = {"from": origin, "to": destination, "straight_line_km": round(day_routes.meters_between(a, b) / 1000),
            "flights": "not covered: no flight data here, so do not name flights, prices or airlines"}
    if turn.routes_provider is None or day is None:
        return base | {"source": "none", "note": "Live route data is not set up on this server. Say that the options "
                       "(train, bus, car, flight) are unconfirmed and the traveller should check them."}
    options = []
    try:
        for mode in ("transit", "drive"):
            departs, typical = day_routes.departure(day, time(9, 0), zone, datetime.now(UTC)) if mode == "transit" else (None, False)
            found = turn.routes_provider.route(a, b, mode, departs, day_routes.TIMEOUT) if _charge(turn) else None
            if found and (mode == "drive" or found.lines):
                options.append({"mode": mode, "minutes": found.minutes, "km": round(found.meters / 1000),
                                **({"lines": found.lines, "typical_schedule": typical} if mode == "transit" else {})})
    except ProviderUnavailable:
        return base | {"source": "none", "note": "Route data is unavailable right now."}
    return base | {"source": day_routes.SOURCE, "options": options, "fare": "not available: do not state a price"}


def _charge(turn: Turn) -> bool:
    provider_budget.reserve(turn.engine, day_routes.LEG_COST)
    return True


def _destination_center(db: Session, trip: Trip, name: str | None) -> tuple[str | None, place_search.Point | None]:
    destinations = trips.destination_names(db, trip)
    chosen = next((d for d in destinations if name and d.casefold() == name.casefold()), destinations[0] if destinations else None)
    city = next(iter(city_index.search(chosen)), None) if chosen else None
    return chosen, place_search.Point(latitude=city.latitude, longitude=city.longitude) if city else None


def _search_places(turn: Turn, args: dict) -> dict:
    query = str(args.get("query") or "").strip()[:120]
    kind = args.get("kind") if args.get("kind") in place_search.INCLUDED_TYPE else None
    if len(query) < 2:
        return {"error": "Query is too short."}
    with Session(turn.engine) as db:
        trip = db.get(Trip, turn.trip_id)
        location = args.get("destination")
        anchor = None
        if turn.context:
            row = db.execute(select(Activity, Place).join(Place, Place.id == Activity.place_id)
                             .where(Activity.trip_id == turn.trip_id, Activity.id == turn.context.activity_id)).one_or_none()
            if row is None:
                return {"error": "The selected stop has changed. Ask the traveller to select it again."}
            activity, anchor = row
            activity_date = str(activity.day)
            location = next((stage["destination"] for stage in trip.stages or []
                             if stage["start_date"] <= activity_date <= stage["end_date"]), location)
        destination, center = _destination_center(db, trip, location)
        if anchor:
            if anchor.latitude is not None and anchor.longitude is not None:
                center = place_search.Point(latitude=anchor.latitude, longitude=anchor.longitude)
            elif turn.context.intent == "nearby_food":
                return {"error": "The selected stop has no coordinates."}
            if turn.context.intent == "nearby_food":
                kind = "restaurant"

        def suitable(name, latitude, longitude, provider_id=None):
            if anchor is None:
                return True
            if turn.context.intent == "alternatives" and (
                (provider_id and provider_id == anchor.provider_place_id) or
                (name.casefold(), latitude, longitude) == (anchor.name.casefold(), anchor.latitude, anchor.longitude)
            ):
                return False
            if anchor.latitude is None or anchor.longitude is None:
                return True
            if latitude is None or longitude is None:
                return False
            source = day_routes.Stop(id="anchor", latitude=anchor.latitude, longitude=anchor.longitude)
            candidate = day_routes.Stop(id="candidate", latitude=latitude, longitude=longitude)
            return day_routes.meters_between(source, candidate) <= 2500

    if turn.places_provider is None:
        words = set(re.findall(r"\w+", query.casefold()))
        matches = [entry for entry in CATALOG.values()
                   if words & set(re.findall(r"\w+", f"{entry.name} {entry.category}".casefold()))
                   and suitable(entry.name, entry.latitude, entry.longitude)
                   and (not turn.context or turn.context.intent != "nearby_food" or entry.category == "Food")
                   and (center is None or entry.latitude is None or
                        abs(entry.latitude - center.latitude) < 0.6 and abs(entry.longitude - center.longitude) < 0.6)][:8]
        results = []
        for entry in matches:
            card = {"name": entry.name, "kind": kind or "attraction", "category": entry.category, "source": "sample",
                    "latitude": entry.latitude, "longitude": entry.longitude, "duration_minutes": entry.duration_minutes,
                    "provider_id": f"sample:{entry.id}"}
            ref = turn.remember(card, _ref_from_card(card))
            turn.searched_refs.add(ref)
            results.append({"ref": ref, "name": entry.name, "category": entry.category})
        return {"live_search": False, "note": "Live place search is off on this server; only TripWeave sample places are available.",
                "places": results}
    request = place_search.PlaceSearch(query=query if center else f"{query} in {destination}"[:120], kind=kind, limit=10,
                                      radius_meters=2500 if anchor and anchor.latitude is not None and anchor.longitude is not None else 5000)
    places = place_search.search(turn.places_provider, request, center,
                                 lambda key: provider_budget.reserve(turn.engine, key))
    results = []
    for place in places:
        if not suitable(place.name, place.latitude, place.longitude, place.provider_id):
            continue
        card = place.model_dump(mode="json", exclude={"weekly_windows", "wheelchair_entrance"}) | {"source": turn.places_provider.name}
        ref = turn.remember(card, _ref_from_card(card))
        turn.searched_refs.add(ref)
        results.append({k: v for k, v in {
            "ref": ref, "name": place.name, "kind": place.kind, "category": place.category, "rating": place.rating,
            "reviews": place.rating_count,
            "price_level": place.price_level, "address": place.address, "summary": place.summary,
            "hours": place.upcoming_hours or place.hours,
            "hours_are": "for the next 7 days" if place.upcoming_hours else "typical weekly hours",
            "wheelchair_entrance": place.wheelchair_entrance,
            "lat": round(place.latitude, 5), "lng": round(place.longitude, 5),
        }.items() if v not in (None, [], "")})
    return {"live_search": True, "destination": destination, "places": results}
