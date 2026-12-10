from datetime import date, time, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import place_search
from .evidence import PlanningSnapshot
from .feasibility import Fact, OpeningWindow, Result, unique_instant
from .models import Place


def opening_windows(day: date, zone: ZoneInfo, weekly: list[tuple[int, int]]) -> tuple[OpeningWindow, ...] | None:
    offset = (day.weekday() + 1) % 7
    sunday = day - timedelta(days=offset)
    windows = []
    for start, end in weekly:
        for shift in (-place_search.WEEK_MINUTES, 0):
            first, last = start + shift, end + shift
            if first >= (offset + 1) * 1440 or last <= offset * 1440:
                continue
            first_day, first_minute = divmod(first, 1440)
            last_day, last_minute = divmod(last, 1440)
            begins = unique_instant(sunday + timedelta(days=first_day), time(*divmod(first_minute, 60)), zone)
            ends = unique_instant(sunday + timedelta(days=last_day), time(*divmod(last_minute, 60)), zone)
            if begins is None or ends is None:
                return None
            windows.append(OpeningWindow(begins, ends))
    return tuple(windows)


def place_evidence(db: Session, plan: PlanningSnapshot, touched: set[date]) -> dict[str, Place]:
    place_ids = {stop.place_id for stop in plan.stops if stop.day in touched}
    places = {place.id: place for place in db.scalars(select(Place).where(Place.id.in_(place_ids)))}
    for stop in plan.stops:
        place = places.get(stop.place_id)
        if stop.day not in touched or place is None:
            continue
        key = (stop.place_id, stop.day)
        saved = plan.openings.get(key)
        card = place_search.cached_place(place.provider_place_id)
        if (saved and saved.usable(plan.at)) or card is None or card.weekly_windows is None:
            continue
        windows = opening_windows(stop.day, plan.zone_for(stop.day), card.weekly_windows)
        if windows is not None:
            plan.openings[key] = Fact(windows, "estimated", "Google Maps typical hours")
    return places


def schedule_review(plan: PlanningSnapshot, result: Result, places: dict[str, Place], days: list[date],
                    touched: set[date], step_free: bool) -> dict[str, list[str]]:
    day_numbers = {day: number for number, day in enumerate(days, 1) if day in touched}
    by_day: dict[str, list[str]] = {str(day): [] for day in touched}
    stops = {stop.id: stop for stop in plan.stops}
    unmeasured = set()
    for issue in result.diagnostics:
        if issue.day not in day_numbers:
            continue
        if issue.code == "travel_time_unverified":
            first, second = (stops[stop_id] for stop_id in issue.activity_ids)
            fact = plan.travel.get((first.place_id, second.place_id, issue.day))
            if fact is None or not fact.usable(plan.at):
                unmeasured.add(issue.day)
        if issue.code not in (
            "outside_opening_hours", "outside_estimated_hours", "insufficient_travel_time",
            "insufficient_estimated_travel_time", "overlaps_fixed_commitment", "overlap", "activity_past_day_end",
        ):
            continue
        first = stops[issue.activity_ids[0]]
        name = places[first.place_id].name
        prefix = f"Day {day_numbers[issue.day]}: "
        if issue.code in ("outside_opening_hours", "outside_estimated_hours"):
            hours = plan.openings[(first.place_id, first.day)]
            message = f"{name} does not fit its opening hours ({hours.source})."
        elif issue.code in ("insufficient_travel_time", "insufficient_estimated_travel_time"):
            second = stops[issue.activity_ids[1]]
            leg = plan.travel[(first.place_id, second.place_id, first.day)]
            message = f"Allow about {leg.value} min from {name} to {places[second.place_id].name} ({leg.source})."
        elif issue.code == "overlaps_fixed_commitment":
            message = f"{name} overlaps a fixed booking or transfer."
        elif issue.code == "overlap":
            second = stops[issue.activity_ids[1]]
            message = f"{name} overlaps {places[second.place_id].name}."
        else:
            message = f"{name} runs past midnight."
        by_day[str(issue.day)].append(prefix + message)
    for stop in plan.stops:
        if stop.day not in day_numbers:
            continue
        name = places[stop.place_id].name
        prefix = f"Day {day_numbers[stop.day]}: "
        hours = plan.openings.get((stop.place_id, stop.day))
        if stop.start is not None and (hours is None or not hours.usable(plan.at)):
            by_day[str(stop.day)].append(prefix + f"Opening hours are unverified for {name}.")
        if step_free:
            place = place_search.cached_place(places[stop.place_id].provider_place_id)
            if place is None or place.wheelchair_entrance is None:
                by_day[str(stop.day)].append(prefix + f"Wheelchair entrance access is unverified for {name}.")
            elif not place.wheelchair_entrance:
                by_day[str(stop.day)].append(prefix + f"Google Maps lists no wheelchair-accessible entrance for {name}.")
    for day in unmeasured:
        by_day[str(day)].append(f"Day {day_numbers[day]}: Some travel times could not be estimated.")
    return {day: list(dict.fromkeys(issues)) for day, issues in by_day.items()}
