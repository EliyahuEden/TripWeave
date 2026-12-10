"""Compare city orders using saved estimates and look up routed options for a city pair."""

import hashlib
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from functools import lru_cache
from secrets import token_urlsafe
from typing import Annotated, Literal, Sequence
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from pydantic import BaseModel, Field, StringConstraints, model_validator
from sqlalchemy import select
from sqlalchemy.orm import Session
from zoneinfo import ZoneInfo

from . import city_index, day_routes, trips
from .feasibility import unique_instant
from .models import Activity, Trip, TripCommitment
from .provider_http import ProviderUnavailable
from .schemas import Name, Payload, Revision

Mode = Literal["train", "flight", "road", "ferry", "other", "transit"]
Routes = dict[tuple[str, str], "Estimate"]
MAX_OPTIONS = 3
MAX_AGE = timedelta(days=90)


class EstimateInput(Payload):
    origin: Name
    destination: Name
    mode: Mode
    minutes: int = Field(strict=True, ge=1, le=10_080)
    source: Name
    checked_on: date
    valid_through: date

    @model_validator(mode="after")
    def ordered_dates_and_direction(self):
        if self.origin == self.destination or not timedelta(0) <= self.valid_through - self.checked_on <= MAX_AGE:
            raise ValueError("Choose different cities and a validity window of at most 90 days.")
        return self


class Estimate(EstimateInput):
    recorded_at: datetime
    directions_url: str | None = Field(default=None, exclude_if=lambda value: value is None)

    def key(self):
        return self.origin, self.destination, self.mode


class EvidenceUpdate(Revision):
    estimates: list[EstimateInput] = Field(max_length=180)


class EstimateView(Estimate):
    status: Literal["estimated", "stale"]


class EvidenceView(BaseModel):
    revision: int
    estimates: list[EstimateView]


class CityRoutesInput(Payload):
    origin: Name
    destination: Name
    day: date
    departure_time: time = time(12)


def resolve_city(name: str) -> tuple[day_routes.Stop, ZoneInfo] | None:
    _, matches = city_index.matching(name, exact=True)
    cities = {entry.id: entry for entry in matches}
    if len(cities) != 1:
        return None
    city = next(iter(cities.values()))
    return day_routes.Stop(id=name, latitude=city.latitude, longitude=city.longitude), ZoneInfo(city.zone)


def city_route_pair(request: CityRoutesInput, destinations: list[str]) -> tuple[list[day_routes.Stop], ZoneInfo]:
    if request.origin == request.destination or not {request.origin, request.destination} <= set(destinations):
        raise HTTPException(422, "Choose two different cities in this trip.")
    points = []
    zones = []
    for name in (request.origin, request.destination):
        resolved = resolve_city(name)
        if resolved is None:
            raise HTTPException(422, f"Add the region or country for {name} so we can find the right city.")
        point, zone = resolved
        zones.append(zone)
        points.append(point)
    departs = unique_instant(request.day, request.departure_time, zones[0])
    if departs is None:
        raise HTTPException(422, "Choose a different departure time. This time is ambiguous or does not occur.")
    points[0].departs = departs
    return points, zones[0]


class Criteria(Payload):
    mode: Mode | None = None
    keep_endpoints: bool = True


class ReviewInput(Revision, Criteria):
    include_live_estimates: bool = False


class ApplyOrder(ReviewInput):
    order_id: Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{64}$")]
    research_id: Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_-]{22}$")] | None = None


class Leg(BaseModel):
    origin: str
    destination: str
    status: Literal["estimated", "stale", "unknown"]
    evidence: Estimate | None = None


class RouteOrder(BaseModel):
    id: str
    cities: list[str]
    total_minutes: int
    legs: list[Estimate]


class Review(BaseModel):
    revision: int
    baseline: list[Leg]
    baseline_minutes: int | None
    alternatives: list[RouteOrder]
    can_apply: bool
    research_id: str | None = Field(default=None, exclude_if=lambda value: value is None)
    live_message: str | None = Field(default=None, exclude_if=lambda value: value is None)


@dataclass(frozen=True)
class LiveResearch:
    estimates: list[Estimate]
    message: str


def research(provider: day_routes.RoutesProvider, destinations: list[str], day: date, mode: Mode | None,
             now: datetime, charge, leaves_on: dict[tuple[str, str], date] | None = None) -> LiveResearch:
    """Live estimates between every pair of cities. `leaves_on` gives the travel day of the planned moves, so their
    Google Maps links open at the same 09:00 departure a transfer block uses instead of "leave now"."""
    modes: list[tuple[Mode, day_routes.Mode]] = [("transit", "transit"), ("road", "drive")]
    selected = [(kind, method) for kind, method in modes if mode is None or mode == kind]
    if not selected:
        return LiveResearch([], "Google Maps estimates are available here for road and public transit.")
    if not 2 <= len(destinations) <= 10:
        return LiveResearch([], "Live comparisons cover trips with 2 to 10 cities.")
    cities = [resolved for name in destinations if (resolved := resolve_city(name)) is not None]
    if len(cities) < 2:
        return LiveResearch([], "Add regions or countries to ambiguous city names to check live estimates.")
    points = {point.id: point for point, _ in cities}
    departs, _ = day_routes.departure(day, time(12), cities[0][1], now)
    estimates = []
    failure = None
    for kind, method in selected:
        try:
            matrix = day_routes.intercity_matrix(provider, list(points.values()), method,
                                                departs if method == "transit" else None, charge)
        except ProviderUnavailable as exc:
            failure = exc
            continue
        for (origin, destination), minutes in matrix.items():
            estimates.append(Estimate(origin=origin, destination=destination, mode=kind, minutes=minutes,
                                      source=provider.name, checked_on=now.date(), valid_through=now.date(),
                                      recorded_at=now, directions_url=day_routes.directions_url(
                                          points[origin], points[destination], method,
                                          _leaves(leaves_on, origin, destination))))
    if not estimates:
        if failure is not None:
            raise failure
        return LiveResearch([], "Google Maps found no routes for these cities and modes.")
    message = "Google Maps estimates use city centers and a representative departure."
    if failure is not None or len(cities) < len(destinations):
        message += " Some routes could not be checked."
    return LiveResearch(estimates, message)


def _leaves(leaves_on: dict[tuple[str, str], date] | None, origin: str, destination: str) -> datetime | None:
    day = (leaves_on or {}).get((origin, destination))
    return datetime.combine(day, DEPART_AT) if day else None


def move_days(trip: Trip, destinations: list[str]) -> dict[tuple[str, str], date]:
    """The day the traveller moves between consecutive cities: the next stay's first day, from saved stages or an even split."""
    if trip.start_date is None or trip.end_date is None:
        return {}
    saved = sorted((stage for stage in trip.stages or [] if stage.get("kind", "stay") == "stay"), key=lambda stage: stage["start_date"])
    if saved and [stage["destination"] for stage in saved] == destinations:
        starts = [date.fromisoformat(str(stage["start_date"])) for stage in saved]
    elif not saved and (ranges := split_days(trip.start_date, trip.end_date, destinations)):
        starts = [first for first, _ in ranges]
    else:
        return {}
    return {(before, after): starts[index + 1] for index, (before, after) in enumerate(zip(destinations, destinations[1:]))}


def store_research(trip_id: str, revision: int, actor_id: str, result: LiveResearch) -> str:
    token = token_urlsafe(16)
    day_routes.cache.put(("intercity-review", trip_id, revision, actor_id, token), result.estimates)
    return token


def load_research(trip_id: str, revision: int, actor_id: str, token: str) -> list[Estimate]:
    estimates = day_routes.cache.get(("intercity-review", trip_id, revision, actor_id, token))
    if estimates is None:
        raise HTTPException(409, "Live route estimates expired. Compare city orders again.")
    return estimates


def eligible(destinations: list[str]) -> bool:
    return len(destinations) > 1 and len({name.casefold() for name in destinations}) == len(destinations)


def keep_for_destinations(rows: list[dict] | None, destinations: list[str]) -> list[dict]:
    names = set(destinations)
    return [row for row in rows or [] if row["origin"] in names and row["destination"] in names]


def read(trip: Trip, destinations: list[str]) -> list[Estimate]:
    return [Estimate.model_validate(row) for row in keep_for_destinations(trip.intercity_estimates, destinations)]


def view(trip: Trip, destinations: list[str], today: date) -> EvidenceView:
    return EvidenceView(
        revision=trip.revision,
        estimates=[EstimateView(**item.model_dump(), status="estimated" if item.checked_on <= today <= item.valid_through else "stale")
                   for item in read(trip, destinations)],
    )


def replace_evidence(db: Session, trip: Trip, user_id: str, destinations: list[str], data: EvidenceUpdate, at: datetime):
    if not eligible(destinations):
        raise HTTPException(422, "Use at least two distinct destination names.")
    names = set(destinations)
    previous = {item.key(): item for item in read(trip, destinations)}
    replacement = {}
    for item in data.estimates:
        key = item.origin, item.destination, item.mode
        if item.origin not in names or item.destination not in names:
            raise HTTPException(422, "Choose cities from this trip.")
        if key in replacement:
            raise HTTPException(422, "Save one estimate per direction and travel mode.")
        if item.checked_on > at.date():
            raise HTTPException(422, "The source check date cannot be in the future.")
        old = previous.get(key)
        values = item.model_dump()
        replacement[key] = old if old and old.model_dump(exclude={"recorded_at"}) == values else Estimate(**values, recorded_at=at)
    trips.bump(db, trip, data.revision, user_id, "trip.intercity_evidence_updated")
    trip.intercity_estimates = [item.model_dump(mode="json") for item in replacement.values()]


def route_orders(destinations: Sequence[str], current: Routes, keep_endpoints: bool) -> list[RouteOrder]:
    """Return the best distinct alternatives, with deterministic tie-breaking and no inferred legs."""
    count = len(destinations)
    if count < 2:
        return []
    all_visited = (1 << count) - 1
    last = count - 1
    baseline = tuple(range(count))

    @lru_cache
    def suffix(visited: int, previous: int) -> list[tuple[int, tuple[int, ...]]]:
        if visited == all_visited:
            return [(0, ())]
        options = []
        for index, city in enumerate(destinations):
            next_visited = visited | (1 << index)
            if next_visited == visited or (keep_endpoints and index == last and next_visited != all_visited):
                continue
            edge = None if previous < 0 else current.get((destinations[previous], city))
            if previous >= 0 and edge is None:
                continue
            for minutes, tail in suffix(next_visited, index):
                options.append((minutes + (edge.minutes if edge else 0), (index, *tail)))
        return sorted(options)[:MAX_OPTIONS + 1]

    candidates = suffix(1, 0) if keep_endpoints else suffix(0, -1)
    alternatives = []
    for minutes, path in candidates:
        order = (0, *path) if keep_endpoints else path
        if order == baseline:
            continue
        cities = [destinations[index] for index in order]
        legs = [current[(a, b)] for a, b in zip(cities, cities[1:])]
        signature = "|".join(leg.model_dump_json() for leg in legs).encode()
        alternatives.append(RouteOrder(id=hashlib.sha256(signature).hexdigest(),
                                       cities=cities, total_minutes=minutes, legs=legs))
    return alternatives[:MAX_OPTIONS]


def require_review(trip: Trip, destinations: list[str], revision: int):
    if trip.revision != revision:
        raise HTTPException(409, "Trip changed. Reload before comparing routes.")
    if not eligible(destinations):
        raise HTTPException(422, "Use at least two distinct destination names.")


def compare(db: Session, trip: Trip, role: str, destinations: list[str], options: ReviewInput,
            today: date, live: Sequence[Estimate] = ()) -> Review:
    require_review(trip, destinations, options.revision)
    current: Routes = {}
    stale = set()
    saved = read(trip, destinations)
    current_saved = {item.key() for item in saved if item.checked_on <= today <= item.valid_through}
    estimates = sorted([*saved, *(item for item in live if item.key() not in current_saved)],
                       key=lambda item: (item.minutes, item.mode))
    for item in estimates:
        if options.mode and item.mode != options.mode:
            continue
        key = item.origin, item.destination
        if item.checked_on <= today <= item.valid_through:
            current.setdefault(key, item)
        else:
            stale.add(key)

    baseline = []
    for key in zip(destinations, destinations[1:]):
        item = current.get(key)
        status = "estimated" if item else "stale" if key in stale else "unknown"
        baseline.append(Leg(origin=key[0], destination=key[1], status=status, evidence=item))
    baseline_minutes = sum(leg.evidence.minutes for leg in baseline if leg.evidence) if all(leg.evidence for leg in baseline) else None
    alternatives = route_orders(destinations, current, options.keep_endpoints)
    can_apply = role != "viewer" and not trip.archived and not trip.stages and not any(
        db.scalar(select(model.id).where(model.trip_id == trip.id).limit(1)) for model in (Activity, TripCommitment)
    )
    if db.scalar(select(Trip.revision).where(Trip.id == trip.id)) != options.revision:
        raise HTTPException(409, "Trip changed. Reload before comparing routes.")
    return Review(revision=trip.revision, baseline=baseline, baseline_minutes=baseline_minutes,
                  alternatives=alternatives, can_apply=can_apply)


# ---------------------------------------------------------------- dated transfer blocks

DEPART_AT = time(9, 0)


class TransferInput(Revision):
    mode: Mode | None = None
    confirm_dates: bool = False


class PlannedStage(BaseModel):
    destination: str
    start_date: date
    end_date: date
    timezone: str


class PlannedTransfer(BaseModel):
    origin: str
    destination: str
    mode: Mode
    minutes: int
    source: str
    day: date
    depart: time
    arrive_day: date
    arrive: time
    origin_zone: str
    destination_zone: str
    reserved: bool = False  # a fixed transfer between these cities is already saved, so it is kept as it is


class TransferPlan(BaseModel):
    revision: int
    stages: list[PlannedStage] = []
    transfers: list[PlannedTransfer] = []
    changes_dates: bool = False  # true when the stage dates are new: the traveller must confirm them
    can_apply: bool = False
    message: str | None = None


def split_days(start: date, end: date, cities: list[str]) -> list[tuple[date, date]] | None:
    """Even day ranges per city, longer stays first; None when the trip has fewer days than cities."""
    days = (end - start).days + 1
    if days < len(cities):
        return None
    base, extra = divmod(days, len(cities))
    ranges, first = [], start
    for index in range(len(cities)):
        last = first + timedelta(days=base + (1 if index < extra else 0) - 1)
        ranges.append((first, last))
        first = last + timedelta(days=1)
    return ranges


def plan_transfers(db: Session, trip: Trip, role: str, destinations: list[str], options: TransferInput,
                   today: date, zone_of) -> TransferPlan:
    """Stages and a dated transfer block between each pair of consecutive cities, from current estimates.

    Saved stages keep their dates. Dates are only proposed when none exist, and need `confirm_dates` to be saved.
    """
    def refuse(message: str) -> TransferPlan:
        return TransferPlan(revision=trip.revision, message=message)

    if trip.revision != options.revision:
        raise HTTPException(409, "Trip changed. Reload before planning transfers.")
    if not eligible(destinations):
        return refuse("Add at least two different destinations first.")
    if trip.start_date is None or trip.end_date is None:
        return refuse("Set the trip dates first.")
    saved = [stage for stage in trip.stages or [] if stage.get("kind", "stay") == "stay"]
    if saved:
        names = [stage["destination"] for stage in sorted(saved, key=lambda stage: stage["start_date"])]
        if names != destinations:
            return refuse("Your saved stages are in a different order from the destinations. Update the stages first.")
        stages = [PlannedStage(destination=stage["destination"], start_date=stage["start_date"], end_date=stage["end_date"],
                               timezone=stage.get("timezone") or zone_of(stage["destination"]))
                  for stage in sorted(saved, key=lambda stage: stage["start_date"])]
    else:
        ranges = split_days(trip.start_date, trip.end_date, destinations)
        if ranges is None:
            return refuse("The trip has fewer days than cities. Add days or remove a city.")
        stages = [PlannedStage(destination=city, start_date=first, end_date=last, timezone=zone_of(city))
                  for city, (first, last) in zip(destinations, ranges)]
    current: dict[tuple[str, str], Estimate] = {}
    for item in sorted(read(trip, destinations), key=lambda item: (item.minutes, item.mode)):
        if (not options.mode or item.mode == options.mode) and item.checked_on <= today <= item.valid_through:
            current.setdefault((item.origin, item.destination), item)
    fixed = {(row.departure_city, row.arrival_city) for row in db.scalars(
        select(TripCommitment).where(TripCommitment.trip_id == trip.id, TripCommitment.kind == "transfer"))}
    transfers, missing = [], []
    for before, after in zip(stages, stages[1:]):
        estimate = current.get((before.destination, after.destination))
        if estimate is None:
            missing.append(f"{before.destination} to {after.destination}")
            continue
        day = after.start_date
        left = unique_instant(day, DEPART_AT, ZoneInfo(before.timezone))
        if left is None:
            return refuse("Departure time is ambiguous on that date. Add this transfer by hand.")
        arrives = (left + timedelta(minutes=estimate.minutes)).astimezone(ZoneInfo(after.timezone))
        transfers.append(PlannedTransfer(
            origin=before.destination, destination=after.destination, mode=estimate.mode, minutes=estimate.minutes,
            source=estimate.source, day=day, depart=DEPART_AT, arrive_day=arrives.date(), arrive=arrives.time().replace(second=0, microsecond=0),
            origin_zone=before.timezone, destination_zone=after.timezone,
            reserved=(before.destination, after.destination) in fixed))
    if missing:
        return TransferPlan(revision=trip.revision, stages=stages, transfers=transfers, changes_dates=not saved,
                            message="Add a current estimate for " + ", ".join(missing) + " first.")
    return TransferPlan(revision=trip.revision, stages=stages, transfers=transfers, changes_dates=not saved,
                        can_apply=role != "viewer" and not trip.archived)
