"""The requested days that are still not done, worked out from what was asked and what the trip holds now.

Nothing here calls a model or a provider, so it can be read on every visit. It reads the requirements kept with each
planning request, the outcomes kept with each answer and the days a batch queued, then checks the latest of them for each
date against the current stops. A day is left alone once it was done, undone, declined, dismissed or edited since."""

from datetime import datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import change_review, day_requirements, itinerary_edits, trips
from .assistant_turn import _day_cities
from .models import AssistantMessage, Trip

LOOKBACK = 400  # messages, far more than the 60 the conversation shows, so a long chat cannot hide a gap
DONE = ("saved", "free")


def _naive(value: datetime) -> datetime:
    return value.replace(tzinfo=None)


def _attempts(db: Session, trip: Trip) -> dict[str, dict]:
    """The latest thing that happened to each requested date."""
    found: list[tuple[datetime, int, str, dict]] = []
    for record in trip.planning_keys or []:
        if isinstance(record, dict) and record.get("planning"):
            at = datetime.fromisoformat(record["at"])
            found += [(_naive(at), 0, day, {"requires": requires, "had": record.get("had", {}).get(day, []),
                                            "dismissed": day in record.get("dismissed", []), "source": record["key"]})
                      for day, requires in record["planning"].items()]
    rows = db.scalars(select(AssistantMessage).where(AssistantMessage.trip_id == trip.id)
                      .order_by(AssistantMessage.created_at.desc()).limit(LOOKBACK))
    for row in rows:
        content = row.content or {}
        dismissed = content.get("dismissed", [])
        for day, requires in (content.get("planning") or {}).items():
            found.append((_naive(row.created_at), 1, day, {"requires": requires, "had": content.get("had", {}).get(day, []),
                                                           "dismissed": day in dismissed, "source": row.id}))
        outcomes = content.get("day_outcomes") or ([content["day_outcome"]] if content.get("day_outcome") else [])
        preview = (content.get("preview") or {}).get("status")
        for outcome in outcomes:
            found.append((_naive(row.created_at), 2, outcome["date"], {
                "outcome": outcome, "requires": outcome.get("requires") or {"visits": 1}, "had": outcome.get("saved_ids", []),
                "dismissed": outcome["date"] in dismissed, "source": row.id,
                "declined": row.state == "undone" or preview in ("dropped", "refined"), "held": preview == "waiting"}))
    latest: dict[str, dict] = {}
    for _at, _kind, day, attempt in sorted(found, key=lambda item: (item[0], item[1])):
        latest[day] = attempt
    return latest


def unfinished(db: Session, trip: Trip) -> list[dict]:
    """[{"date", "day", "status", "reason", "unmet", "next"}] for requested dates that still lack something."""
    dates = itinerary_edits.trip_days(db, trip)
    if not dates:
        return []
    cities = _day_cities(trips.destination_names(db, trip), trip.stages, dates)
    stops = change_review.snapshot(db, trip.id)
    running = bool(trip.planning_until and _naive(trip.planning_until) > _naive(trips.now()))
    attempts = _attempts(db, trip)
    result = []
    for number, (day, city) in enumerate(zip(dates, cities), start=1):
        attempt = attempts.get(day.isoformat())
        if attempt is None or attempt["dismissed"] or attempt.get("declined") or _free(trip, day.isoformat()):
            continue
        outcome = attempt.get("outcome") or {}
        if outcome.get("status") in DONE or (outcome.get("city") and outcome["city"] != city):
            continue
        today = {key: stop for key, stop in stops.items() if stop["day"] == day.isoformat()}
        # A stop that was there, or that the attempt saved, and is now gone was removed on purpose.
        if not set(attempt["had"]) <= set(today):
            continue
        missing = day_requirements.unmet(attempt["requires"], list(today.values()))
        if attempt.get("held"):
            status, reason, step = "waiting", "Proposed changes are waiting for your approval", "review"
        elif not missing:
            continue
        else:
            status, reason, step = _state(outcome, missing, bool(today), running)
        result.append({"date": day.isoformat(), "day": number, "status": status, "reason": reason, "unmet": missing,
                       "next": step})
    return result


def _state(outcome: dict, missing: list[str], has_stops: bool, running: bool) -> tuple[str, str, str | None]:
    fill = "complete" if has_stops else "plan"
    gaps = "; ".join(missing)
    if not outcome:
        return ("running", "Still being planned", None) if running else ("interrupted", "Planning was interrupted", fill)
    if outcome["status"] == "waiting" and outcome.get("next") != "review":
        return "waiting", outcome["reason"], "answer"
    if outcome["status"] == "failed":
        return "failed", outcome["reason"], fill
    return ("partial" if has_stops else "unchanged"), (gaps if has_stops else "No visits saved"), fill


def _free(trip: Trip, day: str) -> bool:
    return any(stage.get("kind") in ("rest", "travel") and stage["start_date"] <= day <= stage["end_date"]
               for stage in trip.stages or [])


def asked_of(db: Session, trip: Trip, day: str) -> dict | None:
    """What the day was last asked to hold, so finishing it is judged by the original request, not the short retry."""
    attempt = _attempts(db, trip).get(day)
    return attempt["requires"] if attempt else None


def dismiss(db: Session, trip: Trip, day: str) -> bool:
    """The traveller wants this day left as it is: stop offering to finish it until it is asked for again."""
    attempt = _attempts(db, trip).get(day)
    if attempt is None:
        return False
    row = db.get(AssistantMessage, attempt["source"])
    if row is not None:
        row.content = {**row.content, "dismissed": [*row.content.get("dismissed", []), day]}
    else:
        trip.planning_keys = [dict(record, dismissed=[*record.get("dismissed", []), day])
                              if isinstance(record, dict) and record["key"] == attempt["source"] else record
                              for record in trip.planning_keys or []]
    return True
