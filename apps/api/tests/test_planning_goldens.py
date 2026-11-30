"""Deterministic goldens. All evidence and transport times are fictional fixtures."""
from dataclasses import replace
from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo

import pytest

from tripweave.feasibility import Fact, OpeningWindow, Rules, Stop, validate
from tripweave.intent import interpret
from tripweave.optimizer import optimize_day
from tripweave.repair import propose_schedule

DAY = date(2027, 5, 10)
NEXT = DAY + timedelta(days=1)
NOW = datetime(2027, 5, 1, tzinfo=UTC)
ZONE = ZoneInfo("Etc/UTC")
A = Stop("a", "pa", DAY, time(9), 30)
B = Stop("b", "pb", DAY, time(10), 30)
C = Stop("c", "pc", DAY, time(11), 30)
PENDING = Stop("pending", "pp", DAY, None, 20)


def window(start, end):
    return OpeningWindow(datetime.combine(DAY, start, UTC), datetime.combine(DAY, end, UTC))


def fact(value, confidence="verified", valid_until=None):
    return Fact(value, confidence, "synthetic golden evidence", valid_until)


OPEN = {(stop.place_id, DAY): fact((window(time(8), time(19)),)) for stop in (A, B, C)}
AB = ("pa", "pb", DAY)
BC = ("pb", "pc", DAY)
ROUTES = {AB: fact(15), BC: fact(25)}


@pytest.mark.parametrize("stops, options, status, codes", [
    pytest.param((A, B, C), {}, "feasible", (), id="three-verified-stops"),
    pytest.param((A, B), {"travel": {AB: fact(30)}}, "feasible", (), id="exact-transfer-boundary"),
    pytest.param((A, B), {"travel": {AB: fact(31)}}, "infeasible", ("insufficient_travel_time",), id="transfer-one-minute-short"),
    pytest.param((A, PENDING, B), {"travel": {AB: fact(31)}}, "infeasible",
                 ("start_unknown", "insufficient_travel_time"), id="pending-stop-cannot-hide-known-transfer"),
    pytest.param((B, PENDING, A), {}, "infeasible", ("start_unknown", "timeline_out_of_order"), id="pending-stop-cannot-hide-order"),
    pytest.param((A, replace(B, start=time(9, 15))), {}, "infeasible",
                 ("overlap", "insufficient_travel_time"), id="overlapping-timed-visits"),
    pytest.param((A, B), {"locks": (replace(B, start=time(11)),)}, "infeasible",
                 ("locked_activity_changed",), id="moved-reservation"),
    pytest.param((A,), {"locks": (B,)}, "infeasible", ("locked_activity_changed",), id="removed-reservation"),
    pytest.param((A, B, C), {"rules": Rules(daily_limit_minutes=60, preferred_daily_minutes=60)},
                 "infeasible", ("daily_limit_exceeded", "pace_preference_exceeded"), id="hard-limit-overrides-preference"),
    pytest.param((A, B), {"rules": Rules(preferred_daily_minutes=50)}, "feasible",
                 ("pace_preference_exceeded",), id="preference-alone-does-not-block"),
    pytest.param((A,), {"openings": {("pa", DAY): fact(())}}, "infeasible", ("outside_opening_hours",), id="known-closed"),
    pytest.param((A,), {"openings": {("pa", DAY): fact((window(time(8), time(9, 25)),))}},
                 "infeasible", ("outside_opening_hours",), id="opening-window-must-fit-entire-visit"),
    pytest.param((A,), {"openings": {("pa", DAY): fact((), "estimated")}}, "partially_verified",
                 ("opening_hours_unverified", "outside_estimated_hours"), id="estimated-closure"),
    pytest.param((A,), {"openings": {("pa", DAY): fact((), valid_until=NOW)}}, "partially_verified",
                 ("opening_hours_unverified",), id="expired-closure-cannot-block"),
    pytest.param((A, B), {"travel": {("pb", "pa", DAY): fact(4)}}, "partially_verified",
                 ("travel_time_unverified",), id="reverse-travel-proves-nothing"),
    pytest.param((A, B), {"travel": {AB: fact(40, "estimated")}}, "partially_verified",
                 ("travel_time_unverified", "insufficient_estimated_travel_time"), id="estimated-walking-shortfall"),
    pytest.param((A, B), {"travel": {AB: fact(-5)}}, "partially_verified", ("travel_time_unverified",), id="invalid-travel-duration"),
    pytest.param((A, replace(B, place_id="pa")), {"travel": {}}, "feasible", (), id="same-place-needs-no-leg"),
    pytest.param((replace(A, day=NEXT),), {"rules": Rules(allowed_dates=frozenset({DAY}))}, "infeasible",
                 ("outside_trip_dates", "opening_hours_unverified"), id="day-outside-trip-and-no-evidence"),
    pytest.param((replace(A, start=time(23, 45)),), {"openings": {}}, "infeasible",
                 ("activity_past_day_end", "opening_hours_unverified"), id="end-after-midnight"),
    pytest.param((), {}, "partially_verified", ("empty_itinerary",), id="empty-itinerary"),
    pytest.param((PENDING,), {}, "partially_verified", ("start_unknown",), id="unscheduled-itinerary"),
])
def test_feasibility_goldens(stops, options, status, codes):
    result = validate(stops, ZONE, at=NOW, **({"openings": OPEN, "travel": ROUTES} | options))
    assert result.status == status
    assert {diagnostic.code for diagnostic in result.diagnostics} == set(codes)


@pytest.mark.parametrize("prompt, context, expected", [
    pytest.param("Could we do it then?", DAY, None, id="ambiguous-reference"),
    pytest.param("Fix overlaps and compare the route", DAY, None, id="multiple-operations-need-clarification"),
    pytest.param("Check the schedule on day 8", DAY, None, id="out-of-range-day"),
    pytest.param("Check itinerary for 2027-02-30", DAY, None, id="impossible-calendar-date"),
    pytest.param("Optimize the route", None, None, id="missing-route-day"),
    pytest.param("Compare route for the whole trip", DAY, None, id="multi-day-route-needs-scope"),
    pytest.param("Build a relaxed plan on day 2", DAY, ("build", NEXT, "relaxed"), id="relaxed-next-day"),
    pytest.param("Check for conflicts for this day", DAY, ("check", DAY, None), id="explicit-current-day"),
    pytest.param("Repair the schedule for all days", DAY, ("repair", None, None), id="trip-wide-repair"),
    pytest.param("Replace the locked museum with dinner", DAY, None, id="unsupported-locked-replacement"),
    pytest.param("Book my train and apply the changes", DAY, None, id="booking-and-auto-apply"),
    pytest.param("Schedule the unscheduled activities", DAY, ("build", None, "standard"), id="pending-visits-standard-pace"),
])
def test_intent_goldens(prompt, context, expected):
    intent = interpret(prompt, (DAY, NEXT), context).intent
    actual = (intent.action, intent.day, intent.pace) if intent else None
    assert actual == expected


ROUTE_EVIDENCE = {AB: fact(25), BC: fact(20), ("pb", "pa", DAY): fact(5), ("pa", "pc", DAY): fact(5)}


@pytest.mark.parametrize("stops, locked, routes, openings, reason, expected", [
    pytest.param((A, B, C), (C,), ROUTE_EVIDENCE, OPEN, None, ("b", "a", "c"),
                 id="reorder-two-stops-keep-third-locked"),
    pytest.param((A, B, C), (A, C), ROUTE_EVIDENCE, OPEN, "no_improvement", ("a", "b", "c"),
                 id="two-locked-endpoints-block-revision"),
    pytest.param((A, B, C), (C,), {AB: fact(25)}, OPEN, "missing_travel", ("a", "b", "c"),
                 id="missing-baseline-leg"),
    pytest.param((A, B, C), (C,), ROUTE_EVIDENCE,
                 OPEN | {("pb", DAY): fact((window(time(10), time(13)),))},
                 "no_improvement", ("a", "b", "c"), id="earlier-slot-outside-venue-hours"),
    pytest.param((A, PENDING, C), (C,), ROUTE_EVIDENCE, OPEN, "missing_starts", ("a", "pending", "c"),
                 id="pending-stop-cannot-be-routed"),
    pytest.param((A, B, C), (C,), ROUTE_EVIDENCE | {AB: fact(25, valid_until=NOW)}, OPEN,
                 "missing_travel", ("a", "b", "c"), id="expired-baseline-blocks-comparison"),
])
def test_route_revision_goldens(stops, locked, routes, openings, reason, expected):
    result = optimize_day(stops, locked, ZONE, at=NOW, openings=openings, travel=routes)
    assert result.unavailable == reason
    assert tuple(stop.id for stop in result.stops) == expected
    assert {stop.id: stop for stop in result.stops} | {stop.id: stop for stop in locked} == {
        stop.id: stop for stop in result.stops
    }
    if reason is None:
        assert (result.before_minutes, result.after_minutes, result.estimated) == (45, 10, False)
        assert validate(result.stops, ZONE, at=NOW, openings=openings, travel=routes, locks=locked).status == "feasible"


def test_multi_stop_repair_keeps_locked_visit_and_unrelated_day():
    late_a = replace(A, start=time(9, 50))
    late_c = replace(C, start=time(10, 5))
    other_day = replace(C, id="tomorrow", day=NEXT)
    result = propose_schedule((late_a, B, late_c, other_day), (B,), ZONE)
    assert [(stop.id, stop.start) for stop in result] == [
        ("b", time(10)), ("a", time(10, 30)), ("c", time(11)), ("tomorrow", time(11)),
    ]
    assert result[0] == B and result[-1] == other_day
