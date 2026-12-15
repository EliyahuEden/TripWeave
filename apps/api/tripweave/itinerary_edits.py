"""Apply a batch of itinerary edits from the assistant as one trip revision.

The whole batch is one `trips.bump`, so the revision before it is saved as a checkpoint and the
change can be undone in one step with `itinerary_versions.restore`. Every edit is checked here;
the model never writes to the database itself.
"""

import re
from dataclasses import dataclass
from datetime import date, time

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import assistant_checks, evidence, route_planning, trips
from .feasibility import Fact, usable_travel, validate
from .models import Activity, Place, Trip, TripDay

def _position(position, count: int, where: str) -> int:
    """Where a stop goes in its day. None is the end. A number past the ends is the nearest end: a model that numbers a
    batch of adds 1..N on an empty day means "in this order", and a stop's time sorts the day anyway."""
    if position is None:
        return count
    if type(position) is not int:
        raise EditError(f"Position must be a whole number between 0 and {count}{where}.")
    return min(max(position, 0), count)


ACTIONS = ("add", "replace", "remove", "move", "retime", "clear_day")
DEFAULT_MINUTES = {"attraction": 90, "museum": 120, "park": 75, "restaurant": 75, "cafe": 40,
                   "nightlife": 90, "shopping": 60, "hotel": 30}
CATEGORY = {"attraction": "Sightseeing", "museum": "Culture", "park": "Nature", "restaurant": "Food", "cafe": "Food",
            "nightlife": "Food", "shopping": "Shopping", "hotel": "Stay"}
CLOCK = re.compile(r"([01][0-9]|2[0-3]):([0-5][0-9])")
MAX_OPERATIONS = 60

OPERATION_SCHEMA = {
    "type": "object", "additionalProperties": False,
    "required": ["action", "day", "place_ref", "activity_id", "position", "start_time", "duration_minutes", "notes"],
    "properties": {
        "action": {"type": "string", "enum": list(ACTIONS)},
        "day": {"type": ["integer", "null"], "description": "1-based trip day. Needed for add, move and clear_day."},
        "place_ref": {"type": ["string", "null"], "description": "A ref returned by search_places. Needed for add or replace."},
        "activity_id": {"type": ["string", "null"], "description": "Existing activity id for replace, remove, move and retime."},
        "position": {"type": ["integer", "null"], "description": "0-based position in the day; null adds at the end."},
        "start_time": {"type": ["string", "null"], "description": "Local 24-hour time HH:MM, or null."},
        "duration_minutes": {"type": ["integer", "null"]},
        "notes": {"type": ["string", "null"], "description": "Short tip shown on the stop, under 200 characters."},
    },
}


class EditError(Exception):
    """An edit the assistant asked for cannot be applied; the message is shown to the model."""


@dataclass(frozen=True)
class PlaceRef:
    name: str
    kind: str
    latitude: float
    longitude: float
    provider_place_id: str | None = None
    category: str | None = None
    duration_minutes: int | None = None


def _clock(value: str | None) -> time | None:
    if value is None:
        return None
    if not isinstance(value, str) or not (match := CLOCK.fullmatch(value.strip())):
        raise EditError(f"Start time {value!r} must be HH:MM.")
    return time(int(match[1]), int(match[2]))


def _minutes(value: int | None, fallback: int) -> int:
    minutes = fallback if value is None else value
    if type(minutes) is not int or not 5 <= minutes <= 720:
        raise EditError("Durations must be between 5 and 720 minutes.")
    return minutes


def trip_days(db: Session, trip: Trip) -> list[date]:
    return list(db.scalars(select(TripDay.date).where(TripDay.trip_id == trip.id).order_by(TripDay.date)))


def apply(db: Session, trip: Trip, actor_id: str, operations: list[dict], refs: dict[str, PlaceRef], *,
          long_travel: list[str] | None = None, review: dict[str, list[str]] | None = None,
          step_free: bool = False) -> tuple[list[str], list[str]]:
    """Apply `operations` in order. Returns (what changed, schedule warnings). Raises EditError on a bad edit."""
    if not operations:
        raise EditError("No changes were given.")
    if len(operations) > MAX_OPERATIONS:
        raise EditError(f"Send at most {MAX_OPERATIONS} changes at once.")
    days = trip_days(db, trip)
    if not days:
        raise EditError("This trip has no dates yet, so stops cannot be placed on days.")

    def day_of(number) -> date:
        if type(number) is not int or not 1 <= number <= len(days):
            raise EditError(f"Day must be between 1 and {len(days)}.")
        return days[number - 1]

    def activity(activity_id) -> Activity:
        row = db.scalar(select(Activity).where(Activity.trip_id == trip.id, Activity.id == activity_id)) \
            if isinstance(activity_id, str) else None
        if row is None:
            raise EditError(f"Activity {activity_id!r} is not in this itinerary. Call get_itinerary for current ids.")
        return row

    def renumber(day: date, ordered: list[Activity] | None = None):
        for index, row in enumerate(ordered if ordered is not None else trips.activity_rows(db, trip.id, day)):
            row.position = index

    def place_name(row: Activity) -> str:
        place = db.get(Place, row.place_id)
        return place.name if place else "a stop"

    def drop(row: Activity):
        place = db.get(Place, row.place_id)
        db.delete(row)
        db.flush()
        if place is not None:
            db.delete(place)

    trips.bump(db, trip, trip.revision, actor_id, "activity.assistant")
    changes: list[str] = []
    touched: set[date] = set()
    added_ids: set[str] = set()
    for op in operations:
        action = op.get("action")
        if action not in ACTIONS:
            raise EditError(f"Unknown change {action!r}.")
        notes = op.get("notes")
        if notes is not None and (not isinstance(notes, str) or len(notes) > 400):
            raise EditError("Notes must be under 400 characters.")
        if action in ("add", "replace"):
            ref = refs.get(op.get("place_ref") or "")
            if ref is None:
                raise EditError(f"Unknown place_ref {op.get('place_ref')!r}. Use a ref returned by search_places in this conversation.")
            previous = activity(op.get("activity_id")) if action == "replace" else None
            if previous and previous.locked:
                raise EditError(f"{place_name(previous)} is locked and cannot be replaced.")
            day = previous.day if previous else day_of(op.get("day"))
            position = previous.position if previous else op.get("position")
            duration = previous.duration_minutes if previous else ref.duration_minutes or DEFAULT_MINUTES.get(ref.kind, 60)
            start = previous.start_time if previous and op.get("start_time") is None else _clock(op.get("start_time"))
            if previous:
                old_name = place_name(previous)
                old_place = db.get(Place, previous.place_id)
                if old_place and (old_place.name, old_place.latitude, old_place.longitude) == (
                    ref.name, ref.latitude, ref.longitude,
                ):
                    raise EditError("Choose a different place to replace this stop.")
                drop(previous)
            ordered = trips.activity_rows(db, trip.id, day)
            position = _position(position, len(ordered), f" on day {op.get('day')}")
            place = trips.save_place(db, trip.id, {
                "name": ref.name[:120], "category": ref.category or CATEGORY.get(ref.kind, "Other"),
                "latitude": ref.latitude, "longitude": ref.longitude,
            }, "manual" if ref.provider_place_id else "sample")
            place.provider_place_id = ref.provider_place_id
            row = Activity(trip_id=trip.id, place_id=place.id, day=day, position=position,
                           duration_minutes=_minutes(op.get("duration_minutes"), duration),
                           start_time=start, locked=False, notes=(notes or "").strip())
            db.add(row)
            db.flush()
            ordered.insert(position, row)
            renumber(day, ordered)
            touched.add(day)
            if previous:
                changes.append(f"Replaced {old_name} with {ref.name}")
            else:
                added_ids.add(row.id)
                changes.append(f"Added {ref.name} to day {op['day']}")
        elif action == "remove":
            row = activity(op.get("activity_id"))
            if row.locked:
                raise EditError(f"{place_name(row)} is locked by the traveller and cannot be removed.")
            day, name = row.day, place_name(row)
            touched.add(day)
            drop(row)
            renumber(day)
            changes.append(f"Removed {name}")
        elif action == "move":
            row = activity(op.get("activity_id"))
            day = day_of(op.get("day"))
            if row.locked and row.day != day:
                raise EditError(f"{place_name(row)} is locked to its day.")
            old_day = row.day
            touched.update((old_day, day))
            target = [item for item in trips.activity_rows(db, trip.id, day) if item.id != row.id]
            position = op.get("position")
            position = _position(position, len(target), "")
            row.day = day
            if op.get("start_time") is not None and not row.locked:
                row.start_time = _clock(op.get("start_time"))
            elif old_day != day and not row.locked:
                row.start_time = None
            target.insert(position, row)
            renumber(day, target)
            if old_day != day:
                renumber(old_day, [item for item in trips.activity_rows(db, trip.id, old_day) if item.id != row.id])
            changes.append(f"Moved {place_name(row)} to day {op['day']}")
        elif action == "retime":
            row = activity(op.get("activity_id"))
            if row.locked:
                raise EditError(f"{place_name(row)} is locked; its time cannot change.")
            touched.add(row.day)
            row.start_time = _clock(op.get("start_time"))
            if op.get("duration_minutes") is not None:
                row.duration_minutes = _minutes(op.get("duration_minutes"), row.duration_minutes)
            if notes is not None:
                row.notes = notes.strip()
            changes.append(f"Retimed {place_name(row)}")
        else:
            day = day_of(op.get("day"))
            touched.add(day)
            removed = [row for row in trips.activity_rows(db, trip.id, day) if not row.locked]
            for row in removed:
                drop(row)
            renumber(day)
            changes.append(f"Cleared {len(removed)} stops from day {op['day']}")
    for day in touched:
        _order_by_time(trips.activity_rows(db, trip.id, day))
    db.flush()
    plan = evidence.snapshot(db, trip)
    places = assistant_checks.place_evidence(db, plan, touched) if review is not None else {}
    if long_travel is not None:
        travel = {}
        route_changes = _review_routes(db, plan, days, touched, added_ids, long_travel, travel)
        shifted = [line for day in touched for line in _make_room(db, trip.id, day, travel)]
        if route_changes or shifted:
            changes = route_changes + changes + shifted
            openings = plan.openings
            plan = evidence.snapshot(db, trip)
            plan.openings.update(openings)
        if review is not None:
            for key, fact in travel.items():
                if not usable_travel(plan.travel.get(key), plan.at):
                    plan.travel[key] = fact
    result = validate(plan.stops, plan.zone, **plan.options())
    if review is not None:
        review.update(assistant_checks.schedule_review(plan, result, places, days, touched, step_free))
    # Only the days this change touched: warnings left on other days would send the assistant back to them on every save.
    warnings = sorted({item.code for item in result.diagnostics if item.severity in ("conflict", "preference")
                       and (item.day is None or item.day in touched)})
    return changes, warnings


def _order_by_time(rows: list[Activity]):
    """Put a fully timed day in clock order. A retime or a timed add otherwise leaves the list order and the times
    disagreeing, and no further retime can fix that."""
    if rows and all(row.start_time is not None for row in rows):
        for position, row in enumerate(sorted(rows, key=lambda row: (row.start_time, row.position))):
            row.position = position


def _make_room(db: Session, trip_id: str, day: date, travel: dict[tuple[str, str, date], Fact[int]]) -> list[str]:
    """Push unlocked stops later so each starts after the one before it ends plus the travel between them.

    Fixing this on the server saves the assistant a round of retimes for every tight leg. A stop is never moved past
    the end of the day; the schedule check reports what still does not fit.
    """
    rows = trips.activity_rows(db, trip_id, day)
    lines = []
    for before, row in zip(rows, rows[1:]):
        if before.start_time is None or row.start_time is None or row.locked:
            continue
        fact = travel.get((before.place_id, row.place_id, day)) if before.place_id != row.place_id else None
        ready = _clock_minutes(before.start_time) + before.duration_minutes + (fact.value if fact else 0)
        ready = -(-ready // 5) * 5  # round up to five minutes, like a planned time
        if ready <= _clock_minutes(row.start_time) or ready + row.duration_minutes > 24 * 60:
            continue
        row.start_time = time(ready // 60, ready % 60)
        place = db.get(Place, row.place_id)
        lines.append(f"Moved {place.name if place else 'a stop'} to {row.start_time:%H:%M} to leave time to get there")
    db.flush()
    return lines


def _clock_minutes(value: time) -> int:
    return value.hour * 60 + value.minute


def _travel_time(minutes: int) -> str:
    hours, rest = divmod(minutes, 60)
    return f"{hours} h {rest:02d} min" if hours else f"{rest} min"


def _review_routes(db, plan, days, touched, added_ids, long_travel, travel: dict[tuple[str, str, date], Fact[int]]):
    rows = {row.id: row for row in plan.rows}
    route_changes = []
    for number, day in enumerate(days, 1):
        if day not in touched:
            continue
        stops = tuple(stop for stop in plan.stops if stop.day == day)
        # Order by free straight-line estimates, then buy Google times only for the legs of the final order:
        # n - 1 legs instead of every pair of stops, which made AI planning cost dollars per day.
        matrix, places = route_planning.day_matrix(db, plan, stops, editing=True, live=frozenset())
        if not matrix:
            continue
        new_stops = frozenset(stop.id for stop in stops if stop.id in added_ids)
        if len(new_stops) >= 3 and day not in plan.protected_days and len(matrix) == len(stops) * (len(stops) - 1):
            route = route_planning.reorder(plan, stops, day, matrix, places, flexible_ids=new_stops)
            options = plan.options() | {"locks": tuple(lock for lock in plan.locks if lock.day == day)}
            if route.after_minutes is not None and validate(route.stops, plan.zone, **options).status != "infeasible":
                stops = route.stops
                for position, stop in enumerate(stops):
                    rows[stop.id].position = position
                    rows[stop.id].start_time = stop.start
                credit = route_planning.source_label(route.sources)
                route_changes.append(f"Reordered day {number} to cut travel from {_travel_time(route.before_minutes)} "
                                     f"to {_travel_time(route.after_minutes)} ({credit or 'estimates'})")
        legs = frozenset((first.id, second.id) for first, second in zip(stops, stops[1:]))
        matrix, places = route_planning.day_matrix(db, plan, stops, editing=True, live=legs)
        ids = {stop.id: stop.place_id for stop in stops}
        travel.update({(ids[first], ids[second], day): fact for (first, second), fact in matrix.items()
                       if (first, second) in legs and ids[first] != ids[second]})
        for first, second in zip(stops, stops[1:]):
            fact = matrix.get((first.id, second.id))
            if fact is not None and fact.value > 25:
                long_travel.append(f"Day {number}: {places[first.place_id].name} to {places[second.place_id].name}: "
                                   f"{_travel_time(fact.value)} ({fact.source})")
    return route_changes
