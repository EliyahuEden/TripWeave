from collections import Counter, defaultdict
from datetime import time, timedelta
from uuid import UUID, uuid5

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from . import evidence, trips
from .catalog import CATALOG
from .feasibility import Result, Stop, unique_instant, validate
from .models import Activity, Place, PlanProposal, Trip
from .starter_contracts import DraftVisit, StarterBrief, StarterPace

PACES: dict[StarterPace, tuple[int, int]] = {
    "relaxed": (1, 120), "balanced": (2, 180), "active": (3, 240),
}
LISBON_PLACES = {key: place for key, place in CATALOG.items() if key.startswith("lisbon-")}


def eligible(db: Session, trip: Trip) -> bool:
    return (trip.timezone == "Europe/Lisbon" and
            [name.casefold() for name in trips.summary(db, trip, "viewer").destinations]
            in (["lisbon"], ["lisbon, portugal"]))


def save_brief(db: Session, trip: Trip, actor: str, revision: int, brief: StarterBrief):
    if not eligible(db, trip):
        raise HTTPException(422, "Choose a single Lisbon destination and the Europe/Lisbon time zone.")
    if set(brief.must_visit) - LISBON_PLACES.keys():
        raise HTTPException(422, "Choose must-visit places from the Lisbon sample catalog.")
    if brief.protect_arrival and trip.start_date == trip.end_date:
        raise HTTPException(422, "Leave at least one day available for visits.")
    if trip.revision == revision and not trip.archived and trip.starter_brief == brief.model_dump(mode="json"):
        return
    trips.bump(db, trip, revision, actor, "brief.updated")
    trip.starter_brief = brief.model_dump(mode="json")
    db.commit()


def draft(plan: evidence.PlanningSnapshot, trip: Trip, brief: StarterBrief, pace: StarterPace, present: set[str]) -> tuple[list[DraftVisit], list[str]]:
    max_stops, max_minutes = PACES[pace]
    if plan.rules.daily_limit_minutes is not None:
        max_minutes = min(max_minutes, plan.rules.daily_limit_minutes)
    if pace == "relaxed" and plan.rules.preferred_daily_minutes is not None:
        max_minutes = min(max_minutes, plan.rules.preferred_daily_minutes)
    first = trip.start_date + timedelta(days=int(brief.protect_arrival))
    dates = [day for day in sorted(plan.rules.allowed_dates or ()) if day >= first and day not in plan.protected_days]
    available = {}
    for day in dates:
        zone = plan.zone_for(day)
        if zone.key != "Europe/Lisbon":
            continue
        start = unique_instant(day, time(9), zone)
        end = unique_instant(day, time(21), zone)
        if start is None or end is None:
            continue
        reserved = sum(max(0, (min(end, block.end) - max(start, block.start)).total_seconds())
                       for block in plan.rules.commitments)
        available[day] = min(max_minutes, int(((end - start).total_seconds() - reserved) / 60))
    count = Counter(row.day for row in plan.stops)
    minutes = Counter()
    for row in plan.stops:
        minutes[row.day] += row.duration_minutes
    must_visit = set(brief.must_visit)
    priority = sorted(LISBON_PLACES, key=lambda key: (
        key not in must_visit, LISBON_PLACES[key].category not in brief.interests, key,
    ))
    visits = []
    missing = []
    for key in priority:
        place = LISBON_PLACES[key]
        if place.name.casefold() in present:
            continue
        for day, capacity in available.items():
            if count[day] < max_stops and minutes[day] + place.duration_minutes <= capacity:
                reason = "must_visit" if key in must_visit else "interest" if place.category in brief.interests else "catalog"
                visits.append(DraftVisit(catalog_id=key, name=place.name, day=day,
                                         duration_minutes=place.duration_minutes, reason=reason))
                count[day] += 1
                minutes[day] += place.duration_minutes
                break
        else:
            if key in must_visit:
                missing.append(place.name)
    return visits, missing


def validate_draft(plan: evidence.PlanningSnapshot, visits: list[DraftVisit]) -> Result:
    candidate = plan.stops + tuple(Stop(visit.catalog_id, visit.catalog_id, visit.day, None, visit.duration_minutes)
                                   for visit in visits)
    return validate(candidate, plan.zone, **plan.options())


def saved_names(db: Session, trip_id: str) -> set[str]:
    names = db.scalars(select(Place.name).join(Activity, Activity.place_id == Place.id).where(Activity.trip_id == trip_id))
    return {name.casefold() for name in names}


def activity_id(proposal_id: str, catalog_id: str) -> str:
    return str(uuid5(UUID(proposal_id), catalog_id))


def apply(db: Session, trip: Trip, actor: str, row: PlanProposal, revision: int):
    if row.actor_id != actor:
        raise HTTPException(404, "Schedule proposal not found.")
    if not trip.starter_brief or not eligible(db, trip):
        raise HTTPException(409, "The saved brief changed. Generate a new draft.")
    brief = StarterBrief.model_validate(trip.starter_brief)
    plan = evidence.snapshot(db, trip)
    visits, missing = draft(plan, trip, brief, row.starter["pace"], saved_names(db, trip.id))
    result = validate_draft(plan, visits)
    if missing or result.status == "infeasible" or [visit.model_dump(mode="json") for visit in visits] != row.starter["visits"]:
        raise HTTPException(409, "Draft revalidation changed the proposal. Generate a new draft.")
    trips.bump(db, trip, revision, actor, "proposal.applied")
    positions = defaultdict(int)
    for activity in plan.rows:
        positions[activity.day] = max(positions[activity.day], activity.position + 1)
    for visit in visits:
        place = LISBON_PLACES[visit.catalog_id]
        location = trips.save_place(db, trip.id, place.model_dump(exclude={"id", "duration_minutes"}), "sample")
        db.add(Activity(id=activity_id(row.id, visit.catalog_id), trip_id=trip.id, place_id=location.id,
                        day=visit.day, position=positions[visit.day], duration_minutes=visit.duration_minutes))
        positions[visit.day] += 1


def undo(db: Session, trip: Trip, actor: str, row: PlanProposal):
    if row.actor_id != actor:
        raise HTTPException(404, "Schedule proposal not found.")
    places = []
    for item in row.starter["visits"]:
        activity = trips.get_activity(db, trip.id, activity_id(row.id, item["catalog_id"]))
        places.append(activity.place_id)
        db.delete(activity)
    db.flush()
    for place_id in places:
        db.delete(db.get(Place, place_id))
