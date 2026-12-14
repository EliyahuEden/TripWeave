"""Keeping a day's order and its start times in step.

Two jobs: after a traveller reorders stops, move the unlocked times to follow the new order (`retime`); and for a day
whose stops are out of order or have no time, suggest an order with times (`tidy`). Times are minutes after midnight in
the day's own time zone. Locked stops and fixed commitments never move."""

from dataclasses import dataclass, replace
from datetime import UTC, date, time
from zoneinfo import ZoneInfo

from sqlalchemy.orm import Session

from . import commitments, trips
from .feasibility import OpeningWindow, Stop, unique_instant
from .models import Activity, Place, Trip
from .schemas import Retimed

DAY_MINUTES = 24 * 60
DAY_STARTS = 9 * 60  # an untimed stop is offered no earlier than this
BUFFER = 10  # minutes left either side of an untimed stop, for getting there


class CannotFit(Exception):
    """The new order cannot keep every duration and booking on this day."""


@dataclass(frozen=True)
class Timed:
    id: str
    start: int
    duration: int
    locked: bool


def minutes(value: time) -> int:
    return value.hour * 60 + value.minute


def clock(value: int) -> time:
    return time(value // 60, value % 60)


def busy_minutes(windows: tuple[OpeningWindow, ...], day: date, zone: ZoneInfo) -> list[tuple[int, int]]:
    """Fixed commitments as minute ranges on `day`; a naive instant is read as UTC, as stored."""
    found = []
    for window in windows:
        start, end = (value.replace(tzinfo=value.tzinfo or UTC).astimezone(zone) for value in (window.start, window.end))
        if not start.date() <= day <= end.date():
            continue
        first = minutes(start.time()) if start.date() == day else 0
        last = minutes(end.time()) if end.date() == day else DAY_MINUTES
        if last > first:
            found.append((first, last))
    return sorted(found)


def _overlaps(start: int, duration: int, ranges: list[tuple[int, int]]) -> list[tuple[int, int]]:
    return [(first, last) for first, last in ranges if start < last and start + duration > first]


def retime(stops: list[Timed], busy: list[tuple[int, int]]) -> dict[str, int]:
    """New starts for `stops`, given in their new order: only those that change. Empty when the order already works.

    The day starts when it did, durations stay, and the free time between consecutive stops stays in place."""
    starts = [stop.start for stop in stops]
    if starts == sorted(starts):
        return {}
    by_time = sorted(stops, key=lambda stop: stop.start)
    gaps = [max(0, later.start - earlier.start - earlier.duration) for earlier, later in zip(by_time, by_time[1:])]
    changed: dict[str, int] = {}
    free = by_time[0].start  # when the previous stop ends
    for index, stop in enumerate(stops):
        if stop.locked:
            if index and free > stop.start:
                raise CannotFit("The stops before a locked booking would run past its start time.")
            start = stop.start
        else:
            start = free + (gaps[index - 1] if index else 0)
            booked = [item for item in busy if item not in _overlaps(stop.start, stop.duration, busy)]
            while clash := _overlaps(start, stop.duration, booked):
                start = max(last for _, last in clash)
            if start + stop.duration > DAY_MINUTES:
                raise CannotFit("The new order would run past midnight.")
            if start != stop.start:
                changed[stop.id] = start
        free = start + stop.duration
    return changed


def is_ordered(stops: tuple[Stop, ...]) -> bool:
    """Every stop has a start, and the list runs in time order."""
    starts = [stop.start for stop in stops]
    return all(value is not None for value in starts) and starts == sorted(starts)


def tidy(stops: tuple[Stop, ...], busy: list[tuple[int, int]]) -> tuple[Stop, ...]:
    """The same stops in time order, with untimed ones given the first free slot. One that has no slot stays untimed."""
    taken = [(minutes(stop.start), minutes(stop.start) + stop.duration_minutes) for stop in stops if stop.start is not None]
    placed, left = [], []
    for stop in stops:
        if stop.start is not None:
            placed.append(stop)
            continue
        slot = next((start for start in range(DAY_STARTS, DAY_MINUTES - stop.duration_minutes + 1, 5)
                     if not _overlaps(start - BUFFER, stop.duration_minutes + 2 * BUFFER, taken + busy)), None)
        if slot is None:
            left.append(stop)
            continue
        taken.append((slot, slot + stop.duration_minutes))
        placed.append(replace(stop, start=clock(slot)))
    return tuple(sorted(placed, key=lambda stop: stop.start)) + tuple(left)


def _day_busy(db: Session, trip: Trip, day: date) -> list[tuple[int, int]]:
    zone = ZoneInfo(trips.stage_zones(trip.stages).get(day, trip.timezone))
    return busy_minutes(tuple(OpeningWindow(row.starts_at, row.ends_at) for row in commitments.rows(db, trip.id)), day, zone)


def slot(db: Session, trip: Trip, day: date, moved: Activity, others: list[Activity]) -> int:
    """Where a stop arriving from another day goes: by its time when that time is free, else at the end."""
    if moved.start_time is None:
        return len(others)
    start = minutes(moved.start_time)
    taken = [(minutes(row.start_time), minutes(row.start_time) + row.duration_minutes) for row in others if row.start_time]
    if _overlaps(start, moved.duration_minutes, taken + _day_busy(db, trip, day)):
        return len(others)
    return next((index for index, row in enumerate(others) if row.start_time and minutes(row.start_time) > start), len(others))


def apply(db: Session, trip: Trip, day: date, rows: list[Activity]) -> tuple[list[Retimed], str | None]:
    """Retime the saved `rows` of `day` to their new order. Returns what changed, or why the times were left alone."""
    timed = [row for row in rows if row.start_time is not None]
    zone = ZoneInfo(trips.stage_zones(trip.stages).get(day, trip.timezone))
    try:
        changed = retime([Timed(row.id, minutes(row.start_time), row.duration_minutes, row.locked) for row in timed],
                         _day_busy(db, trip, day))
        if any(unique_instant(day, clock(value), zone) is None for value in changed.values()):
            raise CannotFit("The new times would fall in a clock change.")
    except CannotFit as reason:
        return [], f"Times were kept. {reason}"
    result = []
    for row in timed:
        if row.id in changed:
            new = clock(changed[row.id])
            result.append(Retimed(activity_id=row.id, name=db.get(Place, row.place_id).name,
                                  old_start_time=row.start_time, start_time=new))
            row.start_time = new
    return result, None
