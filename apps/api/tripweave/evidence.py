from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from . import trips
from .feasibility import Fact, OpeningWindow, Rules, Stop, unique_instant
from .models import Activity, HoursEstimate, TransitEstimate, Trip, TripDay
from .schemas import EvidenceView, HoursView, TransitView

ESTIMATE_LIFETIME = timedelta(days=30)


def day_rows(db: Session, model, trip_id: str, day: date | None = None):
    query = select(model).where(model.trip_id == trip_id)
    if day is not None:
        query = query.where(model.day == day)
    return db.scalars(query.order_by(*model.__table__.primary_key.columns))


def for_day(db: Session, trip: Trip, day: date) -> EvidenceView:
    active = {row.id for row in trips.activity_rows(db, trip.id, day)}
    now = trips.now()

    def provenance(row, same_timezone=True):
        return dict(source=row.source, recorded_at=row.recorded_at.replace(tzinfo=UTC),
                    expires_at=row.expires_at.replace(tzinfo=UTC),
                    status="estimated" if same_timezone and now < row.expires_at else "stale")

    return EvidenceView(
        hours=[HoursView(activity_id=row.activity_id, opens_at=row.opens_at, closes_at=row.closes_at,
                         **provenance(row, row.timezone == trip.timezone))
               for row in day_rows(db, HoursEstimate, trip.id, day) if row.activity_id in active],
        transit=[TransitView(from_id=row.from_id, to_id=row.to_id, minutes=row.minutes, **provenance(row))
                 for row in day_rows(db, TransitEstimate, trip.id, day)
                 if {row.from_id, row.to_id} <= active],
    )


def upsert(db: Session, model, trip_id: str, day: date, source: str, keys: dict, values: dict):
    identity = dict(trip_id=trip_id, day=day, **keys)
    row = db.get(model, identity)
    if row is None:
        row = model(**identity)
        db.add(row)
    row.source = source
    row.recorded_at = trips.now()
    row.expires_at = row.recorded_at + ESTIMATE_LIFETIME
    for key, value in values.items():
        setattr(row, key, value)


def ensure_on_day(db: Session, trip_id: str, day: date, *activity_ids: str):
    for activity_id in activity_ids:
        if trips.get_activity(db, trip_id, activity_id).day != day:
            raise HTTPException(422, "Choose activities on the selected day.")


@dataclass
class PlanningSnapshot:
    rows: list[Activity]
    stops: tuple[Stop, ...]
    locks: tuple[Stop, ...]
    zone: ZoneInfo
    at: datetime
    rules: Rules
    openings: dict[tuple[str, date], Fact[tuple[OpeningWindow, ...]]]
    travel: dict[tuple[str, str, date], Fact[int]]

    def options(self):
        return dict(at=self.at, openings=self.openings, travel=self.travel, locks=self.locks, rules=self.rules)


def snapshot(db: Session, trip: Trip) -> PlanningSnapshot:
    rows = list(db.scalars(select(Activity).where(Activity.trip_id == trip.id)
                           .order_by(Activity.day, Activity.position, Activity.id)))
    stops = tuple(Stop(row.id, row.place_id, row.day, row.start_time, row.duration_minutes) for row in rows)
    by_id = {stop.id: stop for stop in stops}
    zone = ZoneInfo(trip.timezone)
    openings = {}
    for row in day_rows(db, HoursEstimate, trip.id):
        stop = by_id.get(row.activity_id)
        if stop is None or stop.day != row.day or row.timezone != trip.timezone:
            continue
        windows = ()
        if row.opens_at is not None and row.closes_at is not None:
            start = unique_instant(row.day, row.opens_at, zone)
            end = unique_instant(row.day, row.closes_at, zone)
            if start is None or end is None or end <= start:
                continue
            windows = (OpeningWindow(start, end),)
        openings[stop.place_id, row.day] = Fact(windows, "estimated", row.source, row.expires_at.replace(tzinfo=UTC))
    travel = {}
    for row in day_rows(db, TransitEstimate, trip.id):
        first, last = by_id.get(row.from_id), by_id.get(row.to_id)
        if first is not None and last is not None and first.day == row.day == last.day:
            travel[first.place_id, last.place_id, row.day] = Fact(
                row.minutes, "estimated", row.source, row.expires_at.replace(tzinfo=UTC))
    dates = frozenset(db.scalars(select(TripDay.date).where(TripDay.trip_id == trip.id)))
    if db.scalar(select(Trip.revision).where(Trip.id == trip.id)) != trip.revision:
        raise HTTPException(409, "Trip changed while loading the schedule. Try again.")
    return PlanningSnapshot(
        rows, stops, tuple(by_id[row.id] for row in rows if row.locked), zone, trips.now().replace(tzinfo=UTC),
        Rules(trip.daily_limit_minutes, trip.preferred_daily_minutes, dates), openings, travel,
    )
