"""Frozen requests and saved-day expectations independent of the planner's rule parser."""

import json
import secrets
from pathlib import Path
from statistics import median

REQUESTS = [
    ("Give 4 friends 6 days in Bucharest with a slow start each morning.", {"duration_days": 6, "travelers": 4}),
    ("Leave Friday afternoon free during our 5 days in Lisbon.", {"duration_days": 5, "destinations": ["Lisbon"]}),
    ("Tokyo and Kyoto over 10 days for 2 adults.", {"duration_days": 10, "travelers": 2}),
]
PROMPT = "In Lisbon, give us a different morning sight and lunch on Monday and Tuesday. Leave Wednesday open."
DATES = ("2027-05-10", "2027-05-11")


def score(activities):
    days = {}
    seen = set()
    for date in DATES:
        visits = [a for a in activities if a["day"] == date]
        ids = [a["place"].get("provider_place_id") for a in visits]
        morning = any(a["place"]["category"] not in {"Food", "Stay"} and
                      "08:00" <= (a.get("start_time") or "")[:5] < "12:00" for a in visits)
        lunch = any(a["place"]["category"] == "Food" and
                    "11:30" <= (a.get("start_time") or "")[:5] <= "14:30" for a in visits)
        unique = all(ids) and len(set(ids)) == len(ids) and not seen.intersection(ids)
        days[date] = bool(morning and lunch and unique)
        seen.update(ids)
    return {"days": days, "free_day": all(a["day"] in DATES for a in activities)}


def run(client, engine, parse):
    import plan_eval as plan
    checks = []
    for text, expected in REQUESTS:
        brief = parse(text)
        actual = {key: [item.name for item in brief.destinations] if key == "destinations" else getattr(brief, key)
                  for key in expected}
        checks.append({"prompt": text, "expected": expected, "actual": actual, "passed": actual == expected})
    case = plan.Case("lisbon-two-mornings", "lisbon", PROMPT, [
        [plan._search()], [plan._save(plan._add("P1", "09:30"), plan._add("P2", "12:30"))],
        [plan._save(plan._add("P3", "10:00", 2), plan._add("P4", "13:00", 2), n=3)], [plan._reply()]], outcome=score)
    row, = plan.run(client, engine, [case], plan.ScriptedModel, lambda _: plan.FakePlaces(False))
    return {"paraphrases": checks, "scripted_multiday": row}


def compare(left, right, output: Path):
    """Send only ballot.json to reviewers. Keep the key and budget separate."""
    def index(report):
        return {row["id"]: row for row in report["plans"]["rows"] if row.get("request")}
    a, b = index(left), index(right)
    ballot, key = [], {}
    for name in sorted(a.keys() & b.keys()):
        if a[name]["request"] != b[name]["request"]:
            continue
        sides = ["left", "right"]
        if secrets.randbelow(2):
            sides.reverse()
        pair = {"left": a[name], "right": b[name]}
        number = str(len(ballot) + 1)
        ballot.append({"number": number, "request": a[name]["request"],
                       **{s: pair[k]["saved"] for s, k in zip("AB", sides)}, "accepted_dates": {"A": [], "B": []}})
        key[number] = dict(zip("AB", sides))
    if not ballot:
        raise ValueError("No matching requests")
    output.mkdir(parents=True, exist_ok=False)
    for filename, data in [("ballot", ballot), ("key", key)]:
        (output / (filename + ".json")).write_text(json.dumps(data, indent=2), encoding="utf8")


def costs(left, right, folder):
    key = json.loads((folder / "key.json").read_text())
    ballot = json.loads((folder / "ballot.json").read_text())
    counts = {"left": 0, "right": 0}
    if sorted(row["number"] for row in ballot) != sorted(key):
        raise ValueError("Ballot does not match key")
    for row in ballot:
        for side, source in key[row["number"]].items():
            dates = set(row["accepted_dates"][side])
            if not dates <= {stop[:10] for stop in row[side]}:
                raise ValueError("Accepted date has no saved stops")
            counts[source] += len(dates)
    result = {}
    for name, report in [("left", left), ("right", right)]:
        rows = report["plans"]["rows"]
        if len(rows) != len(ballot):
            raise ValueError("Compare identical case sets")
        times = sorted(row["seconds"] for row in rows)
        reserved = sum(row["budget_micros"] for row in rows)
        result[name] = {"accepted_days": counts[name], "median_seconds": median(times),
                        "p95_seconds": times[(95 * len(times) - 1) // 100],
                        "reserved_micros_per_accepted_day": reserved / counts[name] if counts[name] else None}
    return result


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=["compare", "score"])
    for name in ("left", "right", "folder"):
        parser.add_argument(name, type=Path)
    args = parser.parse_args()
    reports = [json.loads(path.read_text(encoding="utf8")) for path in (args.left, args.right)]
    if args.action == "compare":
        compare(*reports, args.folder)
    else:
        print(json.dumps(costs(*reports, args.folder), indent=2))
