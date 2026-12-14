"""What one planned day has to hold before it counts as done, from the traveller's words and the day's rules.

A saved change is not a finished day: one sight is not a full day with lunch and dinner. The requirements are kept with
the request, so the same test can be run again later against whatever the trip holds then."""

import re

from . import planning_style
from .assistant_review import DINNER, LUNCH, MEAL_MINUTES, _is_meal_stop

PLANNING = re.compile(r"^\s*(?:plan|fill|complete|build)\b|\bstill empty\b|\bplan (?:it|this day)\b", re.IGNORECASE)
EVERY_DAY = re.compile(r"\b(?:every day|each day|all (?:the )?days|whole trip|entire trip)\b", re.IGNORECASE)
FOOD_TOUR = re.compile(r"\bfood tour\b|\bculinary (?:tour|day)\b|\bmeals only\b|\bfood only\b")
ONE_VISIT = re.compile(r"\bone (?:[a-z]+ ){0,2}?(?:sight|visit|stop|activity|attraction)\b")
# "Add a hotel to stay in" asks for one; "we want to stay in the old town" only says where.
STAY = re.compile(r"\b(?:add|include|book)\b[^.]{0,60}?\bto stay in\b|\b(?:add|include|book) (?:us )?(?:an? )?(?:hotel|hostel|place to stay)\b")
MEALS = (("lunch", LUNCH), ("dinner", DINNER))
FULL_DAY_VISITS = 2  # besides meals: the fewest that can honestly be called a full day


def _asked(text: str, word: str) -> bool:
    return bool(re.search(rf"\b{word}\b", text)) and not planning_style.negated_spans(text, word)


def requirements(request: str, rules: dict) -> dict:
    """{"visits": n, "meals": [...], "stay": bool, "food": n}. The request's own words first, the day's rules otherwise."""
    text = planning_style.plain(request)
    stay = bool(STAY.search(text)) and not planning_style.negated_spans(text, "hotel")
    if FOOD_TOUR.search(text):
        return {"visits": 0, "meals": [], "stay": stay, "food": 1}
    named = [meal for meal, _ in MEALS if _asked(text, meal)]
    if re.search(r"\b(?:two|both) meals\b", text):
        named = ["lunch", "dinner"]
    planned = rules.get("meals", "lunch_and_dinner")
    meals = named or {"lunch_and_dinner": ["lunch", "dinner"], "lunch": ["lunch"]}.get(planned, [])
    if planned == "flexible":
        meals = []
    if rules.get("evening") == "free":
        meals = [meal for meal in meals if meal != "dinner"]
    light = (ONE_VISIT.search(text) or re.search(r"\brelax|\blight(?:er)? day\b", text) or rules.get("evening") == "free"
             or set(rules.get("focus") or []) & {"rest", "shopping", "food"} or rules.get("stops") == "3-4"
             or set(rules.get("keep_free") or []) & {"morning", "afternoon"})
    return {"visits": 1 if light else FULL_DAY_VISITS, "meals": meals, "stay": stay, "food": 0}


def unmet(requires: dict, stops: list[dict]) -> list[str]:
    """What a day's stops (as `change_review.snapshot` returns them) still lack, in the traveller's words."""
    food = [stop for stop in stops if stop.get("category") == "Food" and _is_meal_stop("Food", stop.get("name") or "")]
    visits = [stop for stop in stops if stop.get("category") != "Stay" and stop not in food]
    meals = [stop for stop in food if stop.get("minutes") is None or stop["minutes"] >= MEAL_MINUTES]
    missing = []
    for meal, (first, last) in MEALS:
        if meal not in requires.get("meals", []):
            continue
        found = next((stop for stop in meals if stop.get("start") and first <= stop["start"] <= last), None)
        # A meal without a time may be either one, but only one of them.
        found = found or next((stop for stop in meals if not stop.get("start")), None)
        if found is None:
            missing.append(f"No {meal} yet")
        else:
            meals.remove(found)
    if len(visits) < requires.get("visits", 0):
        missing.append("Nothing to see or do yet" if not visits else "Needs more to see or do")
    if len(food) < requires.get("food", 0):
        missing.append("No food stop yet")
    if requires.get("stay") and not any(stop.get("category") == "Stay" for stop in stops):
        missing.append("No place to stay yet")
    return missing


def requested_numbers(request: str, mentioned: set[int], count: int) -> set[int]:
    """The day numbers this request asks to have planned: named ones, or all of them. A question or an edit asks for none."""
    if not PLANNING.search(request):
        return set()
    if mentioned:
        return {number for number in mentioned if 1 <= number <= count}
    return set(range(1, count + 1)) if EVERY_DAY.search(request) else set()


def judge(requires: dict, day: str, before: dict, after: dict, *, revision: int | None, refusal: str | None = None,
          asks: bool = False, unavailable: bool = False) -> dict:
    """One date's outcome: what was saved, what is still missing and the next thing the traveller can safely do."""
    missing = unmet(requires, list(after.values()))
    changed = revision is not None and before != after and bool(after)
    delta = len(after) - len(before) if revision is not None else 0
    lodging_only = changed and all(stop.get("category") == "Stay" for stop in after.values())
    if not changed:
        if refusal:
            status, reason, step = "failed", refusal, "retry"
        elif asks:
            status, reason, step = "waiting", "The planner needs an answer", "answer"
        elif unavailable:
            status, reason, step = "failed", "Place search was unavailable", "retry"
        else:
            status, reason, step = "unchanged", "No visits saved", "retry"
    elif missing:
        status, reason, step = "partial", "Lodging only" if lodging_only else "; ".join(missing), "complete"
    else:
        status, reason, step = "saved", "Visits saved", None
    return {"date": day, "status": status, "reason": reason, "revision": revision, "stop_delta": delta,
            "unmet": missing, "next": step, "saved_ids": sorted(set(after) - set(before))}


def day_rules_for(style: planning_style.Style, preferences: dict, brief: dict, number: int, count: int, weekday: str) -> dict:
    pace = preferences.get("pace") or brief.get("pace") or ""
    return planning_style.day_rules(style, weekday=weekday, number=number, count=count, pace=pace,
                                    rhythm=preferences.get("rhythm") or "")
