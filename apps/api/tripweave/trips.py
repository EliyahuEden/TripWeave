from datetime import UTC, date, datetime, timedelta

from fastapi import HTTPException
from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session

from .catalog import sample_trip
from .models import Activity, AuditEvent, Destination, HoursEstimate, Place, TransitEstimate, Trip, TripDay, TripMember
from .schemas import ActivityView, PlaceView, TripInput, TripSummary, TripView


def now() -> datetime:
    return datetime.now(UTC).replace(tzinfo=None)


def trip_access(db: Session, trip_id: str, user_id: str, *, write: bool = False):
    row = db.execute(
        select(Trip, TripMember.role).join(TripMember, TripMember.trip_id == Trip.id)
        .where(Trip.id == trip_id, TripMember.user_id == user_id)
    ).one_or_none()
    if row is None:
        raise HTTPException(404, "Trip not found.")
    trip, role = row
    if write and role == "viewer":
        raise HTTPException(403, "Editor access is required.")
    return trip, role


def summary(db: Session, trip: Trip, role: str) -> TripSummary:
    names = db.scalars(select(Destination.name).where(Destination.trip_id == trip.id).order_by(Destination.position))
    return TripSummary(
        id=trip.id, name=trip.name, destinations=list(names), start_date=trip.start_date,
        end_date=trip.end_date, timezone=trip.timezone, revision=trip.revision,
        sample=trip.sample, archived=trip.archived, role=role,
        daily_limit_minutes=trip.daily_limit_minutes, preferred_daily_minutes=trip.preferred_daily_minutes,
    )


def activity_rows(db: Session, trip_id: str, day: date):
    return list(db.scalars(select(Activity).where(Activity.trip_id == trip_id, Activity.day == day)
                           .order_by(Activity.position, Activity.id)))


def detail(db: Session, trip: Trip, role: str) -> TripView:
    rows = db.execute(
        select(Activity, Place, HoursEstimate).join(Place, Place.id == Activity.place_id)
        .outerjoin(HoursEstimate, (HoursEstimate.trip_id == Activity.trip_id)
                   & (HoursEstimate.day == Activity.day) & (HoursEstimate.activity_id == Activity.id))
        .where(Activity.trip_id == trip.id).order_by(Activity.day, Activity.position, Activity.id)
    ).all()
    checked_at = now()
    activities = [
        ActivityView(
            id=activity.id, day=activity.day, position=activity.position, notes=activity.notes,
            duration_minutes=activity.duration_minutes, start_time=activity.start_time, locked=activity.locked,
            place=PlaceView(name=place.name, category=place.category, latitude=place.latitude,
                            longitude=place.longitude, source=place.source,
                            recorded_at=place.recorded_at.replace(tzinfo=UTC).isoformat(),
                            hours_status="unknown" if hours is None else
                            "estimated" if hours.expires_at > checked_at and hours.timezone == trip.timezone else "stale"),
        )
        for activity, place, hours in rows
    ]
    active_legs = {(first.day, first.id, second.id) for first, second in zip(activities, activities[1:])
                   if first.day == second.day}
    status = "unknown"
    if active_legs:
        durations = [estimate for estimate in db.scalars(select(TransitEstimate)
                     .where(TransitEstimate.trip_id == trip.id))
                     if (estimate.day, estimate.from_id, estimate.to_id) in active_legs]
        fresh = sum(estimate.expires_at > checked_at for estimate in durations)
        if fresh:
            status = "estimated" if fresh == len(active_legs) else "partially_estimated"
        elif durations:
            status = "stale"
    return TripView(**summary(db, trip, role).model_dump(), activities=activities, travel_time_status=status)


def update_calendar(db: Session, trip: Trip, data: TripInput):
    dates = {data.start_date + timedelta(days=i) for i in range((data.end_date - data.start_date).days + 1)}
    existing = set(db.scalars(select(TripDay.date).where(TripDay.trip_id == trip.id)))
    removed = existing - dates
    if removed:
        if db.scalar(select(Activity.id).where(Activity.trip_id == trip.id, Activity.day.in_(removed)).limit(1)):
            raise HTTPException(409, "Move activities within the new dates before shortening this trip.")
        db.execute(delete(TripDay).where(TripDay.trip_id == trip.id, TripDay.date.in_(removed)))
    db.add_all(TripDay(trip_id=trip.id, date=day) for day in dates - existing)
    db.execute(delete(Destination).where(Destination.trip_id == trip.id))
    db.add_all(Destination(trip_id=trip.id, position=index, name=name)
               for index, name in enumerate(data.destinations))


def record(db: Session, trip: Trip, user_id: str, action: str):
    db.add(AuditEvent(trip_id=trip.id, revision=trip.revision, actor_id=user_id, action=action, recorded_at=now()))


def create_trip(db: Session, user_id: str, data: TripInput, *, sample: bool = False):
    trip = Trip(**data.model_dump(exclude={"destinations"}), sample=sample)
    db.add(trip)
    db.flush()
    db.add(TripMember(trip_id=trip.id, user_id=user_id, role="owner"))
    update_calendar(db, trip, data)
    record(db, trip, user_id, "sample.created" if sample else "trip.created")
    db.flush()
    return trip


def seed_trip(db: Session, user_id: str, city: str = "chengdu"):
    sample = sample_trip(city)
    trip = create_trip(db, user_id, TripInput.model_validate({field: getattr(sample, field) for field in TripInput.model_fields}), sample=True)
    for entry in sample.activities:
        place = save_place(db, trip.id, entry.place.model_dump(exclude={"source", "hours_status", "recorded_at"}), "sample")
        db.add(Activity(trip_id=trip.id, place_id=place.id, **entry.model_dump(exclude={"id", "place"})))
    return trip


def bump(
    db: Session, trip: Trip, revision: int, user_id: str, action: str, *,
    allow_archived: bool = False, owner_only: bool = False,
):
    roles = ("owner",) if owner_only else ("owner", "editor")
    authorized = select(TripMember.trip_id).where(
        TripMember.trip_id == trip.id, TripMember.user_id == user_id, TripMember.role.in_(roles),
    ).exists()
    conditions = [Trip.id == trip.id, Trip.revision == revision, authorized]
    if not allow_archived:
        conditions.append(Trip.archived.is_(False))
    result = db.execute(update(Trip).where(*conditions).values(revision=revision + 1))
    if result.rowcount != 1:
        raise HTTPException(409, "Trip changed or is archived. The latest version will be loaded.")
    db.refresh(trip)
    record(db, trip, user_id, action)


def require_day(db: Session, trip_id: str, day: date):
    if db.get(TripDay, (trip_id, day)) is None:
        raise HTTPException(422, "Choose a day within the trip dates.")


def get_activity(db: Session, trip_id: str, activity_id: str) -> Activity:
    activity = db.scalar(select(Activity).where(Activity.id == activity_id, Activity.trip_id == trip_id))
    if activity is None:
        raise HTTPException(404, "Activity not found.")
    return activity


def save_place(db: Session, trip_id: str, fields: dict, source: str) -> Place:
    place = Place(trip_id=trip_id, **fields, source=source, recorded_at=now())
    db.add(place)
    db.flush()
    return place
