import json
from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import date, time, timedelta
from uuid import NAMESPACE_URL, UUID, uuid5

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from . import evidence, trips
from .catalog import CATALOG
from .feasibility import Result, Stop, unique_instant, validate
from .models import Activity, Destination, Place, PlanProposal, Trip
from .schemas import PlaceInput, SamplePlace
from .starter_contracts import ApproveDraftVisit, DraftPlace, DraftVisit, StarterBrief, StarterPace

PACES: dict[StarterPace, tuple[int, int]] = {
    "relaxed": (1, 120), "balanced": (2, 180), "active": (3, 240),
}
LISBON_PLACES = {key: place for key, place in CATALOG.items() if key.startswith("lisbon-")}
DRAFT_CATALOGS = {
    "lisbon": ("Lisbon", "Europe/Lisbon", LISBON_PLACES),
    "chengdu": ("Chengdu", "Asia/Shanghai", {key: place for key, place in CATALOG.items() if key not in LISBON_PLACES}),
}


@dataclass(frozen=True)
class Candidate:
    place: SamplePlace | DraftPlace
    destination: str
    days: frozenset[date]


def city_key(name: str) -> str:
    return {"lisbon, portugal": "lisbon", "lisboa": "lisbon", "chengdu, china": "chengdu"}.get(name.casefold(), name.casefold())


def candidate_id(place: DraftPlace) -> str:
    key = json.dumps([place.destination.casefold(), place.name.casefold()])
    return str(uuid5(NAMESPACE_URL, f"tripweave/draft/{key}"))


def trip_catalog(db: Session, trip: Trip, brief: StarterBrief) -> dict[str, Candidate]:
    destinations = tuple(db.scalars(select(Destination.name).where(Destination.trip_id == trip.id).order_by(Destination.position)))
    windows = defaultdict(set)
    for stage in trip.stages or []:
        if stage["kind"] != "stay":
            continue
        start, end = date.fromisoformat(stage["start_date"]), date.fromisoformat(stage["end_date"])
        windows[stage["destination"]].update(start + timedelta(days=offset) for offset in range((end - start).days + 1))
    if len(destinations) == 1 and not trip.stages:
        windows[destinations[0]].update(trip.start_date + timedelta(days=offset) for offset in range((trip.end_date - trip.start_date).days + 1))
    candidates = {}
    for name, days in windows.items():
        sample = DRAFT_CATALOGS.get(city_key(name))
        if sample:
            for key, place in sample[2].items():
                candidates[key] = Candidate(place, name, frozenset(days))
    seen = {(candidate.destination, candidate.place.name.casefold()) for candidate in candidates.values()}
    for place in brief.places:
        if place.destination not in destinations:
            raise HTTPException(422, "Assign each place to a destination on this trip.")
        signature = (place.destination, place.name.casefold())
        if signature not in seen and windows.get(place.destination):
            seen.add(signature)
            candidates[candidate_id(place)] = Candidate(place, place.destination, frozenset(windows[place.destination]))
    return candidates


def validate_brief(places, start_date, end_date, brief: StarterBrief):
    if not places:
        raise HTTPException(422, "Add a place to visit and assign stay dates for its destination before generating drafts.")
    if set(brief.must_visit) - places.keys():
        raise HTTPException(422, "Choose must-visit places from the selected destination’s sample catalog.")
    if brief.protect_arrival and start_date == end_date:
        raise HTTPException(422, "Leave at least one day available for visits.")


def save_brief(db: Session, trip: Trip, actor: str, revision: int, brief: StarterBrief):
    validate_brief(trip_catalog(db, trip, brief), trip.start_date, trip.end_date, brief)
    if trip.revision == revision and not trip.archived and trip.starter_brief == brief.model_dump(mode="json"):
        return
    trips.bump(db, trip, revision, actor, "brief.updated")
    trip.starter_brief = brief.model_dump(mode="json")
    db.commit()


def capacities(plan: evidence.PlanningSnapshot, trip: Trip, brief: StarterBrief, pace: StarterPace) -> tuple[int, dict[date, int]]:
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
        start = unique_instant(day, time(9), zone)
        end = unique_instant(day, time(21), zone)
        if start is None or end is None:
            continue
        reserved = sum(max(0, (min(end, block.end) - max(start, block.start)).total_seconds())
                       for block in plan.rules.commitments)
        available[day] = min(max_minutes, int(((end - start).total_seconds() - reserved) / 60))
    return max_stops, available


def draft(plan: evidence.PlanningSnapshot, trip: Trip, brief: StarterBrief, pace: StarterPace,
          present: set[tuple[str, str]], places: dict[str, Candidate]) -> tuple[list[DraftVisit], list[str]]:
    max_stops, available = capacities(plan, trip, brief, pace)
    count = Counter(row.day for row in plan.stops)
    minutes = Counter()
    for row in plan.stops:
        minutes[row.day] += row.duration_minutes
    must_visit = set(brief.must_visit)
    priority = sorted(places, key=lambda key: (
        key not in must_visit, places[key].place.category not in brief.interests, key,
    ))
    visits = []
    missing = []
    for key in priority:
        candidate = places[key]
        place = candidate.place
        if (candidate.destination, place.name.casefold()) in present:
            continue
        for day, capacity in available.items():
            if day in candidate.days and count[day] < max_stops and minutes[day] + place.duration_minutes <= capacity:
                reason = "must_visit" if key in must_visit else "interest" if place.category in brief.interests else "catalog"
                manual = isinstance(place, DraftPlace)
                visits.append(DraftVisit(catalog_id=key, name=place.name, day=day,
                                         duration_minutes=place.duration_minutes, reason=reason,
                                         destination=candidate.destination if trip.stages or manual else None,
                                         place=place if manual else None))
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


def saved_names(db: Session, trip: Trip, places: dict[str, Candidate]) -> set[tuple[str, str]]:
    destination_by_day = {day: candidate.destination for candidate in places.values() for day in candidate.days}
    rows = db.execute(select(Activity.day, Place.name).join(Place, Activity.place_id == Place.id).where(Activity.trip_id == trip.id))
    return {(destination_by_day[day], name.casefold()) for day, name in rows if day in destination_by_day}


def activity_id(proposal_id: str, catalog_id: str) -> str:
    return str(uuid5(UUID(proposal_id), catalog_id))


def replay(db: Session, trip: Trip, actor: str, row: PlanProposal):
    if row.actor_id != actor:
        raise HTTPException(404, "Schedule proposal not found.")
    if not trip.starter_brief:
        raise HTTPException(409, "The saved brief changed. Generate a new draft.")
    brief = StarterBrief.model_validate(trip.starter_brief)
    places = trip_catalog(db, trip, brief)
    plan = evidence.snapshot(db, trip)
    if set(brief.must_visit) - places.keys():
        raise HTTPException(409, "The saved brief changed. Generate a new draft.")
    visits, missing = draft(plan, trip, brief, row.starter["pace"], saved_names(db, trip, places), places)
    result = validate_draft(plan, visits)
    previous = [DraftVisit.model_validate(visit) for visit in row.starter["visits"]]
    if missing or result.status == "infeasible" or visits != previous:
        raise HTTPException(409, "Draft revalidation changed the proposal. Generate a new draft.")
    return plan, brief, places, visits


def apply_visits(db: Session, trip: Trip, actor: str, row: PlanProposal, revision: int, plan, places, visits):
    trips.bump(db, trip, revision, actor, "proposal.applied")
    positions = defaultdict(int)
    for activity in plan.rows:
        positions[activity.day] = max(positions[activity.day], activity.position + 1)
    for visit in visits:
        place = places[visit.catalog_id].place
        details = PlaceInput.model_validate({key: getattr(place, key) for key in PlaceInput.model_fields})
        source = "manual" if isinstance(place, DraftPlace) else "sample"
        location = trips.save_place(db, trip.id, details.model_dump(), source)
        notes = ""
        if isinstance(place, DraftPlace) and place.article_id:
            notes = f"Location reference: https://en.wikipedia.org/?curid={place.article_id}"
        db.add(Activity(id=activity_id(row.id, visit.catalog_id), trip_id=trip.id, place_id=location.id,
                        day=visit.day, position=positions[visit.day], duration_minutes=visit.duration_minutes, notes=notes))
        positions[visit.day] += 1


def apply(db: Session, trip: Trip, actor: str, row: PlanProposal, revision: int):
    plan, _, places, visits = replay(db, trip, actor, row)
    apply_visits(db, trip, actor, row, revision, plan, places, visits)


def approve_visit(db: Session, trip: Trip, actor: str, proposal_id: str, data: ApproveDraftVisit) -> str:
    parent = db.scalar(select(PlanProposal).where(PlanProposal.trip_id == trip.id, PlanProposal.id == proposal_id,
                                                 PlanProposal.actor_id == actor))
    if parent is None or not parent.starter or parent.starter.get("single_visit"):
        raise HTTPException(404, "Starter draft not found.")
    if trip.archived or trip.revision != data.revision or parent.base_revision != data.revision or parent.applied_revision is not None:
        raise HTTPException(409, "This draft is no longer current. Generate a new draft.")
    plan, brief, places, visits = replay(db, trip, actor, parent)
    visit = next((item for item in visits if item.catalog_id == data.catalog_id), None)
    if visit is None:
        raise HTTPException(422, "Choose a visit from the displayed draft.")
    selected = visit.model_copy(update={"day": data.day})
    max_stops, available = capacities(plan, trip, brief, parent.starter["pace"])
    saved = [stop for stop in plan.stops if stop.day == data.day]
    if data.day not in places[data.catalog_id].days:
        raise HTTPException(422, "Choose a stay day in this visit’s destination.")
    if data.day not in available or len(saved) >= max_stops or (
        sum(stop.duration_minutes for stop in saved) + selected.duration_minutes > available[data.day]
    ):
        raise HTTPException(422, "This visit does not fit the selected day’s protected time or pace limits.")
    if validate_draft(plan, [selected]).status == "infeasible":
        raise HTTPException(422, "The proposed visit has a schedule conflict.")
    row = PlanProposal(trip_id=trip.id, actor_id=actor, base_revision=data.revision, recorded_at=trips.now(), changes=[],
                       starter={"single_visit": True, "pace": parent.starter["pace"], "visits": [selected.model_dump(mode="json")]})
    db.add(row)
    db.flush()
    apply_visits(db, trip, actor, row, data.revision, plan, places, [selected])
    row.applied_revision = trip.revision
    row.applied_by = actor
    return row.id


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
