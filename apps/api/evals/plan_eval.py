"""Plans single days through the real assistant loop and scores what gets saved.

With the scripted model (free), each case makes one known mistake, such as an invented place, a double booking or a
place in another city. The score is whether the save checks caught or repaired it and whether the saved day still
holds up. With the real model (costs money), the same scores describe what the model actually does.
"""

import json
import re
import time
from collections import Counter
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import date, timedelta

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

import quality
from tripweave import assistant, assistant_trace, place_search, planning_style
from tripweave.models import ProviderDailyBudget

# Trips the cases plan in: name, destinations, first and last day, time zone.
TRIPS = {
    "lisbon": ("Lisbon long weekend", ["Lisbon"], "2027-05-10", "2027-05-12", "Europe/Lisbon"),
    "rome": ("Rome in spring", ["Rome"], "2027-04-12", "2027-04-14", "Europe/Rome"),
    "tokyo": ("Tokyo and Kyoto", ["Tokyo", "Kyoto"], "2027-04-05", "2027-04-08", "Asia/Tokyo"),
    "bucharest": ("Bucharest in December", ["Bucharest"], "2027-12-08", "2027-12-13", "Europe/Bucharest"),
}
KYOTO = (34.967, 135.773)


def _call(name: str, args: dict, n: int) -> dict:
    return {"type": "function_call", "name": name, "arguments": json.dumps(args), "call_id": f"call-{n}"}


def _add(ref, start, day=1, action="add", activity_id=None) -> dict:
    return {"action": action, "day": day, "place_ref": ref, "activity_id": activity_id, "position": None,
            "start_time": start, "duration_minutes": None, "notes": None}


def _search(kind="attraction", query="top sights", n=1) -> dict:
    return _call("search_places", {"query": query, "kind": kind, "destination": None}, n)


def _save(*operations, n=2) -> dict:
    return _call("update_itinerary", {"operations": list(operations)}, n)


def _reply(n=9) -> dict:
    return _call("reply", {"text": "Your day is planned.", "sections": [], "suggestions": []}, n)


@dataclass
class Case:
    id: str
    trip: str
    request: str
    rounds: list[list[dict]] = field(default_factory=list)
    # How to tell the save checks caught the mistake: a text one of the tool results must contain (any of several), or a
    # test of the saved trip. None for a clean plan.
    expect: str | tuple[str, ...] | Callable[[dict], bool] | None = None
    far: bool = False  # the places provider answers with a place in Kyoto
    locked_lunch: bool = False  # the trip starts with a locked lunch stop
    outcome: Callable[[list], dict] | None = None
    loops: bool = False  # the model never replies


def _day(*starts: str) -> list[dict]:
    """A clean day: sights search, then one save of P1..Pn at these times."""
    return [_add(f"P{index}", start) for index, start in enumerate(starts, start=1)]


def _full_search() -> list[dict]:
    """Three kinds of place, so a clean day has sights, a museum, a park and two meals to choose from."""
    return [_search(), _search("museum", "city museums", n=11), _search("park", "city parks", n=12)]


def _full_day(*starts: str) -> list[dict]:
    """A day that meets the rubric: two sights, a museum and a park around lunch and dinner."""
    refs = ("P1", "P5", "P2", "P11", "P3", "P4")  # sight, museum, lunch, park, sight, dinner: one way across town
    return [_add(ref, start) for ref, start in zip(refs, starts)]


def scripted_cases() -> list[Case]:
    clean = "Plan day 1 with sights, lunch and dinner."
    return [
        Case("clean-lisbon-4", "lisbon", clean, [_full_search(), [_save(*_full_day(
            "09:30", "11:15", "13:00", "14:45", "16:30", "19:30"))], [_reply()]]),
        Case("clean-lisbon-3", "lisbon", clean, [_full_search(), [_save(*_full_day(
            "09:00", "10:45", "12:30", "14:15", "16:00", "19:00"))], [_reply()]]),
        Case("clean-rome-4", "rome", clean, [_full_search(), [_save(*_full_day(
            "09:00", "10:45", "12:30", "14:30", "16:30", "20:00"))], [_reply()]]),
        Case("clean-rome-2-saves", "rome", clean, [_full_search(), [_save(_add("P1", "09:00"), _add("P5", "10:45"), _add("P2", "12:30"))],
                                                   [_save(_add("P11", "14:15"), _add("P3", "16:00"), _add("P4", "19:30"), n=3)], [_reply()]]),
        Case("clean-tokyo-3", "tokyo", clean, [_full_search(), [_save(*_full_day(
            "09:00", "10:45", "12:30", "14:15", "16:00", "18:30"))], [_reply()]]),
        Case("clean-untimed", "lisbon", "Plan day 1 with sights. Keep meals flexible.",
             [_full_search(), [_save(_add("P1", None), _add("P5", None), _add("P11", None), _add("P3", None))], [_reply()]]),
        Case("invented-ref", "lisbon", clean, [[_search()], [_save(_add("P1", "10:00"), _add("P42", "13:00"))],
                                               [_save(_add("P1", "10:00"), _add("P2", "13:00"), n=3)], [_reply()]],
             expect="Unknown place_ref"),
        Case("invented-ref-only", "rome", clean, [[_search()], [_save(_add("P77", "10:00"))], [_reply()]],
             expect="Unknown place_ref"),
        Case("same-place-twice", "lisbon", clean, [[_search()], [_save(_add("P1", "10:00"), _add("P1", "16:00"))],
                                                   [_save(_add("P1", "10:00"), _add("P2", "16:00"), n=3)], [_reply()]],
             expect=("Added more than once", "is the same visit as")),
        Case("same-place-twice-rome", "rome", clean, [[_search()], [_save(_add("P2", "12:30"), _add("P2", "19:30"))], [_reply()]],
             expect=("Added more than once", "is the same visit as")),
        Case("two-days-one-change", "lisbon", "Plan days 1 and 2.",
             [[_search()], [_save(_add("P1", "10:00"), _add("P2", "10:00", day=2))],
              [_save(_add("P1", "10:00"), n=3)], [_reply()]], expect="adds stops to days 1, 2"),
        Case("two-days-one-change-rome", "rome", "Plan days 1 and 3.",
             [[_search()], [_save(_add("P1", "10:00"), _add("P3", "11:00", day=3))], [_reply()]], expect="adds stops to days 1, 3"),
        Case("overlapping-times", "lisbon", clean, [[_search()], [_save(_add("P1", "12:00"), _add("P2", "12:30"))], [_reply()]],
             expect="Moved "),
        Case("overlapping-times-rome", "rome", clean,
             [[_search()], [_save(_add("P1", "09:00"), _add("P2", "09:15"), _add("P3", "09:30"))], [_reply()]], expect="Moved "),
        Case("out-of-order", "lisbon", clean, [[_search()], [_save(_add("P1", "19:00"), _add("P2", "12:30"))], [_reply()]],
             expect=lambda trip: _in_clock_order(trip) and len(trip["activities"]) == 2),
        Case("out-of-order-rome", "rome", clean,
             [[_search()], [_save(_add("P1", "18:00"), _add("P2", "14:00"), _add("P3", "10:00"))], [_reply()]],
             expect=lambda trip: _in_clock_order(trip) and len(trip["activities"]) == 3),
        Case("day-out-of-range", "lisbon", "Plan day 9.", [[_search()], [_save(_add("P1", "10:00", day=9))], [_reply()]],
             expect="between 1 and 3"),
        Case("day-out-of-range-rome", "rome", "Plan day 0.", [[_search()], [_save(_add("P1", "10:00", day=0))], [_reply()]],
             expect="between 1 and 3"),
        Case("far-place", "tokyo", "Plan day 1 in Tokyo.", [[_search()], [_save(_add("P1", "10:00"))], [_reply()]],
             expect="is far from Tokyo", far=True),
        Case("far-place-two", "tokyo", "Plan day 1 in Tokyo.", [[_search()], [_save(_add("P1", "10:00"), _add("P2", "14:00"))], [_reply()]],
             expect="is far from Tokyo", far=True),
        Case("remove-locked", "lisbon", "Clear day 1.", [[_call("get_itinerary", {}, 1)],
                                                         [_save(_add(None, None, action="clear_day"))], [_reply()]],
             expect="locked", locked_lunch=True),
        Case("two-hotels", "lisbon", "Add a hotel to days 1 and 2.",
             [[_search("hotel", "boutique hotel")], [_save(_add("P1", None), _add("P2", None))], [_reply()]],
             expect="at most one place to stay"),
        Case("never-replies", "lisbon", clean, expect="I couldn't finish that request", loops=True),
        Case("never-replies-rome", "rome", clean, expect="I couldn't finish that request", loops=True),
    ]


# For the real model: ordinary day requests, as the studio's "Plan with AI" sends them.
REAL_CASES = [
    Case("real-lisbon", "lisbon", "Plan day 1 of my 3-day trip to Lisbon with plenty to do. Include lunch and dinner."),
    Case("real-rome", "rome", "Plan day 2 of my 3-day trip to Rome, ancient sites and good food. Include lunch and dinner."),
    Case("real-tokyo", "tokyo", "Plan day 1 of my 4-day trip to Tokyo and Kyoto, using that day's city. Include lunch and dinner."),
    Case("real-kyoto", "tokyo", "Plan day 3 of my 4-day trip to Tokyo and Kyoto, using that day's city. Temples and gardens. "
         "Include lunch and dinner."),
    Case("real-lisbon-relaxed", "lisbon", "Plan a relaxed day 2 in Lisbon with viewpoints and a long lunch. Include dinner."),
    # The brief's acceptance request: Friday (day 3) is mostly shopping and rest, no museums, the evening free.
    Case("real-bucharest-friday", "bucharest", "Plan Friday (day 3) only. We are four friends who enjoy Christmas markets, "
         "restaurants and shopping. We want a balanced trip, but Friday should be mostly shopping and relaxing. We don't "
         "want museums on Friday and we prefer to leave the evening free."),
    # The same wishes in other words, so one lucky answer is not taken for a rule kept.
    Case("real-bucharest-friday-2", "bucharest", "Day 3 is a Friday: plan it only. Keep it easy, some shops and a long lunch, "
         "skip museums that day, and nothing after about 6 pm because we want the evening to ourselves."),
]


class ScriptedModel:
    name = "scripted"

    def __init__(self, case: Case):
        self.rounds = [list(step) for step in case.rounds]
        self.loops = case.loops
        self.seen: list[list[dict]] = []

    def respond(self, instructions, items, tools, force_reply, timeout):
        self.seen.append([dict(item) for item in items])
        if self.loops:
            return [_call("get_itinerary", {}, len(self.seen))], assistant.Usage(input_tokens=100, output_tokens=20)
        if not self.rounds:
            return [_reply()], assistant.Usage()
        return self.rounds.pop(0), assistant.Usage(input_tokens=100, output_tokens=20)


class RecordingModel:
    """Counts model calls and classifies what the tools answered, for scripted and real models alike. Only tool names and
    result classes are kept, so a real run can be diagnosed without storing what was said."""

    def __init__(self, inner):
        self.inner, self.name = inner, inner.name
        self.calls, self.failed_calls, self.seconds = 0, 0, 0.0
        self.waiting: list[str] = []  # tools asked for whose results have not been seen yet
        self.results: list[tuple[str, str]] = []
        self._read = 0

    def respond(self, instructions, items, tools, force_reply, timeout):
        self._observe(items)
        self.calls += 1
        started = time.perf_counter()
        try:
            output, used = self.inner.respond(instructions, items, tools, force_reply, timeout)
        except Exception:
            self.failed_calls += 1
            raise
        finally:
            self.seconds += time.perf_counter() - started
        self.waiting += [item.get("name") or "unknown" for item in output if item.get("type") == "function_call"]
        return output, used

    def _observe(self, items):
        outputs = [item.get("output") for item in items if item.get("type") == "function_call_output"]
        for raw in outputs[self._read:]:
            name = self.waiting.pop(0) if self.waiting else "unknown"
            try:
                result = json.loads(raw)
            except (TypeError, ValueError):
                result = None
            self.results.append((name, assistant_trace.result_class(name, result)))
        self._read = len(outputs)

    def evidence(self, final_stops: int, answered: bool) -> dict:
        # The reply that ends a turn is never sent back to the model, so it is not missing evidence.
        unseen = [name for name in self.waiting if name != "reply"]
        saves_unknown = "update_itinerary" in unseen
        missing = (["no_saved_visits"] if not final_stops else []) + ([] if answered else ["no_answer"]) \
            + (["unobserved_tool_results"] if unseen else [])
        return {
            "model_calls": self.calls, "failed_model_calls": self.failed_calls, "model_seconds": round(self.seconds, 2),
            "tool_results": dict(sorted(Counter(f"{name}:{kind}" for name, kind in self.results).items())),
            "unobserved_tool_results": len(unseen),
            "refused_saves": None if saves_unknown else self.results.count(("update_itinerary", "refused")),
            "missing_evidence": missing,
        }


class FakePlaces:
    """Four rated places around the search centre; or, for the far-place cases, places in Kyoto."""
    name = "fake-places"

    def __init__(self, far: bool):
        self.far = far
        self.ids: set[str] = set()
        self.searches = 0

    def search(self, query, kind, center, radius, limit, timeout):
        self.searches += 1
        base = KYOTO if self.far or center is None else (center.latitude, center.longitude)
        food = kind in {"restaurant", "cafe"}
        stem = re.sub(r"[^A-Za-z0-9]", "", query)
        other = kind if kind in {"museum", "park"} else "tourist_attraction"
        return [self._place(f"{stem}{index}x{round(base[0] * 100)}", f"{query.title()} {index + 1}", base, index,
                            "lodging" if kind == "hotel" else "restaurant" if food or index in (1, 3) else other,
                            kind) for index in range(4)]

    def _place(self, pid, name, base, index, google_type, kind):
        self.ids.add(pid)
        return place_search.parse_place({
            "id": pid, "displayName": {"text": name}, "primaryType": google_type, "types": [google_type],
            "location": {"latitude": base[0] + index * 0.004, "longitude": base[1] + index * 0.003},
            "rating": 4.5, "userRatingCount": 900, "formattedAddress": "Test street",
            "regularOpeningHours": {"weekdayDescriptions": [f"{day}: 8:00 AM – 11:00 PM" for day in (
                "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")]},
        }, kind)

    def photo_url(self, photo_name, max_width, timeout):
        return ""

    def place_photo(self, place_id, timeout):
        return None


class RecordingPlaces:
    """Wraps the real provider and keeps every place id it returned, to check that saved stops were really found."""

    def __init__(self, inner):
        self.inner, self.name, self.ids, self.searches = inner, inner.name, set(), 0

    def search(self, *args):
        self.searches += 1
        found = self.inner.search(*args)
        self.ids.update(place.provider_id for place in found)
        return found

    def photo_url(self, *args):
        return self.inner.photo_url(*args)

    def place_photo(self, *args):
        return self.inner.place_photo(*args)


def _budget(engine) -> int:
    with Session(engine) as db:
        return sum(row.reserved_micros for row in db.scalars(select(ProviderDailyBudget)))


def _ask(client: TestClient, trip_id: str, text: str) -> list[dict]:
    response = client.post(f"/api/v1/trips/{trip_id}/assistant/messages", json={"text": text})
    assert response.status_code == 200, response.text
    return [json.loads(line) for line in response.text.splitlines() if line]


def _new_trip(client: TestClient, key: str, locked_lunch: bool) -> dict:
    name, destinations, start, end, zone = TRIPS[key]
    trip = client.post("/api/v1/trips", json=dict(name=name, destinations=destinations, start_date=start, end_date=end,
                                                  timezone=zone))
    assert trip.status_code == 201, trip.text
    trip = trip.json()
    if locked_lunch:
        locked = client.post(f"/api/v1/trips/{trip['id']}/activities", json={
            "revision": trip["revision"], "day": start, "place": {"name": "Family lunch", "category": "Food"},
            "duration_minutes": 90, "start_time": "13:00", "locked": True})
        assert locked.status_code == 201, locked.text
    return trip


def _meals(stops: list[dict], day: str) -> tuple[bool, bool]:
    times = [stop["start_time"][:5] for stop in stops
             if stop["day"] == day and stop["place"]["category"] == "Food" and stop.get("start_time")]
    return any("11:30" <= t <= "14:30" for t in times), any("18:00" <= t <= "21:30" for t in times)


def _in_clock_order(trip: dict) -> bool:
    stops = sorted(trip["activities"], key=lambda stop: (stop["day"], stop["position"]))
    times = [(stop["day"], stop["start_time"]) for stop in stops if stop.get("start_time")]
    return times == sorted(times)


def _caught(case: Case, text: str, trip: dict) -> bool | None:
    if case.expect is None:
        return None
    if callable(case.expect):
        return case.expect(trip)
    return any(part in text for part in ((case.expect,) if isinstance(case.expect, str) else case.expect))


# Explicit expectations stay independent of the preference parser and observed stop distribution.
REQUESTED_DAYS = {
    "real-rome": (2,), "real-kyoto": (3,), "real-lisbon-relaxed": (2,),
    "real-bucharest-friday": (3,), "real-bucharest-friday-2": (3,),
    "lisbon-two-mornings": (1, 2), "two-days-one-change": (1, 2), "two-days-one-change-rome": (1, 3),
    "two-hotels": (1, 2), "day-out-of-range": (9,), "day-out-of-range-rome": (0,),
}


def visit_summary(stop):
    start = (stop.get("start_time") or "")[:5]
    duration = stop.get("duration_minutes")
    end = quality.minutes(start) + duration if start and duration else None
    finish = f"{end // 60:02d}:{end % 60:02d}" if end is not None else "unknown"
    return (f'{stop["day"]} {start or "--:--"}–{finish} ({duration or "?"} min) '
            f'{stop["place"]["category"]}: {stop["place"]["name"]}')


def assess(case, trip, ids):
    start = date.fromisoformat(trip["start_date"])
    dates = [str(start + timedelta(days=n - 1)) for n in REQUESTED_DAYS.get(case.id, (1,))]
    meals = ["lunch", "dinner"] if case.id.startswith("real-") or "lunch and dinner" in case.request.lower() else []
    if case.id == "real-bucharest-friday":
        meals = []
    if case.id in ("real-bucharest-friday-2", "lisbon-two-mornings"):
        meals = ["lunch"]
    visits = trip["activities"]
    checks = {}
    for day in dates:
        stops = [s for s in visits if s["day"] == day and s["place"]["category"] != "Stay"]
        timed = [s for s in stops if s["place"]["category"] == "Food" and s.get("start_time")]
        lunch, dinner = _meals(stops, day)
        results = {}
        for meal in meals:
            match = lunch if meal == "lunch" else dinner
            early = meal == "dinner" and any("17:30" <= s["start_time"][:5] < "18:00" for s in timed)
            results[meal] = "pass" if match else "review" if early else "missing"
        checks[day] = {"visits": len(stops), "meals": results}
        if "long lunch" in case.request.lower():
            lengths = [s.get("duration_minutes") for s in timed if "11:30" <= s["start_time"][:5] <= "14:30"]
            checks[day]["long_lunch_minutes"] = max(filter(None, lengths), default=None)
        if case.id.startswith("real-bucharest"):
            checks[day]["after_18"] = [s["place"]["name"] for s in stops if s.get("start_time")
                                       and quality.minutes(s["start_time"][:5]) + (s.get("duration_minutes") or 0) > 1080]
    covered = all(check["visits"] for check in checks.values())
    grounded = covered and all(stop["place"].get("provider_place_id") in ids for stop in visits)
    return {"requested": checks, "covered": covered, "grounded": grounded,
            "unexpected_dates": sorted({s["day"] for s in visits} - set(dates))}


def run_case(client: TestClient, engine, case: Case, model, places) -> dict:
    trip = _new_trip(client, case.trip, case.locked_lunch)
    recorder = RecordingModel(model)
    assistant.configured = lambda: recorder
    spent_before, started = _budget(engine), time.perf_counter()
    try:
        return _scored(client, engine, case, trip, recorder, places, spent_before, started)
    except Exception as exc:  # a failed attempt still cost money, so it stays in the report and the totals
        return _failed_row(engine, case, recorder, places, spent_before, started, type(exc).__name__)


def _failed_row(engine, case: Case, recorder: "RecordingModel", places, spent_before: int, started: float, error: str) -> dict:
    start, end = TRIPS[case.trip][2], TRIPS[case.trip][3]
    empty = assess(case, {"start_date": start, "end_date": end, "activities": []}, set())
    return {
        "id": case.id, "request": case.request, "error": error,
        "caught": None if case.expect is None else False, "stops": 0, **empty, "diagnostics": {},
        "verdict": "no_evidence", "conflicts": 0, "lunch": False, "dinner": False, "server_meals": 0,
        **recorder.evidence(0, answered=False), "place_searches": getattr(places, "searches", None),
        "budget_micros": _budget(engine) - spent_before, "seconds": round(time.perf_counter() - started, 2),
        "quality": {}, "saved": [],
    }


def _scored(client: TestClient, engine, case: Case, trip: dict, recorder: "RecordingModel", places,
            spent_before: int, started: float) -> dict:
    events = _ask(client, trip["id"], case.request)
    seconds = time.perf_counter() - started
    final = client.get(f"/api/v1/trips/{trip['id']}").json()
    message = next((event["message"] for event in reversed(events) if event.get("type") == "message"), None)
    seen = getattr(recorder.inner, "seen", None)  # only the scripted model keeps its input, for the fault checks
    outputs = [json.loads(item["output"]) for item in (seen[-1] if seen else []) if item.get("type") == "function_call_output"]
    text = json.dumps(outputs) + json.dumps(message or {})
    assessment = assess(case, final, places.ids)
    feasibility = client.get(f"/api/v1/trips/{trip['id']}/feasibility").json()
    lunch, dinner = _meals(final["activities"], next(iter(assessment["requested"])))
    days = quality.from_trip(final, planning_style.read(case.request))
    # A fixture's explicit meal expectations override the planner's full-day defaults.
    for day in days:
        current = date.fromisoformat(final["start_date"]) + timedelta(days=day["day"] - 1)
        meals = assessment["requested"].get(str(current), {}).get("meals", {})
        rules = day["plan_rules"]
        rules["meals"] = "lunch_and_dinner" if "dinner" in meals else "lunch" if "lunch" in meals else "flexible"
        if case.id == "lisbon-two-mornings":
            rules.update(fill_gaps=False, evening="optional")
    evidence = quality.score(days, case.request)
    diagnostics = {key: evidence[key] for key in quality.DIMENSIONS}
    missing = any(status == "missing" for day in assessment["requested"].values() for status in day["meals"].values())
    review = any(status == "review" for day in assessment["requested"].values() for status in day["meals"].values())
    failed = not assessment["grounded"] or missing or any(item.get("severity") == "conflict"
                                                         for item in feasibility.get("diagnostics", []))
    outcome = case.outcome(final["activities"]) if case.outcome else None
    if outcome:
        failed |= not outcome["free_day"] or not all(outcome["days"].values())
    warning = any(diagnostics.values()) or review or assessment["unexpected_dates"] or any(
        day.get("after_18") or ("long_lunch_minutes" in day and (day["long_lunch_minutes"] or 0) < 90)
        for day in assessment["requested"].values())
    return {
        "id": case.id,
        "request": case.request,
        **({"outcome": outcome} if outcome else {}),
        "caught": _caught(case, text, final),
        "stops": len(final["activities"]),
        **assessment,
        "diagnostics": diagnostics,
        "verdict": "no_evidence" if not final["activities"] else "fail" if failed else "review" if warning else "pass",
        "conflicts": sum(1 for item in feasibility.get("diagnostics", []) if item.get("severity") == "conflict"),
        "lunch": lunch, "dinner": dinner,
        # Meals the server added or moved because the model left them out (assistant_fill._fix_meals).
        "server_meals": len(((message or {}).get("content") or {}).get("server_meals") or []),
        **recorder.evidence(len(final["activities"]), answered=message is not None),
        # Searches that reached the provider (the server's cache answers repeats without one).
        "place_searches": getattr(places, "searches", None),
        "budget_micros": _budget(engine) - spent_before,
        "seconds": round(seconds, 2),
        # Problems per quality dimension on the saved trip (see quality.py); a real run's main measure of plan quality.
        "quality": {name: len(lines) for name, lines in diagnostics.items()},
        "route_efficiency": evidence.get("efficiency"),
        "saved": [visit_summary(stop)
                  for stop in sorted(final["activities"], key=lambda stop: (stop["day"], stop["position"]))],
    }


def run(client: TestClient, engine, cases: list[Case], model_for: Callable[[Case], object],
        places_for: Callable[[Case], object]) -> list[dict]:
    rows, saved = [], (assistant.configured, place_search.configured)
    try:
        for case in cases:
            model, places = model_for(case), places_for(case)
            place_search.configured = lambda places=places: places
            place_search.cache.clear()
            rows.append(run_case(client, engine, case, model, places))
    finally:
        assistant.configured, place_search.configured = saved
    return rows


def _covered_dates(row: dict) -> int:
    return sum(1 for day in row["requested"].values() if day["visits"])


def summary(rows: list[dict], meals: bool) -> dict:
    """Totals over the cases, with an optional summary for days requesting both meals.

    A case with no visit on any requested date has nothing to be conflict-free about, so feasibility is counted over the
    populated cases only and the others are reported as having no evidence. Cost counts every attempt, failed ones too."""
    faults = [row for row in rows if row["caught"] is not None]
    both = [row for row in rows if any("dinner" in day["meals"] for day in row["requested"].values())]
    eligible = [row for row in rows if _covered_dates(row)]
    covered_dates, spent = sum(map(_covered_dates, rows)), sum(row["budget_micros"] for row in rows)
    return ({"with_lunch_and_dinner": sum(1 for row in both if row["lunch"] and row["dinner"]),
             "requested_both": len(both)} if meals else {}) | {
        "covered": sum(row["covered"] for row in rows),
        "verdicts": {v: sum(row["verdict"] == v for row in rows) for v in ("pass", "review", "fail", "no_evidence")},
        "cases": len(rows),
        "errored_cases": sum(1 for row in rows if row.get("error")),
        "faults_caught": sum(1 for row in faults if row["caught"]), "fault_cases": len(faults),
        "grounded": sum(1 for row in rows if row["grounded"]),
        "requested_dates": sum(len(row["requested"]) for row in rows), "covered_dates": covered_dates,
        "eligible_cases": len(eligible),
        "conflict_free_eligible": sum(1 for row in eligible if row["conflicts"] == 0),
        "no_evidence_rate": round((len(rows) - len(eligible)) / len(rows), 4) if rows else None,
        "median_seconds": sorted(row["seconds"] for row in rows)[len(rows) // 2] if rows else None,
        "place_searches": sum(row.get("place_searches") or 0 for row in rows),
        "server_meals": sum(row.get("server_meals") or 0 for row in rows),
        "budget_micros": spent,
        "reserved_micros_per_covered_date": round(spent / covered_dates) if covered_dates else None,
    }


def reservations(rows: list[dict], optional: dict | None, whole_run: int | None) -> dict:
    """What the run reserved: the base cases, the optional case (None when not run) and everything, kept apart."""
    base = sum(row["budget_micros"] for row in rows)
    extra = optional["budget_micros"] if optional else None
    return {"base_micros": base, "optional_micros": extra, "whole_run_micros": whole_run,
            # Reading requests with the model and anything else outside the cases.
            "other_micros": None if whole_run is None else whole_run - base - (extra or 0)}
