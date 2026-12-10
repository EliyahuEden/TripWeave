import calendar
from datetime import UTC, date, datetime
from itertools import permutations

import pytest
from fastapi import HTTPException

from tripweave import day_routes, intercity
from tripweave.intercity import Estimate, route_orders
from tripweave.models import Trip


def test_city_matrix_charges_for_both_modes_and_reuses_cached_elements():
    class Provider:
        name = "Test matrix"

        def matrix(self, origins, destinations, mode, depart, timeout):
            return {(i, j): 75 if mode == "transit" else 90 for i in range(len(origins))
                    for j in range(len(destinations)) if i != j}

    day_routes.cache.clear()
    cities = ["Lisbon, Portugal", "Porto, Portugal", "Coimbra, Portugal"]
    now = datetime(2027, 5, 1, tzinfo=UTC)
    charges = []
    check = lambda cost, units: charges.append((cost, units))
    research = intercity.research(Provider(), cities, date(2027, 5, 10), None, now, check)
    assert len(research.estimates) == 12
    assert [(item.mode, item.minutes) for item in research.estimates[::6]] == [("transit", 75), ("road", 90)]
    assert all(item.directions_url for item in research.estimates)
    assert intercity.research(Provider(), cities, date(2027, 5, 10), None, now, check) == research
    assert charges == [(day_routes.LEG_COST, 9)] * 2

    token = intercity.store_research("trip", 3, "editor", research)
    assert intercity.load_research("trip", 3, "editor", token) == research.estimates
    with pytest.raises(HTTPException, match="expired"):
        intercity.load_research("trip", 4, "editor", token)
    with pytest.raises(HTTPException, match="expired"):
        intercity.load_research("trip", 3, "different-editor", token)


def test_planned_moves_link_to_google_maps_at_the_transfer_departure():
    class Provider:
        name = "Test matrix"

        def matrix(self, origins, destinations, mode, depart, timeout):
            return {(i, j): 180 for i in range(len(origins)) for j in range(len(destinations)) if i != j}

    day_routes.cache.clear()
    cities = ["Lisbon, Portugal", "Porto, Portugal"]
    trip = Trip(start_date=date(2027, 5, 10), end_date=date(2027, 5, 13), stages=None)
    leaves_on = intercity.move_days(trip, cities)
    assert leaves_on == {("Lisbon, Portugal", "Porto, Portugal"): date(2027, 5, 12)}  # two nights each, move on day 3
    research = intercity.research(Provider(), cities, date(2027, 5, 10), None, datetime(2027, 5, 1, tzinfo=UTC),
                                  lambda cost, units: None, leaves_on)
    links = {(item.origin, item.mode): item.directions_url for item in research.estimates}
    nine = calendar.timegm(datetime(2027, 5, 12, 9, 0).timetuple())  # 09:00 local on the move day, as Google reads it
    assert links["Lisbon, Portugal", "transit"].endswith(f"!8j{nine}!3e3")
    assert links["Lisbon, Portugal", "road"].endswith(f"!8j{nine}!3e0")
    assert "api=1" in links["Porto, Portugal", "transit"]  # not a planned move, so no date to plan for


def test_move_days_follow_saved_stages_and_skip_a_different_order():
    stages = [{"destination": "Porto, Portugal", "start_date": "2027-05-10", "end_date": "2027-05-10", "kind": "stay"},
              {"destination": "Lisbon, Portugal", "start_date": "2027-05-11", "end_date": "2027-05-13", "kind": "stay"}]
    trip = Trip(start_date=date(2027, 5, 10), end_date=date(2027, 5, 13), stages=stages)
    assert intercity.move_days(trip, ["Porto, Portugal", "Lisbon, Portugal"]) == {
        ("Porto, Portugal", "Lisbon, Portugal"): date(2027, 5, 11)}
    assert intercity.move_days(trip, ["Lisbon, Portugal", "Porto, Portugal"]) == {}
    assert intercity.move_days(Trip(start_date=None, end_date=None, stages=None), ["Porto, Portugal", "Lisbon, Portugal"]) == {}


@pytest.mark.parametrize("keep_endpoints", [False, True])
def test_intercity_orders_match_exhaustive_search_with_one_way_missing_edges(keep_endpoints):
    names = list("ABCDEF")
    edges = {}
    for origin, destination in permutations(names, 2):
        minutes = (ord(origin) * 17 + ord(destination) * 23) % 211
        if minutes % 5 != 0:
            edges[origin, destination] = Estimate(
                origin=origin, destination=destination, minutes=minutes + 1, mode="train", source="Test fixture",
                checked_on=date(2026, 12, 1), valid_through=date(2026, 12, 2),
                recorded_at=datetime(2026, 12, 1, tzinfo=UTC),
            )
    exhaustive = []
    for option in permutations(names):
        if list(option) == names or keep_endpoints and (option[0], option[-1]) != (names[0], names[-1]):
            continue
        legs = list(zip(option, option[1:]))
        if all(leg in edges for leg in legs):
            exhaustive.append((sum(edges[leg].minutes for leg in legs), option))
    actual = route_orders(names, edges, keep_endpoints)
    assert [(row.total_minutes, tuple(row.cities)) for row in actual] == sorted(exhaustive)[:3]
    assert all(list(zip(row.cities, row.cities[1:])) == [(leg.origin, leg.destination) for leg in row.legs] for row in actual)
    assert len({row.id for row in actual}) == len(actual)
    assert route_orders(names, {}, keep_endpoints) == []
