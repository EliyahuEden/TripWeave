from datetime import UTC, date, datetime, time as wall_time, timedelta
from typing import Annotated, Literal

from fastapi import HTTPException
from pydantic import BaseModel, Field, StringConstraints, model_validator
from sqlalchemy import select
from sqlalchemy.orm import Session
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from .feasibility import unique_instant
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
        if self.start.instant() >= self.end.instant():
            raise ValueError("The end must come after the start across both timezones.")
        return self


class CommitmentView(CommitmentBase):
    id: str
    trip_day: date
    through_day: date


class CreatedCommitment(CommitmentView):
    revision: int


class CommitmentList(BaseModel):
    revision: int
    items: list[CommitmentView]


def rows(db: Session, trip_id: str):
    return db.scalars(select(TripCommitment).where(TripCommitment.trip_id == trip_id)
                      .order_by(TripCommitment.starts_at, TripCommitment.id)).all()


def covers(start: datetime, end: datetime, from_day: date, to_day: date, timezone: str) -> bool:
    zone = ZoneInfo(timezone)
    return (start.replace(tzinfo=UTC).astimezone(zone).date() >= from_day and
            (end.replace(tzinfo=UTC) - timedelta(microseconds=1)).astimezone(zone).date() <= to_day)


def view(row: TripCommitment, trip_timezone: str) -> CommitmentView:
    def local(moment, timezone):
        value = moment.replace(tzinfo=UTC).astimezone(ZoneInfo(timezone))
        return Endpoint(day=value.date(), time=value.time(), timezone=timezone)
    zone = ZoneInfo(trip_timezone)
    return CommitmentView(id=row.id, kind=row.kind, title=row.title,
                          category=row.category, location=row.location or "", notes=row.notes or "",
                          trip_day=row.starts_at.replace(tzinfo=UTC).astimezone(zone).date(),
                          through_day=(row.ends_at.replace(tzinfo=UTC) - timedelta(microseconds=1)).astimezone(zone).date(),
                          start=local(row.starts_at, row.start_zone), end=local(row.ends_at, row.end_zone))


def create(trip: Trip, payload: CommitmentInput) -> TripCommitment:
    start, end = payload.start.instant(), payload.end.instant()
    if not covers(start, end, trip.start_date, trip.end_date, trip.timezone):
        raise HTTPException(422, "The commitment must fit inside the trip dates in the trip's timezone.")
    return TripCommitment(
        trip_id=trip.id, title=payload.title, kind=payload.kind, category=payload.category,
        location=payload.location, notes=payload.notes, starts_at=start.replace(tzinfo=None),
        ends_at=end.replace(tzinfo=None), start_zone=payload.start.timezone, end_zone=payload.end.timezone,
    )
