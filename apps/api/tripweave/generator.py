from dataclasses import replace
from datetime import date, time, timedelta
from typing import Literal

from .evidence import PlanningSnapshot
from .feasibility import Stop, unique_instant, usable_travel

Pace = Literal["standard", "relaxed"]


def build_schedule(plan: PlanningSnapshot, target: date | None, pace: Pace) -> tuple[tuple[Stop, ...], list[str]]:
    """Fill unscheduled visits on their assigned days, preserving existing starts."""
    days: dict[date, list[Stop]] = {}
    for stop in plan.stops:
        days.setdefault(stop.day, []).append(stop)
    remaining, candidate = [], []

    def travel(first: Stop, second: Stop) -> int | None:
        if first.place_id == second.place_id:
            return 0
        fact = plan.travel.get((first.place_id, second.place_id, first.day))
        return fact.value if usable_travel(fact, plan.at) else None

    buffer = timedelta(minutes=15 if pace == "relaxed" else 0)
    for day, stops in sorted(days.items()):
        if target is not None and target != day:
            candidate.extend(stops)
            continue
        pending = [stop for stop in stops if stop.start is None]
        if day in plan.protected_days:
            candidate.extend(stops)
            remaining.extend(stop.id for stop in pending)
            continue
        zone = plan.zone_for(day)
        starts = [(unique_instant(day, stop.start, zone), stop) for stop in stops if stop.start is not None]
        start_day = unique_instant(day, time(9), zone)
        end_day = unique_instant(day, time(21), zone)
        if start_day is None or end_day is None or any(start is None for start, _ in starts):
            candidate.extend(stops)
            remaining.extend(stop.id for stop in pending)
            continue
        intervals = sorted(((start, start + timedelta(minutes=stop.duration_minutes), stop)
                            for start, stop in starts if start is not None), key=lambda row: row[0])
        minutes = sum(stop.duration_minutes for _, stop in starts)
        caps = [plan.rules.daily_limit_minutes]
        if pace == "relaxed":
            caps.append(plan.rules.preferred_daily_minutes)
        cap = min((n for n in caps if n is not None), default=None)
        unplaced = []
        for stop in pending:
            duration = timedelta(minutes=stop.duration_minutes)
            fact = plan.openings.get((stop.place_id, day))
            windows = [(start_day, end_day)] if not fact or not fact.usable(plan.at) else [
                (opening.start, opening.end) for opening in fact.value or ()
            ]
            slot = None
            if cap is None or minutes + stop.duration_minutes <= cap:
                for index in range(len(intervals) + 1):
                    earliest, latest = start_day, end_day
                    if index:
                        last = intervals[index - 1]
                        before = travel(last[2], stop)
                        if before is None:
                            continue
                        earliest = max(earliest, last[1] + timedelta(minutes=before) + buffer)
                    if index < len(intervals):
                        following = intervals[index]
                        after = travel(stop, following[2])
                        if after is None:
                            continue
                        latest = min(latest, following[0] - timedelta(minutes=after) - buffer)
                    for opens, closes in sorted(windows):
                        instant = max(earliest, opens)
                        for commitment in plan.rules.commitments:
                            if instant + duration <= commitment.start:
                                break
                            if instant < commitment.end:
                                instant = commitment.end
                        wall = instant.astimezone(zone).time()
                        if instant + duration <= min(latest, closes) and unique_instant(day, wall, zone) == instant:
                            slot = index, instant, wall
                            break
                    if slot is not None:
                        break
            if slot is None:
                unplaced.append(stop)
                remaining.append(stop.id)
                continue
            index, instant, wall = slot
            intervals.insert(index, (instant, instant + duration, replace(stop, start=wall)))
            minutes += stop.duration_minutes
        candidate.extend(row[2] for row in intervals)
        candidate.extend(unplaced)
    return tuple(candidate), remaining
