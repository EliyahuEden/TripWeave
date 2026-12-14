"""The `update_itinerary` tool: checks the model's change, repairs or refuses it, and saves it."""

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import change_review, itinerary_checks, itinerary_edits
from .assistant_tools import traveller_style, _days_added_to, _doubled_places, _far_places, _repeated_places
from .assistant_turn import Turn
from .models import Trip, TripMember
from .assistant_review import (
    _area_checks,
    _closures,
    _days_of_edited_stops,
    _drop_refused,
    _drop_wrong_time_notes,
    _fresh,
    _gaps,
    _meal_checks,
    _outline_checks,
    _repair_times,
    _second_hotel,
    _stop_checks,
    _timing_checks,
)

def _update_itinerary(turn: Turn, args: dict) -> dict:
    if turn.context:
        return {"error": "This is a request for recommendations. The traveller chooses actions from the reply.", "applied": False}
    operations = args.get("operations")
    if not isinstance(operations, list):
        return {"error": "operations must be a list."}
    if turn.assigned_date:
        with Session(turn.engine) as db:
            try:
                turn.check_scope(db, db.get(Trip, turn.trip_id), operations)
            except itinerary_edits.EditError as error:
                return {"error": str(error), "applied": False}
    if turn.aliases:  # working on a copy: a stop id the model kept from the trip itself names the copy's stop
        operations = [dict(op, activity_id=turn.aliases.get(str(op.get("activity_id")), op.get("activity_id")))
                      if isinstance(op, dict) and op.get("activity_id") else op for op in operations]
    hotels = sum(1 for op in operations if isinstance(op, dict) and op.get("action") in ("add", "replace")
                 and (ref := turn.refs.get(str(op.get("place_ref")))) is not None
                 and (ref.kind == "hotel" or ref.category == "Stay"))
    if hotels and turn.hotels_added + hotels > 1:
        return {"error": "Add at most one place to stay, and only when the traveller asks you to add it. List the other hotel options in "
                         "the reply's \"Where to stay\" section instead.", "applied": False}
    second = _second_hotel(turn, operations) if hotels else None
    if second:
        return {"error": second, "applied": False}
    operations, left_out, refused = _drop_refused(turn, operations)
    operations = _drop_wrong_time_notes(operations)
    if refused:
        return {"error": "Nothing was changed. " + refused, "applied": False}
    repeated = _repeated_places(turn, operations)
    if repeated:
        return {"error": "Nothing was changed. Already in the itinerary: " + "; ".join(repeated[:8]) + ". Choose different places "
                         "(search again) instead of repeating them, unless the traveller asked for a repeat.", "applied": False}
    doubled = _doubled_places(turn, operations)
    if doubled:
        return {"error": "Nothing was changed. Added more than once in this change: " + "; ".join(doubled[:8]) + ". Use each "
                         "place once and choose different places for the other stops.", "applied": False}
    days = _days_added_to(turn, operations)
    if len(days) > 1:
        return {"error": f"Nothing was changed. This change adds stops to days {', '.join(map(str, days))}. Save one day per "
                         f"update_itinerary call: call it for day {days[0]} now, then for each other day.", "applied": False}
    far =_far_places(turn, operations)
    if far:
        return {"error": "Nothing was changed. " + "; ".join(far[:6]) + ". Search with destination set to that day's city and use only "
                         "places from there.", "applied": False}
    edited = _days_of_edited_stops(turn, operations)
    with Session(turn.engine, expire_on_commit=False) as db:
        trip = db.get(Trip, turn.trip_id)
        role = db.scalar(select(TripMember.role).where(TripMember.trip_id == trip.id, TripMember.user_id == turn.actor_id))
        if role not in ("owner", "editor") or trip.archived:
            return {"error": "The traveller cannot edit this trip."}
        before = trip.revision
        long_travel: list[str] = []
        visit_checks: dict[str, list[str]] = {}
        step_free = turn.step_free or args.get("check_step_free") is True or traveller_style(db, trip, turn.request_text, turn.home_id).step_free
        try:
            changes, warnings = turn.apply(
                db, trip, turn.actor_id, operations, turn.refs, long_travel=long_travel,
                review=visit_checks, step_free=step_free,
            )
        except itinerary_edits.EditError as exc:
            db.rollback()
            return {"error": str(exc), "applied": False}
        except Exception as exc:  # a conflicting edit from someone else, or a constraint
            db.rollback()
            detail = getattr(exc, "detail", None)
            return {"error": detail if isinstance(detail, str) else "The change could not be saved.", "applied": False}
        turn.commit(db, trip)
        if turn.base_revision is None:
            turn.base_revision = before
        turn.applied_revision = trip.revision
        turn.changes.extend(changes)
        turn.warnings = warnings
        turn.visit_checks.update(visit_checks)
        turn.step_free = step_free
        turn.hotels_added += hotels
        turn.touched_days |= {op["day"] for op in operations if isinstance(op, dict) and isinstance(op.get("day"), int)
                              and op.get("action") in ("add", "move")} | edited
    moved = _repair_times(turn, operations, edited)
    if moved:
        changes = [*changes, *moved]
        turn.changes.extend(moved)  # the traveller sees these in the answer's list of changes, like any other
    result = {"applied": True, "changes": changes, "schedule_warnings": warnings}
    if left_out:
        result["left_out"] = [f"{note} It was left out; the rest was saved." for note in left_out]
    if moved:
        result["moved_by_the_server"] = moved
    result["visit_checks"] = [issue for day in sorted(visit_checks) for issue in visit_checks[day]]
    closed = _closures(turn, operations)
    if closed:
        result["closed_that_day"] = closed
    # Every check is shown once per turn: a problem the model chose to keep is not worth another round.
    checks = {"meal_checks": _meal_checks(turn, operations, edited), "area_checks": _area_checks(turn, operations, edited),
              "outline_checks": _outline_checks(turn, operations)}
    checks["transfer_checks"] = _transfer_checks(turn, operations, edited)
    for key, value in {**_stop_checks(turn, operations), **_timing_checks(turn, operations, edited)}.items():
        checks[key] = value
    for key, lines in checks.items():
        if lines := _fresh(turn, lines):
            result[key] = lines
    if gaps := _fresh(turn, _gaps(turn)):
        result["free_time_over_an_hour"] = gaps
        result["note"] = ("When building or filling days, fill these with nearby stops. Leave them when the traveller asked "
                          "for free time or a lighter day.")
    if long_travel:
        result["long_travel"] = long_travel
    return result


def _transfer_checks(turn: Turn, operations: list, edited: set[int]) -> list[str]:
    """Hops on the changed days with too little time for the distance, so a later start or a closer place can be chosen."""
    touched = {op.get("day") for op in operations if isinstance(op, dict) and op.get("action") in ("add", "move", "retime")} | edited
    with Session(turn.engine) as db:
        dates = itinerary_edits.trip_days(db, db.get(Trip, turn.trip_id))
        stops = change_review.snapshot(db, turn.trip_id).values()
    return [f"Day {number}: {item['message']}" for number in sorted(n for n in touched if type(n) is int and 1 <= n <= len(dates))
            for item in itinerary_checks.tight_transfers([s for s in stops if s["day"] == dates[number - 1].isoformat()])][:6]
