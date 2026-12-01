from datetime import UTC, date, datetime, time as wall_time, timedelta
from typing import Annotated, Literal

from fastapi import HTTPException
from pydantic import BaseModel, Field, StringConstraints, model_validator
from sqlalchemy import select
from sqlalchemy.orm import Session
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from .feasibility import OpeningWindow, unique_instant
from .models import Trip, TripCommitment
from .schemas import Name, Payload, Revision


class Endpoint(Payload):
    day: date
    time: wall_time
    timezone: str = Field(max_length=80)

    def instant(self):
        if self.time.tzinfo is not None or self.time.second or self.time.microsecond:
            raise ValueError("Enter local times at minute precision.")
        try:
            zone = ZoneInfo(self.timezone)
        except (ZoneInfoNotFoundError, ValueError) as exc:
            raise ValueError("Enter an IANA timezone such as Europe/Lisbon.") from exc
        instant = unique_instant(self.day, self.time, zone)
        if instant is None:
            raise ValueError("This local time is ambiguous or nonexistent. Choose an unambiguous time.")
        return instant


CommitmentCategory = Literal["flight", "train", "road", "ferry", "lodging", "dining", "activity", "other"]


class CommitmentBase(Payload):
    kind: Literal["transfer", "reservation"]
    title: Name
    category: CommitmentCategory | None = None
    departure_city: Name | None = None
    arrival_city: Name | None = None
    location: Annotated[str, StringConstraints(strip_whitespace=True, max_length=180)] = ""
    notes: Annotated[str, StringConstraints(strip_whitespace=True, max_length=400)] = ""
    start: Endpoint
    end: Endpoint


class CommitmentInput(CommitmentBase, Revision):
    @model_validator(mode="after")
    def chronological(self):
        if self.category is not None and self.category != "other":
            transfer = self.category in {"flight", "train", "road", "ferry"}
            if transfer != (self.kind == "transfer"):
                raise ValueError("Choose a category that matches the commitment type.")
        if self.departure_city is not None or self.arrival_city is not None:
            if (self.kind != "transfer" or self.departure_city is None or self.arrival_city is None
                    or self.departure_city.casefold() == self.arrival_city.casefold()):
                raise ValueError("Choose both cities for a transfer between different destinations.")
        if self.start.instant() >= self.end.instant():
            raise ValueError("The end must come after the start across both timezones.")
        return self


class CommitmentView(CommitmentBase):
    id: str
    trip_day: date
    through_day: date
    duration_minutes: int
    active_days: list[date]


class CreatedCommitment(CommitmentView):
    revision: int


class CommitmentList(BaseModel):
    revision: int
    items: list[CommitmentView]


def rows(db: Session, trip_id: str):
    return db.scalars(select(TripCommitment).where(TripCommitment.trip_id == trip_id)
                      .order_by(TripCommitment.starts_at, TripCommitment.id)).all()


def calendar(from_day: date, to_day: date, timezone: str, day_zones: dict[date, str]) -> dict[date, OpeningWindow]:
    days = {}
    for offset in range((to_day - from_day).days + 1):
        day = from_day + timedelta(days=offset)
        zone = ZoneInfo(day_zones.get(day, timezone))
        start = datetime.combine(day, wall_time.min, zone).astimezone(UTC)
        end = (datetime.combine(day + timedelta(days=1), wall_time.min, zone).astimezone(UTC)
               if day < date.max else datetime.max.replace(tzinfo=UTC))
        if start < end:
            days[day] = OpeningWindow(start, end)
    return days


def covers(start: datetime, end: datetime, days: dict[date, OpeningWindow]) -> bool:
    return bool(days and min(window.start for window in days.values()) <= start.replace(tzinfo=UTC)
                and end.replace(tzinfo=UTC) <= max(window.end for window in days.values()))


def require_covered(db: Session, trip_id: str, days: dict[date, OpeningWindow]):
    if any(not covers(row.starts_at, row.ends_at, days) for row in rows(db, trip_id)):
        raise HTTPException(409, "Keep fixed commitments within the updated trip dates and time zones.")


def view(row: TripCommitment, trip_timezone: str, days: dict[date, OpeningWindow]) -> CommitmentView:
    def local(moment, timezone):
        value = moment.replace(tzinfo=UTC).astimezone(ZoneInfo(timezone))
        return Endpoint(day=value.date(), time=value.time(), timezone=timezone)
    zone = ZoneInfo(trip_timezone)
    start, end = row.starts_at.replace(tzinfo=UTC), row.ends_at.replace(tzinfo=UTC)
    active = [day for day, window in days.items() if start < window.end and end > window.start]
    if not active:
        # Across a time-zone boundary a transfer can fall entirely in the gap between local days.
        upcoming = min(((window.start, day) for day, window in days.items() if window.start >= end), default=None)
        if upcoming:
            active = [upcoming[1]]
    return CommitmentView(id=row.id, kind=row.kind, title=row.title,
                          category=row.category, location=row.location or "", notes=row.notes or "",
                          departure_city=row.departure_city, arrival_city=row.arrival_city,
                          duration_minutes=int((row.ends_at - row.starts_at) / timedelta(minutes=1)), active_days=active,
                          trip_day=row.starts_at.replace(tzinfo=UTC).astimezone(zone).date(),
                          through_day=(row.ends_at.replace(tzinfo=UTC) - timedelta(microseconds=1)).astimezone(zone).date(),
                          start=local(row.starts_at, row.start_zone), end=local(row.ends_at, row.end_zone))


def create(trip: Trip, payload: CommitmentInput, days: dict[date, OpeningWindow]) -> TripCommitment:
    start, end = payload.start.instant(), payload.end.instant()
    if not covers(start, end, days):
        raise HTTPException(422, "The commitment must fit inside the trip dates and time zones.")
    return TripCommitment(
        trip_id=trip.id, title=payload.title, kind=payload.kind, category=payload.category,
        location=payload.location, notes=payload.notes,
        departure_city=payload.departure_city, arrival_city=payload.arrival_city, starts_at=start.replace(tzinfo=None),
        ends_at=end.replace(tzinfo=None), start_zone=payload.start.timezone, end_zone=payload.end.timezone,
    )
