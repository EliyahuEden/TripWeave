from datetime import date, datetime
from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints, model_validator

from .feasibility import Result
from .schemas import Payload, Revision, ScheduleProposal

RunState = Literal["queued", "running", "review", "complete", "needs_input", "cancelled", "stale", "failed"]
ToolName = Literal["interpret_request", "load_trip_evidence", "check_schedule", "repair_schedule", "compare_route"]


class PlanningRequest(Revision):
    prompt: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=400)]
    day: date | None = None


class PlanningIntent(Payload):
    version: Literal[1] = 1
    action: Literal["check", "repair", "route"]
    day: date | None = None

    @model_validator(mode="after")
    def route_needs_day(self):
        if self.action == "route" and self.day is None:
            raise ValueError("Route comparison requires one trip day.")
        return self


class ToolTrace(BaseModel):
    tool: ToolName
    outcome: Literal["ok", "needs_input", "unavailable", "proposal_ready", "failed"]
    elapsed_ms: int


class PlanningOutput(BaseModel):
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
    interpreter: Literal["local-rules-v1"] = "local-rules-v1"
    output: PlanningOutput | None = None
    applied_revision: int | None = None
