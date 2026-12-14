"""Shrinking older tool results before the next model call, without losing what the day being planned depends on.

Each model call resends every earlier result, so a week of search results is most of the input tokens. What must survive is
the planned day itself: its date, weekday, city, rules and stops, the trip revision and the fixed bookings."""

import json

KEEP_RECENT_ITEMS = 8      # the latest rounds stay whole; older tool results are shrunk
SHRINK_ABOVE_CHARS = 1500
SEARCH_KEYS = ("ref", "name", "category", "rating", "reviews", "lat", "lng")
STOP_KEYS = ("activity_id", "name", "category", "start_time", "duration_minutes", "locked")
TRIP_KEYS = ("revision", "days", "destinations", "timezone", "start_date", "end_date", "preferences", "stages",
             "traveller_wishes", "must_see_not_planned")
TOP_KEYS = ("fixed_commitments", "live_place_search", "dates_needed", "focused_stop")


def _pick(source: dict, keys: tuple) -> dict:
    return {key: source[key] for key in keys if key in source}


def _stops(day: dict) -> list[dict]:
    return [{key: stop[key] for key in STOP_KEYS if stop.get(key) not in (None, False)} for stop in day.get("stops") or []]


def _day(day: dict, focused: bool) -> dict:
    kept = _pick(day, ("day", "date", "weekday", "city", "sunset"))
    kept |= _pick(day, ("outline",))
    if focused:
        return kept | _pick(day, ("plan_rules", "weather")) | {"stops": _stops(day)}
    # An already shortened day has no stops left, only the locked ones kept from them.
    if locked := [stop for stop in _stops(day) if stop.get("locked")] or day.get("locked_stops"):
        kept["locked_stops"] = locked
    return kept


def shrink_output(output: str, focus: set[str] | None = None) -> str:
    """An older tool result cut to what later rounds need. `focus` holds the dates being worked on: they keep their rules and
    stops. Every other day keeps its date, weekday, city, outline and locked stops."""
    try:
        data = json.loads(output)
    except ValueError:
        return output
    if not isinstance(data, dict):
        return output
    if isinstance(data.get("places"), list):
        return json.dumps({"places": [_pick(place, SEARCH_KEYS) for place in data["places"] if isinstance(place, dict)]},
                          ensure_ascii=False)
    if isinstance(data.get("days"), list) and isinstance(data.get("trip"), dict):
        days = [_day(day, day.get("date") in (focus or ())) for day in data["days"] if isinstance(day, dict)]
        return json.dumps({"note": "Shortened copy of an earlier itinerary read. The day being planned keeps its rules and "
                                   "stops. Call get_itinerary for the current stops after a save or for another day.",
                           "trip": _pick(data["trip"], TRIP_KEYS), "days": days} | _pick(data, TOP_KEYS), ensure_ascii=False)
    return output


def shrink_items(items: list[dict], focus: set[str] | None = None) -> None:
    for index, item in enumerate(items[:-KEEP_RECENT_ITEMS]):
        output = item.get("output") if item.get("type") == "function_call_output" else None
        if isinstance(output, str) and len(output) > SHRINK_ABOVE_CHARS:
            items[index] = item | {"output": shrink_output(output, focus)}
