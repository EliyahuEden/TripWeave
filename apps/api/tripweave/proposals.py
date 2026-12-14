from dataclasses import dataclass, replace
from datetime import date, time

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from . import day_order, evidence, itinerary_import, route_planning, starter, trips
from .feasibility import Stop, validate
from .generator import Pace, build_schedule
from .optimizer import Optimization
from .models import Place, PlanProposal, Trip
from .repair import propose_schedule
from .schemas import AppliedSchedule, CompareSavedDay, DayFocus, RouteComparison, SavedDayOption, ScheduleChange, ScheduleProposal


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
    route = None
    route_source = None
    unavailable = None
    remaining = []
    ordering = False  # the proposal puts the day in time order, before any route can be compared
    if build_pace is not None:
        candidate, remaining = build_schedule(plan, build_day, build_pace)
        if remaining and build_day in plan.protected_days:
            unavailable = "protected_day"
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
        stops = tuple(stop for stop in plan.stops if stop.day == route_day)
        matrix, places = route_planning.day_matrix(db, plan, stops)
        optimized = route_planning.reorder(plan, stops, route_day, matrix, places)
        # With no route to offer for a day that has untimed or out-of-order stops, offer to put it in order instead.
        ordering = bool(optimized.unavailable) and len(stops) > 1 and route_day not in plan.protected_days \
            and not day_order.is_ordered(stops)
        if ordering:
            busy = day_order.busy_minutes(plan.rules.commitments, route_day, plan.zone_for(route_day))
            optimized = Optimization(day_order.tidy(stops, busy))
        candidate = tuple(stop for stop in plan.stops if stop.day < route_day) + optimized.stops + tuple(
            stop for stop in plan.stops if stop.day > route_day)
        unavailable = optimized.unavailable
        if optimized.before_minutes is not None and optimized.after_minutes is not None:
            route = RouteComparison(day=route_day, before_minutes=optimized.before_minutes, after_minutes=optimized.after_minutes,
                                    estimated=optimized.estimated)
            route_source = route_planning.source_label(optimized.sources)
    result = validate(candidate, plan.zone, **plan.options())
    changes = schedule_changes(plan, candidate)
    view = ScheduleProposal(revision=trip.revision, result=result, changes=changes, route=route, unavailable=unavailable,
                            route_source=route_source, unscheduled_ids=remaining)
    # Putting a day in order is worth offering even when an older conflict remains, as long as it adds none.
    blocked = _conflicts(result) - _conflicts(validate(plan.stops, plan.zone, **plan.options())) if ordering else (
        result.status == "infeasible")
    if not changes or blocked or (build_pace is not None and not any(
        change.old_start_time is None and change.start_time is not None for change in changes
    )):
        return ScheduleDraft(view, None, candidate)
    row = PlanProposal(
        trip_id=trip.id, actor_id=actor_id, base_revision=trip.revision, recorded_at=trips.now(),
        changes=[change.model_dump(mode="json") for change in changes], route_day=route_day, repair_day=repair_day,
        build_day=build_day, build_pace=build_pace,
    )
    return ScheduleDraft(view, row, candidate)


def _conflicts(result) -> set[tuple]:
    return {(item.code, frozenset(item.activity_ids)) for item in result.diagnostics if item.severity == "conflict"}


def schedule_changes(plan: evidence.PlanningSnapshot, candidate: tuple[Stop, ...]):
    originals = {row.id: row for row in plan.rows}
    changes = []
    positions = {}
    for stop in candidate:
        position = positions.get(stop.day, 0)
        positions[stop.day] = position + 1
        old = originals[stop.id]
        moved = old.day != stop.day
        if moved or old.start_time != stop.start or old.position != position:
            changes.append(ScheduleChange(
                activity_id=stop.id, old_start_time=old.start_time, start_time=stop.start,
                old_position=old.position, position=position, old_day=old.day if moved else None, day=stop.day if moved else None,
            ))
    return changes


def named_visit(db: Session, plan: evidence.PlanningSnapshot, trip_id: str, query: str) -> Stop | None:
    names = dict(db.execute(select(Place.id, Place.name).where(Place.trip_id == trip_id)).all())
    desired = query.casefold().strip()
    exact = [stop for stop in plan.stops if names.get(stop.place_id, "").casefold() == desired]
    words = desired.removesuffix(" visit").split()
    matches = exact or [stop for stop in plan.stops if words and all(
        word in names.get(stop.place_id, "").casefold().split() for word in words
    )]
    return matches[0] if len(matches) == 1 else None


def order_focus(db: Session, trip: Trip, plan: evidence.PlanningSnapshot, candidate: tuple[Stop, ...], focus: DayFocus):
    if focus.day in plan.protected_days:
        return candidate
    locked = {lock.id for lock in plan.locks}
    categories = dict(db.execute(select(Place.id, Place.category).where(Place.trip_id == trip.id)).all())
    indexes = [index for index, stop in enumerate(candidate) if stop.day == focus.day and stop.start is None and stop.id not in locked]
    ordered = sorted((candidate[index] for index in indexes), key=lambda stop: categories.get(stop.place_id) not in focus.categories)
    updated = list(candidate)
    for index, stop in zip(indexes, ordered):
        updated[index] = stop
    return tuple(updated)


def focus_day(db: Session, trip: Trip, actor: str, plan: evidence.PlanningSnapshot, focus: DayFocus) -> ScheduleDraft | None:
    candidate = order_focus(db, trip, plan, plan.stops, focus)
    changes = schedule_changes(plan, candidate)
    if not changes:
        return None
    result = validate(candidate, plan.zone, **plan.options())
    if result.status == "infeasible":
        return None
    changes[0].focus = focus
    view = ScheduleProposal(revision=trip.revision, result=result, changes=changes)
    row = PlanProposal(trip_id=trip.id, actor_id=actor, base_revision=trip.revision, recorded_at=trips.now(),
                       changes=[change.model_dump(mode="json") for change in changes])
    return ScheduleDraft(view, row, candidate)


def move_visit(db: Session, trip: Trip, actor: str, plan: evidence.PlanningSnapshot, visit: Stop, day: date,
               start: time | None, focus: DayFocus | None = None):
    if day not in (plan.rules.allowed_dates or ()) or day in plan.protected_days or any(lock.id == visit.id for lock in plan.locks):
        return None
    cities = {stage["destination"] for stage in trip.stages or []
              if any(stage["start_date"] <= value.isoformat() <= stage["end_date"] for value in (visit.day, day))}
    if len(cities) > 1:
        return None
    before = [row for row in plan.stops if row.day < day and row.id != visit.id]
    after = [row for row in plan.stops if row.day > day and row.id != visit.id]
    target = [row for row in plan.stops if row.day == day and row.id != visit.id]
    position = next((index for index, row in enumerate(target) if start is not None and (row.start is None or row.start > start)), len(target))
    target.insert(position, replace(visit, day=day, start=start))
    candidate = tuple(before + target + after)
    if focus:
        candidate = order_focus(db, trip, plan, candidate, focus)
    result = validate(candidate, plan.zone, **plan.options())
    changes = schedule_changes(plan, candidate)
    if not changes or result.status == "infeasible":
        return None
    for change in changes:
        if change.activity_id == visit.id:
            change.old_day, change.day = visit.day, day
            change.focus = focus
    view = ScheduleProposal(revision=trip.revision, result=result, changes=changes)
    row = PlanProposal(
        trip_id=trip.id, actor_id=actor, base_revision=trip.revision, recorded_at=trips.now(),
        changes=[change.model_dump(mode="json") for change in changes],
    )
    return ScheduleDraft(view, row, candidate)


def compare_saved_day(db: Session, trip: Trip, actor: str, data: CompareSavedDay) -> list[SavedDayOption]:
    if trip.archived or trip.revision != data.revision:
        raise HTTPException(409, "Trip changed or is archived. Reload before comparing.")
    plan = evidence.snapshot(db, trip)
    if data.day not in plan.rules.allowed_dates:
        raise HTTPException(422, "Choose a day within the trip dates.")
    if not any(stop.day == data.day and stop.start is None for stop in plan.stops):
        return []

    options: list[SavedDayOption] = []
    rows = []
    for pace in ("standard", "relaxed"):
        option = draft(db, trip, actor, plan=plan, build_day=data.day, build_pace=pace)
        # Both paces use the same evidence snapshot. Identical schedules share one approval.
        if options and option.view == options[0].proposal:
            options[0].paces.append(pace)
            continue
        options.append(SavedDayOption(paces=[pace], proposal=option.view))
        if option.proposal is not None:
            db.add(option.proposal)
            rows.append((options[-1].proposal, option.proposal))
    db.flush()
    for view, row in rows:
        view.id = row.id
    db.commit()
    return options


def latest_applied_schedule(db: Session, trip: Trip, actor_id: str) -> AppliedSchedule | None:
    proposal_id = db.scalar(select(PlanProposal.id).where(
        PlanProposal.trip_id == trip.id, PlanProposal.applied_by == actor_id,
        PlanProposal.applied_revision == trip.revision, PlanProposal.reverted_revision.is_(None),
        PlanProposal.build_pace.is_not(None), PlanProposal.build_day.is_not(None),
    ))
    return AppliedSchedule(id=proposal_id, revision=trip.revision) if proposal_id else None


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
    moved = next((ScheduleChange.model_validate(change) for change in row.changes if change.get("day")), None)
    if moved:
        plan = evidence.snapshot(db, trip)
        stop = next((stop for stop in plan.stops if stop.id == moved.activity_id), None)
        checked = move_visit(db, trip, actor_id, plan, stop, moved.day, moved.start_time, moved.focus) if stop else None
    elif focused := next((ScheduleChange.model_validate(change).focus for change in row.changes if change.get("focus")), None):
        checked = focus_day(db, trip, actor_id, evidence.snapshot(db, trip), focused)
    else:
        checked = draft(db, trip, actor_id, row.route_day, repair_day=row.repair_day,
                        build_day=row.build_day, build_pace=row.build_pace)
    if checked is None or checked.proposal is None or checked.proposal.changes != row.changes:
        raise HTTPException(409, "Schedule revalidation changed the proposal. Preview changes again.")
    trips.bump(db, trip, expected_revision, actor_id, "proposal.applied")
    for change in checked.view.changes:
        activity = trips.get_activity(db, trip.id, change.activity_id)
        if change.day:
            activity.day = change.day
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
        if change.old_day:
            activity.day = change.old_day
        activity.start_time = change.old_start_time
        activity.position = change.old_position
    row.reverted_revision = trip.revision
