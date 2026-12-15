from datetime import date, datetime, time
from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints

from .schemas import Category, Payload, Revision

MemberRole = Literal["editor", "viewer"]
Token = Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{64}$")]


class LinkToken(Payload):
    token: Token


class RoleChange(Revision):
    role: MemberRole


class InviteCreate(Payload):
    role: MemberRole


class HistoryEvent(BaseModel):
    revision: int
    action: str
    actor: str
    recorded_at: datetime
    detail: str | None = Field(default=None, exclude_if=lambda value: value is None)  # which stops, when it can be told


class MemberView(BaseModel):
    id: str
    email: str | None
    role: Literal["owner", "editor", "viewer"]


class InvitationView(BaseModel):
    id: str
    role: MemberRole
    expires_at: datetime


class CreatedInvitation(InvitationView):
    token: Token


class InvitationPreview(BaseModel):
    trip_name: str
    role: MemberRole
    expires_at: datetime


class JoinedTrip(BaseModel):
    trip_id: str


class SharedView(BaseModel):
    published_at: datetime


class CreatedShare(SharedView):
    token: Token


class TripState(BaseModel):
    revision: int
    role: Literal["owner", "editor", "viewer"]


class CollaborationView(BaseModel):
    members: list[MemberView]
    invitations: list[InvitationView]
    share: SharedView | None
    revision: int


class PublicStop(BaseModel):
    day: date
    name: str
    category: Category
    duration_minutes: int
    start_time: time | None
    unresolved_start: bool = False


class PublicItinerary(SharedView):
    name: str
    destinations: list[str]
    start_date: date
    end_date: date
    timezone: str
    activities: list[PublicStop]
    day_timezones: dict[date, str] = Field(default_factory=dict)
    placeholder_dates: bool = False
