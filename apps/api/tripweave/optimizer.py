from collections import defaultdict
from dataclasses import dataclass, replace
from datetime import date, datetime, time, timedelta
from functools import lru_cache
from typing import Literal, Mapping
from zoneinfo import ZoneInfo

from .day_routes import MAX_MATRIX_STOPS
from .feasibility import Fact, OpeningWindow, Stop, unique_instant, usable_travel

MIN_SAVING = 10
MEAL_WINDOWS = ((time(11, 30), time(14, 30)), (time(18, 30), time(21, 30)))
Unavailable = Literal["missing_travel", "missing_starts", "route_too_large", "no_improvement"]


@dataclass(frozen=True)
class Optimization:
    stops: tuple[Stop, ...]
    before_minutes: int | None = None
    after_minutes: int | None = None
    estimated: bool = False
    unavailable: Unavailable | None = None
    sources: frozenset[str] = frozenset()


def optimize_day(
    stops: tuple[Stop, ...], locks: tuple[Stop, ...], zone: ZoneInfo, *, at: datetime,
    openings: Mapping[tuple[str, date], Fact[tuple[OpeningWindow, ...]]],
    travel: Mapping[tuple[str, str, date], Fact[int]],
    commitments: tuple[OpeningWindow, ...] = (),
    matrix: Mapping[tuple[str, str], Fact[int]] | None = None,
    fixed_ids: frozenset[str] = frozenset(),
    food_ids: frozenset[str] = frozenset(),
) -> Optimization:
    if len(stops) < 2:
        return Optimization(stops, unavailable="no_improvement")
    if len(stops) > MAX_MATRIX_STOPS:
        return Optimization(stops, unavailable="route_too_large")
    if matrix is not None:
        facts = [[_leg_fact(a, b, travel, matrix, at) for b in stops] for a in stops]
        return _optimize_mapped(stops, zone, at, facts, openings, commitments,
                                fixed_ids | {stop.id for stop in locks}, food_ids)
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
    if answer is None or before - answer[0] < MIN_SAVING:
        return Optimization(stops, unavailable="no_improvement")
    after, order = answer
    estimated = any(entry[1] for entry in baseline) or any(matrix[a][b][1] for a, b in zip(order, order[1:]))
    return Optimization(tuple(replace(stops[index], start=stops[slot].start) for slot, index in enumerate(order)),
                        before, after, estimated)


def _leg_fact(first, second, travel, matrix, at) -> Fact[int] | None:
    if first.place_id == second.place_id:
        return Fact(0, "verified", "")
    saved = travel.get((first.place_id, second.place_id, first.day))
    if usable_travel(saved, at):
        return saved
    live = matrix.get((first.id, second.id))
    return live if usable_travel(live, at) else None


def _next_start(stop, earliest, fixed, food, zone, at, openings, commitments):
    day = stop.day
    if fixed and stop.start is None:
        return None
    if fixed:
        windows = ((stop.start, stop.start),)
    elif food:
        windows = tuple((start, end) for start, end in MEAL_WINDOWS
                        if stop.start is None or start <= stop.start <= end)
    else:
        windows = ()
    if not windows:
        windows = ((time.min, time.max),)

    duration = timedelta(minutes=stop.duration_minutes)
    opening = openings.get((stop.place_id, day))
    hours = opening.value if opening and opening.usable(at) else (None,)
    choices = []
    for first, last in windows:
        lower, upper = unique_instant(day, first, zone), unique_instant(day, last, zone)
        if lower is None or upper is None:
            continue
        for window in hours:
            start = max(earliest, lower, window.start if window else lower)
            if not fixed:
                start = _round_start(start, zone)
                for busy in commitments:
                    if start < busy.end and start + duration > busy.start:
                        start = _round_start(busy.end, zone)
            end = start + duration
            if (start <= upper and (end - timedelta(microseconds=1)).astimezone(zone).date() == day
                    and unique_instant(day, start.astimezone(zone).time(), zone) == start
                    and (window is None or end <= window.end)
                    and not any(start < busy.end and end > busy.start for busy in commitments)):
                choices.append(start)
    return min(choices, default=None)


def _round_start(start: datetime, zone: ZoneInfo) -> datetime:
    local = start.astimezone(zone)
    remainder = timedelta(minutes=local.minute % 5, seconds=local.second, microseconds=local.microsecond)
    return start + (timedelta(minutes=5) - remainder) if remainder else start


def _optimize_mapped(stops, zone, at, facts, openings, commitments, fixed_ids, food_ids) -> Optimization:
    baseline = [facts[i][i + 1] for i in range(len(stops) - 1)]
    if any(fact is None for fact in baseline):
        return Optimization(stops, unavailable="missing_travel")
    before = sum(fact.value for fact in baseline)
    anchor = unique_instant(stops[0].day, stops[0].start or time(9), zone)
    if anchor is None:
        return Optimization(stops, unavailable="missing_starts")

    fixed = {index for index, stop in enumerate(stops) if stop.id in fixed_ids}
    allowed = [(slot,) if slot in fixed else tuple(i for i in range(len(stops)) if i not in fixed)
               for slot in range(len(stops))]
    frontier = defaultdict(list)
    best_cost = before - MIN_SAVING + 1
    best_order = ()
    inbound = [min((row[i].value for j, row in enumerate(facts) if i != j and row[i] is not None), default=0)
               for i in range(len(stops))]

    def visit(used, previous, ready, cost, order):
        nonlocal best_cost, best_order
        if cost >= best_cost:
            return
        slot = len(order)
        if slot == len(stops):
            best_cost, best_order = cost, order
            return
        if previous >= 0:
            if cost + sum(minutes for i, minutes in enumerate(inbound) if not used & (1 << i)) >= best_cost:
                return
            labels = frontier[used, previous]
            # A cheaper route that finishes earlier can always wait to use the same suffix.
            if any(paid <= cost and end <= ready for paid, end in labels):
                return
            frontier[used, previous] = [(paid, end) for paid, end in labels if cost > paid or ready > end] + [(cost, ready)]
        candidates = [(0 if previous < 0 else facts[previous][i].value, i) for i in allowed[slot]
                      if not used & (1 << i) and (previous < 0 or facts[previous][i] is not None)]
        for minutes, i in sorted(candidates):
            stop = stops[i]
            start = _next_start(stop, ready + timedelta(minutes=minutes), i in fixed, stop.id in food_ids,
                                zone, at, openings, commitments)
            if start is not None:
                visit(used | (1 << i), i, start + timedelta(minutes=stop.duration_minutes),
                      cost + minutes, order + ((i, start),))

    visit(0, -1, anchor, 0, ())
    if not best_order:
        return Optimization(stops, unavailable="no_improvement")
    reordered = tuple(replace(stops[i], start=start.astimezone(zone).time()) for i, start in best_order)
    compared = baseline + [facts[a][b] for (a, _), (b, _) in zip(best_order, best_order[1:])]
    return Optimization(reordered, before, best_cost, any(fact.confidence == "estimated" for fact in compared),
                        sources=frozenset(fact.source for fact in compared if fact.source))
