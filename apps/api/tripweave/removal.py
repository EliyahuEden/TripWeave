"""Deleting a trip, or an account, for good."""

from fastapi import HTTPException
from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session

from . import trips
from .models import (AccountLink, AssistantMessage, Base, LoginSession, PlanningRun, SavedCatalogPlace, SuggestionVote, Trip,
                     TripMember, TripSuggestion, User)


def delete_trip(db: Session, trip_id: str) -> None:
    """Remove a trip and everything that hangs from it, including private copies made for AI changes."""
    for copy_id in list(db.scalars(select(Trip.id).where(Trip.preview_of == trip_id))):
        delete_trip(db, copy_id)
    now = trips.now()
    trip = db.get(Trip, trip_id)
    if trip is None:
        return
    if trip.planning_owner and trip.planning_until and trip.planning_until > now:
        raise HTTPException(409, "The assistant is still working on this trip. Stop it or wait a moment, then try again.")
    # Dependents first: the tables sorted by their foreign keys, last to first.
    for table in reversed(Base.metadata.sorted_tables):
        if table.name != "trips" and "trip_id" in table.c:
            db.execute(delete(table).where(table.c.trip_id == trip_id))
    db.execute(delete(Trip).where(Trip.id == trip_id))


def delete_account(db: Session, user: User) -> None:
    """Delete what the account owns and wipe what identifies it. Trips it only shared in stay with their owners."""
    for trip_id in list(db.scalars(select(TripMember.trip_id).where(TripMember.user_id == user.id, TripMember.role == "owner"))):
        delete_trip(db, trip_id)
    db.execute(delete(SuggestionVote).where(SuggestionVote.user_id == user.id))
    db.execute(update(TripSuggestion).where(TripSuggestion.author_id == user.id).values(author_id=None))
    db.execute(delete(TripMember).where(TripMember.user_id == user.id))
    db.execute(delete(AssistantMessage).where(AssistantMessage.actor_id == user.id))
    db.execute(delete(PlanningRun).where(PlanningRun.actor_id == user.id))
    db.execute(delete(SavedCatalogPlace).where(SavedCatalogPlace.user_id == user.id))
    db.execute(delete(AccountLink).where(AccountLink.user_id == user.id))
    db.execute(delete(LoginSession).where(LoginSession.user_id == user.id))
    # The row stays, empty, because other people's history refers to it; nothing on it names the person.
    user.email = user.password_hash = user.travel_settings = user.email_verified_at = None
