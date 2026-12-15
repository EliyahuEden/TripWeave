"""How well a free-text trip request is read: destinations, dates, length, group size, pace and interests."""

import json
from datetime import date
from pathlib import Path

from tripweave import trip_prompt

CASES = Path(__file__).with_name("prompt_cases.json")
# Written before the reader was tuned on CASES, and never used for tuning: they show whether a fix generalizes.
HOLDOUT = Path(__file__).with_name("prompt_cases_holdout.json")
# Written after HOLDOUT's misses were fixed, before the second round of changes, and never used for tuning.
HOLDOUT2 = Path(__file__).with_name("prompt_cases_holdout2.json")
# 20 requests written afterwards in different words, one language other than English among them. Read once, never tuned on:
# the number is the honest gap between a reader tuned on the other sets and requests it has not seen.
HOLDOUT3 = Path(__file__).with_name("prompt_cases_holdout3.json")
FIELDS = ("destinations", "start_date", "end_date", "duration_days", "travelers", "pace", "interests")


def _names(values) -> set[str]:
    return {value.casefold().removesuffix(" city") for value in values}


def _got(brief: trip_prompt.PromptBrief, field: str):
    if field == "destinations":
        return _names(item.name for item in brief.destinations)
    if field == "interests":
        return set(brief.interests)
    if field == "duration_days" and brief.duration_days is None and brief.start_date and brief.end_date:
        return (brief.end_date - brief.start_date).days + 1
    value = getattr(brief, field)
    return value.isoformat() if isinstance(value, date) else value


def _want(expect: dict, field: str):
    value = expect[field]
    if field == "destinations":
        return _names(value)
    return set(value) if field == "interests" else value


def score(read, cases_file: Path = CASES) -> dict:
    """Runs every case through `read(prompt) -> PromptBrief` and counts the fields it got right."""
    cases = json.loads(cases_file.read_text(encoding="utf-8"))
    fields = {field: [0, 0] for field in FIELDS}
    rows = []
    for case in cases:
        brief = read(case["prompt"])
        wrong = []
        for field in FIELDS:
            if field not in case["expect"]:
                continue
            fields[field][1] += 1
            if _got(brief, field) == _want(case["expect"], field):
                fields[field][0] += 1
            else:
                wrong.append({"field": field, "want": _show(_want(case["expect"], field)), "got": _show(_got(brief, field))})
        rows.append({"id": case["id"], "ok": not wrong, "wrong": wrong})
    return {"cases": len(cases), "all_fields_right": sum(row["ok"] for row in rows),
            "fields": {field: {"right": right, "of": total} for field, (right, total) in fields.items()}, "rows": rows}


def _show(value):
    return sorted(value) if isinstance(value, set) else value


def local(prompt: str) -> trip_prompt.PromptBrief:
    return trip_prompt.interpret(trip_prompt.PromptRequest(prompt=prompt))
