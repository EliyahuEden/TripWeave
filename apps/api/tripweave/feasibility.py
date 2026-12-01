from collections import defaultdict
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, time, timedelta
from typing import Generic, Literal, Mapping, TypeVar
from zoneinfo import ZoneInfo

T = TypeVar("T")
Confidence = Literal["verified", "estimated", "unknown"]
Severity = Literal["conflict", "uncertain", "preference"]


@dataclass(frozen=True)
class Fact(Generic[T]):
    value: T | None
    confidence: Confidence
    source: str
    valid_until: datetime | None = None

    def usable(self, at: datetime) -> bool:
        return (self.confidence != "unknown" and self.value is not None
                and (self.valid_until is None or at < self.valid_until))

    def verified(self, at: datetime) -> bool:
        return self.confidence == "verified" and self.usable(at)


def usable_travel(fact: Fact[int] | None, at: datetime) -> bool:
    return bool(fact and fact.usable(at) and type(fact.value) is int and 0 <= fact.value <= 1440)


@dataclass(frozen=True)
class OpeningWindow:
    start: datetime
    end: datetime


@dataclass(frozen=True)
class Stop:
    id: str
    place_id: str
    day: date
    start: time | None
    duration_minutes: int


@dataclass(frozen=True)
class Rules:
    daily_limit_minutes: int | None = None
    preferred_daily_minutes: int | None = None
    allowed_dates: frozenset[date] | None = None
    commitments: tuple[OpeningWindow, ...] = ()
    day_zones: Mapping[date, ZoneInfo] = field(default_factory=dict)

    def zone_for(self, day: date, fallback: ZoneInfo) -> ZoneInfo:
        return self.day_zones.get(day, fallback)


@dataclass(frozen=True)
class Diagnostic:
    code: str
    severity: Severity
    day: date | None = None
    activity_ids: tuple[str, ...] = ()


@dataclass(frozen=True)
class Result:
    status: Literal["feasible", "infeasible", "partially_verified"]
    diagnostics: tuple[Diagnostic, ...]


def unique_instant(day: date, wall_time: time, zone: ZoneInfo) -> datetime | None:
    wall = datetime.combine(day, wall_time)
    candidates = set()
    for fold in (0, 1):
        instant = wall.replace(tzinfo=zone, fold=fold).astimezone(UTC)
        if instant.astimezone(zone).replace(tzinfo=None) == wall:
            candidates.add(instant)
    return next(iter(candidates)) if len(candidates) == 1 else None


def validate(
    stops: tuple[Stop, ...],
    zone: ZoneInfo,
    *,
    at: datetime,
    openings: Mapping[tuple[str, date], Fact[tuple[OpeningWindow, ...]]] | None = None,
    travel: Mapping[tuple[str, str, date], Fact[int]] | None = None,
    locks: tuple[Stop, ...] = (),
    rules: Rules = Rules(),
) -> Result:
    diagnostics: list[Diagnostic] = []
    openings = openings or {}
    travel = travel or {}
    by_day: dict[date, list[Stop]] = defaultdict(list)
    by_id = {stop.id: stop for stop in stops}
    for lock in locks:
        if by_id.get(lock.id) != lock:
            diagnostics.append(Diagnostic("locked_activity_changed", "conflict", lock.day, (lock.id,)))
    if any(window.end > next_window.start for window, next_window in
           zip(rules.commitments, rules.commitments[1:])):
        diagnostics.append(Diagnostic("fixed_commitments_overlap", "conflict"))
    if not stops:
        diagnostics.append(Diagnostic("empty_itinerary", "uncertain"))
    for stop in stops:
        by_day[stop.day].append(stop)
    latest_previous = None
    for day, ordered in sorted(by_day.items()):
        local_zone = rules.zone_for(day, zone)
        if rules.allowed_dates is not None and day not in rules.allowed_dates:
            diagnostics.append(Diagnostic("outside_trip_dates", "conflict", day))
        total = sum(stop.duration_minutes for stop in ordered if stop.start is not None)
        if rules.daily_limit_minutes is not None and total > rules.daily_limit_minutes:
            diagnostics.append(Diagnostic("daily_limit_exceeded", "conflict", day))
        if rules.preferred_daily_minutes is not None and total > rules.preferred_daily_minutes:
            diagnostics.append(Diagnostic("pace_preference_exceeded", "preference", day))

        intervals: dict[str, tuple[datetime, datetime]] = {}
        for stop in ordered:
            ids = (stop.id,)
            if stop.duration_minutes <= 0:
                diagnostics.append(Diagnostic("invalid_duration", "conflict", day, ids))
                continue
            if stop.start is None:
                diagnostics.append(Diagnostic("start_unknown", "uncertain", day, ids))
                continue
            start = unique_instant(day, stop.start, local_zone)
            if start is None:
                diagnostics.append(Diagnostic("local_time_ambiguous_or_missing", "conflict", day, ids))
                continue
            end = start + timedelta(minutes=stop.duration_minutes)
            intervals[stop.id] = (start, end)
            if any(start < window.end and end > window.start for window in rules.commitments):
                diagnostics.append(Diagnostic("overlaps_fixed_commitment", "conflict", day, ids))
            if (end - timedelta(microseconds=1)).astimezone(local_zone).date() != day:
                diagnostics.append(Diagnostic("activity_past_day_end", "conflict", day, ids))
            opening = openings.get((stop.place_id, day))
            if opening is None or not opening.verified(at):
                diagnostics.append(Diagnostic("opening_hours_unverified", "uncertain", day, ids))
            if opening is not None and opening.usable(at) and not any(
                window.start <= start and end <= window.end for window in opening.value or ()
            ):
                diagnostics.append(Diagnostic(
                    "outside_opening_hours" if opening.verified(at) else "outside_estimated_hours",
                    "conflict" if opening.verified(at) else "uncertain", day, ids,
                ))

        by_start = sorted(intervals, key=lambda activity_id: intervals[activity_id][0])
        if by_start and latest_previous is not None and intervals[by_start[0]][0] < latest_previous[0]:
            diagnostics.append(Diagnostic("cross_day_order", "conflict", day, (latest_previous[1], by_start[0])))
        latest_end = None
        for activity_id in by_start:
            start, end = intervals[activity_id]
            if latest_end is not None and intervals[latest_end][1] > start:
                diagnostics.append(Diagnostic("overlap", "conflict", day, (latest_end, activity_id)))
            if latest_end is None or intervals[latest_end][1] < end:
                latest_end = activity_id
        if latest_end is not None and (latest_previous is None or latest_previous[0] < intervals[latest_end][1]):
            latest_previous = (intervals[latest_end][1], latest_end)
        timed = [stop for stop in ordered if stop.id in intervals]
        for first, second in zip(timed, timed[1:]):
            if intervals[second.id][0] < intervals[first.id][0]:
                diagnostics.append(Diagnostic("timeline_out_of_order", "conflict", day, (first.id, second.id)))

        stops_by_id = {stop.id: stop for stop in timed}
        for first_id, second_id in zip(by_start, by_start[1:]):
            first, second = stops_by_id[first_id], stops_by_id[second_id]
            ids = (first_id, second_id)
            first_interval, second_interval = intervals[first_id], intervals[second_id]
            if first.place_id == second.place_id:
                continue
            leg = travel.get((first.place_id, second.place_id, day))
            if not usable_travel(leg, at):
                leg = None
            if leg is None or not leg.verified(at):
                diagnostics.append(Diagnostic("travel_time_unverified", "uncertain", day, ids))
            if leg is not None and leg.usable(at):
                if first_interval[1] + timedelta(minutes=leg.value) > second_interval[0]:
                    diagnostics.append(Diagnostic(
                        "insufficient_travel_time" if leg.verified(at) else "insufficient_estimated_travel_time",
                        "conflict" if leg.verified(at) else "uncertain", day, ids,
                    ))

    status = "feasible"
    if any(item.severity == "conflict" for item in diagnostics):
        status = "infeasible"
    elif any(item.severity == "uncertain" for item in diagnostics):
        status = "partially_verified"
    return Result(status, tuple(diagnostics))
