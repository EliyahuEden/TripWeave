"""Filling what the model left empty: free hours in a day, and the hotel at the end of each night."""

import math
import re

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import day_checks, place_search, provider_budget
from .assistant_review import DINNER, LUNCH, MEAL_MINUTES, _is_meal_stop, _repair_times
from .assistant_tools import _get_itinerary, _outline_place, latest_outline, other_day_places, outline_fit
from .assistant_turn import DAY_TRIP_FROM_METERS, Turn, _city_point, _ref_from_card
from .models import Activity, Place, Trip
from .provider_http import ProviderUnavailable

FILL_PER_TURN = 4
PACKED_DAY = 8  # stops: from here a day that runs past 22:00 is cut back


FILL_RADIUS_METERS = 1800
WIDE_RADIUS_METERS = 3500  # for a morning stop, when nothing close is left: a start at noon is worse than a short ride
FILL_MIN_RATING = 4.2
EVENING_MIN_RATING, EVENING_MIN_REVIEWS = 4.0, 100
MORNING_START = 9 * 60
MORNING_SLACK = 90  # at most this long between a filled morning stop and the first stop
EVENING_QUERIES = ("night views, illuminated sights and nightlife", "lively night street, old-town evening walk or wine bar")
# The plan request states the trip's pace ("Pace: relaxed."); that is not the traveller asking for free time.
PACE_WORDING = re.compile(r"pace:\s*relaxed\.?", re.IGNORECASE)
NO_FILL = re.compile(r"free time|relax|lighter|slow(er)? |rest\b|chill|leisure", re.IGNORECASE)


def _hole_spares(turn: Turn, plan: dict, number: int) -> list[str]:
    """Refs of the outline's spare places for one day, or none when the outline no longer fits the trip."""
    with Session(turn.engine) as db:
        outline = latest_outline(db, turn.home_id) if turn.use_outline and not turn.context else None
    if not outline or outline.get("fits") != outline_fit(plan["days"]):
        return []
    entry = next((item for item in outline.get("days") or [] if isinstance(item, dict) and item.get("day") == number), {})
    return [ref for place_id in entry.get("spare_place_ids") or [] if isinstance(place_id, str)
            and (ref := _outline_place(turn, place_id))]


def _usable_for_hole(card: dict, center: tuple[float, float], taken: tuple[set, set], decks_full: bool, evening: bool = False,
                     radius: int = FILL_RADIUS_METERS) -> bool:
    """A place that is worth a stop here: rated, not a meal or hotel, not already in the trip, close to the gap."""
    ids, names, *rest = taken
    name = card.get("name") or ""
    if card.get("category") in ("Food", "Stay") or card.get("provider_id") in ids or name.casefold() in names:
        return False
    # "Shinjuku Gyoen Cherry Tree Area" beside "Shinjuku Gyoen" is the same visit.
    if any(day_checks.same_landmark(card, other) for other in (rest[0] if rest else [])):
        return False
    # A view deck is a sunset stop, never a filler for a morning or an afternoon gap.
    if not evening and day_checks.is_view_deck(name):
        return False
    # A night street or view is judged on fewer ratings than a daytime sight: a lane of bars is rated less often.
    floor, best = (EVENING_MIN_REVIEWS, EVENING_MIN_RATING) if evening else (day_checks.MIN_REVIEWS, FILL_MIN_RATING)
    if (day_checks.weak_stop(name, card, floor) or (day_checks.NIGHT_PLACE.search(name) and not evening) or day_checks.ENTRANCE.search(name)
            or (decks_full and day_checks.is_view_deck(name))):
        return False
    if day_checks.MALL.search(name) or day_checks.TOUR.search(name):
        return False
    if ((card.get("rating") or 0) < best or (card.get("rating_count") or 0) < floor
            or card.get("latitude") is None or card.get("longitude") is None):
        return False
    return day_checks.meters(center, (card["latitude"], card["longitude"])) <= radius


def _hole_score(card: dict, center: tuple[float, float]) -> float:
    count = card.get("rating_count") or 0
    return card["rating"] * math.log10(1 + count) - day_checks.meters(center, (card["latitude"], card["longitude"])) / 400


def _hole_card(turn: Turn, center: tuple[float, float], taken: tuple[set, set], decks_full: bool, spares: list[str],
               query: str = "top rated sights, gardens and parks", kind: str | None = "attraction", evening: bool = False,
               radius: int = FILL_RADIUS_METERS) -> str | None:
    """The best ref for a gap: an outline spare when one fits, otherwise one nearby search."""
    cards = [turn.cards[ref] for ref in spares if ref in turn.cards and _usable_for_hole(turn.cards[ref], center, taken, decks_full, evening, radius)]
    if not cards:
        request = place_search.PlaceSearch(query=query, kind=kind, limit=10,
                                           radius_meters=radius)
        try:
            found = place_search.search(turn.places_provider, request, place_search.Point(latitude=center[0], longitude=center[1]),
                                        lambda key: provider_budget.reserve(turn.engine, key))
        except ProviderUnavailable:
            return None
        for place in found:
            card = place.model_dump(mode="json", exclude={"weekly_windows", "wheelchair_entrance"}) | {"source": turn.places_provider.name}
            if _usable_for_hole(card, center, taken, decks_full, evening, radius):
                cards.append(turn.cards[turn.remember(card, _ref_from_card(card))])
    best = max(cards, key=lambda card: _hole_score(card, center), default=None)
    return best["ref"] if best else None


def _for_day(turn: Turn, plan: dict, number: int, taken: tuple) -> tuple:
    """`taken` plus the places the outline keeps for the other days, so a filler never takes another day's anchor."""
    return ({*taken[0], *other_day_places(turn, plan["days"], number)}, *taken[1:])


DAY_QUERIES = (("top rated sights, gardens and parks", "attraction"), ("museums, shrines, markets and landmarks", None))


def _day_hole_card(turn: Turn, center: tuple[float, float], taken: tuple[set, set], decks_full: bool, spares: list[str],
                   radius: int = FILL_RADIUS_METERS) -> str | None:
    """A daytime stop for a gap: the first of the queries that has a usable place, so a busy area with every park and
    sight already planned still gets a museum or a market."""
    return next(filter(None, (_hole_card(turn, center, taken, decks_full, spares, query, kind, False, radius) for query, kind in DAY_QUERIES)), None)


def _is_day_trip(day: dict, points: dict[str, tuple[float, float]]) -> bool:
    """A day whose stops are centred a drive from its city."""
    home = _city_point(day.get("city"))
    spots = sorted(points[stop["activity_id"]] for stop in day["stops"] if stop["category"] != "Stay" and stop["activity_id"] in points)
    if not home or not spots:
        return False
    return day_checks.meters((home.latitude, home.longitude), spots[len(spots) // 2]) > DAY_TRIP_FROM_METERS


SHORT_DAY_ENDS_BY = 15 * 60  # a relaxed day over before three in the afternoon


def _fill_holes(turn: Turn) -> list[str]:
    """Fill a gap over two hours, and an evening that never started, on a day this turn saved, so a day is never left half empty.

    The model is told about gaps and usually fills them; this is the fallback for when it replies without doing so.
    One save, so the whole turn still undoes in one click. Relaxed trips and "free time" requests are left alone."""
    if turn.places_provider is None or not turn.touched_days or NO_FILL.search(PACE_WORDING.sub("", turn.request_text)):
        return []
    plan = _get_itinerary(turn)
    relaxed = (plan["trip"]["preferences"] or {}).get("pace") == "relaxed"
    # A relaxed trip keeps its slow days, but a day that is over by lunch with three stops still gets one afternoon stop.
    shorts = [day for day in plan["days"] if relaxed and day["day"] in turn.touched_days
              and 2 <= len([stop for stop in day["stops"] if stop["category"] != "Stay"]) <= 3
              and (day_checks.day_end(day) or 24 * 60) < SHORT_DAY_ENDS_BY]
    # The server fills only what the traveller's own wishes leave open: never a free afternoon, a free evening or a slow day.
    wanted = [(day, gap) for day in plan["days"] if day["day"] in turn.touched_days and day_checks.rules(day)["fill_gaps"]
              and len([stop for stop in day["stops"] if stop["category"] != "Stay"]) >= 4
              for gap in sorted(day_checks.gaps(day), key=lambda gap: -gap["length"])[:2]][:FILL_PER_TURN]
    evenings = [day for day in plan["days"] if day["day"] in turn.touched_days and day_checks.rules(day)["evening"] == "after_dinner"
                and "nightlife" not in day_checks.rules(day)["avoid"] and day_checks.early_finish([day], False)]
    mornings = [(day, first) for day in plan["days"] if day["day"] in turn.touched_days
                and "morning" not in day_checks.rules(day)["keep_free"] and (first := day_checks.late_start(day))]
    if relaxed:
        wanted, evenings, mornings = [], [], []
    if not wanted and not evenings and not mornings and not shorts:
        return []
    with Session(turn.engine) as db:
        rows = db.execute(select(Activity.id, Place.latitude, Place.longitude, Place.provider_place_id, Place.name)
                          .join(Place, Place.id == Activity.place_id).where(Activity.trip_id == turn.trip_id)).all()
    points = {row.id: (row.latitude, row.longitude) for row in rows if row.latitude is not None and row.longitude is not None}
    # A day trip is not padded with city stops: its gaps are the drive, and it is back late.
    away = {day["day"] for day in plan["days"] if _is_day_trip(day, points)}
    wanted = [item for item in wanted if item[0]["day"] not in away]
    evenings = [day for day in evenings if day["day"] not in away]
    mornings = [item for item in mornings if item[0]["day"] not in away]
    shorts = [day for day in shorts if day["day"] not in away]
    if not wanted and not evenings and not mornings and not shorts:
        return []
    taken = ({row.provider_place_id for row in rows if row.provider_place_id}, {row.name.casefold() for row in rows},
             [{"name": row.name, "latitude": row.latitude, "longitude": row.longitude} for row in rows])
    decks_full = sum(day_checks.is_view_deck(stop["name"]) for day in plan["days"] for stop in day["stops"]
                     if stop["category"] != "Stay") >= day_checks.deck_cap(len(plan["days"]))
    operations = []
    for day, gap in wanted:
        ends = [points.get(gap["before"]["activity_id"]), points.get(gap["after"]["activity_id"])]
        ends = [point for point in ends if point]
        if not ends:
            continue
        center = (sum(p[0] for p in ends) / len(ends), sum(p[1] for p in ends) / len(ends))
        # A gap of four hours or more takes two stops, so the afternoon is not one stop and three empty hours.
        start, room = gap["start"] + 19, gap["length"] - 30
        for _ in range(2 if gap["length"] >= 240 else 1):
            ref = _day_hole_card(turn, center, _for_day(turn, plan, day["day"], taken), decks_full, _hole_spares(turn, plan, day["day"]))
            if ref is None:
                break
            card = turn.cards[ref]
            length = min(card.get("duration_minutes") or 75, room) // 5 * 5
            if length < 45:
                break
            taken[0].add(card.get("provider_id"))
            taken[1].add(card["name"].casefold())
            taken[2].append({"name": card["name"], "latitude": card["latitude"], "longitude": card["longitude"]})
            operations.append({"action": "add", "day": day["day"], "place_ref": ref, "start_time": day_checks.clock(start // 5 * 5),
                               "duration_minutes": length, "notes": None})
            start, room = start + length + 20, room - length - 20
    evening_names: set[str] = set()
    morning_names: set[str] = set()
    for day in shorts:
        last = max((stop for stop in day["stops"] if stop["category"] != "Stay" and stop["start_time"]),
                   key=lambda stop: day_checks.minutes(stop["start_time"]) + (stop["duration_minutes"] or 0), default=None)
        center = points.get(last["activity_id"]) if last else None
        if center is None:
            continue
        ref = _day_hole_card(turn, center, _for_day(turn, plan, day["day"], taken), decks_full, _hole_spares(turn, plan, day["day"]))
        if ref is None:
            continue
        start = (max(day_checks.day_end(day) + 20, 13 * 60) + 4) // 5 * 5
        taken[0].add(turn.cards[ref].get("provider_id"))
        taken[1].add(turn.cards[ref]["name"].casefold())
        operations.append({"action": "add", "day": day["day"], "place_ref": ref, "start_time": day_checks.clock(start),
                           "duration_minutes": min(turn.cards[ref].get("duration_minutes") or 75, 90) // 5 * 5, "notes": None})
    for day in evenings:
        # A full day that ends before the evening gets one after-dinner stop near its last stop (a night view, an
        # illuminated sight, a night street), starting once dinner is over.
        last = max((stop for stop in day["stops"] if stop["category"] != "Stay" and stop["start_time"]),
                   key=lambda stop: day_checks.minutes(stop["start_time"]) + (stop["duration_minutes"] or 0))
        center = points.get(last["activity_id"])
        start = (max(day_checks.day_end(day) + 15, 19 * 60 + 30) + 4) // 5 * 5
        if center is None or start > 21 * 60 + 30:
            continue
        open_to = _for_day(turn, plan, day["day"], taken)
        ref = next(filter(None, (_hole_card(turn, center, open_to, decks_full, [], query, None, True, radius)
                                 for radius in (FILL_RADIUS_METERS, WIDE_RADIUS_METERS) for query in EVENING_QUERIES)), None)
        if ref is None:
            continue
        taken[0].add(turn.cards[ref].get("provider_id"))
        taken[1].add(turn.cards[ref]["name"].casefold())
        evening_names.add(turn.cards[ref]["name"])
        operations.append({"action": "add", "day": day["day"], "place_ref": ref, "start_time": day_checks.clock(start),
                           "duration_minutes": 75, "notes": None})
    for day, first in mornings:
        # A full day whose first stop is late gets a sight in the morning, so the day doesn't start at lunch.
        center = points.get(first["activity_id"])
        opens = day_checks.minutes(first["start_time"])
        if center is None:
            continue
        open_to = _for_day(turn, plan, day["day"], taken)
        ref = next(filter(None, (_day_hole_card(turn, center, open_to, decks_full, _hole_spares(turn, plan, day["day"]), radius)
                                 for radius in (FILL_RADIUS_METERS, WIDE_RADIUS_METERS))), None)
        if ref is None:
            continue
        length = min(turn.cards[ref].get("duration_minutes") or 75, 90, opens - MORNING_START + 45 - 15) // 5 * 5
        if length < 45:
            continue
        # Close to the first stop, so the stop does not leave a gap of hours before it (but never before the morning starts).
        start = max(MORNING_START, opens - length - MORNING_SLACK) if MORNING_START + length + 15 <= opens else opens - length - 15
        taken[0].add(turn.cards[ref].get("provider_id"))
        taken[1].add(turn.cards[ref]["name"].casefold())
        morning_names.add(turn.cards[ref]["name"])
        operations.append({"action": "add", "day": day["day"], "place_ref": ref, "start_time": day_checks.clock(start // 5 * 5),
                           "duration_minutes": length, "notes": None})
    if not operations:
        return []
    with Session(turn.engine, expire_on_commit=False) as db:
        trip = db.get(Trip, turn.trip_id)
        before = trip.revision
        try:
            changes, _ = turn.apply(db, trip, turn.actor_id, operations, turn.refs)
        except Exception:  # a clash or a conflicting edit: the gap stays, and the traveller can still ask for a stop
            db.rollback()
            return []
        turn.commit(db, trip)
        if turn.base_revision is None:
            turn.base_revision = before
        turn.applied_revision = trip.revision
    turn.touched_days |= {op["day"] for op in operations}
    # A hotel saved for the end of the day has to stay last, now that something comes after dinner.
    def reason(change: str) -> str:
        if any(f"Added {name} " in change for name in evening_names):
            return f"{change} as an evening stop"
        if any(f"Added {name} " in change for name in morning_names):
            return f"{change} so the day starts in the morning"
        return f"{change} to fill a long gap"
    changes = [reason(change) if change.startswith("Added") else change for change in changes]
    return changes + _repair_times(turn, operations, set())


# A meal the model left just outside its window is moved into it; one it left out is added near the day's stops.
MEALS = {"lunch": (LUNCH, 12 * 60 + 30, 60, (10 * 60, 16 * 60)), "dinner": (DINNER, 19 * 60, 90, (16 * 60, 22 * 60 + 30))}
MEAL_QUERIES = {"lunch": "popular local restaurant for lunch", "dinner": "popular local restaurant for dinner"}


def _usable_meal(card: dict, center: tuple[float, float], taken: tuple[set, set, list]) -> bool:
    ids, names, _ = taken
    return (card.get("category") == "Food" and card.get("provider_id") not in ids and (card.get("name") or "").casefold() not in names
            and not day_checks.DRINKS.search(card.get("name") or "") and (card.get("rating") or 0) >= FILL_MIN_RATING
            and (card.get("rating_count") or 0) >= day_checks.MIN_FOOD_REVIEWS
            and card.get("latitude") is not None and card.get("longitude") is not None
            and day_checks.meters(center, (card["latitude"], card["longitude"])) <= FILL_RADIUS_METERS)


def _meal_card(turn: Turn, meal: str, center: tuple[float, float], taken: tuple[set, set, list]) -> str | None:
    request = place_search.PlaceSearch(query=MEAL_QUERIES[meal], kind="restaurant", limit=10, radius_meters=FILL_RADIUS_METERS)
    try:
        found = place_search.search(turn.places_provider, request, place_search.Point(latitude=center[0], longitude=center[1]),
                                    lambda key: provider_budget.reserve(turn.engine, key))
    except ProviderUnavailable:
        return None
    cards = []
    for place in found:
        card = place.model_dump(mode="json", exclude={"weekly_windows", "wheelchair_entrance"}) | {"source": turn.places_provider.name}
        if _usable_meal(card, center, taken):
            cards.append(turn.cards[turn.remember(card, _ref_from_card(card))])
    best = max(cards, key=lambda card: _hole_score(card, center), default=None)
    return best["ref"] if best else None


def _fix_meals(turn: Turn) -> list[str]:
    """Lunch and dinner on a day this turn saved, when the day's rules plan them and the model left one out.

    The meal check tells the model first; this runs only when it replied without fixing it. A meal just outside its
    window is moved into it; a missing one is added near the stop closest to mealtime, in a free slot. A day with no room
    keeps its gap and the reply's checks still say so. A lunch-only day (an evening kept free) never gets a dinner."""
    if turn.places_provider is None or not turn.touched_days:
        return []
    plan = _get_itinerary(turn)
    with Session(turn.engine) as db:
        rows = db.execute(select(Activity.id, Place.latitude, Place.longitude, Place.provider_place_id, Place.name)
                          .join(Place, Place.id == Activity.place_id).where(Activity.trip_id == turn.trip_id)).all()
    points = {row.id: (row.latitude, row.longitude) for row in rows if row.latitude is not None and row.longitude is not None}
    taken = ({row.provider_place_id for row in rows if row.provider_place_id}, {row.name.casefold() for row in rows}, [])
    operations, notes = [], {}
    for day in plan["days"]:
        timed = [stop for stop in day["stops"] if stop["start_time"] and stop["category"] != "Stay"]
        if day["day"] not in turn.touched_days or len(timed) < 4:
            continue
        wanted = {"lunch_and_dinner": ("lunch", "dinner"), "lunch": ("lunch",)}.get(day_checks.rules(day)["meals"], ())
        blocked = [day_checks.PART_HOURS[part] for part in day_checks.rules(day)["keep_free"]]
        for meal in wanted:
            (first, last), desired, length, (near_low, near_high) = MEALS[meal]
            low, high = day_checks.minutes(first), day_checks.minutes(last)
            meals = [stop for stop in timed if _is_meal_stop(stop["category"], stop["name"]) and (stop["duration_minutes"] or 0) >= MEAL_MINUTES]
            if any(low <= day_checks.minutes(stop["start_time"]) <= high for stop in meals):
                continue
            busy = [(day_checks.minutes(stop["start_time"]), day_checks.minutes(stop["start_time"]) + (stop["duration_minutes"] or 0))
                    for stop in timed] + blocked
            # Just outside the window: move that meal in, rather than adding a second one.
            near = next((stop for stop in meals if not stop["locked"] and near_low <= day_checks.minutes(stop["start_time"]) <= near_high), None)
            if near:
                start, span = day_checks.minutes(near["start_time"]), near["duration_minutes"] or length
                others = [item for item in busy if item != (start, start + span)]
                slot = day_checks._free_slot(others, span, desired, low, high)
                if slot is not None:
                    operations.append({"action": "retime", "day": day["day"], "place_ref": None, "activity_id": near["activity_id"],
                                       "position": None, "start_time": day_checks.clock(slot), "duration_minutes": None, "notes": None})
                    notes[near["name"]] = f"Moved {near['name']} to {day_checks.clock(slot)} so day {day['day']} has {meal}"
                    timed = [dict(stop, start_time=day_checks.clock(slot)) if stop is near else stop for stop in timed]
                    continue
            slot = day_checks._free_slot(busy, length, desired, low, high)
            if slot is None:
                continue
            closest = min((stop for stop in timed if stop["activity_id"] in points),
                          key=lambda stop: abs(day_checks.minutes(stop["start_time"]) - slot), default=None)
            ref = _meal_card(turn, meal, points[closest["activity_id"]], taken) if closest else None
            if ref is None:
                continue
            card = turn.cards[ref]
            taken[0].add(card.get("provider_id"))
            taken[1].add(card["name"].casefold())
            operations.append({"action": "add", "day": day["day"], "place_ref": ref, "start_time": day_checks.clock(slot),
                               "duration_minutes": length, "notes": None})
            notes[card["name"]] = meal
            timed.append({"activity_id": None, "name": card["name"], "category": "Food", "start_time": day_checks.clock(slot),
                          "duration_minutes": length, "locked": False})
    if not operations:
        return []
    with Session(turn.engine, expire_on_commit=False) as db:
        trip = db.get(Trip, turn.trip_id)
        before = trip.revision
        try:
            changes, _ = turn.apply(db, trip, turn.actor_id, operations, turn.refs)
        except Exception:  # a clash or a conflicting edit: the meal check in the reply still reports the gap
            db.rollback()
            return []
        turn.commit(db, trip)
        if turn.base_revision is None:
            turn.base_revision = before
        turn.applied_revision = trip.revision
    result = []
    for change in changes:
        name = next((item for item in notes if change.startswith(f"Added {item} ")), None)
        moved = next((text for item, text in notes.items() if change.startswith(f"Retimed {item}")), None)
        result.append(f"{change} for {notes[name]}" if name else moved or change)
    return result


STAY_ASKED = re.compile(r"to stay in as the last stop of the day|add an? [\w -]+ to stay", re.IGNORECASE)


def _trim_late_days(turn: Turn) -> list[str]:
    """A day this turn saved that runs on past about 22:00 loses its last sight, so the traveller is not left to cut it.

    The check tells the model first; this runs only when the reply still left the day long. Only a sight (not a meal,
    a hotel or a locked stop) is cut, and only from a packed day: a lighter day that ends late is the evening stop the
    server just added on purpose."""
    if not turn.touched_days:
        return []
    operations, notes = [], []
    for day in _get_itinerary(turn)["days"]:
        sights = [stop for stop in day["stops"] if stop["start_time"] and not stop["locked"]
                  and stop["category"] not in ("Stay", "Food")]
        end = day_checks.day_end(day)
        packed = len([stop for stop in day["stops"] if stop["category"] != "Stay"]) >= PACKED_DAY
        if day["day"] not in turn.touched_days or end is None or end <= day_checks.LATE_ENDS or len(sights) < 3 or not packed:
            continue
        last = max((stop for stop in day["stops"] if stop["start_time"] and stop["category"] != "Stay"),
                   key=lambda stop: day_checks.minutes(stop["start_time"]))
        if last not in sights:  # the day ends on a meal or a fixed plan: cutting an earlier sight would not shorten it
            continue
        operations.append({"action": "remove", "activity_id": last["activity_id"]})
        notes.append(f"Removed {last['name']} from day {day['day']} so the day ends by about 22:00")
    if not operations:
        return []
    with Session(turn.engine, expire_on_commit=False) as db:
        trip = db.get(Trip, turn.trip_id)
        before = trip.revision
        try:
            turn.apply(db, trip, turn.actor_id, operations, turn.refs)
        except Exception:  # a clash or a conflicting edit: the day stays long and the check still says so
            db.rollback()
            return []
        turn.commit(db, trip)
        if turn.base_revision is None:
            turn.base_revision = before
        turn.applied_revision = trip.revision
    return notes


def _add_hotel(turn: Turn) -> list[str]:
    """The place to stay the plan request asked for, when the model left it out: the best-rated hotel near the last stop of
    each city's first day, as that day's last stop. A city that already has one is left alone."""
    if turn.places_provider is None or not turn.touched_days or not STAY_ASKED.search(turn.request_text):
        return []
    plan = _get_itinerary(turn)
    stays = {day["city"] for day in plan["days"] if any(stop["category"] == "Stay" for stop in day["stops"])}
    firsts: dict = {}
    for day in plan["days"]:
        if day["city"] and day["city"] not in firsts:
            firsts[day["city"]] = day
    jobs = [day for city, day in firsts.items() if city not in stays and day["day"] in turn.touched_days and day["stops"]][:2]
    if not jobs:
        return []
    with Session(turn.engine) as db:
        rows = {row.id: (row.latitude, row.longitude) for row in db.execute(
            select(Activity.id, Place.latitude, Place.longitude).join(Place, Place.id == Activity.place_id)
            .where(Activity.trip_id == turn.trip_id)).all() if row.latitude is not None}
    operations = []
    for day in jobs:
        last = max((stop for stop in day["stops"] if stop["start_time"] and stop["category"] != "Stay"),
                   key=lambda stop: stop["start_time"], default=None)
        center = rows.get(last["activity_id"]) if last else None
        if center is None:
            continue
        try:
            found = place_search.search(turn.places_provider, place_search.PlaceSearch(query="hotels", kind="hotel", limit=10, radius_meters=3000),
                                        place_search.Point(latitude=center[0], longitude=center[1]),
                                        lambda key: provider_budget.reserve(turn.engine, key))
        except ProviderUnavailable:
            continue
        good = [place for place in found if (place.rating or 0) >= 4.0 and (place.rating_count or 0) >= day_checks.MIN_REVIEWS]
        if not good:
            continue
        best = max(good, key=lambda place: place.rating * math.log10(1 + place.rating_count)
                   - day_checks.meters(center, (place.latitude, place.longitude)) / 500)
        card = best.model_dump(mode="json", exclude={"weekly_windows", "wheelchair_entrance"}) | {"source": turn.places_provider.name}
        ref = turn.remember(card, _ref_from_card(card))
        operations.append({"action": "add", "day": day["day"], "place_ref": ref, "start_time": "22:00", "duration_minutes": 30,
                           "notes": "Nearby stay option; check the date and rates on a booking site."})
    if not operations:
        return []
    with Session(turn.engine, expire_on_commit=False) as db:
        trip = db.get(Trip, turn.trip_id)
        before = trip.revision
        try:
            changes, _ = turn.apply(db, trip, turn.actor_id, operations, turn.refs)
        except Exception:
            db.rollback()
            return []
        turn.commit(db, trip)
        if turn.base_revision is None:
            turn.base_revision = before
        turn.applied_revision = trip.revision
    return changes + _repair_times(turn, operations, set())
