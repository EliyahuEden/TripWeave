from dataclasses import dataclass, replace
from datetime import date, datetime, timedelta
from functools import lru_cache
from typing import Literal, Mapping
from zoneinfo import ZoneInfo

from .feasibility import Fact, OpeningWindow, Stop, unique_instant, usable_travel

MAX_STOPS = 10
Unavailable = Literal["missing_travel", "missing_starts", "route_too_large", "no_improvement"]


@dataclass(frozen=True)
class Optimization:
    stops: tuple[Stop, ...]
    before_minutes: int | None = None
    after_minutes: int | None = None
    estimated: bool = False
    unavailable: Unavailable | None = None


def optimize_day(
    stops: tuple[Stop, ...], locks: tuple[Stop, ...], zone: ZoneInfo, *, at: datetime,
    openings: Mapping[tuple[str, date], Fact[tuple[OpeningWindow, ...]]],
    travel: Mapping[tuple[str, str, date], Fact[int]],
    commitments: tuple[OpeningWindow, ...] = (),
) -> Optimization:
    if len(stops) < 2:
        return Optimization(stops, unavailable="no_improvement")
    if len(stops) > MAX_STOPS:
        return Optimization(stops, unavailable="route_too_large")
    starts = [unique_instant(stop.day, stop.start, zone) if stop.start is not None else None for stop in stops]
    if any(start is None for start in starts) or starts != sorted(starts) or len(set(starts)) != len(starts):
        return Optimization(stops, unavailable="missing_starts")

    def leg(first: Stop, second: Stop) -> tuple[int, bool] | None:
        if first.place_id == second.place_id:
            return 0, False
        fact = travel.get((first.place_id, second.place_id, first.day))
        if usable_travel(fact, at):
            return fact.value, fact.confidence == "estimated"
        return None

    baseline = [leg(a, b) for a, b in zip(stops, stops[1:])]
    if any(entry is None for entry in baseline):
        return Optimization(stops, unavailable="missing_travel")
    before = sum(entry[0] for entry in baseline)
    locked_ids = {stop.id for stop in locks}
    locked_slots = {slot for slot, stop in enumerate(stops) if stop.id in locked_ids}

    def fits(index: int, slot: int) -> bool:
        if (slot in locked_slots or index in locked_slots) and index != slot:
            return False
        stop = stops[index]
        start = starts[slot]
        end = start + timedelta(minutes=stop.duration_minutes)
        if (end - timedelta(microseconds=1)).astimezone(zone).date() != stop.day:
            return False
        if any(start < window.end and end > window.start for window in commitments):
            return False
        fact = openings.get((stop.place_id, stop.day))
        return not fact or not fact.usable(at) or any(window.start <= start and end <= window.end for window in fact.value)

    allowed = [[index for index in range(len(stops)) if fits(index, slot)] for slot in range(len(stops))]
    matrix = [[leg(first, second) for second in stops] for first in stops]

    @lru_cache
    def best(used: int, previous: int) -> tuple[int, tuple[int, ...]] | None:
        slot = used.bit_count()
        if slot == len(stops):
            return 0, ()
        winner = None
        for index in allowed[slot]:
            if used & (1 << index):
                continue
            minutes = 0
            if previous >= 0:
                connection = matrix[previous][index]
                if connection is None:
                    continue
                minutes = connection[0]
                if starts[slot - 1] + timedelta(minutes=stops[previous].duration_minutes + minutes) > starts[slot]:
                    continue
            suffix = best(used | (1 << index), index)
            if suffix is not None:
                candidate = (minutes + suffix[0], (index,) + suffix[1])
                if winner is None or candidate < winner:
                    winner = candidate
        return winner

    answer = best(0, -1)
    if answer is None or answer[0] >= before:
        return Optimization(stops, unavailable="no_improvement")
    after, order = answer
    estimated = any(entry[1] for entry in baseline) or any(matrix[a][b][1] for a, b in zip(order, order[1:]))
    return Optimization(tuple(replace(stops[index], start=stops[slot].start) for slot, index in enumerate(order)),
                        before, after, estimated)
