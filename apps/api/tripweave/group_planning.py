from collections import Counter
from datetime import date
from typing import Literal

from fastapi import HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from . import trips
from .models import Activity, SuggestionVote, Trip, TripMember, TripSuggestion
from .schemas import Payload, PlaceInput, Revision

Vote = Literal["prefer", "skip"]
State = Literal["pending", "added", "dismissed"]
SUGGESTION_LIMIT = 100


class SuggestionInput(Payload):
    place: PlaceInput
    duration_minutes: int = Field(ge=1, le=1440)
    note: str = Field(default="", max_length=400)


class SuggestionView(SuggestionInput):
    id: str
    state: State
    prefer_count: int
    skip_count: int
    own_vote: Vote | None
    suggested_by_you: bool


class GroupPlan(BaseModel):
    suggestions: list[SuggestionView]
    revision: int
    archived: bool
    can_decide: bool


class Ballot(Payload):
    vote: Vote | None


class ScheduleSuggestion(Revision):
    day: date


def view(db: Session, trip: Trip, actor_id: str, role: str) -> GroupPlan:
    items = db.scalars(select(TripSuggestion).where(TripSuggestion.trip_id == trip.id)
                       .order_by(TripSuggestion.created_at.desc(), TripSuggestion.id)).all()
    tallies: Counter[tuple[str, str]] = Counter()
    own_votes = {}
    votes = db.scalars(select(SuggestionVote).where(SuggestionVote.trip_id == trip.id))
    for ballot in votes:
        tallies[ballot.suggestion_id, ballot.vote] += 1
        if ballot.user_id == actor_id:
            own_votes[ballot.suggestion_id] = ballot.vote
    return GroupPlan(
        revision=trip.revision, archived=trip.archived, can_decide=role != "viewer" and not trip.archived,
        suggestions=[
            SuggestionView(id=row.id, place=row.place, duration_minutes=row.duration_minutes,
                           note=row.note, state=row.state, prefer_count=tallies[row.id, "prefer"],
                           skip_count=tallies[row.id, "skip"], own_vote=own_votes.get(row.id),
                           suggested_by_you=row.author_id == actor_id)
            for row in items
        ],
    )


def lock_active(db: Session, trip_id: str, actor_id: str) -> tuple[Trip, str]:
    # Use the same trip write lock as membership and itinerary edits, without advancing the itinerary revision.
    member = select(TripMember.user_id).where(TripMember.trip_id == trip_id, TripMember.user_id == actor_id).exists()
    changed = db.execute(update(Trip).where(Trip.id == trip_id, Trip.archived.is_(False), member)
                         .values(revision=Trip.revision))
    trip, role = trips.trip_access(db, trip_id, actor_id)
    if changed.rowcount != 1:
        raise HTTPException(409, "This trip is archived.")
    return trip, role


def pending(db: Session, trip_id: str, suggestion_id: str) -> TripSuggestion:
    item = db.get(TripSuggestion, (trip_id, suggestion_id))
    if item is None:
        raise HTTPException(404, "Suggestion not found.")
    if item.state != "pending":
        raise HTTPException(409, "This suggestion has already been decided.")
    return item


def suggest(db: Session, trip_id: str, actor_id: str, data: SuggestionInput) -> GroupPlan:
    trip, role = lock_active(db, trip_id, actor_id)
    current = view(db, trip, actor_id, role)
    if len(current.suggestions) >= SUGGESTION_LIMIT:
        raise HTTPException(409, "This trip has reached its suggestion limit.")
    if any(item.state == "pending" and item.place.name.casefold() == data.place.name.casefold()
           for item in current.suggestions):
        raise HTTPException(409, "This place is already on the shortlist. Vote on the existing suggestion.")
    db.add(TripSuggestion(trip_id=trip_id, author_id=actor_id, place=data.place.model_dump(),
                          note=data.note, duration_minutes=data.duration_minutes, created_at=trips.now()))
    db.flush()
    result = view(db, trip, actor_id, role)
    db.commit()
    return result


def cast_ballot(db: Session, trip_id: str, actor_id: str, suggestion_id: str, data: Ballot) -> GroupPlan:
    trip, role = lock_active(db, trip_id, actor_id)
    pending(db, trip_id, suggestion_id)
    ballot = db.get(SuggestionVote, (trip_id, suggestion_id, actor_id))
    if data.vote is None:
        if ballot is not None:
            db.delete(ballot)
    elif ballot is None:
        db.add(SuggestionVote(trip_id=trip_id, suggestion_id=suggestion_id, user_id=actor_id, vote=data.vote))
    else:
        ballot.vote = data.vote
    db.flush()
    result = view(db, trip, actor_id, role)
    db.commit()
    return result


def decide(db: Session, trip_id: str, actor_id: str, suggestion_id: str, revision: int,
           day: date | None = None) -> GroupPlan:
    trip, role = trips.trip_access(db, trip_id, actor_id, write=True)
    trips.bump(db, trip, revision, actor_id, "activity.created" if day else "suggestion.dismissed")
    item = pending(db, trip_id, suggestion_id)
    if day is None:
        item.state = "dismissed"
    else:
        trips.require_day(db, trip_id, day)
        place = trips.save_place(db, trip_id, item.place, "manual")
        db.add(Activity(trip_id=trip_id, place_id=place.id, day=day, duration_minutes=item.duration_minutes,
                        notes="", locked=False, position=len(trips.activity_rows(db, trip_id, day))))
        item.state = "added"
    db.flush()
    result = view(db, trip, actor_id, role)
    db.commit()
    return result
