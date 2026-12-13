"""The free quality evaluation: does TripWeave hear what each traveller asked, and can the scorer tell a good day from a bad one?

    PYTHONPATH=. python evals/quality_eval.py [-v]

Two parts, both free and offline:

1. Understanding. Each scenario's request is read the way the app reads it (the local request reader and
   `planning_style`), and every day's rules are compared with the rules the scenario says it needs.
2. The scorer itself. For each scenario a clean plan is built from its rules, then copies with one known flaw each
   (a zig-zag, an overlap, a museum on a no-museum day, a stop in a free evening...). The scorer must pass the clean plan
   and catch every flaw. The plans are synthetic: their names and coordinates are made up, so this measures the scorer,
   not TripWeave's choice of places. What the live model plans is scored with the same functions only in a paid run.
"""

import copy
import json
import sys
from datetime import date, timedelta
from pathlib import Path

import quality
from tripweave import planning_style, trip_prompt

SCENARIOS = Path(__file__).with_name("quality_scenarios.json")


def load(splits: tuple[str, ...] = ("dev", "regression", "holdout")) -> list[dict]:
    return [item for item in json.loads(SCENARIOS.read_text(encoding="utf-8"))["scenarios"] if item["split"] in splits]


def day_rules(scenario: dict) -> list[dict]:
    brief = trip_prompt.interpret(trip_prompt.PromptRequest(prompt=scenario["request"]))
    style = planning_style.read(scenario["request"])
    first = date.fromisoformat(scenario["start"])
    return [{"day": number, "weekday": (first + timedelta(days=number - 1)).strftime("%A"),
             "plan_rules": planning_style.day_rules(style, weekday=(first + timedelta(days=number - 1)).strftime("%A"),
                                                    number=number, count=scenario["days"], pace=brief.pace or "")}
            for number in range(1, scenario["days"] + 1)], brief


def understanding(scenario: dict) -> list[dict]:
    """Each expected value against what the app read: [{"where", "rule", "want", "got"}] for the misses."""
    days, brief = day_rules(scenario)
    misses = []
    for field, want in scenario["expect"].get("brief", {}).items():
        got = getattr(brief, field)
        if got != want:
            misses.append({"where": "brief", "rule": field, "want": want, "got": got})
    for key, wanted in scenario["expect"].get("days", {}).items():
        chosen = [day for day in days if key == "*" or key == day["weekday"].casefold() or key == f"day {day['day']}"]
        if not chosen:
            misses.append({"where": key, "rule": "day", "want": "a day", "got": None})
        for day in chosen:
            for rule, want in wanted.items():
                if day["plan_rules"][rule] != want:
                    misses.append({"where": f"day {day['day']}", "rule": rule, "want": want, "got": day["plan_rules"][rule]})
    return misses


# ---- synthetic plans for checking the scorer ----

SIGHTS = [("Old town walk", "Sightseeing", 90), ("City garden", "Nature", 75), ("History museum", "Culture", 120),
          ("Main square", "Sightseeing", 45), ("Riverside park", "Nature", 60), ("Cathedral", "Culture", 60),
          ("Viewpoint", "Sightseeing", 45), ("Art gallery", "Culture", 90)]
SHOPS = [("Market hall", "Shopping", 75), ("Design shops", "Shopping", 90), ("Fashion street", "Shopping", 90)]


def _clock(total: int) -> str:
    return f"{total // 60:02d}:{total % 60:02d}"


def clean_day(day: dict, center: tuple[float, float]) -> dict:
    """A day that keeps every rule: starts on time, keeps free parts free, meals as planned, stops in a line 400 m apart."""
    rules = day["plan_rules"]
    low, _ = map(int, rules["stops"].split("-"))
    pool = SHOPS + SHOPS if "shopping" in rules["focus"] else SIGHTS
    pool = [item for item in pool if not planning_style.avoided({"name": item[0], "category": item[1]}, rules["avoid"])]
    free = [{"morning": (0, 720), "afternoon": (810, 1080), "evening": (1080, 1440)}[part] for part in rules["keep_free"]]
    clock, stops, used = quality.minutes(rules["start"]), [], 0
    lunch = rules["meals"] != "flexible"
    dinner = rules["meals"] == "lunch_and_dinner"
    wanted = max(1, low - (1 if rules["walking"] == "short" else 0))

    def place(name, category, length):
        nonlocal clock
        while any(start <= clock < end for start, end in free):
            clock = next(end for start, end in free if start <= clock < end)
        stops.append({"name": f"{name} {day['day']}", "category": category, "start": _clock(clock), "minutes": length,
                      "lat": center[0], "lon": center[1] + len(stops) * 0.004, "source": "live"})
        clock += length + 15

    while used < wanted and clock < 17 * 60:
        if lunch and clock >= 11 * 60 + 30 and not any(s["category"] == "Food" for s in stops):
            place("Lunch place", "Food", 60)
            continue
        # Shops first on a shopping day; otherwise the next place of a different kind than the last one.
        last = stops[-1]["category"] if stops else None
        order = pool[(used + day["day"]) % len(pool):] + pool[:(used + day["day"]) % len(pool)]
        name, category, length = next((item for item in order if item[1] != last or "shopping" in rules["focus"]), order[0])
        place(name, category, length)
        used += 1
    if lunch and not any(s["category"] == "Food" for s in stops):
        clock = max(clock, 12 * 60)
        place("Lunch place", "Food", 60)
    if dinner:
        clock = max(clock, 18 * 60 + 30)
        place("Dinner place", "Food", 90)
    if rules["evening"] == "after_dinner":
        clock = max(clock, 20 * 60 + 15)
        place("Evening walk", "Sightseeing", 60)
    return {"day": day["day"], "weekday": day["weekday"], "plan_rules": rules, "stops": stops}


def flaws(days: list[dict]) -> list[tuple[str, str, list[dict]]]:
    """(flaw, dimension that must catch it, the flawed plan): one flaw per copy."""
    out = []

    def variant(name, dimension, change):
        copied = copy.deepcopy(days)
        if change(copied) is not False:
            out.append((name, dimension, copied))

    def zigzag(plan):
        stops = [s for s in plan[0]["stops"]]
        if len(stops) < 4:
            return False
        for index, stop in enumerate(stops):
            stop["lon"] = stops[0]["lon"] + (0.03 if index % 2 else 0)

    def overlap(plan):
        stops = plan[0]["stops"]
        if len(stops) < 2:
            return False
        stops[1]["start"] = _clock(quality.minutes(stops[0]["start"]) + 10)

    def avoided(plan):
        for day in plan:
            kinds = day["plan_rules"]["avoid"]
            if kinds:
                name = {"museums": "Science museum", "nightlife": "Night club", "shopping": "Shopping mall",
                        "sightseeing": "Tourist landmark", "churches": "Old church", "hiking": "Mountain hike"}[kinds[0]]
                category = {"shopping": "Shopping", "sightseeing": "Sightseeing", "nightlife": "Nightlife"}.get(kinds[0], "Culture")
                day["stops"].insert(0, {"name": name, "category": category, "start": "07:00", "minutes": 45,
                                        "lat": day["stops"][0]["lat"] if day["stops"] else 0, "lon": day["stops"][0]["lon"] if day["stops"] else 0})
                return True
        return False

    def free_part(plan):
        for day in plan:
            for part in day["plan_rules"]["keep_free"]:
                start = {"morning": "10:00", "afternoon": "15:00", "evening": "21:00"}[part]
                day["stops"].append({"name": "Extra stop", "category": "Sightseeing", "start": start, "minutes": 30,
                                     "lat": day["stops"][-1]["lat"], "lon": day["stops"][-1]["lon"]})
                day["stops"].sort(key=lambda s: s["start"])
                return True
        return False

    def no_lunch(plan):
        day = plan[0]
        if day["plan_rules"]["meals"] == "flexible":
            return False
        day["stops"] = [s for s in day["stops"] if not (s["category"] == "Food" and s["start"] < "15:00")]

    def overloaded(plan):
        day = plan[0]
        high = int(day["plan_rules"]["stops"].split("-")[1])
        for index in range(high + 2):
            day["stops"].append({"name": f"Kiosk {index}", "category": "Sightseeing", "start": None, "minutes": 20})

    def repeated(plan):
        if len(plan) < 2 or not plan[0]["stops"]:
            return False
        first = next((s for s in plan[0]["stops"] if s["category"] != "Food"), None)
        if first is None:
            return False
        plan[1]["stops"].append(dict(first, start=None))

    variant("zig-zag", "geography", zigzag)
    variant("overlap", "schedule", overlap)
    variant("avoided kind", "preferences", avoided)
    variant("stop in a free part of the day", "preferences", free_part)
    variant("no lunch", "preferences", no_lunch)
    variant("too many stops", "balance", overloaded)
    variant("same place twice", "variety", repeated)
    return out


def scorer_check(scenario: dict) -> dict:
    days, _ = day_rules(scenario)
    plan = [clean_day(day, tuple(scenario["center"])) for day in days]
    clean = quality.score(plan)
    false_alarms = [f"{name}: {line}" for name in quality.DIMENSIONS for line in clean[name]]
    caught, missed = 0, []
    for name, dimension, flawed in flaws(plan):
        if quality.score(flawed)[dimension]:
            caught += 1
        else:
            missed.append(name)
    return {"false_alarms": false_alarms, "caught": caught, "missed": missed}


def run(verbose: bool = False) -> dict:
    result = {}
    for split in ("dev", "regression", "holdout"):
        rows = [(scenario, understanding(scenario)) for scenario in load((split,))]
        result[split] = {"scenarios": len(rows), "all_rules_right": sum(1 for _, misses in rows if not misses),
                         "misses": {scenario["id"]: misses for scenario, misses in rows if misses}}
    checks = [(scenario["id"], scorer_check(scenario)) for scenario in load()]
    result["scorer"] = {
        "clean_plans": len(checks), "clean_plans_passed": sum(1 for _, row in checks if not row["false_alarms"]),
        "flaws": sum(row["caught"] + len(row["missed"]) for _, row in checks),
        "flaws_caught": sum(row["caught"] for _, row in checks),
        "false_alarms": {key: row["false_alarms"] for key, row in checks if row["false_alarms"]},
        "missed": {key: row["missed"] for key, row in checks if row["missed"]},
    }
    if not verbose:
        for split in ("dev", "regression", "holdout"):
            result[split] = {k: v for k, v in result[split].items() if k != "misses" or v}
    return result


if __name__ == "__main__":
    print(json.dumps(run("-v" in sys.argv), indent=1))
