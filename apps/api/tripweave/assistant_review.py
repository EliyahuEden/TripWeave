"""Checks run on every change the model saves: gaps, meals, areas, hotels, opening hours and timing.

Each returns plain-language problems the model must fix, or repairs the change itself when the fix is certain."""

import re
from datetime import date

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import day_checks, day_routes, itinerary_checks, itinerary_edits, place_search, trips
from .assistant_tools import _get_itinerary, latest_outline, other_day_places
from .assistant_turn import DAY_TRIP_FROM_METERS, Turn, _city_point, _day_cities
from .models import Activity, Place, Trip
from .itinerary_checks import DINNER, LUNCH, MEAL_MINUTES

GAP_MINUTES = 60
LATE_FIRST_STOP = "10:30"  # a planned day that starts later than this leaves the morning empty


def _day_label(day: dict) -> str:
    return f"Day {day['day']} ({day['weekday']})" if day["weekday"] else f"Day {day['day']}"


def _gaps(turn: Turn) -> list[str]:
    """Free stretches over an hour between timed stops, and days that end before the evening, so the model can fill them."""
    plan = _get_itinerary(turn)
    found = day_checks.early_finish(plan["days"], (plan["trip"]["preferences"] or {}).get("pace") == "relaxed")
    for day in plan["days"]:
        timed = sorted((stop for stop in day["stops"] if stop["start_time"] and stop["category"] != "Stay"),
                       key=lambda stop: stop["start_time"])
        wanted = day_checks.rules(day)
        if timed and timed[0]["start_time"] > max(LATE_FIRST_STOP, wanted["start"]):
            found.append(f"{_day_label(day)}: first stop {timed[0]['name']} is not until "
                         f"{timed[0]['start_time']}; add morning sights before it")
        if not wanted["fill_gaps"]:
            continue  # free time the traveller asked for is not a gap to fill
        for before, after in zip(timed, timed[1:]):
            hours, minutes = map(int, before["start_time"].split(":"))
            end = hours * 60 + minutes + (before["duration_minutes"] or 0)
            hours, minutes = map(int, after["start_time"].split(":"))
            gap = hours * 60 + minutes - end
            if gap > GAP_MINUTES:
                found.append(f"{_day_label(day)}: {gap // 60} h {gap % 60:02d} min free between "
                             f"{before['name']} and {after['name']}")
    return found[:14]


MAX_FOOD_STOPS = 3  # lunch, dinner and one café or snack


# Dishes a meal's name or notes can name. A synonym maps to one label so "eel" and "unagi" count as the same food.
DISHES = {
    "okonomiyaki": "okonomiyaki", "takoyaki": "takoyaki", "sushi": "sushi", "sashimi": "sushi", "ramen": "ramen",
    "tempura": "tempura", "soba": "soba", "udon": "udon", "yakitori": "yakitori", "kushikatsu": "kushikatsu",
    "sukiyaki": "sukiyaki", "shabu": "shabu-shabu", "yakiniku": "yakiniku", "tonkatsu": "tonkatsu", "gyukatsu": "gyukatsu",
    "unagi": "eel", "eel": "eel", "kaiseki": "kaiseki", "izakaya": "izakaya", "pizza": "pizza", "pasta": "pasta",
    "tapas": "tapas", "paella": "paella", "burger": "burgers", "steak": "steak", "dim sum": "dim sum", "hot pot": "hot pot",
    "hotpot": "hot pot", "curry": "curry", "barbecue": "barbecue", "bbq": "barbecue", "taco": "tacos", "kebab": "kebab",
    "pho": "pho", "dumpling": "dumplings", "noodle": "noodles", "seafood": "seafood",
}
DISH_PATTERN = re.compile(r"\b(" + "|".join(sorted(map(re.escape, DISHES), key=len, reverse=True)) + r")s?\b", re.IGNORECASE)
# Broad words that only count when nothing more specific is named: "udon noodles" and "ramen noodles" are different meals.
GENERIC_DISHES = {"noodles", "seafood"}


def _dishes(stop: dict) -> set[str]:
    """The dishes a meal serves: every dish in its name, else the first one in its notes.

    Only the first in the notes, because a note can compare ("a change after yesterday's ramen").
    """
    found = {DISHES[match.casefold()] for match in DISH_PATTERN.findall(stop["name"])}
    if not found:
        first = DISH_PATTERN.search(stop.get("notes", ""))
        found = {DISHES[first.group(1).casefold()]} if first else set()
    return found - GENERIC_DISHES or found


def _repeated_dishes(days: list[dict], touched: set) -> list[str]:
    """The same dish at two meals on one day, or within two days of it, so a city's food is not one thing all week."""
    meals = {day["day"]: [(stop, _dishes(stop)) for stop in day["stops"]
                          if stop["category"] == "Food" and (stop["duration_minutes"] or 0) >= MEAL_MINUTES] for day in days}
    found = []
    for number in sorted(touched & meals.keys()):
        today = meals[number]
        for index, (stop, dishes) in enumerate(today):
            for other, other_dishes in today[index + 1:]:
                for dish in sorted(dishes & other_dishes):
                    found.append(f"Day {number} has {dish} twice ({stop['name']} and {other['name']}); pick another kind of food for one")
        for near in (number - 2, number - 1, number + 1, number + 2):
            if near in touched and near < number:
                continue  # already compared from the other side
            for stop, dishes in today:
                for other, other_dishes in meals.get(near, []):
                    for dish in sorted(dishes & other_dishes):
                        found.append(f"Day {number} has {dish} ({stop['name']}) and so does day {near} ({other['name']}); "
                                     f"pick another kind of food for one")
    return found


def _days_of_edited_stops(turn: Turn, operations: list) -> set[int]:
    """Days of the stops a replace or retime changes. Read before saving, because a replace removes the old stop."""
    ids = {str(op.get("activity_id")) for op in operations
           if isinstance(op, dict) and op.get("action") in ("replace", "retime") and op.get("activity_id")}
    if not ids:
        return set()
    return {day["day"] for day in _get_itinerary(turn)["days"] for stop in day["stops"] if str(stop["activity_id"]) in ids}


def _meal_checks(turn: Turn, operations: list, edited: set[int] = frozenset()) -> list[str]:
    """Meal problems on the days this change added to or edited, so a plan is not mostly food or missing a meal."""
    touched = {op.get("day") for op in operations if isinstance(op, dict) and op.get("action") in ("add", "move")} | edited
    found = []
    days = _get_itinerary(turn)["days"]
    for day in days:
        if day["day"] not in touched:
            continue
        food = [stop for stop in day["stops"] if _is_meal_stop(stop["category"], stop["name"])]
        meals =[stop for stop in food if stop["start_time"] and (stop["duration_minutes"] or 0) >= MEAL_MINUTES]
        label = f"Day {day['day']}"
        if len(food) > MAX_FOOD_STOPS:
            found.append(f"{label} has {len(food)} food stops; keep one lunch, one dinner and at most one café or snack")
        planned = day_checks.rules(day)["meals"]
        doubled = {item["meal"]: item for item in itinerary_checks.double_meals(
            [{"name": stop["name"], "category": stop["category"], "start": stop["start_time"], "minutes": stop["duration_minutes"],
              "locked": stop["locked"]} for stop in day["stops"]], turn.request_text)}
        for name, plural, (first, last) in (("lunch", "lunches", LUNCH), ("dinner", "dinners", DINNER)):
            within = [stop["name"] for stop in meals if first <= stop["start_time"] <= last]
            required = planned == "lunch_and_dinner" or (planned == "lunch" and name == "lunch")
            if name in doubled:
                found.append(f"{label} has two {plural}: {doubled[name]['other']['name']} and {doubled[name]['stop']['name']}; keep one")
            elif not within and required and len(day["stops"]) >= 4:
                found.append(f"{label} has no {name} between {first} and {last}")
    return (found + _repeated_dishes(days, touched))[:10]


SPREAD_METERS = 3_000  # a stop this far from the middle of its day pulls the day across the city
DAY_TRIP_SPREAD_METERS = 60_000  # on a day trip the stops are along one drive, not in one district


def _area_checks(turn: Turn, operations: list, edited: set[int] = frozenset()) -> list[str]:
    """Stops far from the rest of their day, on the days this change touched."""
    touched = {op.get("day") for op in operations if isinstance(op, dict) and op.get("action") in ("add", "move")} | edited
    found = []
    with Session(turn.engine) as db:
        trip = db.get(Trip, turn.trip_id)
        days = itinerary_edits.trip_days(db, trip)
        cities = _day_cities(trips.destination_names(db, trip), trip.stages, days)
        for number in sorted(day for day in touched if isinstance(day, int) and 1 <= day <= len(days)):
            pairs = db.execute(select(Place, Activity).join(Activity, Activity.place_id == Place.id)
                               .where(Activity.trip_id == trip.id, Activity.day == days[number - 1])).all()
            rows = [place for place, _ in pairs]
            points = [place for place in rows if place.category != "Stay" and place.latitude is not None and place.longitude is not None]
            if len(points) < 3:
                continue
            # The median, not the mean: one far stop must not drag the middle of the day toward itself.
            middle = day_routes.Stop(id="middle", latitude=sorted(p.latitude for p in points)[len(points) // 2],
                                     longitude=sorted(p.longitude for p in points)[len(points) // 2])
            home = _city_point(cities[number - 1])
            trip_day = home is not None and day_routes.meters_between(home, middle) > DAY_TRIP_FROM_METERS
            if trip_day:
                limit = day_checks.day_trip_last_end(day_routes.meters_between(home, middle))
                late = max((day_checks.minutes(str(act.start_time)[:5]) + (act.duration_minutes or 0)
                            for place, act in pairs if place.category != "Stay" and act.start_time), default=0)
                if late > limit:
                    found.append(f"Day {number} is a day trip but its last stop ends at {day_checks.clock(late)}; the drive back "
                                 f"means it should end by {day_checks.clock(limit)}. Drop the last stop or move it earlier")
            for place in points:
                meters = day_routes.meters_between(middle, day_routes.Stop(id=place.id, latitude=place.latitude, longitude=place.longitude))
                if meters > (DAY_TRIP_SPREAD_METERS if trip_day else SPREAD_METERS):
                    found.append(f"Day {number}: {place.name} is {meters / 1000:.1f} km from the rest of the day; replace it with "
                                 f"something near the other stops, or leave it for a day in its own area")
    return found[:8]


def _second_hotel(turn: Turn, operations: list) -> str | None:
    """One hotel per city: a second one in a city that already has a place to stay is a mistake, not a plan."""
    days = _get_itinerary(turn)["days"]
    stays = {day["city"] for day in days if any(stop["category"] == "Stay" for stop in day["stops"])}
    cities = {day["day"]: day["city"] for day in days}
    for op in operations:
        ref = turn.refs.get(str(op.get("place_ref"))) if isinstance(op, dict) and op.get("action") in ("add", "replace") else None
        if ref and (ref.kind == "hotel" or ref.category == "Stay") and cities.get(op.get("day")) in stays:
            return f"{cities[op.get('day')]} already has a place to stay in the itinerary. Add no second hotel there; leave this day without one."
    return None


def _extra_deck(turn: Turn, operations: list) -> tuple[str, dict] | None:
    """Observation decks are kept to the trip's cap, and to one a day, when a change is saved, not just reported afterwards:
    a deck costs a ticket and a clear sky, and a second one the same day repeats the same view. A deck the traveller named is
    always allowed. Returns the reason and the operation at fault."""
    days = _get_itinerary(turn)["days"]
    have = [stop["name"] for day in days for stop in day["stops"] if stop["category"] != "Stay" and day_checks.is_view_deck(stop["name"])]
    per_day = {day["day"]: [stop["name"] for stop in day["stops"] if stop["category"] != "Stay" and day_checks.is_view_deck(stop["name"])]
               for day in days}
    cap, asked = day_checks.deck_cap(len(days)), turn.request_text.casefold()
    for op in operations:
        ref = turn.refs.get(str(op.get("place_ref"))) if isinstance(op, dict) and op.get("action") in ("add", "replace") else None
        if (ref is None or ref.kind == "hotel" or ref.category in ("Food", "Stay") or not day_checks.is_view_deck(ref.name)
                or ref.name.casefold() in asked):
            continue
        if len(have) >= cap:
            return (f"{ref.name} would be observation deck {len(have) + 1} of this trip (already {', '.join(have[:cap])}); the cap is "
                    f"{cap}. Choose a different kind of view (a hill shrine, a garden, a riverside walk, a rooftop café)."), op
        same_day = per_day.get(op.get("day")) or []
        if same_day:
            return (f"Day {op.get('day')} already has {same_day[0]}; {ref.name} would be a second view on the same day. "
                    f"Choose a different kind of stop."), op
        have.append(ref.name)
        per_day.setdefault(op.get("day"), []).append(ref.name)
    return None


def _is_meal_stop(category: str, name: str) -> bool:
    """A food stop that counts toward the day's limit: a bar or pub after dinner is the evening, not a fourth meal."""
    return category == "Food" and not day_checks.DRINKS.search(name)


def _poor_adds(turn: Turn, operations: list) -> tuple[str, dict] | None:
    """Stops that are saved only to be reported afterwards, which the model tends to keep: a fourth food stop in a day,
    a mall or a low-rated shop as the day's "shopping district". Refused up front; the traveller can still name one.
    Returns the reason and the operation at fault."""
    asked = turn.request_text.casefold()
    days = {day["day"]: day for day in _get_itinerary(turn)["days"]}
    food = {number: sum(_is_meal_stop(stop["category"], stop["name"]) for stop in day["stops"]) for number, day in days.items()}
    for op in operations:
        ref = turn.refs.get(str(op.get("place_ref"))) if isinstance(op, dict) and op.get("action") in ("add", "replace") else None
        if ref is None or ref.kind == "hotel" or ref.category == "Stay" or ref.name.casefold() in asked:
            continue
        card = turn.cards.get(str(op.get("place_ref"))) or {}
        if ref.category == "Food":
            number = op.get("day") if isinstance(op.get("day"), int) else None
            if number in food and _is_meal_stop(ref.category, ref.name):
                food[number] += 1
                if food[number] > MAX_FOOD_STOPS:
                    return (f"Day {number} would have {food[number]} food stops. Keep one lunch, one dinner and at most one café or "
                            f"snack, and use the time for a sight or an evening stop instead of {ref.name}."), op
            if (card.get("rating_count") is not None and card["rating_count"] < day_checks.MIN_FOOD_REVIEWS) or (
                    card.get("rating") is not None and card["rating"] < day_checks.MIN_RATING):
                return (f"{ref.name} has too few or too low ratings to recommend a meal there. Choose a better-reviewed place "
                        f"nearby."), op
        elif (ref.category not in ("Shopping", "Airport", "Train station") and (
                day_checks.SUB_PLACE.search(ref.name) or day_checks.CORRIDOR.search(ref.name) or day_checks.PHOTO_OP.search(ref.name) or day_checks.BOOKED_EVENT.search(ref.name)
                or (card.get("rating_count") is not None and card["rating_count"] < POOR_REVIEWS)
                or (card.get("rating") is not None and card["rating"] < day_checks.MIN_RATING))):
            return (f"{ref.name} is a thin choice (a side street or part of a place already planned, or with very few or low ratings). "
                    f"Choose a better-known place instead."), op
        elif ref.category == "Shopping" and (day_checks.MALL.search(ref.name) or day_checks.CORRIDOR.search(ref.name)
                                             or (card.get("rating") or 5) < day_checks.MIN_RATING):
            return (f"{ref.name} is a mall or a low-rated shop, not a shopping district. Choose a street, market or district "
                    f"people travel to this city for."), op
    return None


def _same_landmark(turn: Turn, operations: list) -> tuple[str, dict] | None:
    """An add that is the same visit as a stop already in the trip or earlier in this change ("Tokyo Skytree" and "Tokyo
    Skytree Town"). A place the traveller named is allowed."""
    with Session(turn.engine) as db:
        have = [{"name": name, "latitude": lat, "longitude": lng} for name, lat, lng, cat in db.execute(
            select(Place.name, Place.latitude, Place.longitude, Place.category)
            .join(Activity, Activity.place_id == Place.id).where(Activity.trip_id == turn.trip_id)) if cat not in ("Food", "Stay")]
    asked = turn.request_text.casefold()
    # Gates and entrances are looked at last, so of a sight and its gate added together it is the gate that is left out.
    def is_part(op) -> bool:
        ref = turn.refs.get(str(op.get("place_ref"))) if isinstance(op, dict) else None
        return bool(ref and day_checks.ENTRANCE.search(ref.name))

    for op in sorted(operations, key=is_part):
        # Only adds: a replace may swap the very twin out.
        ref = turn.refs.get(str(op.get("place_ref"))) if isinstance(op, dict) and op.get("action") == "add" else None
        if ref is None or ref.kind == "hotel" or ref.category in ("Food", "Stay") or ref.name.casefold() in asked:
            continue
        card = turn.cards.get(str(op.get("place_ref"))) or {}
        new ={"name": ref.name, "latitude": card.get("latitude"), "longitude": card.get("longitude")}
        twin = next((other for other in have if day_checks.same_landmark(new, other)), None)
        if twin:
            return (f"{ref.name} is the same visit as {twin['name']}, which is already planned. Count it as one stop and use the "
                    f"time for another sight."), op
        have.append(new)
    return None


def _other_days_place(turn: Turn, operations: list) -> tuple[str, dict] | None:
    """An add of a place the outline planned for another day, unless the traveller named it. Left in, the two days that are
    planned side by side race for it and the later one is told it is "already planned"."""
    days = _get_itinerary(turn)["days"]
    asked = turn.request_text.casefold()
    for op in operations:
        ref = turn.refs.get(str(op.get("place_ref"))) if isinstance(op, dict) and op.get("action") == "add" else None
        if ref is None or ref.kind == "hotel" or ref.name.casefold() in asked or not isinstance(op.get("day"), int):
            continue
        card = turn.cards.get(str(op.get("place_ref"))) or {}
        if card.get("provider_id") in other_day_places(turn, days, op["day"]):
            return (f"{ref.name} is planned for another day of this trip. Choose a different place for this day."), op
    return None


def _drop_wrong_time_notes(operations: list) -> list:
    """Remove a tip written for another time of day than the stop's start (an "after-dark stroll" at midday).

    A stop with no tip is better than one that is wrong; the rest of the operation is kept."""
    cleaned = []
    for op in operations:
        start = re.fullmatch(r"(\d{1,2}):(\d{2})", str(op.get("start_time") or "")) if isinstance(op, dict) else None
        if start and isinstance(op.get("notes"), str) and not day_checks.note_fits_time(op["notes"], int(start[1]) * 60 + int(start[2])):
            op = {**op, "notes": None if op.get("action") not in ("add", "replace") else ""}
        cleaned.append(op)
    return cleaned


def _clean_notes(turn: Turn) -> None:
    """After the turn, clear a tip that does not fit the time its stop ended up at (a stop saved without a time and placed by
    the server, or moved later). One quiet save with no entry in the change list; a failed save leaves the tip as it is."""
    if not turn.touched_days:
        return
    stale = [{"action": "retime", "activity_id": stop["activity_id"], "start_time": stop["start_time"], "notes": ""}
             for day in _get_itinerary(turn)["days"] if day["day"] in turn.touched_days for stop in day["stops"]
             if not stop["locked"] and stop.get("notes") and stop["start_time"]
             and not day_checks.note_fits_time(stop["notes"], day_checks.minutes(stop["start_time"]))]
    if not stale:
        return
    with Session(turn.engine, expire_on_commit=False) as db:
        trip = db.get(Trip, turn.trip_id)
        before = trip.revision
        try:
            turn.apply(db, trip, turn.actor_id, stale, turn.refs)
        except Exception:
            db.rollback()
            return
        turn.commit(db, trip)
        if turn.base_revision is None:
            turn.base_revision = before
        turn.applied_revision = trip.revision


def _drop_refused(turn: Turn, operations: list) -> tuple[list, list[str], str | None]:
    """Leave out the stops the guards refuse and keep the rest, so one weak pick does not cost the traveller the whole day.

    Returns the operations that remain, a note for each stop left out, and a reason when nothing usable is left."""
    left, notes = list(operations), []
    for _ in range(6):
        hit = _poor_adds(turn, left) or _extra_deck(turn, left) or _same_landmark(turn, left) or _other_days_place(turn, left)
        if hit is None:
            return left, notes, None
        reason, op = hit
        others = [item for item in left if item is not op and isinstance(item, dict) and item.get("action") in ("add", "replace")]
        if not others:
            return left, notes, reason
        left = [item for item in left if item is not op]
        notes.append(reason)
    return left, notes, None


def _repair_times(turn: Turn, operations: list, edited: set[int]) -> list[str]:
    """Put night streets after dinner, observation decks at sunset and the hotel last, on the days this change touched.

    Doing it in code is faster and safer than asking the model to retime: a model that is asked to fix times tends to
    move the wrong stop or drop one. The moves are a second small save, so the whole turn still undoes in one click."""
    touched = {op.get("day") for op in operations if isinstance(op, dict) and op.get("action") in ("add", "move")} | edited
    plan = _get_itinerary(turn)
    relaxed = (plan["trip"]["preferences"] or {}).get("pace") == "relaxed"
    moves = [move for day in plan["days"] if day["day"] in touched for move in day_checks.repairs(day, relaxed)]
    hours = _open_hours(turn, [day for day in plan["days"] if day["day"] in touched])
    moved = {move["activity_id"] for move in moves}
    moves += [move for day in plan["days"] if day["day"] in touched for move in day_checks.hours_moves(day, hours, moved)]
    if not moves:
        return []
    with Session(turn.engine, expire_on_commit=False) as db:
        trip = db.get(Trip, turn.trip_id)
        try:
            turn.apply(db, trip, turn.actor_id, [{"action": "retime", "activity_id": move["activity_id"],
                                                             "start_time": move["start_time"]} | ({"duration_minutes": move["duration_minutes"]} if "duration_minutes" in move else {})
                                                            for move in moves], turn.refs)
        except Exception:  # a clash or a conflicting edit: leave the times as saved, the checks will still report them
            db.rollback()
            return []
        turn.commit(db, trip)
        turn.applied_revision = trip.revision
    return [move["why"] for move in moves]


def _open_hours(turn: Turn, days: list[dict]) -> dict[str, list[tuple[int, int]]]:
    """Open spans per stop on its own date, from the weekly hours of places this server has looked up recently."""
    dates = {stop["activity_id"]: date.fromisoformat(day["date"]) for day in days for stop in day["stops"]}
    if not dates:
        return {}
    with Session(turn.engine) as db:
        rows = db.execute(select(Activity.id, Place.provider_place_id).join(Place, Place.id == Activity.place_id)
                          .where(Activity.id.in_(dates))).all()
    found = {}
    for activity_id, place_id in rows:
        card = place_search.cached_place(place_id)
        if card is not None and card.weekly_windows is not None:
            found[activity_id] = day_checks.day_windows(card.weekly_windows, dates[activity_id])
    return found


def _closed_at_time(days: list[dict], hours: dict[str, list[tuple[int, int]]]) -> list[str]:
    def spans(stop: dict) -> str:
        return ", ".join(f"{day_checks.clock(a)}-{day_checks.clock(b)}" for a, b in hours[stop["activity_id"]]) or "closed all day"
    return [f"Day {day['day']}: {stop['name']} is closed at {stop['start_time']} (open {spans(stop)} that day); move it into "
            f"its hours or swap it for a place that is open" for day in days for stop in day_checks.outside_hours(day, hours)]


def _open_issues(turn: Turn) -> list[str]:
    """What is still wrong on the days this turn saved, for the one chance to fix it before the model replies."""
    if not turn.touched_days:
        return []
    plan = _get_itinerary(turn)
    days = [day for day in plan["days"] if day["day"] in turn.touched_days]
    relaxed = (plan["trip"]["preferences"] or {}).get("pace") == "relaxed"
    found = (day_checks.early_finish(days, relaxed) + day_checks.deck_checks(plan["days"], turn.touched_days)
             + day_checks.holes(days) + day_checks.late_finish(days) + _closed_at_time(days, _open_hours(turn, days))
             + day_checks.wish_checks(days, turn.touched_days))
    return list(dict.fromkeys(found))[:8]


POOR_REVIEWS = 100  # a sight with fewer ratings than this is refused when saved


def _fresh(turn: Turn, lines: list[str]) -> list[str]:
    """The check messages not yet shown in this turn. Raising the same one every round only burns the model's rounds."""
    new = [line for line in lines if line not in turn.reported]
    turn.reported.update(new)
    return new


def _outline_checks(turn: Turn, operations: list) -> list[str]:
    """Places the trip outline planned for a day that the saved day does not have."""
    days = {op.get("day") for op in operations if isinstance(op, dict) and op.get("action") == "add"}
    with Session(turn.engine) as db:
        outline = latest_outline(db, turn.home_id) if turn.use_outline else None
        trip = db.get(Trip, turn.trip_id)
        trip_days = itinerary_edits.trip_days(db, trip)
        planned = {entry.get("day"): entry for entry in (outline or {}).get("days") or [] if isinstance(entry, dict)}
        found = []
        for number in sorted(day for day in days if isinstance(day, int) and day in planned and 1 <= day <= len(trip_days)):
            saved = set(db.scalars(select(Place.provider_place_id).join(Activity, Activity.place_id == Place.id)
                                   .where(Activity.trip_id == trip.id, Activity.day == trip_days[number - 1])))
            known = {card.get("provider_id"): card.get("name") for card in turn.cards.values()}
            for place_id in planned[number].get("place_ids") or []:
                if place_id not in saved and known.get(place_id):
                    found.append(f"Day {number}: the trip outline planned {known[place_id]} for this day but it is not saved; "
                                 f"add it (or say in the reply why it does not fit)")
    return found[:5]


def _stop_checks(turn: Turn, operations: list) -> dict:
    """Problems with the places just added: thin ratings, corridors, a gate beside its sight, tickets to book ahead."""
    cards = [turn.cards[str(op.get("place_ref"))] for op in operations
             if isinstance(op, dict) and op.get("action") == "add" and str(op.get("place_ref")) in turn.cards]
    weak = [issue for card in cards if (issue := day_checks.weak_stop(card.get("name", ""), card))]
    result = {}
    if weak:
        result["weak_stops"] = weak[:6]
    merged = day_checks.same_visit(cards)
    if merged:
        result["same_visit"] = merged[:4]
    tickets = day_checks.book_ahead([card.get("name", "") for card in cards])
    if tickets:
        result["book_ahead"] = tickets[:4]
    return result


def _timing_checks(turn: Turn, operations: list, edited: set[int] = frozenset()) -> dict:
    touched = {op.get("day") for op in operations if isinstance(op, dict) and op.get("action") in ("add", "move", "retime")} | edited
    days = _get_itinerary(turn)["days"]
    result = {}
    wrong_time = day_checks.time_checks(days, touched) + day_checks.hotel_last(days, touched)
    if wrong_time:
        result["time_checks"] = wrong_time[:8]
    wishes = day_checks.wish_checks(days, touched)
    if wishes:
        result["wish_checks"] = wishes[:6]
    balance = day_checks.balance_checks(days, touched)
    if balance:
        result["balance_checks"] = balance[:4]
    variety = day_checks.deck_checks(days, touched) + day_checks.late_finish([day for day in days if day["day"] in touched])
    if variety:
        result["variety_checks"] = variety[:4]
    return result


def _today() -> date:
    return trips.now().date()


def _closures(turn: Turn, operations: list) -> list[str]:
    """Added places closed on the day they were put on.

    Hours for the next 7 days (which include holiday changes) beat typical weekly hours, and the message says which was used.
    """
    days = {day["day"]: day for day in _get_itinerary(turn)["days"]}
    today = _today()
    found = []
    for op in operations:
        if not isinstance(op, dict) or op.get("action") != "add":
            continue
        card, day = turn.cards.get(str(op.get("place_ref"))), days.get(op.get("day"))
        if not card or not day:
            continue
        soon = 0 <= (date.fromisoformat(day["date"]) - today).days < 7 and card.get("upcoming_hours")
        for line in (card.get("upcoming_hours") if soon else card.get("hours")) or []:
            name, _, hours = str(line).partition(":")
            if name.strip() == day["weekday"] and "closed" in hours.casefold():
                basis = "per its hours for that date" if soon else "on its typical weekly hours; check the date before relying on it"
                found.append(f"{card['name']} is closed on {day['weekday']}s (day {op['day']}), {basis}")
    return found
