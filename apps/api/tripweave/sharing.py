from datetime import UTC, timedelta
from hashlib import sha256
from secrets import token_hex

from fastapi import HTTPException
from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session

from . import trips
from .models import ShareGrant, SuggestionVote, Trip, TripInvitation, TripMember, User
from .sharing_contracts import (
    CollaborationView, CreatedInvitation, CreatedShare, InvitationPreview, InvitationView, MemberView,
    MemberRole, PublicItinerary, PublicStop, SharedView,
)

INVITATION_LIFETIME = timedelta(days=7)


def digest(token: str) -> str:
    return sha256(token.encode()).hexdigest()


def require_owner(role: str):
    if role != "owner":
        raise HTTPException(403, "Trip owner access is required.")


def active_trip_lock(db: Session, trip_id: str, actor_id: str, *, owner_only: bool):
    guards = [Trip.id == trip_id, Trip.archived.is_(False)]
    if owner_only:
        guards.append(select(TripMember.trip_id).where(
            TripMember.trip_id == trip_id, TripMember.user_id == actor_id, TripMember.role == "owner",
        ).exists())
    result = db.execute(update(Trip).where(*guards).values(revision=Trip.revision))
    if result.rowcount != 1:
        raise HTTPException(409, "This trip is archived or your access changed.")


def invitation_view(row: TripInvitation) -> InvitationView:
    return InvitationView(id=row.id, role=row.role, expires_at=row.expires_at.replace(tzinfo=UTC))


def active_invitations(now):
    return (TripInvitation.used_by.is_(None), TripInvitation.revoked_at.is_(None), TripInvitation.expires_at > now)


def collaboration(db: Session, trip: Trip) -> CollaborationView:
    members = db.execute(select(User.id, User.email, TripMember.role).join(TripMember, TripMember.user_id == User.id)
                         .where(TripMember.trip_id == trip.id).order_by(TripMember.role.desc(), User.email, User.id))
    invitations = db.scalars(select(TripInvitation).where(TripInvitation.trip_id == trip.id, *active_invitations(trips.now()))
                             .order_by(TripInvitation.created_at.desc(), TripInvitation.id))
    share = db.get(ShareGrant, trip.id)
    return CollaborationView(
        members=[MemberView(id=user_id, email=email, role=role) for user_id, email, role in members],
        invitations=[invitation_view(row) for row in invitations],
        share=SharedView(published_at=share.published_at.replace(tzinfo=UTC)) if share else None,
        revision=trip.revision,
    )


def make_invite(db: Session, trip: Trip, actor_id: str, role: MemberRole) -> CreatedInvitation:
    active_trip_lock(db, trip.id, actor_id, owner_only=True)
    token = token_hex(32)
    at = trips.now()
    row = TripInvitation(trip_id=trip.id, token_hash=digest(token), role=role, created_by=actor_id,
                         created_at=at, expires_at=at + INVITATION_LIFETIME)
    db.add(row)
    db.flush()
    view = CreatedInvitation(**invitation_view(row).model_dump(), token=token)
    db.commit()
    return view


def visible_invitation(db: Session, token: str):
    row = db.execute(select(TripInvitation, Trip.name).join(Trip, TripInvitation.trip_id == Trip.id)
                     .where(TripInvitation.token_hash == digest(token), Trip.archived.is_(False),
                            *active_invitations(trips.now()))).one_or_none()
    if row is None:
        raise HTTPException(404, "This invitation is unavailable.")
    return row


def invite_preview(db: Session, token: str) -> InvitationPreview:
    invite, name = visible_invitation(db, token)
    return InvitationPreview(trip_name=name, role=invite.role, expires_at=invite.expires_at.replace(tzinfo=UTC))


def revoke_invite(db: Session, trip_id: str, actor_id: str, invite_id: str):
    active_trip_lock(db, trip_id, actor_id, owner_only=True)
    now = trips.now()
    changed = db.execute(update(TripInvitation)
                         .where(TripInvitation.id == invite_id, TripInvitation.trip_id == trip_id, *active_invitations(now))
                         .values(revoked_at=now))
    if changed.rowcount != 1:
        raise HTTPException(404, "This invitation is unavailable.")
    db.commit()


def redeem(db: Session, token: str, actor: User) -> str:
    if actor.email is None:
        raise HTTPException(403, "Create an account or sign in to accept an invitation.")
    prior = db.scalar(select(TripInvitation).where(TripInvitation.token_hash == digest(token),
                                                 TripInvitation.used_by == actor.id))
    if prior is not None:
        trips.trip_access(db, prior.trip_id, actor.id, allow_draft=True)
        return prior.trip_id

    invite, _ = visible_invitation(db, token)
    active_trip_lock(db, invite.trip_id, actor.id, owner_only=False)
    if db.get(TripMember, (invite.trip_id, actor.id)) is not None:
        return invite.trip_id
    now = trips.now()
    changed = db.execute(update(TripInvitation).where(TripInvitation.id == invite.id, *active_invitations(now))
                         .values(used_by=actor.id, used_at=now))
    if changed.rowcount != 1:
        db.rollback()
        repeated = db.scalar(select(TripInvitation).where(TripInvitation.token_hash == digest(token),
                                                         TripInvitation.used_by == actor.id))
        if repeated is not None:
            trips.trip_access(db, repeated.trip_id, actor.id, allow_draft=True)
            return repeated.trip_id
        raise HTTPException(404, "This invitation is unavailable.")
    db.add(TripMember(trip_id=invite.trip_id, user_id=actor.id, role=invite.role))
    db.commit()
    return invite.trip_id


def change_member(db: Session, trip: Trip, actor_id: str, member_id: str, revision: int, role: MemberRole | None):
    member = db.get(TripMember, (trip.id, member_id))
    if member is None:
        raise HTTPException(404, "Trip member not found.")
    if member.role == "owner":
        raise HTTPException(403, "The trip owner’s role cannot be changed.")
    trips.bump(db, trip, revision, actor_id, "member.role_changed" if role else "member.removed", owner_only=True)
    if role is None:
        db.delete(member)
    else:
        member.role = role
    db.flush()
    result = collaboration(db, trip)
    db.commit()
    return result


def leave(db: Session, trip_id: str, user_id: str) -> None:
    """A member who is not the owner stops being a member. Their votes go with them; the trip is untouched."""
    member = db.get(TripMember, (trip_id, user_id))
    if member is None:
        raise HTTPException(404, "Trip not found.")
    if member.role == "owner":
        raise HTTPException(409, "Hand the trip to someone else before leaving it, or delete it.")
    db.execute(delete(SuggestionVote).where(SuggestionVote.trip_id == trip_id, SuggestionVote.user_id == user_id))
    db.delete(member)
    db.commit()


def hand_over(db: Session, trip: Trip, actor_id: str, member_id: str, revision: int) -> CollaborationView:
    """The owner makes another member the owner and becomes an editor."""
    member = db.get(TripMember, (trip.id, member_id))
    if member is None or member.role == "owner":
        raise HTTPException(404, "Trip member not found.")
    trips.bump(db, trip, revision, actor_id, "member.owner_changed", owner_only=True)
    member.role = "owner"
    db.get(TripMember, (trip.id, actor_id)).role = "editor"
    db.flush()
    result = collaboration(db, trip)
    db.commit()
    return result


def publish(db: Session, trip: Trip, actor_id: str, revision: int) -> CreatedShare:
    active_trip_lock(db, trip.id, actor_id, owner_only=True)
    db.refresh(trip)
    if trip.revision != revision:
        raise HTTPException(409, "The itinerary changed. Reload it before publishing.")
    view = trips.detail(db, trip, "owner")
    token = token_hex(32)
    at = trips.now()
    public = PublicItinerary(
        published_at=at.replace(tzinfo=UTC), name=view.name, placeholder_dates=view.placeholder_dates, destinations=view.destinations,
        start_date=view.start_date, end_date=view.end_date, timezone=view.timezone,
        day_timezones={day: name for day, name in trips.stage_zones(trip.stages).items() if name != trip.timezone},
        activities=[PublicStop(day=row.day, name=row.place.name, category=row.place.category,
                               start_time=row.start_time, duration_minutes=row.duration_minutes,
                               unresolved_start=row.start_time is not None and row.id not in view.activity_starts)
                    for row in view.activities],
    )
    row = db.get(ShareGrant, trip.id)
    if row is None:
        row = ShareGrant(trip_id=trip.id)
        db.add(row)
    row.published_at = at
    row.published_by = actor_id
    row.token_hash = digest(token)
    row.snapshot = public.model_dump(mode="json", exclude_defaults=True)
    db.commit()
    return CreatedShare(published_at=public.published_at, token=token)


def revoke_share(db: Session, trip_id: str):
    row = db.get(ShareGrant, trip_id)
    if row is not None:
        db.delete(row)


def on_archive(db: Session, trip_id: str):
    revoke_share(db, trip_id)
    now = trips.now()
    db.execute(update(TripInvitation).where(TripInvitation.trip_id == trip_id, *active_invitations(now))
               .values(revoked_at=now))


def public_itinerary(db: Session, token: str) -> PublicItinerary:
    payload = db.scalar(select(ShareGrant.snapshot).join(Trip, Trip.id == ShareGrant.trip_id)
                        .where(ShareGrant.token_hash == digest(token), Trip.archived.is_(False)))
    if payload is None:
        raise HTTPException(404, "This shared itinerary is unavailable.")
    return PublicItinerary.model_validate(payload)
