from collections import defaultdict
from dataclasses import replace
from datetime import date, timedelta
from typing import Mapping
from zoneinfo import ZoneInfo

from .feasibility import OpeningWindow, Stop, unique_instant


def propose_schedule(
    stops: tuple[Stop, ...], locks: tuple[Stop, ...], zone: ZoneInfo,
    commitments: tuple[OpeningWindow, ...] = (), *, day_zones: Mapping[date, ZoneInfo] | None = None,
) -> tuple[Stop, ...]:
    """Move colliding unlocked starts later that day, preserving locked start times."""
    locked_ids = {stop.id for stop in locks}
    grouped = defaultdict(list)
    for stop in stops:
        grouped[stop.day].append(stop)
    candidate = []
    for day, group in sorted(grouped.items()):
        local_zone = day_zones.get(day, zone) if day_zones else zone
        starts = {stop.id: unique_instant(day, stop.start, local_zone) if stop.start is not None else None
                  for stop in group}
        timed = sorted((stop for stop in group if starts[stop.id] is not None), key=lambda stop: starts[stop.id])
        blocked = [(starts[stop.id], starts[stop.id] + timedelta(minutes=stop.duration_minutes))
                   for stop in timed if stop.id in locked_ids]
        blocked.extend((window.start, window.end) for window in commitments)
        adjusted = {}
        for stop in timed:
            instant = starts[stop.id]
            duration = timedelta(minutes=stop.duration_minutes)
            if stop.id not in locked_ids:
                for start, end in sorted(blocked):
                    if instant + duration <= start:
                        break
                    if instant < end:
                        instant = end
                blocked.append((instant, instant + duration))
            local = instant.astimezone(local_zone)
            if local.date() == day:
                adjusted[stop.id] = (instant, replace(stop, start=local.time()))
            else:
                # Leave the stop in place so validation reports the unresolved conflict.
                adjusted[stop.id] = (starts[stop.id], stop)
        candidate.extend(stop for _, stop in sorted(adjusted.values(), key=lambda pair: pair[0]))
        candidate.extend(stop for stop in group if stop.id not in adjusted)
    return tuple(candidate)
