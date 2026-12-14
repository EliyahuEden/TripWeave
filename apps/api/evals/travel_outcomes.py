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


def run(client, engine, parse, model=None, places=None):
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
    if model is not None:
        row, = plan.run(client, engine, [case], lambda _: model, lambda _: plan.RecordingPlaces(places))
        return {"paraphrases": checks, "live_multiday": row}
    row, = plan.run(client, engine, [case], plan.ScriptedModel, lambda _: plan.FakePlaces(False))
    return {"paraphrases": checks, "scripted_multiday": row}


def review_rows(report):
    outcomes = report.get("travel_outcomes") or {}
    extra = outcomes.get("scripted_multiday") or outcomes.get("live_multiday")
    return report["plans"]["rows"] + ([extra] if extra else [])


def compare(left, right, output: Path):
    """Send only ballot.json to reviewers. Keep the key and budget separate."""
    if left.get("rubric") != right.get("rubric"):
        raise ValueError("Compare runs with the same rubric")
    def index(report):
        return {row["id"]: row for row in review_rows(report) if row.get("request")}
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
        ballot.append({"number": number, "request": a[name]["request"], "requested_dates": sorted(a[name].get("requested") or {}),
                       **{s: pair[k]["saved"] for s, k in zip("AB", sides)}, "accepted_dates": {"A": [], "B": []}})
        key[number] = {"case": name, "sides": dict(zip("AB", sides))}
    if not ballot:
        raise ValueError("No matching requests")
    output.mkdir(parents=True, exist_ok=False)
    for filename, data in [("ballot", ballot), ("key", key)]:
        (output / (filename + ".json")).write_text(json.dumps(data, indent=2), encoding="utf8")


def costs(left, right, folder, second=None):
    key = json.loads((folder / "key.json").read_text())
    ballot = json.loads((folder / "ballot.json").read_text())
    if left.get("rubric") != right.get("rubric"):
        raise ValueError("Compare runs with the same rubric")
    reports = {name: {row["id"]: row for row in review_rows(report)}
               for name, report in [("left", left), ("right", right)]}

    def votes(rows):
        if sorted(row["number"] for row in rows) != sorted(key):
            raise ValueError("Ballot does not match key")
        accepted = {"left": set(), "right": set()}
        for row in rows:
            match = key[row["number"]]
            for side, source in match["sides"].items():
                original = reports[source][match["case"]]
                if row[side] != original["saved"] or row["request"] != original["request"]:
                    raise ValueError("Ballot evidence changed")
                dates = set(row["accepted_dates"][side])
                asked = set(original.get("requested") or {})
                if not dates <= asked:
                    raise ValueError("Accepted date was not requested")
                if not dates <= {stop[:10] for stop in row[side] if " Stay: " not in stop}:
                    raise ValueError("Accepted date has no saved visits")
                accepted[source].update((row["number"], date) for date in dates)
        return accepted

    first = votes(ballot)
    other = votes(json.loads(second.read_text(encoding="utf8"))) if second else first
    result = {}
    for name in reports:
        rows = [reports[name][entry["case"]] for entry in key.values()]
        count = len(first[name] & other[name])
        times = sorted(row["seconds"] for row in rows)
        reserved = sum(row["budget_micros"] for row in rows)
        covered = sum(1 for row in rows for day in (row.get("requested") or {}).values() if day["visits"])
        result[name] = {"cases": len(rows), "empty_cases": sum(1 for row in rows if not row["saved"]),
                        "requested_dates": sum(len(row.get("requested") or {}) for row in rows), "covered_dates": covered,
                        "reserved_micros": reserved,
                        "reserved_micros_per_covered_date": reserved / covered if covered else None,
                        "accepted_days": count, "median_seconds": median(times),
                        "disagreements": sorted(first[name] ^ other[name]) if second else None,
                        "p95_seconds": times[(95 * len(times) - 1) // 100],
                        "reserved_micros_per_accepted_day": reserved / count if count else None}
    return result


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=["compare", "score"])
    for name in ("left", "right", "folder"):
        parser.add_argument(name, type=Path)
    parser.add_argument("--second", type=Path, help="second independently completed ballot")
    args = parser.parse_args()
    reports = [json.loads(path.read_text(encoding="utf8")) for path in (args.left, args.right)]
    if args.action == "compare":
        compare(*reports, args.folder)
    else:
        print(json.dumps(costs(*reports, args.folder, args.second), indent=2))
