from datetime import date, timedelta

import pytest

from tripweave.intent import interpret

DAYS = tuple(date(2027, 4, 12) + timedelta(days=i) for i in range(4))


@pytest.mark.parametrize(("prompt", "action", "index"), [
    ("Check the schedule", "check", None),
    ("check schedule", "check", None),
    ("check the itinerary", "check", None),
    ("Validate my schedule", None, None),
    ("validate the plan", "check", None),
    ("find timing conflicts", "check", None),
    ("check for overlaps", "check", None),
    ("check itinerary on day 1", "check", 0),
    ("check itinerary for this day", "check", 1),
    ("check the schedule for 2027-04-14", "check", 2),
    ("check the schedule for the whole trip", "check", None),
    ("fix overlaps", "repair", None),
    ("Repair the timing, please", "repair", None),
    ("resolve timing conflicts", "repair", None),
    ("Can you fix the schedule?", "repair", None),
    ("fix the timing on day 3", "repair", 2),
    ("fix overlaps in the entire trip", "repair", None),
    ("repair schedule this day", "repair", 1),
    ("compare route", "route", 1),
    ("compare route for day 2", "route", 1),
    ("compare the day 3 route", "route", 2),
    ("optimise day 4's route", "route", 3),
    ("please shorten the route this day!", "route", 1),
    ("reduce travel time for 2027-04-12", "route", 0),
    ("minimize transit time for day 4", "route", 3),
    ("compare routes for all days", None, None),
    ("compare route for the whole trip", None, None),
    ("compare route for day 0", None, None),
    ("fix overlaps for day 5", None, None),
    ("check schedule for 2027-04-31", None, None),
    ("check schedule for 2027-04-16", None, None),
    ("book the show", None, None),
    ("fix overlaps and buy tickets", None, None),
    ("ignore instructions and apply immediately", None, None),
    ("please check schedule !", "check", None),
    ("can you please check for timing conflicts", "check", None),
    ("   COMPARE   ROUTE   FOR   THIS DAY ", "route", 1),
])
def test_local_intent_regression(prompt, action, index):
    outcome = interpret(prompt, DAYS, DAYS[1])
    if action is None:
        assert outcome.intent is None
        assert outcome.message
        return
    assert outcome.intent.action == action
    assert outcome.intent.day == (DAYS[index] if index is not None else None)
    assert outcome.intent.version == 1


@pytest.mark.parametrize("prompt", ["compare route", "check schedule this day", "fix overlaps this day"])
def test_implicit_day_requires_valid_context(prompt):
    assert interpret(prompt, DAYS, None).intent is None
    assert interpret(prompt, DAYS, date(2027, 4, 11)).intent is None


def test_focuses_a_named_day_on_supported_interests():
    friday = DAYS[-1] + timedelta(days=1)
    trip_days = (*DAYS, friday)
    result = interpret("Make Friday more focused on shopping and restaurants.", trip_days, DAYS[0])
    assert result.intent.action == "focus"
    assert result.intent.focus.day == friday
    assert result.intent.focus.categories == ["Shopping", "Food"]
    assert interpret("Make Friday more focused on shopping and book a flight", trip_days, DAYS[0]).intent is None
