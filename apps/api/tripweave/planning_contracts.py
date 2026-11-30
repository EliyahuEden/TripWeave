from datetime import date, datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, Field, StringConstraints, model_validator

from .feasibility import Result
from .schemas import Payload, Revision, ScheduleProposal

RunState = Literal["queued", "running", "review", "complete", "needs_input", "cancelled", "stale", "failed"]
ToolName = Literal[
    "interpret_request", "model_dispatch", "load_trip_evidence", "lookup_places", "routing_evidence", "opening_evidence",
    "check_schedule", "repair_schedule", "compare_route", "build_schedule", "research_validation", "stage_proposal",
]


class PlanningRequest(Revision):
    prompt: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=400)]
    day: date | None = None
    request_key: UUID | None = None
    research: bool = False


class PlanningIntent(Payload):
    version: Literal[1] = 1
    action: Literal["check", "repair", "route", "build"]
    day: date | None = None

    pace: Literal["standard", "relaxed"] | None = None

    @model_validator(mode="after")
    def route_needs_day(self):
        if self.action == "route" and self.day is None:
            raise ValueError("Route comparison requires one trip day.")
        return self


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


class PlanningOutput(BaseModel):
    model_usage: ModelUsage | None = None
    intent: PlanningIntent | None = None
    check: Result | None = None
    proposal: ScheduleProposal | None = None
    message: str | None = None
    trace: list[ToolTrace] = Field(default_factory=list)


class PlanningRunView(BaseModel):
    id: str
    state: RunState
    revision: int
    prompt: str
    day: date | None
    created_at: datetime
    updated_at: datetime
    interpreter: Literal["local-rules-v1", "openai-structured-v1", "provider-tool-v2"] = "local-rules-v1"
    output: PlanningOutput | None = None
    applied_revision: int | None = None
    reverted_revision: int | None = None
