from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo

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
