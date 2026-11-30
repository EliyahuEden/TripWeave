from dataclasses import replace
from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo

import pytest

from tripweave.feasibility import Fact, OpeningWindow, Rules, Stop, validate

DAY = date(2027, 4, 12)
NOW = datetime(2026, 11, 30, tzinfo=UTC)
ZONE = ZoneInfo("Asia/Shanghai")
A = Stop("a", "p1", DAY, time(9), 60)
B = Stop("b", "p2", DAY, time(10, 30), 45)
WINDOW = OpeningWindow(datetime(2027, 4, 12, 0, tzinfo=UTC), datetime(2027, 4, 12, 10, tzinfo=UTC))
OPEN = {(stop.place_id, DAY): Fact((WINDOW,), "verified", "test fixture") for stop in (A, B)}
LEG = ("p1", "p2", DAY)


def check(*stops, **options):
    return validate(stops, ZONE, at=NOW, **options)


def test_known_facts_and_preferences():
    result = check(A, B, openings=OPEN, travel={LEG: Fact(30, "verified", "test fixture")},
                   rules=Rules(preferred_daily_minutes=90))
    assert result.status == "feasible"
    assert [item.code for item in result.diagnostics] == ["pace_preference_exceeded"]


@pytest.mark.parametrize("confidence", ["estimated", "unknown"])
def test_missing_stale_and_estimated_facts_remain_unverified(confidence):
    openings = OPEN | {("p2", DAY): Fact((WINDOW,), "verified", "expired", valid_until=NOW)}
    result = check(A, B, openings=openings, travel={LEG: Fact(20, confidence, "fixture")})
    assert result.status == "partially_verified"
    assert {item.code for item in result.diagnostics} == {"opening_hours_unverified", "travel_time_unverified"}


def test_verified_conflict_precedes_uncertainty():
    result = check(A, B, travel={LEG: Fact(31, "verified", "fixture")})
    assert result.status == "infeasible"
    assert {item.code for item in result.diagnostics} == {"opening_hours_unverified", "insufficient_travel_time"}


def test_closed_venue_wrong_day_daily_limits_and_locks():
    result = check(A, B, openings=OPEN | {("p1", DAY): Fact((), "verified", "closed")},
                   rules=Rules(allowed_dates=frozenset(), daily_limit_minutes=100),
                   locks=(replace(A, start=time(10)),))
    assert result.status == "infeasible"
    assert {"locked_activity_changed", "outside_trip_dates", "daily_limit_exceeded", "outside_opening_hours"} <= {
        item.code for item in result.diagnostics
    }


def test_overlap_out_of_order_day_boundary_and_unscheduled():
    result = check(B, replace(A, duration_minutes=120), replace(B, id="c", start=time(23), duration_minutes=61))
    assert {"overlap", "timeline_out_of_order", "activity_past_day_end"} <= {item.code for item in result.diagnostics}
    assert check(replace(A, start=None)).status == "partially_verified"
    assert check().status == "partially_verified"


@pytest.mark.parametrize(("day", "start"), [(date(2027, 3, 14), time(2, 30)), (date(2027, 11, 7), time(1, 30))])
def test_dst_gap_and_ambiguous_fold_are_rejected(day, start):
    result = validate((replace(A, day=day, start=start),), ZoneInfo("America/New_York"), at=NOW)
    assert result.status == "infeasible"
    assert result.diagnostics[0].code == "local_time_ambiguous_or_missing"


def test_elapsed_minutes_across_spring_forward():
    day = date(2027, 3, 14)
    first = replace(A, day=day, start=time(1, 30), duration_minutes=60)
    second = replace(B, day=day, start=time(3, 30))
    result = validate((first, second), ZoneInfo("America/New_York"), at=NOW,
                      travel={(first.place_id, second.place_id, day): Fact(0, "verified", "fixture", NOW + timedelta(days=1))})
    assert result.status == "partially_verified"
    assert {item.code for item in result.diagnostics} == {"opening_hours_unverified"}
