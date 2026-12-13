from collections import defaultdict
from datetime import date, timedelta
from uuid import UUID, uuid4

from fastapi import HTTPException
from pydantic import BaseModel, Field, model_validator
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from . import evidence, trips
from .feasibility import validate
from .models import Activity, Trip, TripMember, User
from .schemas import Name, PlaceInput, Revision, TripInput, TripPreferences, TripView
from .starter import city_key
from .starter_contracts import StarterBrief
from .trip_prompt import BriefDestination, CreateFromBrief


class DraftStop(PlaceInput):
    id: UUID = Field(default_factory=uuid4)
    day: int = Field(ge=1, le=60)
    duration_minutes: int = Field(ge=5, le=240)
    notes: str = Field(default="", max_length=1000)


class DraftPlan(BaseModel):
    destinations: list[BriefDestination] = Field(min_length=1, max_length=10)
    stops: list[DraftStop] = Field(default_factory=list, max_length=180)
    preferences: TripPreferences | None = None
    travelers: int = Field(default=1, ge=1, le=20)
    travel_month: str | None = Field(default=None, pattern=r"^(0[1-9]|1[0-2])$")

    @property
    def days(self) -> int:
        return sum(city.days for city in self.destinations)

    def travel_days(self):
        offset = 1
        for city in self.destinations:
            if city.arrival_day:
                yield offset
            offset += city.days

    @model_validator(mode="after")
    def validate_days(self):
        names = {city_key(city.name) for city in self.destinations}
        travel = set(self.travel_days())
        if len(names) != len(self.destinations) or self.days > 60:
            raise ValueError("Use distinct destinations and up to 60 trip days.")
        if len({stop.id for stop in self.stops}) != len(self.stops):
            raise ValueError("Each stop must have a unique ID.")
        if any(stop.day > self.days or stop.day in travel for stop in self.stops):
            raise ValueError("Choose an available stay day for each visit.")
        minutes = defaultdict(int)
        for stop in self.stops:
            minutes[stop.day] += stop.duration_minutes
        if any(duration > 1440 for duration in minutes.values()):
            raise ValueError("Total visits must fit within each day.")
        return self


class NewDraft(DraftPlan):
    name: Name
    request_key: UUID


class DraftUpdate(Revision, DraftPlan):
    name: Name


class DraftView(DraftPlan):
    id: str
    revision: int
    name: str
    role: str


class Dates(Revision):
    start_date: date


class CalendarPreview(BaseModel):
    start_date: date
    end_date: date
    dates: list[date]
    revision: int


def view(trip: Trip, role: str) -> DraftView:
    if trip.draft is None or trip.start_date is not None:
        raise HTTPException(404, "Draft not found.")
    return DraftView(**trip.draft, id=trip.id, name=trip.name, revision=trip.revision, role=role)


def list_drafts(db: Session, actor: str):
    rows = db.execute(select(Trip, TripMember.role).join(TripMember, TripMember.trip_id == Trip.id)
                      .where(TripMember.user_id == actor, Trip.start_date.is_(None), Trip.preview_of.is_(None)).order_by(Trip.name, Trip.id))
    return [view(trip, role) for trip, role in rows]


def create(db: Session, actor: str, data: NewDraft, trip_id: str):
    db.execute(update(User).where(User.id == actor).values(email=User.email))
    existing = db.get(Trip, trip_id)
    if existing is not None:
        return view(*trips.trip_access(db, trip_id, actor, allow_draft=True))
    plan = DraftPlan.model_validate(data.model_dump())
    trip = Trip(id=trip_id, name=data.name, timezone=plan.destinations[0].timezone,
                draft=plan.model_dump(mode="json"), preferences=plan.preferences.model_dump(mode="json") if plan.preferences else None)
    db.add(trip)
    db.flush()
    db.add(TripMember(trip_id=trip.id, user_id=actor, role="owner"))
    trips.replace_destinations(db, trip, [city.name for city in plan.destinations])
    trips.record(db, trip, actor, "draft.created")
    db.commit()
    return view(trip, "owner")


def update_draft(db: Session, trip: Trip, role: str, actor: str, data: DraftUpdate):
    view(trip, role)
    trips.bump(db, trip, data.revision, actor, "draft.updated")
    plan = DraftPlan.model_validate(data.model_dump())
    trip.name = data.name
    trip.timezone = plan.destinations[0].timezone
    trip.preferences = plan.preferences.model_dump(mode="json") if plan.preferences else None
    trip.draft = plan.model_dump(mode="json")
    trips.replace_destinations(db, trip, [city.name for city in plan.destinations])
    db.commit()
    return view(trip, role)


def preview(trip: Trip, role: str, data: Dates) -> CalendarPreview:
    draft = view(trip, role)
    if draft.revision != data.revision:
        raise HTTPException(409, "The draft changed. Review the latest version before confirming dates.")
    if (date.max - data.start_date).days < draft.days - 1:
        raise HTTPException(422, "Choose a start date that fits the trip duration.")
    dates = [data.start_date + timedelta(days=index) for index in range(draft.days)]
    return CalendarPreview(start_date=dates[0], end_date=dates[-1], dates=dates, revision=draft.revision)


def confirm(db: Session, trip: Trip, role: str, actor: str, data: Dates) -> TripView:
    if trip.start_date == data.start_date and trip.revision == data.revision + 1 and trip.draft is None:
        return trips.detail(db, trip, role)
    calendar = preview(trip, role, data)
    plan = view(trip, role)
    trips.bump(db, trip, data.revision, actor, "draft.dates_confirmed")
    route = CreateFromBrief(name=trip.name, start_date=calendar.start_date, end_date=calendar.end_date,
                            destinations=plan.destinations, brief={}, request_key=uuid4())
    spec = TripInput(name=trip.name, start_date=route.start_date, end_date=route.end_date,
                     destinations=[city.name for city in route.destinations], timezone=trip.timezone)
    trip.start_date, trip.end_date = spec.start_date, spec.end_date
    trip.stages = [stage.model_dump(mode="json") for stage in route.itinerary_stages()]
    trip.starter_brief = StarterBrief(travelers=plan.travelers, pace=(plan.preferences.pace or "balanced") if plan.preferences else "balanced",
                                     interests=plan.preferences.interests if plan.preferences else []).model_dump(mode="json")
    trips.update_calendar(db, trip, spec)
    db.flush()
    positions = defaultdict(int)
    for stop in plan.stops:
        fields = stop.model_dump(include=set(PlaceInput.model_fields))
        place = trips.save_place(db, trip.id, fields, "manual")
        day = calendar.dates[stop.day - 1]
        db.add(Activity(trip_id=trip.id, place_id=place.id, day=day, position=positions[day],
                        duration_minutes=stop.duration_minutes, notes=stop.notes, locked=False))
        positions[day] += 1
    db.flush()
    facts = evidence.snapshot(db, trip)
    if validate(facts.stops, facts.zone, **facts.options()).status == "infeasible":
        raise HTTPException(422, "Some visits do not fit after assigning dates. Review the draft before confirming.")
    trip.draft = None
    db.commit()
    return trips.detail(db, trip, role)
