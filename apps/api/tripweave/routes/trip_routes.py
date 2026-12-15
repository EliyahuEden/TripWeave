"""Trips: create, read, update, archive, copy, stages, calendar, budget and version history."""

from datetime import UTC

from fastapi import FastAPI, HTTPException, Response
from sqlalchemy import func, select

from .. import commitments, intercity, itinerary_versions, schemas, sharing, sharing_contracts, travel_management, trip_calendar, removal, trip_copy, trip_dates, trips
from .context import AppContext
from ..models import Activity, AuditEvent, Trip, TripMember, User


def register(app: FastAPI, ctx: AppContext) -> None:
    DB, Actor, finish = ctx.DB, ctx.Actor, ctx.finish

    @app.get("/api/v1/trips/{trip_id}/budget")
    def get_budget(trip_id: str, user: Actor, db: DB) -> travel_management.Budget:
        trip, _ = trips.trip_access(db, trip_id, user.id, write=True)
        return travel_management.read_budget(trip, user)

    @app.put("/api/v1/trips/{trip_id}/budget")
    def update_budget(trip_id: str, data: travel_management.Budget, user: Actor, db: DB) -> travel_management.Budget:
        return travel_management.save_budget(db, trip_id, user, data)

    @app.get("/api/v1/trips")
    def list_trips(user: Actor, db: DB) -> list[schemas.TripCard]:
        rows = db.execute(select(Trip, TripMember.role).join(TripMember, TripMember.trip_id == Trip.id)
                          .where(TripMember.user_id == user.id, Trip.start_date.is_not(None), Trip.preview_of.is_(None))
                          .order_by(Trip.archived, Trip.start_date.desc(), Trip.id)).all()
        ids = [trip.id for trip, _ in rows]
        counts = dict(db.execute(select(Activity.trip_id, func.count()).where(Activity.trip_id.in_(ids))
                                 .group_by(Activity.trip_id)).all()) if ids else {}
        changed = dict(db.execute(select(AuditEvent.trip_id, func.max(AuditEvent.recorded_at)).where(AuditEvent.trip_id.in_(ids))
                                  .group_by(AuditEvent.trip_id)).all()) if ids else {}
        return [schemas.TripCard(**trips.summary(db, trip, role).model_dump(), place_count=counts.get(trip.id, 0),
                                 updated_at=changed[trip.id].replace(tzinfo=UTC).isoformat() if changed.get(trip.id) else None)
                for trip, role in rows]

    @app.post("/api/v1/trips", status_code=201)
    def create(data: schemas.TripInput, user: Actor, db: DB) -> schemas.TripView:
        return finish(db, trips.create_trip(db, user.id, data), "owner")

    @app.get("/api/v1/trips/{trip_id}")
    def get_trip(trip_id: str, user: Actor, db: DB) -> schemas.TripView:
        return trips.detail(db, *trips.trip_access(db, trip_id, user.id))

    @app.put("/api/v1/trips/{trip_id}/notes")
    def update_trip_notes(trip_id: str, data: schemas.TripNotesUpdate, user: Actor, db: DB) -> schemas.TripView:
        trip, role = trips.trip_access(db, trip_id, user.id, write=True)
        trips.bump(db, trip, data.revision, user.id, "trip.notes_updated")
        trip.notes = data.notes
        return finish(db, trip, role)

    @app.put("/api/v1/trips/{trip_id}/stages")
    def update_stages(trip_id: str, data: schemas.TripStagesUpdate, user: Actor, db: DB) -> schemas.TripView:
        trip, role = trips.trip_access(db, trip_id, user.id, write=True)
        trips.bump(db, trip, data.revision, user.id, "trip.stages_updated")
        destinations = trips.summary(db, trip, role).destinations
        ordered = trips.validate_stages(data.stages, trip.start_date, trip.end_date, destinations)
        stages = [stage.model_dump(mode="json") for stage in ordered]
        zones = trips.stage_zones(stages)
        trips.protect_activity_times(db, trip, trip.timezone, zones)
        commitments.require_covered(db, trip.id, commitments.calendar(trip.start_date, trip.end_date, trip.timezone, zones))
        trip.stages = stages
        return finish(db, trip, role)

    @app.get("/api/v1/trips/{trip_id}/calendar")
    def trip_calendar_file(trip_id: str, user: Actor, db: DB) -> Response:
        trip, _ = trips.trip_access(db, trip_id, user.id)
        if trip.placeholder_dates:
            raise HTTPException(409, "Choose your travel dates before adding this trip to a calendar.")
        return Response(trip_calendar.build(db, trip, trips.now().replace(tzinfo=UTC)), media_type="text/calendar; charset=utf-8",
                        headers={"Content-Disposition": f'attachment; filename="{trip_calendar.filename(trip)}"'})

    @app.get("/api/v1/trips/{trip_id}/state")
    def trip_state(trip_id: str, user: Actor, db: DB) -> sharing_contracts.TripState:
        trip, role = trips.trip_access(db, trip_id, user.id)
        return sharing_contracts.TripState(revision=trip.revision, role=role)

    @app.get("/api/v1/trips/{trip_id}/history")
    def trip_history(trip_id: str, user: Actor, db: DB, before: int | None = None) -> list[sharing_contracts.HistoryEvent]:
        trip, _ = trips.trip_access(db, trip_id, user.id, write=True)
        members = {item.id: item.email for item in db.scalars(select(User).join(TripMember).where(TripMember.trip_id == trip_id))}
        query = select(AuditEvent).where(AuditEvent.trip_id == trip_id)
        if before is not None:
            query = query.where(AuditEvent.revision < before)
        rows = list(db.scalars(query.order_by(AuditEvent.revision.desc()).limit(25)))
        detail = itinerary_versions.describe(db, trip, [row.revision for row in rows])
        return [
            sharing_contracts.HistoryEvent(revision=row.revision, action=row.action,
                actor="You" if row.actor_id == user.id else members.get(row.actor_id) or "Trip member",
                recorded_at=row.recorded_at.replace(tzinfo=UTC), detail=detail.get(row.revision))
            for row in rows
        ]

    @app.get("/api/v1/trips/{trip_id}/versions")
    def itinerary_revisions(trip_id: str, user: Actor, db: DB) -> list[int]:
        trips.trip_access(db, trip_id, user.id, write=True)
        return itinerary_versions.list_versions(db, trip_id)

    @app.get("/api/v1/trips/{trip_id}/versions/{version}")
    def preview_revision(trip_id: str, version: int, user: Actor, db: DB) -> itinerary_versions.VersionReview:
        trip, _ = trips.trip_access(db, trip_id, user.id, write=True)
        review, _ = itinerary_versions.preview(db, trip, version)
        return review

    @app.post("/api/v1/trips/{trip_id}/versions/{version}/restore")
    def restore_revision(trip_id: str, version: int, data: schemas.Revision, user: Actor, db: DB) -> schemas.TripView:
        trip, role = trips.trip_access(db, trip_id, user.id, write=True)
        itinerary_versions.restore(db, trip, version, data.revision, user.id)
        return finish(db, trip, role)

    @app.put("/api/v1/trips/{trip_id}")
    def edit_trip(trip_id: str, data: schemas.TripUpdate, user: Actor, db: DB) -> schemas.TripView:
        trip, role = trips.trip_access(db, trip_id, user.id, write=True)
        trips.bump(db, trip, data.revision, user.id, "trip.updated")
        try:
            trips.validate_stages([schemas.TripStage.model_validate(stage) for stage in trip.stages or []],
                                  data.start_date, data.end_date, data.destinations)
        except HTTPException as exc:
            raise HTTPException(409, "Update the journey stages before changing their destinations or dates.") from exc
        zones = trips.stage_zones(trip.stages)
        trips.protect_activity_times(db, trip, data.timezone, zones)
        commitments.require_covered(db, trip.id, commitments.calendar(data.start_date, data.end_date, data.timezone, zones))
        trips.update_calendar(db, trip, data)
        if (data.start_date, data.end_date) != (trip.start_date, trip.end_date):
            trip.placeholder_dates = False  # the traveller has now chosen
        if trip.intercity_estimates:
            trip.intercity_estimates = intercity.keep_for_destinations(trip.intercity_estimates, data.destinations)
        for key in ("name", "start_date", "end_date", "timezone"):
            setattr(trip, key, getattr(data, key))
        if "preferences" in data.model_fields_set:
            trip.preferences = data.preferences.model_dump() if data.preferences is not None else None
        return finish(db, trip, role)

    @app.delete("/api/v1/trips/{trip_id}", status_code=204)
    def delete_trip(trip_id: str, data: schemas.Revision, user: Actor, db: DB):
        """Delete a trip for good. Only its owner may, and only from the revision they last saw."""
        trip, role = trips.trip_access(db, trip_id, user.id, write=True, allow_draft=True)
        if role != "owner":
            raise HTTPException(403, "Owner access is required.")
        if trip.revision != data.revision:
            raise HTTPException(409, "The trip changed. Reload it, then delete it.")
        removal.delete_trip(db, trip_id)
        db.commit()

    @app.post("/api/v1/trips/{trip_id}/dates")
    def choose_dates(trip_id: str, data: schemas.ChooseDates, user: Actor, db: DB) -> schemas.TripView:
        """Replace placeholder dates: every stop keeps its day number."""
        trip, role = trips.trip_access(db, trip_id, user.id, write=True)
        if not trip.placeholder_dates:
            raise HTTPException(409, "This trip already has your dates. Change them in Trip details.")
        closed = trip_dates.choose(db, trip, data, user.id)
        view = finish(db, trip, role)
        view.time_note = closed
        return view

    @app.post("/api/v1/trips/{trip_id}/archive")
    def archive(trip_id: str, data: schemas.Revision, user: Actor, db: DB, archived: bool = True) -> schemas.TripView:
        trip, role = trips.trip_access(db, trip_id, user.id, write=True)
        if role != "owner":
            raise HTTPException(403, "Owner access is required.")
        trips.bump(db, trip, data.revision, user.id, "trip.archived" if archived else "trip.restored",
                   allow_archived=True, owner_only=True)
        trip.archived = archived
        if archived:
            sharing.on_archive(db, trip_id)
        return finish(db, trip, role)

    @app.post("/api/v1/trips/{trip_id}/copy", status_code=201)
    def copy_trip(trip_id: str, data: schemas.CopyTrip, user: Actor, db: DB) -> schemas.TripView:
        source, _ = trips.trip_access(db, trip_id, user.id)
        return finish(db, trip_copy.copy_trip(db, source, user.id, data.name, data.start_date), "owner")
