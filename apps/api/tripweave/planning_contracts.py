from datetime import date, datetime, time
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, Field, StringConstraints, model_validator

from .feasibility import Result
from .schemas import DayFocus, Payload, Revision, ScheduleProposal
from .starter_contracts import StarterStage, StarterVariant

RunState = Literal["queued", "running", "review", "complete", "needs_input", "cancelled", "stale", "failed"]
ToolName = Literal[
    "load_run_context", "interpret_request", "model_dispatch", "load_trip_evidence", "lookup_places", "routing_evidence", "opening_evidence",
    "check_schedule", "repair_schedule", "compare_route", "build_schedule", "move_visit", "focus_day", "research_validation", "stage_proposal",
]


class PlanningRequest(Revision):
    prompt: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=400)]
    day: date | None = None
    request_key: UUID | None = None
    follow_up_to: UUID | None = None
    research: bool = False


class StarterRunRequest(Revision):
    request_key: UUID


class MoveVisit(Payload):
    name: str = Field(min_length=1, max_length=120)
    start: time | None = None
    morning: bool = False
    focus: DayFocus | None = None


class PlanningIntent(Payload):
    version: Literal[1] = 1
    action: Literal["check", "repair", "route", "build", "move", "focus"]
    day: date | None = None

    pace: Literal["standard", "relaxed"] | None = None
    move: MoveVisit | None = Field(default=None, exclude_if=lambda value: value is None)
    focus: DayFocus | None = Field(default=None, exclude_if=lambda value: value is None)

    @model_validator(mode="after")
    def route_needs_day(self):
        if self.action in {"route", "move"} and self.day is None:
            raise ValueError("This action requires one trip day.")
        if (self.action == "move") != (self.move is not None):
            raise ValueError("A move needs one named visit.")
        if (self.action == "focus") != (self.focus is not None) or (self.focus and self.focus.day != self.day):
            raise ValueError("A focus needs one trip day and at least one category.")
        return self


class Continuation(BaseModel):
    run_id: str
    intent: PlanningIntent


class ToolTrace(BaseModel):
    tool: ToolName
    outcome: Literal["ok", "needs_input", "unavailable", "proposal_ready", "failed"]
    elapsed_ms: int
    provider: str | None = None
    policy_version: str | None = None
    evidence_count: int | None = Field(default=None, ge=0)


class ModelUsage(BaseModel):
    model: str
    input_tokens: int = Field(ge=0)
    output_tokens: int = Field(ge=0)
    estimated_usd: str | None = None


class EvidenceReviewRow(BaseModel):
    kind: Literal["opening_hours", "travel_time"]
    day: date
    activity_ids: list[str]
    confidence: Literal["unknown", "estimated", "verified"]
    source: Literal["saved_estimate", "google_maps"] | None = None


class EvidenceReview(BaseModel):
    checked_at: datetime
    rows: list[EvidenceReviewRow]
    truncated: bool = False


class PlanningOutput(BaseModel):
    model_usage: ModelUsage | None = None
    intent: PlanningIntent | None = None
    check: Result | None = None
    evidence_review: EvidenceReview | None = None
    proposal: ScheduleProposal | None = None
    message: str | None = None
    variants: list[StarterVariant] = Field(default_factory=list)
    trace: list[ToolTrace] = Field(default_factory=list)


class PlanningRunView(BaseModel):
    id: str
    state: RunState
    revision: int
    prompt: str
    day: date | None
    created_at: datetime
    updated_at: datetime
    kind: Literal["command", "starter"] = "command"
    progress: list[StarterStage] = Field(default_factory=list)
    follow_up_to: str | None = None
    interpreter: Literal["local-rules-v1", "openai-structured-v1", "provider-tool-v2"] = "local-rules-v1"
    output: PlanningOutput | None = None
    applied_revision: int | None = None
    reverted_revision: int | None = None
