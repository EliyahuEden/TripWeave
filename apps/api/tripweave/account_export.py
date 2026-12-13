from datetime import UTC, date, datetime

from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from . import commitments, evidence, group_planning, journey_drafts, planning_runs, travel_management, trips
from .models import PlanningRun, SavedCatalogPlace, Trip, TripMember, User
from .journey_drafts import DraftView
from .planning_contracts import PlanningRunView
from .schemas import EvidenceView, TripSummary, TripView
from .starter_contracts import StarterBrief


class OwnedTripArchive(BaseModel):
    itinerary: TripView
    commitments: list[commitments.CommitmentView]
    budget: travel_management.Budget
    starter_brief: StarterBrief | None
    evidence_by_day: dict[date, EvidenceView]
    shortlist: list[group_planning.SuggestionView]


class OwnPlanningRun(BaseModel):
    trip_id: str
    run: PlanningRunView


class AccountArchive(BaseModel):
    format_version: int = 1
    exported_at: datetime
    email: str | None
    preferences: travel_management.TravelSettings
    saved_place_ids: list[str]
    owned_trips: list[OwnedTripArchive]
    shared_trips: list[TripSummary]
    planning_runs: list[OwnPlanningRun]
    journey_drafts: list[DraftView] = Field(default_factory=list)


def build_archive(db: Session, user: User) -> AccountArchive:
    member_trips = db.execute(select(Trip, TripMember.role).join(TripMember, TripMember.trip_id == Trip.id)
                              .where(TripMember.user_id == user.id, Trip.start_date.is_not(None), Trip.preview_of.is_(None)).order_by(Trip.start_date, Trip.id))
    owned, shared = [], []
    for trip, role in member_trips:
        if role != "owner":
            shared.append(trips.summary(db, trip, role))
            continue
        itinerary = trips.detail(db, trip, role)
        days = commitments.calendar(trip.start_date, trip.end_date, trip.timezone, trips.stage_zones(trip.stages))
        facts = {}
        for day in sorted({activity.day for activity in itinerary.activities}):
            saved = evidence.for_day(db, trip, day)
            if saved.hours or saved.transit:
                facts[day] = saved
        owned.append(OwnedTripArchive(
            itinerary=itinerary, budget=travel_management.read_budget(trip, user),
            commitments=[commitments.view(row, trip.timezone, days) for row in commitments.rows(db, trip.id)],
            starter_brief=StarterBrief.model_validate(trip.starter_brief) if trip.starter_brief else None,
            evidence_by_day=facts, shortlist=group_planning.view(db, trip, user.id, role).suggestions,
        ))
    runs = db.scalars(select(PlanningRun).join(TripMember, TripMember.trip_id == PlanningRun.trip_id)
                      .where(PlanningRun.actor_id == user.id, TripMember.user_id == user.id,
                             TripMember.role.in_(("owner", "editor")))
                      .order_by(PlanningRun.created_at, PlanningRun.id)).all()
    return AccountArchive(
        exported_at=trips.now().replace(tzinfo=UTC), email=user.email,
        preferences=travel_management.read_settings(user), owned_trips=owned, shared_trips=shared,
        saved_place_ids=list(db.scalars(select(SavedCatalogPlace.place_id).where(SavedCatalogPlace.user_id == user.id)
                                       .order_by(SavedCatalogPlace.place_id))),
        planning_runs=[OwnPlanningRun(trip_id=row.trip_id, run=planning_runs.view(db, row)) for row in runs],
        journey_drafts=[draft for draft in journey_drafts.list_drafts(db, user.id) if draft.role == "owner"],
    )
