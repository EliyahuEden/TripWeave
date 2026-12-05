from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo

import pytest

from tripweave.feasibility import Fact, OpeningWindow, Stop, validate
from tripweave.optimizer import optimize_day

DAY = date(2027, 4, 12)
NOW = datetime(2026, 11, 30, tzinfo=UTC)
ZONE = ZoneInfo("Etc/UTC")
A = Stop("a", "a", DAY, time(9), 10)
B = Stop("b", "b", DAY, time(10), 10)
C = Stop("c", "c", DAY, time(11), 10)
STOPS = (A, B, C)
TRAVEL = {
    (first, second, DAY): Fact(minutes, "estimated", "fictional test fixture")
    for first, second, minutes in [("a", "b", 40), ("b", "c", 15), ("b", "a", 10), ("a", "c", 10)]
}


def optimize(*, travel=TRAVEL, openings=None):
    return optimize_day(STOPS, (C,), ZONE, at=NOW, openings=openings or {}, travel=travel)


def test_shorter_route_uses_existing_slots_and_keeps_locked_commitment():
    result = optimize()
    assert (result.before_minutes, result.after_minutes, result.estimated) == (55, 20, True)
    assert [(stop.id, stop.start) for stop in result.stops] == [("b", time(9)), ("a", time(10)), ("c", time(11))]
    assert result.stops[-1] == C
    assert validate(result.stops, ZONE, at=NOW, travel=TRAVEL, locks=(C,)).status == "partially_verified"


def test_hours_and_freshness_can_prevent_reordering():
    start = datetime.combine(DAY, time(10), tzinfo=UTC)
    end = datetime.combine(DAY, time(10, 45), tzinfo=UTC)
    windows = {"verified": Fact((OpeningWindow(start, end),), "verified", "fictional"),
               "estimated": Fact((OpeningWindow(start, end),), "estimated", "fictional")}
    assert all(optimize(openings={("b", DAY): window}).unavailable == "no_improvement"
               for window in windows.values())
    stale = Fact(40, "estimated", "expired", valid_until=NOW - timedelta(seconds=1))
    assert optimize(travel=TRAVEL | {("a", "b", DAY): stale}).unavailable == "missing_travel"
    assert optimize(travel=TRAVEL | {("b", "a", DAY): Fact(55, "estimated", "fixture")}).unavailable == "no_improvement"


def test_conflicting_estimates_raise_uncertainty_without_claiming_verification():
    travel = {("a", "b", DAY): Fact(55, "estimated", "fictional")}
    hours = {("b", DAY): Fact((), "estimated", "fictional")}
    result = validate(STOPS, ZONE, at=NOW, travel=travel, openings=hours)
    assert result.status == "partially_verified"
    assert {"outside_estimated_hours", "insufficient_estimated_travel_time"} <= {item.code for item in result.diagnostics}


@pytest.mark.parametrize(("meal_start", "meal_opens", "lock_start", "last_start"), [
    (time(12), time(11, 30), time(14), time(14, 20)),
    (time(19), time(18, 30), time(21), time(21, 20)),
])
def test_mapped_route_moves_the_ends_and_keeps_fixed_slots(meal_start, meal_opens, lock_start, last_start):
    fixed = Stop("fixed", "fixed", DAY, time(10), 10)
    meal = Stop("meal", "meal", DAY, meal_start, 30)
    locked = Stop("locked", "locked", DAY, lock_start, 10)
    flexible = (Stop("a", "a", DAY, None, 11), Stop("b", "b", DAY, None, 10))
    stops = (flexible[0], fixed, meal, locked, flexible[1])
    cheap = {("b", "fixed"), ("fixed", "meal"), ("meal", "locked"), ("locked", "a")}
    routes = {(a.id, b.id): Fact(7 if (a.id, b.id) in cheap else 25, "estimated", "fixture")
              for a in stops for b in stops if a != b}
    result = optimize_day(stops, (locked,), ZONE, at=NOW, openings={}, travel={},
                          matrix=routes, fixed_ids={fixed.id}, food_ids={meal.id})
    assert (result.before_minutes, result.after_minutes) == (64, 28)
    assert [(stop.id, stop.start) for stop in result.stops] == [
        ("b", time(9)), ("fixed", time(10)), ("meal", meal_opens),
        ("locked", lock_start), ("a", last_start),
    ]


def test_mapped_route_leaves_small_savings_alone():
    routes = {(a.id, b.id): Fact(11 if (a, b) == (A, B) else 7, "estimated", "fixture")
              for a in STOPS for b in STOPS if a != b}
    result = optimize_day(STOPS, (), ZONE, at=NOW, openings={}, travel={}, matrix=routes)
    assert result.unavailable == "no_improvement"
    assert result.stops == STOPS
