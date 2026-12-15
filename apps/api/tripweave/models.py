from datetime import date as calendar_date, datetime, time
from uuid import uuid4

from sqlalchemy import JSON, BigInteger, CheckConstraint, ForeignKey, ForeignKeyConstraint, Index, String, Text, UniqueConstraint, text
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


def new_id() -> str:
    return str(uuid4())


class Base(DeclarativeBase):
    pass


class User(Base):
    __tablename__ = "users"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    email: Mapped[str | None] = mapped_column(String(320), unique=True)
    password_hash: Mapped[str | None] = mapped_column(String(512))
    email_verified_at: Mapped[datetime | None]
    travel_settings: Mapped[dict | None] = mapped_column(JSON)


class ProviderAccountBudget(Base):
    __tablename__ = "provider_account_budget"
    __table_args__ = (CheckConstraint("reserved_micros >= 0", name="nonnegative_account_reservations"),)

    date: Mapped[calendar_date] = mapped_column(primary_key=True)
    account_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    reserved_micros: Mapped[int] = mapped_column(BigInteger)


class ProviderDailyBudget(Base):
    __tablename__ = "provider_daily_budget"
    __table_args__ = (CheckConstraint("reserved_micros >= 0", name="nonnegative_provider_reservations"),)

    date: Mapped[calendar_date] = mapped_column(primary_key=True)
    reserved_micros: Mapped[int] = mapped_column(BigInteger)


class SavedCatalogPlace(Base):
    __tablename__ = "saved_catalog_places"

    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    place_id: Mapped[str] = mapped_column(String(50), primary_key=True)
    saved_at: Mapped[datetime]


class AccountLink(Base):
    __tablename__ = "account_links"
    __table_args__ = (CheckConstraint("purpose IN ('confirm', 'reset')"),)
    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    purpose: Mapped[str] = mapped_column(String(8))
    created_at: Mapped[datetime]
    expires_at: Mapped[datetime]
    used_at: Mapped[datetime | None]


class LoginSession(Base):
    __tablename__ = "login_sessions"
    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    expires_at: Mapped[datetime] = mapped_column(index=True)


class Trip(Base):
    planning_owner: Mapped[str | None] = mapped_column(String(36))
    planning_until: Mapped[datetime | None]
    planning_keys: Mapped[list | None] = mapped_column(JSON)
    __tablename__ = "trips"
    __table_args__ = (CheckConstraint("end_date >= start_date"),
                      CheckConstraint("(start_date IS NULL) = (end_date IS NULL)", name="ck_trip_date_pair"))
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    name: Mapped[str] = mapped_column(String(120))
    start_date: Mapped[calendar_date | None]
    end_date: Mapped[calendar_date | None]
    timezone: Mapped[str] = mapped_column(String(80))
    revision: Mapped[int] = mapped_column(default=1)
    sample: Mapped[bool] = mapped_column(default=False)
    archived: Mapped[bool] = mapped_column(default=False)
    daily_limit_minutes: Mapped[int | None]
    preferred_daily_minutes: Mapped[int | None]
    starter_brief: Mapped[dict | None] = mapped_column(JSON)
    preferences: Mapped[dict | None] = mapped_column(JSON)
    stages: Mapped[list[dict] | None] = mapped_column(JSON)
    draft: Mapped[dict | None] = mapped_column(JSON)
    intercity_estimates: Mapped[list[dict] | None] = mapped_column(JSON)
    budget: Mapped[dict | None] = mapped_column(JSON)
    budget_revision: Mapped[int] = mapped_column(default=0, server_default="0")
    notes: Mapped[str] = mapped_column(Text, default="", server_default="")
    # True while the dates are ones the app picked for a flexible request: nothing may treat them as the traveller's.
    placeholder_dates: Mapped[bool] = mapped_column(default=False, server_default=text("false"))
    # A private copy an AI change is worked out on, so the trip itself only changes when the traveller applies it.
    preview_of: Mapped[str | None] = mapped_column(ForeignKey("trips.id", ondelete="CASCADE"))


class TripCommitment(Base):
    __tablename__ = "trip_commitments"
    __table_args__ = (CheckConstraint("ends_at > starts_at"), CheckConstraint("kind in ('transfer','reservation')"))
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    trip_id: Mapped[str] = mapped_column(ForeignKey("trips.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(12))
    title: Mapped[str] = mapped_column(String(120))
    starts_at: Mapped[datetime]
    ends_at: Mapped[datetime]
    start_zone: Mapped[str] = mapped_column(String(80))
    end_zone: Mapped[str] = mapped_column(String(80))
    category: Mapped[str | None] = mapped_column(String(16))
    location: Mapped[str | None] = mapped_column(String(180))
    notes: Mapped[str | None] = mapped_column(String(400))
    departure_city: Mapped[str | None] = mapped_column(String(120))
    arrival_city: Mapped[str | None] = mapped_column(String(120))


class TripMember(Base):
    __tablename__ = "trip_members"
    __table_args__ = (CheckConstraint("role in ('owner', 'editor', 'viewer')"),)
    trip_id: Mapped[str] = mapped_column(ForeignKey("trips.id", ondelete="CASCADE"), primary_key=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True, index=True)
    role: Mapped[str] = mapped_column(String(10))


class TripSuggestion(Base):
    __tablename__ = "trip_suggestions"
    __table_args__ = (CheckConstraint("state in ('pending', 'added', 'dismissed')"),)
    trip_id: Mapped[str] = mapped_column(ForeignKey("trips.id", ondelete="CASCADE"), primary_key=True)
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    author_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    place: Mapped[dict] = mapped_column(JSON)
    duration_minutes: Mapped[int]
    note: Mapped[str] = mapped_column(String(400))
    state: Mapped[str] = mapped_column(String(9), default="pending")
    created_at: Mapped[datetime]


class SuggestionVote(Base):
    __tablename__ = "suggestion_votes"
    __table_args__ = (
        ForeignKeyConstraint(["trip_id", "suggestion_id"], ["trip_suggestions.trip_id", "trip_suggestions.id"], ondelete="CASCADE"),
        ForeignKeyConstraint(["trip_id", "user_id"], ["trip_members.trip_id", "trip_members.user_id"], ondelete="CASCADE"),
        CheckConstraint("vote in ('prefer', 'skip')"),
        Index("ix_suggestion_votes_member", "trip_id", "user_id"),
    )
    trip_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    suggestion_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    user_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    vote: Mapped[str] = mapped_column(String(6))


class TripInvitation(Base):
    __tablename__ = "trip_invitations"
    __table_args__ = (CheckConstraint("role IN ('editor', 'viewer')"),)
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    trip_id: Mapped[str] = mapped_column(ForeignKey("trips.id", ondelete="CASCADE"), index=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    role: Mapped[str] = mapped_column(String(10))
    created_by: Mapped[str] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime]
    expires_at: Mapped[datetime]
    revoked_at: Mapped[datetime | None]
    used_by: Mapped[str | None] = mapped_column(ForeignKey("users.id"))
    used_at: Mapped[datetime | None]


class ShareGrant(Base):
    __tablename__ = "share_grants"
    trip_id: Mapped[str] = mapped_column(ForeignKey("trips.id", ondelete="CASCADE"), primary_key=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    published_by: Mapped[str] = mapped_column(ForeignKey("users.id"))
    published_at: Mapped[datetime]
    snapshot: Mapped[dict] = mapped_column(JSON)


class Destination(Base):
    __tablename__ = "destinations"
    trip_id: Mapped[str] = mapped_column(ForeignKey("trips.id", ondelete="CASCADE"), primary_key=True)
    position: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(120))


class TripDay(Base):
    __tablename__ = "trip_days"
    trip_id: Mapped[str] = mapped_column(ForeignKey("trips.id", ondelete="CASCADE"), primary_key=True)
    date: Mapped[calendar_date] = mapped_column(primary_key=True)


class Place(Base):
    __tablename__ = "places"
    __table_args__ = (
        UniqueConstraint("trip_id", "id"),
        CheckConstraint("(latitude IS NULL AND longitude IS NULL) OR "
                        "(latitude IS NOT NULL AND longitude IS NOT NULL AND "
                        "latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180)"),
        CheckConstraint("source in ('sample', 'manual')"),
    )
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    trip_id: Mapped[str] = mapped_column(ForeignKey("trips.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(120))
    category: Mapped[str] = mapped_column(String(30))
    latitude: Mapped[float | None]
    longitude: Mapped[float | None]
    source: Mapped[str] = mapped_column(String(16))
    recorded_at: Mapped[datetime]
    provider_place_id: Mapped[str | None] = mapped_column(String(300))


class Activity(Base):
    __tablename__ = "activities"


    __table_args__ = (
        ForeignKeyConstraint(["trip_id", "day"], ["trip_days.trip_id", "trip_days.date"]),
        ForeignKeyConstraint(["trip_id", "place_id"], ["places.trip_id", "places.id"]),
        CheckConstraint("duration_minutes BETWEEN 1 AND 1440"),
        CheckConstraint("position >= 0"),
        CheckConstraint("NOT locked OR start_time IS NOT NULL"),
    )
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    trip_id: Mapped[str] = mapped_column(String(36), index=True)
    place_id: Mapped[str] = mapped_column(String(36))
    day: Mapped[calendar_date]
    position: Mapped[int]
    duration_minutes: Mapped[int]
    start_time: Mapped[time | None]
    locked: Mapped[bool] = mapped_column(default=False)
    notes: Mapped[str] = mapped_column(String(2000), default="")


class ItineraryVersion(Base):
    __tablename__ = "itinerary_versions"
    trip_id: Mapped[str] = mapped_column(ForeignKey("trips.id", ondelete="CASCADE"), primary_key=True)
    revision: Mapped[int] = mapped_column(primary_key=True)
    timezone: Mapped[str] = mapped_column(String(80))
    activities: Mapped[list[dict]] = mapped_column(JSON)


class AssistantMessage(Base):
    __tablename__ = "assistant_messages"
    __table_args__ = (
        CheckConstraint("role in ('user', 'assistant')"),
        CheckConstraint("state IS NULL OR state in ('applied', 'kept', 'undone')"),
        Index("ix_assistant_messages_trip", "trip_id", "created_at"),
    )
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    trip_id: Mapped[str] = mapped_column(ForeignKey("trips.id", ondelete="CASCADE"))
    actor_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    role: Mapped[str] = mapped_column(String(9))
    content: Mapped[dict] = mapped_column(JSON)
    base_revision: Mapped[int | None]
    applied_revision: Mapped[int | None]
    state: Mapped[str | None] = mapped_column(String(8))
    created_at: Mapped[datetime]


class AuditEvent(Base):
    __tablename__ = "audit_events"
    trip_id: Mapped[str] = mapped_column(ForeignKey("trips.id"), primary_key=True)
    revision: Mapped[int] = mapped_column(primary_key=True)
    actor_id: Mapped[str] = mapped_column(ForeignKey("users.id"))
    action: Mapped[str] = mapped_column(String(40))
    recorded_at: Mapped[datetime]


class PlanProposal(Base):
    __tablename__ = "plan_proposals"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    trip_id: Mapped[str] = mapped_column(ForeignKey("trips.id"), index=True)
    actor_id: Mapped[str] = mapped_column(ForeignKey("users.id"))
    base_revision: Mapped[int]
    changes: Mapped[list[dict]] = mapped_column(JSON)
    recorded_at: Mapped[datetime]
    applied_revision: Mapped[int | None]
    applied_by: Mapped[str | None] = mapped_column(ForeignKey("users.id"))
    route_day: Mapped[calendar_date | None]
    repair_day: Mapped[calendar_date | None]
    build_day: Mapped[calendar_date | None]
    build_pace: Mapped[str | None] = mapped_column(String(12))
    reverted_revision: Mapped[int | None]
    starter: Mapped[dict | None] = mapped_column(JSON)
    import_rows: Mapped[list[dict] | None] = mapped_column(JSON)


class PlanningRun(Base):
    __tablename__ = "planning_runs"
    __table_args__ = (
        CheckConstraint("state IN ('queued', 'running', 'review', 'complete', 'needs_input', 'cancelled', 'stale', 'failed')"),
        Index("uq_planning_run_request_key", "trip_id", "actor_id", "request_key", unique=True),
        Index("ix_planning_runs_queue", "state", "created_at"),
        Index("ix_planning_runs_history", "trip_id", "actor_id", "created_at"),
        Index("uq_planning_runs_active_trip", "trip_id", unique=True,
              postgresql_where=text("state IN ('queued', 'running')"),
              sqlite_where=text("state IN ('queued', 'running')")),
    )
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    trip_id: Mapped[str] = mapped_column(ForeignKey("trips.id", ondelete="CASCADE"))
    actor_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    base_revision: Mapped[int]
    prompt: Mapped[str] = mapped_column(String(400))
    request_key: Mapped[str | None] = mapped_column(String(36))
    continuation: Mapped[dict | None] = mapped_column(JSON)
    kind: Mapped[str] = mapped_column(String(12), default="command", server_default="command")
    progress: Mapped[list[str] | None] = mapped_column(JSON)
    research: Mapped[bool] = mapped_column(default=False, server_default=text("false"))
    day: Mapped[calendar_date | None]
    state: Mapped[str] = mapped_column(String(16))
    created_at: Mapped[datetime]
    updated_at: Mapped[datetime]
    attempts: Mapped[int] = mapped_column(default=0)
    lease_until: Mapped[datetime | None]
    claim_token: Mapped[str | None] = mapped_column(String(36))
    proposal_id: Mapped[str | None] = mapped_column(ForeignKey("plan_proposals.id"))
    output: Mapped[dict | None] = mapped_column(JSON)


class HoursEstimate(Base):
    __tablename__ = "hours_estimates"
    __table_args__ = (
        ForeignKeyConstraint(["trip_id", "day"], ["trip_days.trip_id", "trip_days.date"], ondelete="CASCADE"),
        CheckConstraint("(opens_at IS NULL AND closes_at IS NULL) OR "
                        "(opens_at IS NOT NULL AND closes_at IS NOT NULL AND opens_at < closes_at)"),
    )
    trip_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    day: Mapped[calendar_date] = mapped_column(primary_key=True)
    activity_id: Mapped[str] = mapped_column(ForeignKey("activities.id", ondelete="CASCADE"), primary_key=True, index=True)
    timezone: Mapped[str] = mapped_column(String(80))
    opens_at: Mapped[time | None]
    closes_at: Mapped[time | None]
    source: Mapped[str] = mapped_column(String(120))
    recorded_at: Mapped[datetime]
    expires_at: Mapped[datetime]


class TransitEstimate(Base):
    __tablename__ = "transit_estimates"
    __table_args__ = (
        ForeignKeyConstraint(["trip_id", "day"], ["trip_days.trip_id", "trip_days.date"], ondelete="CASCADE"),
        CheckConstraint("from_id <> to_id"),
        CheckConstraint("minutes BETWEEN 0 AND 1440"),
    )
    trip_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    day: Mapped[calendar_date] = mapped_column(primary_key=True)
    from_id: Mapped[str] = mapped_column(ForeignKey("activities.id", ondelete="CASCADE"), primary_key=True, index=True)
    to_id: Mapped[str] = mapped_column(ForeignKey("activities.id", ondelete="CASCADE"), primary_key=True, index=True)
    minutes: Mapped[int]
    source: Mapped[str] = mapped_column(String(120))
    recorded_at: Mapped[datetime]
    expires_at: Mapped[datetime]
