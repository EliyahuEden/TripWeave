from datetime import date

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from . import evidence, trips
from .feasibility import validate
from .models import PlanProposal, Trip
from .optimizer import optimize_day
from .repair import propose_schedule
from .schemas import RouteComparison, ScheduleChange, ScheduleProposal


def draft(
    db: Session, trip: Trip, actor_id: str, route_day: date | None = None, *,
    repair_day: date | None = None, plan: evidence.PlanningSnapshot | None = None,
) -> tuple[ScheduleProposal, PlanProposal | None]:
    plan = plan if plan is not None else evidence.snapshot(db, trip)
    originals = {row.id: row for row in plan.rows}
    route = None
    unavailable = None
    if route_day is None:
        if repair_day is None:
            candidate = propose_schedule(plan.stops, plan.locks, plan.zone)
        else:
            targeted = tuple(stop for stop in plan.stops if stop.day == repair_day)
            repaired = propose_schedule(targeted, plan.locks, plan.zone)
            candidate = tuple(stop for stop in plan.stops if stop.day < repair_day) + repaired + tuple(
                stop for stop in plan.stops if stop.day > repair_day)
    else:
        if route_day not in plan.rules.allowed_dates:
            raise HTTPException(422, "Choose a day within the trip dates.")
        optimized = optimize_day(tuple(stop for stop in plan.stops if stop.day == route_day),
                                 plan.locks, plan.zone, at=plan.at, openings=plan.openings, travel=plan.travel)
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
    view = ScheduleProposal(revision=trip.revision, result=result, changes=changes, route=route, unavailable=unavailable)
    if not changes or result.status == "infeasible":
        return view, None
    row = PlanProposal(
        trip_id=trip.id, actor_id=actor_id, base_revision=trip.revision, recorded_at=trips.now(),
        changes=[change.model_dump(mode="json") for change in changes], route_day=route_day, repair_day=repair_day,
    )
    return view, row


def apply(db: Session, trip: Trip, actor_id: str, proposal_id: str, expected_revision: int):
    row = db.scalar(select(PlanProposal).where(PlanProposal.trip_id == trip.id, PlanProposal.id == proposal_id))
    if row is None:
        raise HTTPException(404, "Schedule proposal not found.")
    if row.base_revision != expected_revision or trip.revision != expected_revision or row.applied_revision is not None:
        raise HTTPException(409, "This proposal is no longer current. Preview changes again.")
    view, checked = draft(db, trip, actor_id, row.route_day, repair_day=row.repair_day)
    if checked is None or checked.changes != row.changes:
        raise HTTPException(409, "Schedule revalidation changed the proposal. Preview changes again.")
    trips.bump(db, trip, expected_revision, actor_id, "proposal.applied")
    for change in view.changes:
        activity = trips.get_activity(db, trip.id, change.activity_id)
        activity.start_time = change.start_time
        activity.position = change.position
    row.applied_revision = trip.revision
    row.applied_by = actor_id
