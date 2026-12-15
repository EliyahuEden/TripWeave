from datetime import date, datetime, time
from typing import Annotated, Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import BaseModel, ConfigDict, EmailStr, Field, StringConstraints, field_validator, model_validator

from .feasibility import Result

Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
Category = Literal["Sightseeing", "Food", "Nature", "Culture", "Stay", "Shopping", "Airport", "Train station", "Other"]


class Payload(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Credentials(Payload):
    email: EmailStr
    password: str = Field(min_length=10, max_length=128)


class TripPreferences(Payload):
    origin: str = Field(default="", max_length=120)
    companions: Literal["", "Solo", "Couple", "Family", "Friends"] = ""
    accommodation: Literal["", "Hotel", "Apartment", "Hostel"] = ""
    rhythm: Literal["", "Early starts", "Later starts", "Flexible"] = ""
    budget: str = Field(default="", max_length=120)
    instructions: str = Field(default="", max_length=600)
    pace: Literal["", "balanced", "relaxed", "active"] = ""
    interests: list[Category] = Field(default_factory=list, max_length=6)
    themes: list[Literal["Christmas markets", "Nightlife", "Adventure", "Relaxation", "Entertainment", "Scenic views", "Day trips"]] = Field(
        default_factory=list, max_length=6, exclude_if=lambda value: not value,
    )
    flexible_month: str | None = Field(default=None, pattern=r"^[0-9]{4}-(0[1-9]|1[0-2])$")


class TripInput(Payload):
    name: Name
    destinations: list[Name] = Field(min_length=1, max_length=10)
    start_date: date
    end_date: date
    timezone: str = Field(min_length=1, max_length=80)
    preferences: TripPreferences | None = None

    @field_validator("timezone")
    @classmethod
    def valid_zone(cls, value: str) -> str:
        try:
            ZoneInfo(value)
        except (ZoneInfoNotFoundError, ValueError) as exc:
            raise ValueError("Use an IANA timezone such as Asia/Shanghai.") from exc
        return value

    @model_validator(mode="after")
    def valid_dates(self):
        if not 0 <= (self.end_date - self.start_date).days < 60:
            raise ValueError("Choose an ordered date range of 1 to 60 days.")
        return self


class Revision(Payload):
    revision: int = Field(gt=0)


class TripUpdate(TripInput, Revision):
    pass


class PlaceInput(Payload):
    name: Name
    category: Category = "Other"
    latitude: float | None = Field(default=None, ge=-90, le=90, allow_inf_nan=False)
    longitude: float | None = Field(default=None, ge=-180, le=180, allow_inf_nan=False)
    provider_place_id: str | None = Field(default=None, min_length=1, max_length=300, pattern=r"^[A-Za-z0-9_-]+$")

    @model_validator(mode="after")
    def complete_coordinates(self):
        if (self.latitude is None) != (self.longitude is None):
            raise ValueError("Supply both coordinates or leave both blank.")
        return self


class ActivityDetails(Payload):
    duration_minutes: int = Field(ge=1, le=1440)
    start_time: time | None = None
    locked: bool = False
    notes: str = Field(default="", max_length=2000)

    @model_validator(mode="after")
    def valid_time(self):
        if self.locked and self.start_time is None:
            raise ValueError("Set a start time before locking an activity.")
        if self.start_time is not None and (
            self.start_time.tzinfo is not None or self.start_time.second or self.start_time.microsecond
        ):
            raise ValueError("Use a local start time to minute precision.")
        return self


class ActivityCreate(ActivityDetails, Revision):
    day: date
    place: PlaceInput | None = None
    sample_id: str | None = None

    @model_validator(mode="after")
    def one_place(self):
        if (self.place is None) == (self.sample_id is None):
            raise ValueError("Choose a sample place or enter a manual place.")
        return self


class ActivityUpdate(ActivityDetails, Revision):
    pass


class ActivityLocation(Revision):
    latitude: float = Field(ge=-90, le=90, allow_inf_nan=False)
    longitude: float = Field(ge=-180, le=180, allow_inf_nan=False)
    provider_place_id: str | None = Field(default=None, min_length=1, max_length=300, pattern=r"^[A-Za-z0-9_-]+$")


class MoveActivity(Revision):
    day: date
    position: int = Field(ge=0)


class CopyTrip(Payload):
    name: Name
    start_date: date


class CopyDay(Revision):
    target_trip_id: str = Field(min_length=1, max_length=36)
    target_day: date


class DelayDay(Revision):
    from_id: str
    minutes: int = Field(ge=5, le=180)


class SwapDays(Revision):
    first: date
    second: date


class Identity(BaseModel):
    email: str | None
    verification_required: bool = False


class AccountEmail(Payload):
    email: EmailStr


class PasswordReset(Payload):
    token: Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{64}$")]
    password: str = Field(min_length=10, max_length=128)


class TripSummary(BaseModel):
    id: str
    name: str
    destinations: list[str]
    start_date: date
    end_date: date
    timezone: str
    revision: int
    sample: bool
    archived: bool
    role: Literal["owner", "editor", "viewer"]
    daily_limit_minutes: int | None = None
    preferred_daily_minutes: int | None = None
    # The app chose these dates for a flexible request; left out once the traveller has chosen.
    placeholder_dates: bool = Field(default=False, exclude_if=lambda value: not value)


class TripCard(TripSummary):
    """A trip in the My trips list, with how full it is and when it last changed."""
    place_count: int = 0
    updated_at: str | None = None


class PlaceView(PlaceInput):
    source: Literal["sample", "manual"]
    provider_place_id: str | None = Field(default=None, exclude_if=lambda value: value is None)
    hours_status: Literal["unknown", "estimated", "stale"] = "unknown"
    recorded_at: str | None = None
    typical_hours: str | None = Field(default=None, exclude_if=lambda value: value is None)
    price_level: int | None = Field(default=None, exclude_if=lambda value: value is None)


class ActivityView(ActivityDetails):
    id: str
    day: date
    position: int
    place: PlaceView


class TripStage(Payload):
    destination: Name
    start_date: date
    end_date: date
    kind: Literal["stay", "travel", "rest"] = "stay"
    timezone: str | None = Field(default=None, min_length=1, max_length=80)
    notes: Annotated[str, StringConstraints(strip_whitespace=True, max_length=300)] = ""


    @field_validator("timezone")
    @classmethod
    def valid_stage_timezone(cls, value: str | None):
        return TripInput.valid_zone(value) if value is not None else None


class TripStagesUpdate(Revision):
    stages: list[TripStage] = Field(max_length=60)


class TripNotesUpdate(Revision):
    notes: Annotated[str, StringConstraints(strip_whitespace=True, max_length=2000)]


class ChooseDates(Revision):
    start_date: date


class Retimed(BaseModel):
    activity_id: str
    name: str
    old_start_time: time
    start_time: time


class TripView(TripSummary):
    preferences: TripPreferences | None = None
    stages: list[TripStage] = Field(default_factory=list)
    activity_starts: dict[str, datetime] = Field(default_factory=dict)
    activities: list[ActivityView]
    notes: str = ""
    travel_time_status: Literal["unknown", "estimated", "partially_estimated", "stale"] = "unknown"
    # Set only by a move: the times it changed to keep the day in order, or why it left them as they were.
    retimed: list[Retimed] | None = Field(default=None, exclude_if=lambda value: value is None)
    time_note: str | None = Field(default=None, exclude_if=lambda value: value is None)


class SamplePlace(PlaceInput):
    id: str
    duration_minutes: int


class DayFocus(Payload):
    day: date
    categories: list[Category] = Field(min_length=1, max_length=4)


class ScheduleChange(BaseModel):
    activity_id: str
    old_start_time: time | None
    start_time: time | None
    old_position: int
    position: int
    old_day: date | None = Field(default=None, exclude_if=lambda value: value is None)
    day: date | None = Field(default=None, exclude_if=lambda value: value is None)
    focus: DayFocus | None = Field(default=None, exclude_if=lambda value: value is None)


class PlanningLimits(Revision):
    daily_limit_minutes: int | None = Field(default=None, ge=1, le=1440)
    preferred_daily_minutes: int | None = Field(default=None, ge=1, le=1440)

    @model_validator(mode="after")
    def preferred_within_limit(self):
        if (self.daily_limit_minutes is not None and self.preferred_daily_minutes is not None
                and self.preferred_daily_minutes > self.daily_limit_minutes):
            raise ValueError("The preferred duration must fit within the daily limit.")
        return self


class EstimateInput(Revision):
    source: Name


class HoursInput(EstimateInput):
    opens_at: time | None
    closes_at: time | None

    @model_validator(mode="after")
    def valid_window(self):
        times = (self.opens_at, self.closes_at)
        if self.opens_at is None and self.closes_at is None:
            return self
        if (any(value is None or value.tzinfo is not None or value.second or value.microsecond for value in times)
                or self.opens_at >= self.closes_at):
            raise ValueError("Enter a same-day opening window in local time, or mark the place closed.")
        return self


class TransitInput(EstimateInput):
    minutes: int = Field(ge=0, le=1440)


class EstimateView(BaseModel):
    source: str
    recorded_at: datetime
    expires_at: datetime
    status: Literal["estimated", "stale"]


class HoursView(EstimateView):
    activity_id: str
    opens_at: time | None
    closes_at: time | None


class TransitView(EstimateView):
    from_id: str
    to_id: str
    minutes: int


class EvidenceView(BaseModel):
    hours: list[HoursView]
    transit: list[TransitView]


class SchedulePreview(Revision):
    route_day: date | None = None


class CompareSavedDay(Revision):
    day: date


class AppliedSchedule(Revision):
    id: str


class RouteComparison(BaseModel):
    day: date
    before_minutes: int
    after_minutes: int
    estimated: bool


class ScheduleProposal(BaseModel):
    id: str | None = None
    revision: int
    result: Result
    changes: list[ScheduleChange]
    unscheduled_ids: list[str] = Field(default_factory=list)
    route: RouteComparison | None = None
    route_source: str | None = None
    unavailable: Literal["missing_travel", "missing_starts", "route_too_large", "no_improvement", "protected_day"] | None = None


class SavedDayOption(BaseModel):
    paces: list[Literal["standard", "relaxed"]]
    proposal: ScheduleProposal
