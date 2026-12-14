"""Schedule checks, planning evidence, commitments, starter and planning runs, schedule proposals."""

from datetime import UTC, date
from zoneinfo import ZoneInfo

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import change_review, commitments, evidence, intercity, itinerary_checks, itinerary_import, planner_worker, planning_runs, proposals, schemas, starter, trips
from .context import AppContext
from ..feasibility import Result, unique_instant, validate
from ..models import HoursEstimate, TransitEstimate, TripCommitment, User
from ..planning_contracts import PlanningRequest, PlanningRunView, StarterRunRequest
from ..starter_contracts import ApproveDraftVisit, ApprovedVisit, StarterBrief, StarterBriefUpdate, StarterBriefView


def register(app: FastAPI, ctx: AppContext) -> None:
    redis, worker_wake, DB, Actor, finish = ctx.redis, ctx.worker_wake, ctx.DB, ctx.Actor, ctx.finish

    @app.get("/api/v1/trips/{trip_id}/intercity/evidence")
    def intercity_evidence(trip_id: str, user: Actor, db: DB) -> intercity.EvidenceView:
        trip, role = trips.trip_access(db, trip_id, user.id)
        cities = trips.summary(db, trip, role).destinations
        return intercity.view(trip, cities, trips.now().date())

    @app.put("/api/v1/trips/{trip_id}/intercity/evidence")
    def save_intercity_evidence(trip_id: str, data: intercity.EvidenceUpdate, user: Actor, db: DB) -> intercity.EvidenceView:
        trip, role = trips.trip_access(db, trip_id, user.id, write=True)
        cities = trips.summary(db, trip, role).destinations
        at = trips.now().replace(tzinfo=UTC)
        intercity.replace_evidence(db, trip, user.id, cities, data, at)
        result = intercity.view(trip, cities, at.date())
        db.commit()
        return result

    @app.get("/api/v1/trips/{trip_id}/feasibility")
    def check_trip(trip_id: str, user: Actor, db: DB) -> Result:
        trip, _ = trips.trip_access(db, trip_id, user.id)
        plan = evidence.snapshot(db, trip)
        return validate(plan.stops, plan.zone, **plan.options())

    class DayCheck(BaseModel):
        date: str
        kind: str
        activity_id: str
        other_id: str
        message: str
        gap_minutes: int | None = None

    @app.get("/api/v1/trips/{trip_id}/day-checks")
    def day_checks(trip_id: str, user: Actor, db: DB) -> list[DayCheck]:
        """Double meals and tight transfers on the saved days. Worked out from the stops: nothing is fetched or charged."""
        trip, _ = trips.trip_access(db, trip_id, user.id)
        stops = [stop | {"id": key} for key, stop in change_review.snapshot(db, trip.id).items()]
        asked = itinerary_checks.traveller_words(db, trip)
        return [DayCheck(date=date_, kind=item["kind"], activity_id=item["stop"]["id"], other_id=item["other"]["id"],
                         message=item["message"], gap_minutes=item.get("gap_minutes"))
                for date_ in sorted({stop["day"] for stop in stops})
                for item in itinerary_checks.day_warnings([stop for stop in stops if stop["day"] == date_], asked)]

    @app.put("/api/v1/trips/{trip_id}/planning-limits")
    def update_limits(trip_id: str, data: schemas.PlanningLimits, user: Actor, db: DB) -> schemas.TripView:
        trip, role = trips.trip_access(db, trip_id, user.id, write=True)
        trips.bump(db, trip, data.revision, user.id, "planning.limits_updated")
        trip.daily_limit_minutes = data.daily_limit_minutes
        trip.preferred_daily_minutes = data.preferred_daily_minutes
        return finish(db, trip, role)

    @app.get("/api/v1/trips/{trip_id}/evidence/{day}")
    def day_evidence(trip_id: str, day: date, user: Actor, db: DB) -> schemas.EvidenceView:
        trip, _ = trips.trip_access(db, trip_id, user.id)
        trips.require_day(db, trip_id, day)
        return evidence.for_day(db, trip, day)

    @app.put("/api/v1/trips/{trip_id}/evidence/{day}/hours/{activity_id}")
    def save_hours(trip_id: str, day: date, activity_id: str, data: schemas.HoursInput,
                   user: Actor, db: DB) -> schemas.TripView:
        trip, role = trips.trip_access(db, trip_id, user.id, write=True)
        trips.bump(db, trip, data.revision, user.id, "planning.hours_saved")
        evidence.ensure_on_day(db, trip_id, day, activity_id)
        zone = ZoneInfo(trips.stage_zones(trip.stages).get(day, trip.timezone))
        if data.opens_at is not None and any(unique_instant(day, value, zone) is None
                                             for value in (data.opens_at, data.closes_at)):
            raise HTTPException(422, "Choose opening hours outside the clock change.")
        evidence.upsert(db, HoursEstimate, trip_id, day, data.source, {"activity_id": activity_id},
                        {"opens_at": data.opens_at, "closes_at": data.closes_at, "timezone": zone.key})
        return finish(db, trip, role)

    @app.put("/api/v1/trips/{trip_id}/evidence/{day}/transit/{from_id}/{to_id}")
    def save_transit(trip_id: str, day: date, from_id: str, to_id: str, data: schemas.TransitInput,
                     user: Actor, db: DB) -> schemas.TripView:
        trip, role = trips.trip_access(db, trip_id, user.id, write=True)
        trips.bump(db, trip, data.revision, user.id, "planning.transit_saved")
        if from_id == to_id:
            raise HTTPException(422, "Choose two different activities.")
        evidence.ensure_on_day(db, trip_id, day, from_id, to_id)
        evidence.upsert(db, TransitEstimate, trip_id, day, data.source, {"from_id": from_id, "to_id": to_id},
                        {"minutes": data.minutes})
        return finish(db, trip, role)

    @app.delete("/api/v1/trips/{trip_id}/evidence/{day}/hours/{activity_id}")
    def delete_hours(trip_id: str, day: date, activity_id: str, data: schemas.Revision,
                     user: Actor, db: DB) -> schemas.TripView:
        return delete_estimate(db, trip_id, day, HoursEstimate, {"activity_id": activity_id}, data, user)

    @app.delete("/api/v1/trips/{trip_id}/evidence/{day}/transit/{from_id}/{to_id}")
    def delete_transit(trip_id: str, day: date, from_id: str, to_id: str, data: schemas.Revision,
                       user: Actor, db: DB) -> schemas.TripView:
        return delete_estimate(db, trip_id, day, TransitEstimate, {"from_id": from_id, "to_id": to_id}, data, user)

    def delete_estimate(db: Session, trip_id: str, day: date, model, keys: dict, data: schemas.Revision, user: User):
        trip, role = trips.trip_access(db, trip_id, user.id, write=True)
        trips.bump(db, trip, data.revision, user.id, "planning.estimate_removed")
        row = db.get(model, dict(trip_id=trip_id, day=day, **keys))
        if row is None:
            raise HTTPException(404, "Estimate not found.")
        db.delete(row)
        return finish(db, trip, role)

    @app.get("/api/v1/trips/{trip_id}/commitments")
    def list_commitments(trip_id: str, user: Actor, db: DB) -> commitments.CommitmentList:
        trip, _ = trips.trip_access(db, trip_id, user.id)
        days = commitments.calendar(trip.start_date, trip.end_date, trip.timezone, trips.stage_zones(trip.stages))
        return commitments.CommitmentList(revision=trip.revision, items=[
            commitments.view(row, trip.timezone, days) for row in commitments.rows(db, trip_id)
        ])

    @app.post("/api/v1/trips/{trip_id}/commitments", status_code=201)
    def add_commitment(trip_id: str, data: commitments.CommitmentInput, user: Actor, db: DB) -> commitments.CreatedCommitment:
        trip, role = trips.trip_access(db, trip_id, user.id, write=True)
        trips.bump(db, trip, data.revision, user.id, "commitment.created")
        if data.departure_city is not None:
            cities = trips.summary(db, trip, role).destinations
            if data.departure_city not in cities or data.arrival_city not in cities:
                raise HTTPException(422, "Choose transfer cities from this trip.")
        if len(commitments.rows(db, trip_id)) >= 60:
            raise HTTPException(422, "Remove a commitment before adding another.")
        days = commitments.calendar(trip.start_date, trip.end_date, trip.timezone, trips.stage_zones(trip.stages))
        row = commitments.create(trip, data, days)
        db.add(row)
        db.commit()
        return commitments.CreatedCommitment(**commitments.view(row, trip.timezone, days).model_dump(), revision=trip.revision)

    @app.delete("/api/v1/trips/{trip_id}/commitments/{commitment_id}")
    def remove_commitment(trip_id: str, commitment_id: str, data: schemas.Revision, user: Actor, db: DB) -> schemas.TripView:
        trip, role = trips.trip_access(db, trip_id, user.id, write=True)
        row = db.scalar(select(TripCommitment).where(TripCommitment.trip_id == trip_id, TripCommitment.id == commitment_id))
        if row is None:
            raise HTTPException(404, "Commitment not found.")
        trips.bump(db, trip, data.revision, user.id, "commitment.deleted")
        db.delete(row)
        return finish(db, trip, role)

    @app.get("/api/v1/trips/{trip_id}/starter-brief")
    def get_starter_brief(trip_id: str, user: Actor, db: DB) -> StarterBriefView:
        trip, _ = trips.trip_access(db, trip_id, user.id, write=True)
        return StarterBriefView(revision=trip.revision, brief=trip.starter_brief)

    @app.put("/api/v1/trips/{trip_id}/starter-brief")
    def update_starter_brief(trip_id: str, data: StarterBriefUpdate, user: Actor, db: DB) -> StarterBriefView:
        trip, _ = trips.trip_access(db, trip_id, user.id, write=True)
        brief = StarterBrief.model_validate(data.model_dump(exclude={"revision"}))
        starter.save_brief(db, trip, user.id, data.revision, brief)
        return StarterBriefView(revision=trip.revision, brief=brief)

    @app.get("/api/v1/trips/{trip_id}/starter-runs")
    def starter_history(trip_id: str, user: Actor, db: DB) -> list[PlanningRunView]:
        trips.trip_access(db, trip_id, user.id, write=True)
        return planning_runs.history(db, trip_id, user.id, kind="starter")

    @app.post("/api/v1/trips/{trip_id}/starter-runs", status_code=202)
    def start_starter_run(trip_id: str, data: StarterRunRequest, user: Actor, db: DB) -> PlanningRunView:
        trip, _ = trips.trip_access(db, trip_id, user.id, write=True)
        command = PlanningRequest(revision=data.revision, request_key=data.request_key, prompt="Generate a trip draft")
        row = planning_runs.create(db, trip, user.id, command, kind="starter")
        worker_wake.set()
        planner_worker.notify(redis)
        return planning_runs.view(db, row)

    @app.post("/api/v1/trips/{trip_id}/planning-runs", status_code=202)
    def start_planning(trip_id: str, data: PlanningRequest, user: Actor, db: DB) -> PlanningRunView:
        trip, _ = trips.trip_access(db, trip_id, user.id, write=True)
        row = planning_runs.create(db, trip, user.id, data)
        worker_wake.set()
        planner_worker.notify(redis)
        return planning_runs.view(db, row)

    @app.get("/api/v1/trips/{trip_id}/planning-runs")
    def planning_history(trip_id: str, user: Actor, db: DB) -> list[PlanningRunView]:
        trips.trip_access(db, trip_id, user.id)
        return planning_runs.history(db, trip_id, user.id)

    @app.get("/api/v1/trips/{trip_id}/planning-runs/{run_id}")
    def get_planning_run(trip_id: str, run_id: str, user: Actor, db: DB) -> PlanningRunView:
        trips.trip_access(db, trip_id, user.id)
        return planning_runs.view(db, planning_runs.get_owned(db, trip_id, user.id, run_id))

    @app.post("/api/v1/trips/{trip_id}/planning-runs/{run_id}/cancel")
    def cancel_planning(trip_id: str, run_id: str, user: Actor, db: DB) -> PlanningRunView:
        trips.trip_access(db, trip_id, user.id)
        return planning_runs.cancel(db, planning_runs.get_owned(db, trip_id, user.id, run_id))

    @app.post("/api/v1/trips/{trip_id}/import-preview")
    def preview_import(trip_id: str, data: itinerary_import.ImportRequest, user: Actor,
                       db: DB) -> itinerary_import.ImportPreview:
        trip, _ = trips.trip_access(db, trip_id, user.id, write=True)
        return itinerary_import.preview(db, trip, user.id, data)

    @app.post("/api/v1/trips/{trip_id}/schedule-options")
    def compare_saved_day(trip_id: str, data: schemas.CompareSavedDay, user: Actor, db: DB) -> list[schemas.SavedDayOption]:
        trip, _ = trips.trip_access(db, trip_id, user.id, write=True)
        return proposals.compare_saved_day(db, trip, user.id, data)

    @app.get("/api/v1/trips/{trip_id}/schedule-options/applied")
    def applied_saved_schedule(trip_id: str, user: Actor, db: DB) -> schemas.AppliedSchedule | None:
        trip, _ = trips.trip_access(db, trip_id, user.id, write=True)
        return proposals.latest_applied_schedule(db, trip, user.id)

    @app.post("/api/v1/trips/{trip_id}/schedule-proposals")
    def preview_schedule(trip_id: str, data: schemas.SchedulePreview, user: Actor, db: DB) -> schemas.ScheduleProposal:
        trip, _ = trips.trip_access(db, trip_id, user.id, write=True)
        if trip.archived or trip.revision != data.revision:
            raise HTTPException(409, "Trip changed or is archived. Reload before previewing.")
        draft = proposals.draft(db, trip, user.id, data.route_day)
        view, row = draft.view, draft.proposal
        if row is not None:
            db.add(row)
            db.flush()
            view.id = row.id
            db.commit()
        return view

    @app.post("/api/v1/trips/{trip_id}/schedule-proposals/{proposal_id}/apply")
    def approve_schedule(trip_id: str, proposal_id: str, data: schemas.Revision,
                         user: Actor, db: DB) -> schemas.TripView:
        trip, role = trips.trip_access(db, trip_id, user.id, write=True)
        proposals.apply(db, trip, user.id, proposal_id, data.revision)
        return finish(db, trip, role)

    @app.post("/api/v1/trips/{trip_id}/schedule-proposals/{proposal_id}/visit")
    def approve_draft_visit(trip_id: str, proposal_id: str, data: ApproveDraftVisit, user: Actor, db: DB) -> ApprovedVisit:
        trip, role = trips.trip_access(db, trip_id, user.id, write=True)
        applied_id = starter.approve_visit(db, trip, user.id, proposal_id, data)
        return ApprovedVisit(trip=finish(db, trip, role), proposal_id=applied_id)

    @app.post("/api/v1/trips/{trip_id}/schedule-proposals/{proposal_id}/undo")
    def undo_schedule(trip_id: str, proposal_id: str, data: schemas.Revision,
                      user: Actor, db: DB) -> schemas.TripView:
        trip, role = trips.trip_access(db, trip_id, user.id, write=True)
        proposals.undo(db, trip, user.id, proposal_id, data.revision)
        return finish(db, trip, role)
