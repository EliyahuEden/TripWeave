from dataclasses import dataclass
from datetime import date

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from . import evidence, itinerary_import, starter, trips
from .feasibility import Stop, validate
from .generator import Pace, build_schedule
from .models import PlanProposal, Trip
from .optimizer import optimize_day
from .repair import propose_schedule
from .schemas import RouteComparison, ScheduleChange, ScheduleProposal


@dataclass
class ScheduleDraft:
    view: ScheduleProposal
    proposal: PlanProposal | None
    candidate: tuple[Stop, ...]


def draft(
    db: Session, trip: Trip, actor_id: str, route_day: date | None = None, *,
    repair_day: date | None = None, plan: evidence.PlanningSnapshot | None = None,
    build_pace: Pace | None = None, build_day: date | None = None,
) -> ScheduleDraft:
    plan = plan if plan is not None else evidence.snapshot(db, trip)
    originals = {row.id: row for row in plan.rows}
    route = None
    unavailable = None
    remaining = []
    if build_pace is not None:
        candidate, remaining = build_schedule(plan, build_day, build_pace)
    elif route_day is None:
        if repair_day is None:
            candidate = propose_schedule(plan.stops, plan.locks, plan.zone, plan.rules.commitments,
                                         day_zones=plan.rules.day_zones)
        else:
            targeted = tuple(stop for stop in plan.stops if stop.day == repair_day)
            repaired = propose_schedule(targeted, plan.locks, plan.zone_for(repair_day), plan.rules.commitments)
            candidate = tuple(stop for stop in plan.stops if stop.day < repair_day) + repaired + tuple(
                stop for stop in plan.stops if stop.day > repair_day)
    else:
        if route_day not in plan.rules.allowed_dates:
            raise HTTPException(422, "Choose a day within the trip dates.")
        optimized = optimize_day(tuple(stop for stop in plan.stops if stop.day == route_day),
                                 plan.locks, plan.zone_for(route_day), at=plan.at, openings=plan.openings, travel=plan.travel,
                                 commitments=plan.rules.commitments)
        candidate = tuple(stop for stop in plan.stops if stop.day < route_day) + optimized.stops + tuple(
            stop for stop in plan.stops if stop.day > route_day)
        unavailable = optimized.unavailable
        if optimized.before_minutes is not None and optimized.after_minutes is not None:
            route = RouteComparison(day=route_day, before_minutes=optimized.before_minutes, after_minutes=optimized.after_minutes,
                                    estimated=optimized.estimated)
    result = validate(candidate, plan.zone, **plan.options())
    changes = []
    positions = {}
    for stop in candidate:
        position = positions.get(stop.day, 0)
        positions[stop.day] = position + 1
        old = originals[stop.id]
        if old.start_time != stop.start or old.position != position:
            changes.append(ScheduleChange(
                activity_id=stop.id, old_start_time=old.start_time, start_time=stop.start,
                old_position=old.position, position=position,
            ))
    view = ScheduleProposal(revision=trip.revision, result=result, changes=changes, route=route, unavailable=unavailable,
                            unscheduled_ids=remaining)
    if not changes or result.status == "infeasible" or (build_pace is not None and not any(
        change.old_start_time is None and change.start_time is not None for change in changes
    )):
        return ScheduleDraft(view, None, candidate)
    row = PlanProposal(
        trip_id=trip.id, actor_id=actor_id, base_revision=trip.revision, recorded_at=trips.now(),
        changes=[change.model_dump(mode="json") for change in changes], route_day=route_day, repair_day=repair_day,
        build_day=build_day, build_pace=build_pace,
    )
    return ScheduleDraft(view, row, candidate)


def apply(db: Session, trip: Trip, actor_id: str, proposal_id: str, expected_revision: int):
    row = db.scalar(select(PlanProposal).where(PlanProposal.trip_id == trip.id, PlanProposal.id == proposal_id))
    if row is None:
        raise HTTPException(404, "Schedule proposal not found.")
    if row.base_revision != expected_revision or trip.revision != expected_revision or row.applied_revision is not None:
        raise HTTPException(409, "This proposal is no longer current. Preview changes again.")
    if row.starter is not None:
        starter.apply(db, trip, actor_id, row, expected_revision)
        row.applied_revision = trip.revision
        row.applied_by = actor_id
        return
    if row.import_rows is not None:
        itinerary_import.apply(db, trip, actor_id, row, expected_revision)
        row.applied_revision = trip.revision
        row.applied_by = actor_id
        return
    checked = draft(db, trip, actor_id, row.route_day, repair_day=row.repair_day,
                    build_day=row.build_day, build_pace=row.build_pace)
    if checked.proposal is None or checked.proposal.changes != row.changes:
        raise HTTPException(409, "Schedule revalidation changed the proposal. Preview changes again.")
    trips.bump(db, trip, expected_revision, actor_id, "proposal.applied")
    for change in checked.view.changes:
        activity = trips.get_activity(db, trip.id, change.activity_id)
        activity.start_time = change.start_time
        activity.position = change.position
    row.applied_revision = trip.revision
    row.applied_by = actor_id


def undo(db: Session, trip: Trip, actor_id: str, proposal_id: str, expected_revision: int):
    row = db.scalar(select(PlanProposal).where(PlanProposal.trip_id == trip.id, PlanProposal.id == proposal_id))
    if row is None:
        raise HTTPException(404, "Schedule proposal not found.")
    if row.applied_revision != expected_revision or row.reverted_revision is not None:
        raise HTTPException(409, "Only the most recent applied proposal can be undone.")
    trips.bump(db, trip, expected_revision, actor_id, "proposal.undone")
    if row.starter is not None:
        starter.undo(db, trip, actor_id, row)
    if row.import_rows is not None:
        itinerary_import.undo(db, trip, actor_id, row)
    for item in row.changes:
        change = ScheduleChange.model_validate(item)
        activity = trips.get_activity(db, trip.id, change.activity_id)
        activity.start_time = change.old_start_time
        activity.position = change.old_position
    row.reverted_revision = trip.revision
