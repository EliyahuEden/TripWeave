from collections import defaultdict
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from . import commitments, travel_research, trips
from .catalog import CATALOG, LISBON_TRIP, SAMPLE_TRIP
from .feasibility import Fact, OpeningWindow, Rules, Stop, unique_instant, usable_travel
from .planning_contracts import EvidenceReview, EvidenceReviewRow
from .models import Activity, HoursEstimate, Place, TransitEstimate, Trip, TripDay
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
    timezone = trips.stage_zones(trip.stages).get(day, trip.timezone)

    def provenance(row, same_timezone=True):
        return dict(source=row.source, recorded_at=row.recorded_at.replace(tzinfo=UTC),
                    expires_at=row.expires_at.replace(tzinfo=UTC),
                    status="estimated" if same_timezone and now < row.expires_at else "stale")

    return EvidenceView(
        hours=[HoursView(activity_id=row.activity_id, opens_at=row.opens_at, closes_at=row.closes_at,
                         **provenance(row, row.timezone == timezone))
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
    protected_days: frozenset[date] = frozenset()

    def public_places(self, db: Session, trip_id: str, day: date | None) -> tuple[travel_research.PublicPlace, ...]:
        stop_places = {stop.place_id for stop in self.stops if day is None or stop.day == day}
        catalog = {
            (entry.name, entry.latitude, entry.longitude):
            (LISBON_TRIP if key.startswith("lisbon-") else SAMPLE_TRIP)["timezone"]
            for key, entry in CATALOG.items()
        }
        if not stop_places:
            return ()
        rows = db.scalars(select(Place).where(
            Place.trip_id == trip_id, Place.id.in_(stop_places), Place.source == "sample",
        ).order_by(Place.id))
        places = []
        for row in rows:
            key = (row.name, row.latitude, row.longitude)
            if key in catalog:
                places.append(travel_research.PublicPlace(row.id, *key, timezone=catalog[key]))
            if len(places) == travel_research.MAX_PLACES:
                break
        return tuple(places)

    def zone_for(self, day: date) -> ZoneInfo:
        return self.rules.zone_for(day, self.zone)

    def options(self):
        return dict(at=self.at, openings=self.openings, travel=self.travel, locks=self.locks, rules=self.rules)


def review(saved: PlanningSnapshot, checked: PlanningSnapshot, scoped: tuple[Stop, ...]) -> EvidenceReview:
    """Report coverage and provenance without copying provider times or hours."""
    rows = []
    timed = []

    def add(kind, ids, day, fact, saved_fact):
        rows.append(EvidenceReviewRow(
            kind=kind, day=day, activity_ids=ids, confidence=fact.confidence if fact else "unknown",
            source=("saved_estimate" if fact is saved_fact else "google_maps") if fact else None,
        ))

    for stop in scoped:
        key = (stop.place_id, stop.day)
        hours = checked.openings.get(key)
        if hours is not None and not hours.usable(checked.at):
            hours = None
        add("opening_hours", [stop.id], stop.day, hours, saved.openings.get(key))
        if stop.start is not None and stop.duration_minutes > 0:
            instant = unique_instant(stop.day, stop.start, checked.zone_for(stop.day))
            if instant is not None:
                timed.append((instant, stop))

    timed.sort(key=lambda entry: (entry[1].day, entry[0]))
    for (_, first), (_, second) in zip(timed, timed[1:]):
        if first.day == second.day and first.place_id != second.place_id:
            key = (first.place_id, second.place_id, first.day)
            leg = checked.travel.get(key)
            add("travel_time", [first.id, second.id], first.day,
                leg if usable_travel(leg, checked.at) else None, saved.travel.get(key))
    limit = 80
    return EvidenceReview(checked_at=checked.at, rows=rows[:limit], truncated=len(rows) > limit)


def snapshot(db: Session, trip: Trip) -> PlanningSnapshot:
    rows = list(db.scalars(select(Activity).where(Activity.trip_id == trip.id)
                           .order_by(Activity.day, Activity.position, Activity.id)))
    stops = tuple(Stop(row.id, row.place_id, row.day, row.start_time, row.duration_minutes) for row in rows)
    by_id = {stop.id: stop for stop in stops}
    zone = ZoneInfo(trip.timezone)
    day_zones = {day: ZoneInfo(name) for day, name in trips.stage_zones(trip.stages).items()}
    at = trips.now().replace(tzinfo=UTC)
    opening_candidates = defaultdict(list)
    for row in day_rows(db, HoursEstimate, trip.id):
        stop = by_id.get(row.activity_id)
        local_zone = day_zones.get(row.day, zone)
        if stop is None or stop.day != row.day or row.timezone != local_zone.key:
            continue
        windows = ()
        if row.opens_at is not None and row.closes_at is not None:
            start = unique_instant(row.day, row.opens_at, local_zone)
            end = unique_instant(row.day, row.closes_at, local_zone)
            if start is None or end is None or end <= start:
                continue
            windows = (OpeningWindow(start, end),)
        opening_candidates[stop.place_id, row.day].append(
            Fact(windows, "estimated", row.source, row.expires_at.replace(tzinfo=UTC)))
    travel_candidates = defaultdict(list)
    for row in day_rows(db, TransitEstimate, trip.id):
        first, last = by_id.get(row.from_id), by_id.get(row.to_id)
        if first is not None and last is not None and first.day == row.day == last.day:
            travel_candidates[first.place_id, last.place_id, row.day].append(
                Fact(row.minutes, "estimated", row.source, row.expires_at.replace(tzinfo=UTC)))
    dates = frozenset(db.scalars(select(TripDay.date).where(TripDay.trip_id == trip.id)))
    busy = tuple(OpeningWindow(row.starts_at.replace(tzinfo=UTC), row.ends_at.replace(tzinfo=UTC))
                 for row in commitments.rows(db, trip.id))
    if db.scalar(select(Trip.revision).where(Trip.id == trip.id)) != trip.revision:
        raise HTTPException(409, "Trip changed while loading the schedule. Try again.")
    return PlanningSnapshot(
        rows, stops, tuple(by_id[row.id] for row in rows if row.locked), zone, at,
        Rules(trip.daily_limit_minutes, trip.preferred_daily_minutes, dates, busy, day_zones),
        _unambiguous(opening_candidates, at), _unambiguous(travel_candidates, at), trips.protected_days(trip),
    )


def _unambiguous(candidates, at):
    facts = {}
    for key, values in candidates.items():
        current = [fact for fact in values if fact.usable(at)]
        if current and len({fact.value for fact in current}) == 1:
            facts[key] = min(current, key=lambda fact: fact.valid_until)
    return facts
