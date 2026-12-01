from datetime import UTC, datetime

from fastapi import HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from . import evidence, trips
from .feasibility import Result, Stop, validate
from .models import Activity, ItineraryVersion, Place, Trip
from .schemas import ActivityView


class VersionReview(BaseModel):
    revision: int
    trip_revision: int
    activities: list[ActivityView]
    result: Result
    timezone_matches: bool


def list_versions(db: Session, trip_id: str) -> list[int]:
    return list(db.scalars(
        select(ItineraryVersion.revision).where(ItineraryVersion.trip_id == trip_id)
        .order_by(ItineraryVersion.revision.desc())
    ))


def preview(db: Session, trip: Trip, version: int) -> tuple[VersionReview, ItineraryVersion]:
    row = db.get(ItineraryVersion, (trip.id, version))
    if row is None:
        raise HTTPException(404, "This itinerary revision has no saved checkpoint.")
    plan = evidence.snapshot(db, trip)
    current = {entry.id: entry for entry in plan.rows}
    activities = [ActivityView.model_validate(item["activity"]) for item in row.activities]
    candidate = tuple(Stop(item.id, current[item.id].place_id if item.id in current else source["place_id"],
                           item.day, item.start_time, item.duration_minutes)
                      for item, source in zip(activities, row.activities, strict=True))
    if any(entry.id in current and current[entry.id].locked and not entry.locked for entry in activities):
        raise HTTPException(409, "This version would unlock a currently protected activity.")
    result = validate(candidate, plan.zone, **plan.options())
    return VersionReview(
        revision=row.revision, trip_revision=trip.revision, activities=activities,
        result=result, timezone_matches=all(
            source.get("timezone", row.timezone) == plan.zone_for(item.day).key
            for item, source in zip(activities, row.activities, strict=True) if item.start_time is not None
        ),
    ), row


def restore(db: Session, trip: Trip, version: int, revision: int, actor_id: str):
    if trip.revision != revision:
        raise HTTPException(409, "Trip changed. Preview the version again.")
    review, row = preview(db, trip, version)
    if not review.timezone_matches:
        raise HTTPException(409, "This version used a different time zone for an activity day.")
    if review.result.status == "infeasible":
        raise HTTPException(409, "This version conflicts with current trip constraints.")
    trips.bump(db, trip, revision, actor_id, "itinerary.version_restored")
    current = {item.id: item for item in db.scalars(select(Activity).where(Activity.trip_id == trip.id))}
    removed = current.keys() - {item.id for item in review.activities}
    removed_places = {current[item].place_id for item in removed}
    for item in removed:
        db.delete(current[item])
    db.flush()

    for entry, source in zip(review.activities, row.activities, strict=True):
        values = entry.model_dump(exclude={"id", "place"})
        activity = current.get(entry.id)
        if activity is None:
            place = trips.save_place(db, trip.id, entry.place.model_dump(exclude={"source", "hours_status", "recorded_at"}),
                                     entry.place.source)
            if entry.place.recorded_at is not None:
                place.recorded_at = datetime.fromisoformat(entry.place.recorded_at).astimezone(UTC).replace(tzinfo=None)
            db.add(Activity(id=entry.id, trip_id=trip.id, place_id=place.id, **values))
        else:
            for key, value in values.items():
                setattr(activity, key, value)
    for place_id in removed_places:
        if place := db.get(Place, place_id):
            db.delete(place)
