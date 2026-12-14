"""Things worth a look on a saved day, worked out from the stops alone: two sit-down meals in one mealtime, a transfer
with too little time, and a kind of place the traveller asked for that the day does not have.

Nothing is changed or deleted here, and nothing is bought: distances are straight lines, so a transfer is only ever
"not checked", never a timetable. The planner, the studio and the evaluation all read these, so they agree.

Stops are in the shape `change_review.snapshot` returns: name, category, start, minutes, lat, lon, locked."""

import math
import re

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import day_checks, day_routes, planning_style
from .models import AssistantMessage, Trip

RECENT_REQUESTS = 20

LUNCH, DINNER = ("11:00", "14:30"), ("17:00", "21:30")
MEAL_WINDOWS = (("lunch", "lunches", LUNCH), ("dinner", "dinners", DINNER))
MEAL_MINUTES = 45     # shorter than this is a café or snack
SIT_DOWN_MINUTES = 60  # this long is a meal whatever the place is called
SNACK_NAME = re.compile(r"\b(caf[eé]|coffee|bakery|pastr\w+|p[âa]tisserie|gelat\w+|ice cream|desserts?|tea ?(house|room)|snacks?|"
                        r"market)\b", re.IGNORECASE)
SEVERAL_MEALS_WANTED = re.compile(r"\bfood (?:tour|tasting|crawl)\b|\btasting (?:tour|day|afternoon|crawl)\b|\bculinary (?:tour|day)\b|"
                                  r"\btwo (?:lunches|dinners)\b", re.IGNORECASE)
# "We like gardens" is a taste for the whole trip, not something every day must contain.
TRIP_LIKES = re.compile(r"\bwe (?:like|love|enjoy)\b[^.!?]*[.!?]?")
TRANSFER_MINUTES_CAP = 40  # past this a stop-to-stop hop is assumed to be a ride, not a walk
NOTED_METERS = 500         # closer than this, a tight gap is a short stroll and not worth a warning

# What a request can ask for by name, and what a saved stop looks like when it is one.
WANTED = {
    "temples": (r"temples?|shrines?", r"temple|shrine|jinja|taisha|dera\b|-ji\b|pagoda|\bwat\b", None),
    "gardens": (r"gardens?", r"garden|gyoen|jardim|jardin|botanic|\bpark\b", "Nature"),
    "museums": (r"museums?|galleries", r"museum|gallery|muse[ou]m?", "Culture"),
}


def is_full_meal(stop: dict) -> bool:
    name, length = stop.get("name") or "", stop.get("minutes") or 0
    if stop.get("category") != "Food" or day_checks.DRINKS.search(name) or length < MEAL_MINUTES:
        return False
    return length >= SIT_DOWN_MINUTES or not SNACK_NAME.search(name)


def double_meals(stops: list[dict], asked: str = "") -> list[dict]:
    """Two sit-down meals at one mealtime. The booked or longer one is taken as the meal; the other is offered for change."""
    if SEVERAL_MEALS_WANTED.search(asked):
        return []
    found = []
    for meal, plural, (first, last) in MEAL_WINDOWS:
        here = [stop for stop in stops if is_full_meal(stop) and stop.get("start") and first <= stop["start"] <= last]
        if len(here) < 2:
            continue
        keep, extra, *_ = sorted(here, key=lambda stop: (not stop.get("locked"), -(stop.get("minutes") or 0), stop["start"]))
        advice = ("Both are booked, so check this is what you want." if extra.get("locked")
                  else f"Keep one; {extra['name']} could be swapped for something else.")
        earlier, later = sorted((keep, extra), key=lambda stop: stop["start"])
        found.append({"kind": "second_meal", "meal": meal, "stop": extra, "other": keep,
                      "message": f"Two {plural}: {earlier['name']} at {earlier['start']} and {later['name']} at {later['start']}. "
                                 f"{advice}"})
    return found


def minutes_needed(meters: float) -> int:
    return min(math.ceil(meters / day_routes.WALK_METERS_PER_MINUTE), TRANSFER_MINUTES_CAP)


def _meters(a: dict, b: dict) -> float | None:
    if None in (a.get("lat"), a.get("lon"), b.get("lat"), b.get("lon")):
        return None
    return day_checks.meters((a["lat"], a["lon"]), (b["lat"], b["lon"]))


def tight_transfers(stops: list[dict]) -> list[dict]:
    """Neighbouring stops with less time between them than the distance is likely to need."""
    timed = sorted((stop for stop in stops if stop.get("start") and stop.get("category") != "Stay"), key=lambda s: s["start"])
    found = []
    for first, second in zip(timed, timed[1:]):
        gap = day_checks.minutes(second["start"]) - day_checks.minutes(first["start"]) - (first.get("minutes") or 0)
        distance = _meters(first, second)
        if distance is None or distance < NOTED_METERS or gap < 0 or gap + 1 >= minutes_needed(distance):
            continue  # an overlap is already a schedule conflict, reported on its own
        km = round(distance / 1000, 1)
        found.append({"kind": "transfer", "stop": second, "other": first, "gap_minutes": gap, "km": km,
                      "message": f"{gap} min from {first['name']} to {second['name']}, {km} km apart in a straight line. "
                                 f"Travel time is not checked: allow longer, start {second['name']} later or pick somewhere closer."})
    return found


def wanted_kinds(asked: str) -> set[str]:
    text = planning_style.plain(asked)
    return {kind for kind, (words, _, _) in WANTED.items()
            if re.search(rf"\b(?:{words})\b", text) and not planning_style.negated_spans(text, words)}


def missing_kinds(stops: list[dict], asked: str) -> list[str]:
    missing = []
    for kind in sorted(wanted_kinds(TRIP_LIKES.sub(" ", planning_style.plain(asked)))):
        _, names, category = WANTED[kind]
        if not any(stop.get("category") == category or re.search(names, planning_style.plain(stop.get("name") or ""))
                   for stop in stops):
            missing.append(kind)
    return missing


def traveller_words(db: Session, trip: Trip) -> str:
    """What the traveller wrote about this trip, so a food tour they asked for is not reported as a double meal."""
    asked = db.scalars(select(AssistantMessage.content).where(AssistantMessage.trip_id == trip.id, AssistantMessage.role == "user")
                       .order_by(AssistantMessage.created_at.desc()).limit(RECENT_REQUESTS)).all()
    written = [(trip.starter_brief or {}).get("notes"), (trip.preferences or {}).get("instructions")]
    return " ".join(str(text) for text in [*written, *((content or {}).get("text") for content in asked)] if text)


def day_warnings(stops: list[dict], asked: str = "") -> list[dict]:
    return double_meals(stops, asked) + tight_transfers(stops)


def messages(stops: list[dict], asked: str, label: str) -> list[str]:
    lines = [f"{label}: {warning['message']}" for warning in day_warnings(stops, asked)]
    if stops and (kinds := missing_kinds(stops, asked)):
        lines.append(f"{label}: you asked for {' and '.join(kinds)}, and no stop on this day looks like one.")
    return lines
