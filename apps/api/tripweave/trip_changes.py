"""Trip-level changes the assistant can propose but never make: the trip's dates, its city stages, a booking, the budget.

The assistant's tool only checks a change and stores it with its answer. The traveller applies or dismisses it, and the same
rules as the screens that make these changes by hand then run: nothing here has its own way of saving."""

from datetime import date
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy.orm import Session

from . import commitments, schemas, trip_dates, travel_management, trips
from .models import Trip

MAX_PER_TURN = 3
KINDS = ("dates", "commitment", "budget", "stages")


def _commitment(raw: dict) -> commitments.CommitmentInput:
    endpoint = lambda prefix: {"day": raw[prefix + "_day"], "time": raw[prefix + "_time"], "timezone": raw[prefix + "_timezone"]}
    return commitments.CommitmentInput.model_validate({
        "revision": 1, "kind": raw["kind"], "title": raw["title"], "category": raw.get("category"),
        "departure_city": raw.get("departure_city"), "arrival_city": raw.get("arrival_city"),
        "location": raw.get("location") or "", "notes": raw.get("notes") or "",
        "start": endpoint("start"), "end": endpoint("end"),
    })


def check(db: Session, trip: Trip, args: dict) -> dict:
    """The change as it would be saved, or an HTTPException saying why it cannot be."""
    kind = args.get("kind")
    if kind == "dates":
        if not trip.placeholder_dates:
            raise HTTPException(409, "This trip already has its dates. They are changed in Trip details, not by the assistant.")
        return {"start_date": date.fromisoformat(str(args.get("start_date"))).isoformat()}
    if kind == "commitment":
        item = _commitment(args.get("commitment") or {})
        days = commitments.calendar(trip.start_date, trip.end_date, trip.timezone, trips.stage_zones(trip.stages))
        commitments.create(trip, item, days)  # raises when it does not fit the trip
        return item.model_dump(mode="json", exclude={"revision"})
    if kind == "budget":
        target = args.get("target")
        if not isinstance(target, (int, float)) or not 0 < target <= 100_000_000:
            raise HTTPException(422, "Give a budget target above zero.")
        currency = args.get("currency") or (trip.budget or {}).get("currency")
        if currency is None:
            raise HTTPException(422, "Name the budget's currency.")
        budget = travel_management.Budget(currency=currency, target_minor=round(target * 100))
        return {"currency": budget.currency, "target_minor": budget.target_minor}
    if kind == "stages":
        stages = [schemas.TripStage.model_validate(item) for item in args.get("stages") or []]
        if not stages:
            raise HTTPException(422, "Give at least one stage.")
        trips.validate_stages(stages, trip.start_date, trip.end_date, trips.destination_names(db, trip))
        return {"stages": [stage.model_dump(mode="json") for stage in stages]}
    raise HTTPException(422, "Unknown kind of change.")


def apply(db: Session, trip: Trip, user, kind: str, payload: dict, revision: int) -> None:
    """Make the change, through the same code the screens use. Raises HTTPException when it no longer fits."""
    if trip.revision != revision:
        raise HTTPException(409, "The trip changed after this was proposed. Ask again.")
    if kind == "dates":
        if not trip.placeholder_dates:
            raise HTTPException(409, "This trip already has its dates.")
        trip_dates.choose(db, trip, schemas.ChooseDates(revision=revision, start_date=date.fromisoformat(payload["start_date"])), user.id)
    elif kind == "commitment":
        item = commitments.CommitmentInput.model_validate(payload | {"revision": revision})
        trips.bump(db, trip, revision, user.id, "commitment.created")
        if item.departure_city is not None:
            cities = trips.destination_names(db, trip)
            if item.departure_city not in cities or item.arrival_city not in cities:
                raise HTTPException(422, "Choose transfer cities from this trip.")
        if len(commitments.rows(db, trip.id)) >= 60:
            raise HTTPException(422, "Remove a commitment before adding another.")
        days = commitments.calendar(trip.start_date, trip.end_date, trip.timezone, trips.stage_zones(trip.stages))
        db.add(commitments.create(trip, item, days))
    elif kind == "stages":
        trips.bump(db, trip, revision, user.id, "trip.stages_updated")
        ordered = trips.validate_stages([schemas.TripStage.model_validate(item) for item in payload["stages"]],
                                        trip.start_date, trip.end_date, trips.destination_names(db, trip))
        stages = [stage.model_dump(mode="json") for stage in ordered]
        zones = trips.stage_zones(stages)
        trips.protect_activity_times(db, trip, trip.timezone, zones)
        commitments.require_covered(db, trip.id, commitments.calendar(trip.start_date, trip.end_date, trip.timezone, zones))
        trip.stages = stages
    elif kind == "budget":
        current = travel_management.read_budget(trip, user)
        updated = current.model_copy(update={"target_minor": payload["target_minor"], "currency": payload["currency"]})
        travel_management.save_budget(db, trip.id, user, updated)  # keeps its own revision and refuses a currency clash
    else:
        raise HTTPException(422, "Unknown kind of change.")


def propose(turn, args: dict) -> dict:
    """The assistant's tool: check the change and keep it with the answer, for the traveller to decide on."""
    if turn.context:
        return {"error": "This request is for recommendations only."}
    if len(turn.trip_changes) >= MAX_PER_TURN:
        return {"error": "Propose at most three trip changes in one answer."}
    summary = str(args.get("summary") or "").strip()[:240]
    if not summary:
        return {"error": "Say in one sentence what the change is."}
    with Session(turn.engine) as db:
        trip = db.get(Trip, turn.home_id)
        try:
            payload = check(db, trip, args)
        except HTTPException as error:
            return {"error": str(error.detail)}
        except (ValueError, KeyError, TypeError) as error:
            return {"error": "That change is not valid: " + str(error)[:200]}
    turn.trip_changes.append({"id": uuid4().hex[:12], "kind": args["kind"], "summary": summary, "payload": payload,
                              "base_revision": trip.revision, "status": "pending"})
    return {"ok": True, "note": "Shown to the traveller for approval. It is NOT applied. Do not say it is done; say it is proposed."}
