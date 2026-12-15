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



def _day_shape(stops, days: set) -> list[tuple]:
    return sorted((str(item.day), item.id, str(item.start_time), item.duration_minutes, item.position)
                  for item in stops if item.day in days)


def restore_days(db: Session, trip: Trip, before: int, after: int, days: set, revision: int, actor_id: str):
    """Put some days back as they were at `before`, leaving every other day as it is now.

    Refused when one of them changed after `after`, the revision the plan left it at: someone edited it since."""
    if trip.revision != revision:
        raise HTTPException(409, "Trip changed. Reload and try again.")
    current = list(db.scalars(select(Activity).where(Activity.trip_id == trip.id)))
    if trip.revision != after:
        later = db.get(ItineraryVersion, (trip.id, after))
        if later is None or _day_shape([ActivityView.model_validate(item["activity"]) for item in later.activities], days) \
                != _day_shape(current, days):
            raise HTTPException(409, "A day changed after it was planned. Use version history to go back.")
    old = db.get(ItineraryVersion, (trip.id, before))
    if old is None:
        raise HTTPException(409, "The version before this plan is no longer saved. Use version history to go back.")
    if any(item.day in days and item.locked for item in current):
        raise HTTPException(409, "A protected stop is on this day. Unlock it first.")
    back = [(entry, source) for source in old.activities
            if (entry := ActivityView.model_validate(source["activity"])).day in days]
    plan = evidence.snapshot(db, trip)
    candidate = tuple(Stop(item.id, item.place_id, item.day, item.start_time, item.duration_minutes)
                      for item in current if item.day not in days) + tuple(
        Stop(entry.id, source["place_id"], entry.day, entry.start_time, entry.duration_minutes) for entry, source in back)
    if validate(candidate, plan.zone, **plan.options()).status == "infeasible":
        raise HTTPException(409, "These days can't go back: it would clash with the trip as it is now.")
    trips.bump(db, trip, revision, actor_id, "itinerary.day_restored")
    for activity in [item for item in current if item.day in days]:
        place_id = activity.place_id
        db.delete(activity)
        db.flush()
        if (place := db.get(Place, place_id)) and db.scalar(select(Activity.id).where(Activity.place_id == place_id).limit(1)) is None:
            db.delete(place)
    db.flush()
    for entry, _ in back:
        place = trips.save_place(db, trip.id, entry.place.model_dump(exclude={"source", "hours_status", "recorded_at"}),
                                 entry.place.source)
        if entry.place.recorded_at is not None:
            place.recorded_at = datetime.fromisoformat(entry.place.recorded_at).astimezone(UTC).replace(tzinfo=None)
        db.add(Activity(trip_id=trip.id, place_id=place.id, **entry.model_dump(exclude={"id", "place"})))
    return trip


def describe(db: Session, trip: Trip, revisions: list[int]) -> dict[int, str]:
    """What each listed revision did to the stops, by name, for the revisions whose before and after are both still saved."""
    wanted = {number for revision in revisions for number in (revision - 1, revision)}
    saved = {row.revision: {item["activity"]["id"]: item["activity"] for item in row.activities}
             for row in db.scalars(select(ItineraryVersion).where(ItineraryVersion.trip_id == trip.id,
                                                                 ItineraryVersion.revision.in_(wanted)))}
    current = {}
    if trip.revision in revisions:
        rows = db.execute(select(Activity, Place).join(Place, Place.id == Activity.place_id)
                          .where(Activity.trip_id == trip.id)).all()
        current = {activity.id: {"id": activity.id, "day": str(activity.day), "start_time": str(activity.start_time or ""),
                                 "position": activity.position, "place": {"name": place.name}} for activity, place in rows}
        saved.setdefault(trip.revision, current)
    found = {}
    for revision in revisions:
        before, after = saved.get(revision - 1), saved.get(revision)
        if before is None or after is None:
            continue
        added = [after[key]["place"]["name"] for key in after.keys() - before.keys()]
        removed = [before[key]["place"]["name"] for key in before.keys() - after.keys()]
        moved = [after[key]["place"]["name"] for key in after.keys() & before.keys()
                 if any(str(after[key].get(field) or "") != str(before[key].get(field) or "") for field in ("day", "position", "start_time"))]
        parts = [f"{label} {', '.join(sorted(names)[:3])}{' and more' if len(names) > 3 else ''}"
                 for label, names in (("Added", added), ("Removed", removed), ("Moved or retimed", moved)) if names]
        if parts:
            found[revision] = " · ".join(parts)
    return found
