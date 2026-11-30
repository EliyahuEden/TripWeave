from datetime import date
from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints

from .feasibility import Result
from .schemas import Category, Payload, Revision

StarterPace = Literal["balanced", "relaxed", "active"]
StarterStage = Literal["read_brief", "find_sample_places", "build_drafts", "validate_drafts"]


class StarterBrief(Payload):
    pace: StarterPace = "balanced"
    travelers: int = Field(default=2, ge=1, le=20)
    protect_arrival: bool = False
    interests: list[Category] = Field(default_factory=list, max_length=6)
    must_visit: list[str] = Field(default_factory=list, max_length=3)
    notes: Annotated[str, StringConstraints(strip_whitespace=True, max_length=400)] = ""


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


class StarterVariant(BaseModel):
    id: str
    pace: StarterPace
    visits: list[DraftVisit]
    result: Result
    applied_revision: int | None = None
    reverted_revision: int | None = None
