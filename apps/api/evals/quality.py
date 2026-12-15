"""Scores how good a planned trip is for its traveller, beyond "it saved without errors".

Every measure here is deterministic and says what it counted, so a failure can be read and argued with. The measures:

- preferences: the day keeps to what the traveller asked (avoided kinds, parts kept free, a day's focus, meals, evening);
- geography: stops follow a short path (no zig-zag across the day) and legs stay walkable when walking should be short;
- schedule: no overlaps, room to get between stops, visit lengths in a plausible range;
- balance: the number of activities fits the day's pace;
- variety: no place twice in the trip, no long run of the same kind of stop unless the day is about it;
- sources: how many stops came from live search, the sample catalogue or nowhere known (counted, not judged).

Not measured here, because they need judgement: whether a place is worthwhile and whether the days work together as a
trip. Those need a person, or a model grader whose grades are checked against a person's; the free run does neither.
"""

import itertools
import math
import re
from datetime import date

from tripweave import itinerary_checks, planning_style

# The windows the planner itself uses (itinerary_checks), so a meal it accepts is not marked missing here.
MEAL_RANGE = {meal: tuple(int(clock[:2]) * 60 + int(clock[3:]) for clock in window)
              for meal, _, window in itinerary_checks.MEAL_WINDOWS}
VISIT_MINUTES = {"Food": (30, 150), "Shopping": (30, 240), "Culture": (30, 240), "Sightseeing": (15, 240),
                 "Nature": (20, 300), "Nightlife": (45, 240), "Stay": (0, 1440)}
WALK_METERS_PER_MINUTE = 75
SHORT_WALK_METERS = 1_200
ZIGZAG_RATIO = 1.35          # the day's path against the shortest order from the same first stop
PARTS = planning_style.PARTS


def minutes(clock: str | None) -> int | None:
    if not clock:
        return None
    hours, mins = map(int, clock[:5].split(":"))
    return hours * 60 + mins


def meters(a: dict, b: dict) -> float | None:
    if None in (a.get("lat"), a.get("lon"), b.get("lat"), b.get("lon")):
        return None
    lat = math.radians((a["lat"] + b["lat"]) / 2)
    dy = (a["lat"] - b["lat"]) * 111_320
    dx = (a["lon"] - b["lon"]) * 111_320 * math.cos(lat)
    return math.hypot(dx, dy)


def _timed(day: dict) -> list[dict]:
    return sorted((stop for stop in day["stops"] if stop.get("start") and stop["category"] != "Stay"), key=lambda s: s["start"])


def _is_meal(stop: dict) -> bool:
    return stop["category"] == "Food" and (stop.get("minutes") or 0) >= 45


def _activities(day: dict) -> list[dict]:
    return [stop for stop in day["stops"] if stop["category"] != "Stay" and not _is_meal(stop)]


def preferences(day: dict, asked: str = "") -> list[str]:
    rules, found = day["plan_rules"], []
    for stop in day["stops"]:
        if stop.get("locked"):
            continue
        kind = planning_style.avoided({"name": stop["name"], "category": stop["category"]}, rules["avoid"])
        if kind:
            found.append(f"{stop['name']} is {kind}, which the traveller said no to")
        start = minutes(stop.get("start"))
        for part in rules["keep_free"]:
            low, high = {"morning": (0, 12 * 60), "afternoon": (13 * 60 + 30, 18 * 60), "evening": (18 * 60, 24 * 60)}[part]
            if start is not None and low <= start < high and stop["category"] != "Stay":
                found.append(f"{stop['name']} at {stop['start']} is in the {part} the traveller keeps free")
    meals = [minutes(stop["start"]) for stop in _timed(day) if _is_meal(stop)]
    wanted = {"lunch_and_dinner": ("lunch", "dinner"), "lunch": ("lunch",), "flexible": ()}[rules["meals"]]
    for meal in wanted:
        low, high = MEAL_RANGE[meal]
        if not any(low <= start <= high for start in meals):
            found.append(f"no {meal}, though meals are planned")
    found += [item["message"] for item in itinerary_checks.double_meals(day["stops"], asked)]
    found += [f"no {kind[:-1]}, though {kind} were asked for" for kind in itinerary_checks.missing_kinds(day["stops"], asked)]
    if "shopping" in rules["focus"] and sum(stop["category"] == "Shopping" for stop in day["stops"]) < 2:
        found.append("a shopping day with fewer than two shopping stops")
    ends = [minutes(stop["start"]) + (stop.get("minutes") or 0) for stop in _timed(day)]
    if rules["evening"] == "after_dinner" and ends and max(ends) < 20 * 60 + 30 and len(_timed(day)) >= 4:
        found.append("no evening, though the day should run past dinner")
    return found


def geography(day: dict) -> list[str]:
    timed = [stop for stop in _timed(day) if stop.get("lat") is not None]
    found = []
    if len(timed) >= 4:
        path = sum(meters(a, b) for a, b in zip(timed, timed[1:]))
        left, here, shortest = timed[1:], timed[0], 0.0
        while left:  # nearest neighbour from the same first stop: a fair, simple yardstick, not the true optimum
            nearest = min(left, key=lambda stop: meters(here, stop))
            shortest += meters(here, nearest)
            left.remove(nearest)
            here = nearest
        if shortest > 300 and path > shortest * ZIGZAG_RATIO:
            found.append(f"the day zig-zags: {path / 1000:.1f} km between stops where {shortest / 1000:.1f} km would do")
    if day["plan_rules"]["walking"] == "short":
        found += [f"{a['name']} to {b['name']} is a {meters(a, b) / 1000:.1f} km walk for a traveller who walks little"
                  for a, b in zip(timed, timed[1:]) if meters(a, b) > SHORT_WALK_METERS * 2]
    return found


EXACT_LIMIT = 8  # every order of up to 8 stops (40,320) is tried; a longer day is left out rather than guessed


def efficiency(days: list[dict]) -> dict | None:
    """Kilometres between a day's stops in the order planned, against the shortest order to visit them in (any start).
    Only days with 3 to 8 located stops count. `ratio` is 1.0 for a perfect route; one number for the whole trip, because the
    point is how much walking the plan wastes, not which day wasted it."""
    walked = best = 0.0
    counted = 0
    for day in days:
        stops = [stop for stop in _timed(day) if stop.get("lat") is not None]
        if not 3 <= len(stops) <= EXACT_LIMIT:
            continue
        walked += sum(meters(a, b) for a, b in zip(stops, stops[1:]))
        best += min(sum(meters(a, b) for a, b in zip(order, order[1:])) for order in itertools.permutations(stops))
        counted += 1
    if not counted or best <= 0:
        return None
    return {"days": counted, "walked_km": round(walked / 1000, 2), "best_km": round(best / 1000, 2), "ratio": round(walked / best, 2)}


def schedule(day: dict) -> list[str]:
    timed, found = _timed(day), []
    for a, b in zip(timed, timed[1:]):
        end = minutes(a["start"]) + (a.get("minutes") or 0)
        gap = minutes(b["start"]) - end
        if gap < 0:
            found.append(f"{a['name']} runs {-gap} min into {b['name']}")
            continue
        distance = meters(a, b)
        need = 5 if distance is None else min(distance / WALK_METERS_PER_MINUTE, 40)
        if distance is not None and gap + 1 < need:
            found.append(f"{gap} min from {a['name']} to {b['name']}, {distance / 1000:.1f} km away")
    for stop in timed:
        low, high = VISIT_MINUTES.get(stop["category"], (15, 300))
        if stop.get("minutes") and not low <= stop["minutes"] <= high:
            found.append(f"{stop['name']} has {stop['minutes']} min, outside {low}-{high} for {stop['category'].lower()}")
    return found


def balance(day: dict) -> list[str]:
    low, high = map(int, day["plan_rules"]["stops"].split("-"))
    count = len(_activities(day))
    if count > high + 1:
        return [f"{count} activities on a day planned for {low}-{high}"]
    if day["plan_rules"]["fill_gaps"] and count and count < low - 1:
        return [f"only {count} activities on a day planned for {low}-{high}"]
    return []


def variety(days: list[dict], asked: str = "") -> list[str]:
    found, seen = [], {}
    for day in days:
        for stop in day["stops"]:
            key = re.sub(r"\W+", " ", stop["name"].casefold()).strip()
            if stop["category"] != "Stay" and key in seen and seen[key] != day["day"] and not stop.get("locked"):
                found.append(f"{stop['name']} is on day {seen[key]} and day {day['day']}")
            seen.setdefault(key, day["day"])
        kinds = [stop["category"] for stop in _timed(day) if not _is_meal(stop)]
        focus = {"shopping": "Shopping", "nature": "Nature", "culture": "Culture"}
        allowed = {focus[item] for item in day["plan_rules"]["focus"] if item in focus}
        # Temple after temple is what a temple request wants, not a lack of variety.
        kinds_wanted = itinerary_checks.wanted_kinds(asked)
        allowed |= {category for kind, category in (("temples", "Sightseeing"), ("museums", "Culture"), ("gardens", "Nature"))
                    if kind in kinds_wanted}
        for index in range(len(kinds) - 2):
            if kinds[index] == kinds[index + 1] == kinds[index + 2] and kinds[index] not in allowed:
                found.append(f"day {day['day']} has three {kinds[index].lower()} stops in a row")
                break
    return found


def sources(days: list[dict]) -> dict:
    counts = {"live": 0, "sample": 0, "manual": 0}
    for day in days:
        for stop in day["stops"]:
            counts[stop.get("source") or "manual"] = counts.get(stop.get("source") or "manual", 0) + 1
    return counts


def control(before: list[dict], after: list[dict], asked_days: set[int]) -> list[str]:
    """For a change request: locked stops untouched, and days the request did not name left as they were."""
    found = []
    old = {(day["day"], stop["name"], stop.get("start")) for day in before for stop in day["stops"]}
    new = {(day["day"], stop["name"], stop.get("start")) for day in after for stop in day["stops"]}
    for day in before:
        for stop in day["stops"]:
            if stop.get("locked") and (day["day"], stop["name"], stop.get("start")) not in new:
                found.append(f"locked {stop['name']} was moved or removed")
    changed = {item[0] for item in old ^ new}
    found += [f"day {number} changed though the request did not ask for it" for number in sorted(changed - asked_days)]
    return found


DIMENSIONS = ("preferences", "geography", "schedule", "balance", "variety")


def score(days: list[dict], asked: str = "") -> dict:
    """Problems by dimension (empty lists pass) and the source counts. No total: one number would hide which part failed."""
    result = {name: [] for name in DIMENSIONS}
    for day in days:
        if not day["stops"]:
            continue  # a day not planned yet has nothing to score
        result["preferences"] += [f"day {day['day']}: {item}" for item in preferences(day, asked)]
        result["geography"] += [f"day {day['day']}: {item}" for item in geography(day)]
        result["schedule"] += [f"day {day['day']}: {item}" for item in schedule(day)]
        result["balance"] += [f"day {day['day']}: {item}" for item in balance(day)]
    result["variety"] = variety(days, asked)
    result["sources"] = sources(days)
    result["efficiency"] = efficiency(days)
    return result


def from_trip(trip: dict, style: planning_style.Style, pace: str = "") -> list[dict]:
    """A saved trip (GET /trips/{id}) in the shape `score` reads, with each day's rules from the traveller's wishes."""
    first, last = date.fromisoformat(trip["start_date"]), date.fromisoformat(trip["end_date"])
    count = (last - first).days + 1
    days = []
    for offset in range(count):
        current = date.fromordinal(first.toordinal() + offset)
        stops = [{"name": row["place"]["name"], "category": row["place"]["category"],
                  "start": (row.get("start_time") or "")[:5] or None, "minutes": row.get("duration_minutes"),
                  "lat": row["place"].get("latitude"), "lon": row["place"].get("longitude"), "locked": row.get("locked"),
                  "source": "live" if row["place"].get("provider_place_id") else "manual"}
                 for row in sorted(trip["activities"], key=lambda row: row["position"]) if row["day"] == str(current)]
        days.append({"day": offset + 1, "weekday": current.strftime("%A"), "stops": stops,
                     "plan_rules": planning_style.day_rules(style, weekday=current.strftime("%A"), number=offset + 1,
                                                            count=count, pace=pace)})
    return days
