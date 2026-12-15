"""A private copy of the trip for an AI change to days already planned.

The assistant edits the copy. A small change is then copied onto the trip at the end of the turn; a major one waits there
for the traveller to apply, refine or drop, so other people on the trip never see a plan nobody has agreed to. Stops keep
their ids on the trip: the copy remembers which of its stops is which, so applying updates, adds and removes in place."""

from fastapi import HTTPException
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from . import trips
from .models import (Activity, AuditEvent, Destination, HoursEstimate, ItineraryVersion, Place, TransitEstimate, Trip,
                     TripCommitment, TripDay, TripMember)

TRIP_FIELDS = ("name", "start_date", "end_date", "timezone", "revision", "daily_limit_minutes", "preferred_daily_minutes",
               "starter_brief", "preferences", "stages", "draft", "intercity_estimates", "budget", "budget_revision", "notes",
               "placeholder_dates")
ACTIVITY_FIELDS = ("day", "position", "duration_minutes", "start_time", "locked", "notes")
PLACE_FIELDS = ("name", "category", "latitude", "longitude", "source", "recorded_at", "provider_place_id")


def _columns(row, names) -> dict:
    return {name: getattr(row, name) for name in names}


def has_plan(db: Session, trip_id: str) -> bool:
    return db.scalar(select(Activity.id).where(Activity.trip_id == trip_id).limit(1)) is not None


def copy_trip(db: Session, trip: Trip, actor_id: str) -> tuple[str, dict[str, str]]:
    """The copy's id, and its stops' ids mapped to the trip's."""
    copy = Trip(**_columns(trip, TRIP_FIELDS), sample=False, archived=False, preview_of=trip.preview_of or trip.id)
    db.add(copy)
    db.flush()
    db.add(TripMember(trip_id=copy.id, user_id=actor_id, role="owner"))
    db.add_all(Destination(trip_id=copy.id, position=row.position, name=row.name)
               for row in db.scalars(select(Destination).where(Destination.trip_id == trip.id)))
    db.add_all(TripDay(trip_id=copy.id, date=row.date) for row in db.scalars(select(TripDay).where(TripDay.trip_id == trip.id)))
    db.add_all(TripCommitment(trip_id=copy.id, **_columns(row, ("kind", "title", "starts_at", "ends_at", "start_zone", "end_zone",
                                                                  "category", "location", "notes", "departure_city", "arrival_city")))
               for row in db.scalars(select(TripCommitment).where(TripCommitment.trip_id == trip.id)))
    db.flush()
    places = {}
    for row in db.scalars(select(Place).where(Place.trip_id == trip.id)):
        place = Place(trip_id=copy.id, **_columns(row, PLACE_FIELDS))
        db.add(place)
        db.flush()
        places[row.id] = place.id
    ids, back = {}, {}
    for row in db.scalars(select(Activity).where(Activity.trip_id == trip.id)):
        activity = Activity(trip_id=copy.id, place_id=places[row.place_id], **_columns(row, ACTIVITY_FIELDS))
        db.add(activity)
        db.flush()
        ids[activity.id], back[row.id] = row.id, activity.id
    for row in db.scalars(select(HoursEstimate).where(HoursEstimate.trip_id == trip.id)):
        db.add(HoursEstimate(trip_id=copy.id, activity_id=back[row.activity_id], **_columns(
            row, ("day", "timezone", "opens_at", "closes_at", "source", "recorded_at", "expires_at"))))
    for row in db.scalars(select(TransitEstimate).where(TransitEstimate.trip_id == trip.id)):
        db.add(TransitEstimate(trip_id=copy.id, from_id=back[row.from_id], to_id=back[row.to_id], **_columns(
            row, tuple(name for name in TransitEstimate.__table__.columns.keys() if name not in ("trip_id", "from_id", "to_id")))))
    return copy.id, ids


def drop(db: Session, copy_id: str) -> None:
    """Remove a copy with everything on it. Its audit rows go first: they describe edits to the copy, not to the trip."""
    copy = db.get(Trip, copy_id)
    if copy is None or copy.preview_of is None:
        return
    for model in (TransitEstimate, HoursEstimate, Activity, Place, TripCommitment, TripDay, Destination, ItineraryVersion,
                  TripMember, AuditEvent):
        db.execute(delete(model).where(model.trip_id == copy_id))
    db.delete(copy)
    db.flush()


def drop_unused(db: Session, trip_id: str, keep: set[str]) -> int:
    """Remove copies of a trip that no waiting review points at: what a turn that crashed or was cut off left behind.
    Run when a turn on that trip starts, so it never races a turn still working on its own copy."""
    unused = [copy for copy in db.scalars(select(Trip.id).where(Trip.preview_of == trip_id)) if copy not in keep]
    for copy in unused:
        drop(db, copy)
    return len(unused)


def apply(db: Session, trip: Trip, copy_id: str, ids: dict[str, str], base_revision: int, actor_id: str,
          days: set | None = None, skip: set[str] | None = None) -> None:
    """Make the trip's stops match the copy's, as one new revision. Refused when the trip changed since the copy was made.
    With `days`, only those days change; every other day keeps the stops it has now. With `skip` (stop ids as the review names
    them), a proposed new stop is not added and a proposed removal is not made."""
    if trip.revision != base_revision or db.get(Trip, copy_id) is None:
        raise HTTPException(409, "The trip changed after this plan was made. Ask again to plan it on the trip as it is now.")
    trips.bump(db, trip, base_revision, actor_id, "activity.assistant")
    current = {row.id: row for row in db.scalars(select(Activity).where(Activity.trip_id == trip.id))}
    kept = set()
    for row, place in db.execute(select(Activity, Place).join(Place, Place.id == Activity.place_id)
                                 .where(Activity.trip_id == copy_id)).all():
        original = current.get(ids.get(row.id, ""))
        if skip and ids.get(row.id, row.id) in skip and (original is None or days is None or original.day in days):
            if original is not None:
                kept.add(original.id)
            continue
        if days is not None and row.day not in days and (original is None or original.day not in days):
            if original is not None:
                kept.add(original.id)  # a day left out stays exactly as it is
            continue
        if original is None:
            target = trips.save_place(db, trip.id, {name: getattr(place, name) for name in PLACE_FIELDS if name not in ("source", "recorded_at")},
                                      place.source)
            target.recorded_at = place.recorded_at
            db.add(Activity(trip_id=trip.id, place_id=target.id, **_columns(row, ACTIVITY_FIELDS)))
            continue
        kept.add(original.id)
        for name in ACTIVITY_FIELDS:
            setattr(original, name, getattr(row, name))
    for activity_id in current.keys() - kept:
        if days is not None and current[activity_id].day not in days:
            continue
        if skip and activity_id in skip:
            continue
        place_id = current[activity_id].place_id
        db.delete(current[activity_id])
        db.flush()
        if db.scalar(select(Activity.id).where(Activity.place_id == place_id).limit(1)) is None:
            db.execute(delete(Place).where(Place.id == place_id))
    db.flush()
    if skip:  # a kept or left-out stop leaves gaps and ties in the day's order: close them, keeping the order as it is
        by_day: dict = {}
        for row in db.scalars(select(Activity).where(Activity.trip_id == trip.id).order_by(Activity.day, Activity.position, Activity.id)):
            by_day.setdefault(row.day, []).append(row)
        for rows in by_day.values():
            for index, row in enumerate(rows):
                row.position = index
        db.flush()
