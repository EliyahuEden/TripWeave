from datetime import date
from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints

from .feasibility import Result
from .schemas import Category, Name, Payload, PlaceInput, Revision, TripView

StarterPace = Literal["balanced", "relaxed", "active"]
StarterStage = Literal["read_brief", "find_sample_places", "build_drafts", "validate_drafts"]


class DraftPlace(PlaceInput):
    destination: Name
    duration_minutes: int = Field(ge=5, le=240)
    article_id: int | None = Field(default=None, gt=0, lt=2**31)


class StarterBrief(Payload):
    pace: StarterPace = "balanced"
    travelers: int = Field(default=2, ge=1, le=20)
    protect_arrival: bool = False
    interests: list[Category] = Field(default_factory=list, max_length=6)
    must_visit: list[str] = Field(default_factory=list, max_length=3)
    notes: Annotated[str, StringConstraints(strip_whitespace=True, max_length=600)] = ""  # as long as a trip request
    places: list[DraftPlace] = Field(default_factory=list, max_length=30)


class StarterBriefUpdate(Revision, StarterBrief):
    pass


class StarterBriefView(BaseModel):
    revision: int
    brief: StarterBrief | None


class DraftVisit(BaseModel):
    catalog_id: str
    name: str
    day: date
    duration_minutes: int
    reason: Literal["must_visit", "interest", "catalog"]
    destination: Name | None = None
    place: DraftPlace | None = None


class StarterVariant(BaseModel):
    id: str
    pace: StarterPace
    visits: list[DraftVisit]
    result: Result
    applied_revision: int | None = None
    reverted_revision: int | None = None


class ApproveDraftVisit(Revision):
    catalog_id: str = Field(min_length=1, max_length=50)
    day: date


class ApprovedVisit(BaseModel):
    trip: TripView
    proposal_id: str
