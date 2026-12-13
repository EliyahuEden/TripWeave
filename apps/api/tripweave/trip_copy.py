"""Copying a trip, or one day of it, as the start of another plan.

Hotels and locked stops stay behind: a hotel belongs to the old trip's nights and a locked stop is a booking for its
date, so neither is true for the copy. Commitments, sharing, budget and history are not copied either."""

from datetime import date, timedelta

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from .models import Activity, Place, Trip
from .schemas import TripInput, TripPreferences
from . import trips


def _plan(db: Session, trip_id: str, day: date | None = None) -> list[tuple[Activity, Place]]:
    query = (select(Activity, Place).join(Place, (Place.trip_id == Activity.trip_id) & (Place.id == Activity.place_id))
             .where(Activity.trip_id == trip_id, Activity.locked.is_(False), Place.category != "Stay"))
    if day is not None:
        query = query.where(Activity.day == day)
    return list(db.execute(query.order_by(Activity.day, Activity.position, Activity.id)).all())


def _add(db: Session, trip_id: str, activity: Activity, place: Place, day: date, position: int, keep_time: bool):
    copy = Place(trip_id=trip_id, name=place.name, category=place.category, latitude=place.latitude,
                 longitude=place.longitude, source=place.source, recorded_at=place.recorded_at,
                 provider_place_id=place.provider_place_id)
    db.add(copy)
    db.flush()
    db.add(Activity(trip_id=trip_id, place_id=copy.id, day=day, position=position, duration_minutes=activity.duration_minutes,
                    start_time=activity.start_time if keep_time else None, locked=False, notes=activity.notes))


def copy_trip(db: Session, source: Trip, user_id: str, name: str, start: date) -> Trip:
    """A new trip owned by `user_id` with the same cities, stages and stops, moved to begin on `start`."""
    shift = start - source.start_date
    destinations = trips.summary(db, source, "viewer").destinations
    trip = trips.create_trip(db, user_id, TripInput(
        name=name, destinations=destinations, start_date=start, end_date=source.end_date + shift, timezone=source.timezone,
        preferences=TripPreferences.model_validate(source.preferences) if source.preferences else None))
    move = lambda value: str(date.fromisoformat(value) + shift)
    trip.stages = [{**stage, "start_date": move(stage["start_date"]), "end_date": move(stage["end_date"])}
                   for stage in source.stages or []]
    trip.daily_limit_minutes, trip.preferred_daily_minutes = source.daily_limit_minutes, source.preferred_daily_minutes
    positions: dict[date, int] = {}
    for activity, place in _plan(db, source.id):
        day = activity.day + shift
        _add(db, trip.id, activity, place, day, positions.get(day, 0), keep_time=True)
        positions[day] = positions.get(day, 0) + 1
    return trip


def copy_day(db: Session, source: Trip, day: date, target: Trip, target_day: date) -> int:
    """Appends `day`'s stops to `target_day`. Their times are kept only when that day has no timed stops yet, so a copy
    never double-books; otherwise they arrive as "any time" for the traveller to place. Returns how many were copied."""
    rows = _plan(db, source.id, day)
    if not rows:
        raise HTTPException(409, "This day has nothing to copy: hotels and locked bookings stay with their trip.")
    existing = trips.activity_rows(db, target.id, target_day)
    keep_time = not any(row.start_time for row in existing)
    for index, (activity, place) in enumerate(rows):
        _add(db, target.id, activity, place, target_day, len(existing) + index, keep_time)
    return len(rows)
