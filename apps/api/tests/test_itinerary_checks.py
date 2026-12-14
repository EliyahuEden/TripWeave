"""Double meals, tight transfers and requested kinds: what is flagged, what is left alone, and that nothing is changed."""

import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from tripweave import itinerary_checks, place_search, planning_style

from test_assistant import FakeModel, TwoPlaces, add, app, ask, call, reply, start_trip, use  # noqa: F401
from test_place_search import RAW

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "evals"))
import quality  # noqa: E402


def stop(name, start, minutes=60, category="Food", lat=38.71, lon=-9.14, locked=False):
    return {"id": name, "name": name, "start": start, "minutes": minutes, "category": category, "lat": lat, "lon": lon,
            "locked": locked, "day": "2027-05-10"}


def meals(*stops, asked=""):
    return [(item["meal"], item["other"]["name"], item["stop"]["name"]) for item in itinerary_checks.double_meals(list(stops), asked)]


def test_two_long_meals_close_together_are_flagged_and_the_shorter_one_is_offered_for_change():
    noon, later = stop("Tempura House", "12:00", 75), stop("Soba Counter", "13:20", 60)
    assert meals(noon, later) == [("lunch", "Tempura House", "Soba Counter")]
    message = itinerary_checks.double_meals([noon, later])[0]["message"]
    assert "Tempura House at 12:00" in message and "Soba Counter at 13:20" in message and "could be swapped" in message


def test_a_booked_meal_is_the_one_kept():
    assert meals(stop("Long walk-in", "12:00", 90), stop("Booked table", "13:30", 60, locked=True)) == [
        ("lunch", "Booked table", "Long walk-in")]
    both = itinerary_checks.double_meals([stop("A", "12:00", locked=True), stop("B", "13:00", locked=True)])
    assert "Both are booked" in both[0]["message"]


@pytest.mark.parametrize("second,asked", [
    (stop("Corner Cafe", "13:20", 30), ""),                      # a short coffee
    (stop("Old Bakery", "13:20", 45), ""),                       # a snack, however it is categorised
    (stop("Wine Bar", "13:20", 90), ""),                         # drinks are not a meal
    (stop("Soba Counter", "13:20", 60), "A food tour of Tokyo"),  # asked for
    (stop("Soba Counter", "13:20", 60), "Plan a tasting afternoon"),
])
def test_coffee_snacks_drinks_and_wanted_tastings_are_not_double_meals(second, asked):
    assert meals(stop("Tempura House", "12:00", 75), second, asked=asked) == []


def test_dinner_starts_at_five_for_the_planner_and_the_evaluation_alike():
    early, late = stop("Early table", "17:45", 75), stop("Late table", "19:30", 75)
    assert meals(early, late) == [("dinner", "Early table", "Late table")]
    assert quality.MEAL_RANGE["dinner"][0] == 17 * 60


def test_a_long_hop_with_little_time_is_reported_as_unchecked_not_as_a_timetable():
    monastery = stop("Monastery", "09:30", 90, "Sightseeing", 38.6979, -9.2068)
    lunch = stop("Chiado lunch", "11:30", lat=38.7107, lon=-9.1420)  # 30 min for about 5.8 km
    found = itinerary_checks.tight_transfers([monastery, lunch])
    assert [(item["other"]["name"], item["stop"]["name"], item["gap_minutes"]) for item in found] == [("Monastery", "Chiado lunch", 30)]
    assert "not checked" in found[0]["message"] and found[0]["km"] == 5.8


@pytest.mark.parametrize("second", [
    stop("Later lunch", "12:40", lat=38.7107, lon=-9.1420),        # enough time
    stop("Next door", "11:05", lat=38.6981, lon=-9.2065),          # a few steps
    stop("Overlapping", "10:30", lat=38.7107, lon=-9.1420),        # a clash is reported by the schedule check instead
    stop("Unmapped", "11:05", lat=None, lon=None),
])
def test_transfers_with_time_nearby_stops_and_missing_evidence_are_quiet(second):
    assert itinerary_checks.tight_transfers([stop("Monastery", "09:30", 90, "Sightseeing", 38.6979, -9.2068), second]) == []


@pytest.mark.parametrize("primary,types,name,category", [
    ("visitor_center", ["park", "tourist_attraction"], "Information Center", "Sightseeing"),
    ("observation_deck", ["tourist_attraction"], "Harbour Sky Tower", "Sightseeing"),
    ("tourist_attraction", ["observation_deck"], "River Skytree", "Sightseeing"),
    ("observation_deck", ["tourist_attraction"], "Ridge Viewpoint", "Nature"),
    ("buddhist_temple", ["park"], "Hill Temple", "Sightseeing"),
    ("park", ["visitor_center"], "Central Park", "Nature"),
    ("shopping_mall", ["observation_deck"], "Harbour Mall", "Shopping"),
    ("japanese_restaurant", ["restaurant"], "Noodle Room", "Food"),
])
def test_the_primary_type_decides_before_broader_tags(primary, types, name, category):
    place = place_search.parse_place(RAW | {"primaryType": primary, "types": types, "displayName": {"text": name}})
    assert place.category == category


def test_a_requested_kind_that_is_missing_is_named_and_wanted_repetition_is_not_a_fault():
    temples = [stop(f"Temple {n}", f"{9 + n * 2:02d}:00", category="Sightseeing") for n in range(3)]
    asked = "Temples and gardens, please."
    assert itinerary_checks.missing_kinds(temples, asked) == ["gardens"]
    assert itinerary_checks.missing_kinds([*temples, stop("Moss Garden", "16:00", category="Nature")], asked) == []
    assert itinerary_checks.missing_kinds(temples, "No museums today.") == []
    day = [{"day": 1, "stops": temples, "plan_rules": planning_style.day_rules(planning_style.Style(), weekday="", number=1, count=1)}]
    assert quality.variety(day, asked) == []
    assert quality.variety(day) == ["day 1 has three sightseeing stops in a row"]


def test_saved_days_are_checked_on_reading_and_nothing_is_changed(app, monkeypatch):
    use(monkeypatch, FakeModel(), TwoPlaces())
    with TestClient(app) as client:
        trip = start_trip(client)
        root = f"/api/v1/trips/{trip['id']}"
        for name, start, lat in (("Long lunch", "12:00", 38.71), ("Second lunch", "13:20", 38.76)):
            trip = client.post(root + "/activities", json=dict(
                revision=trip["revision"], day=trip["start_date"], start_time=start, duration_minutes=75,
                place=dict(name=name, category="Food", latitude=lat, longitude=-9.14))).json()
        checks = client.get(root + "/day-checks").json()
        assert [item["kind"] for item in checks] == ["second_meal", "transfer"]
        assert all(item["date"] == "2027-05-10" for item in checks)
        assert checks[1]["gap_minutes"] == 5 and checks[1]["other_id"] != checks[1]["activity_id"]
        assert client.get(root).json() == trip
        client.cookies.clear()
        assert client.get(root + "/day-checks").status_code == 401


def test_a_wine_tasting_or_a_trip_wide_like_does_not_change_the_days_checks():
    assert meals(stop("Tempura House", "12:00", 75), stop("Soba Counter", "13:20", 60), asked="Book a wine tasting.")
    temple = [stop("Temple", "09:00", category="Sightseeing")]
    assert itinerary_checks.missing_kinds(temple, "Plan day 2. We like gardens and museums.") == []
    assert itinerary_checks.missing_kinds(temple, "Plan day 2 with gardens. We like food.") == ["gardens"]


def test_a_change_held_for_review_lists_what_to_check_before_it_is_applied(app, monkeypatch):
    class Far(TwoPlaces):
        def search(self, *args):
            return [place_search.parse_place(RAW | {"id": f"far{n}", "displayName": {"text": name}, "location": spot}, args[1])
                    for n, (name, spot) in enumerate([("Harbour Sight", {"latitude": 38.70, "longitude": -9.21}),
                                                      ("Hill Sight", {"latitude": 38.701, "longitude": -9.209})])]

    swap = [add(None, action="clear_day", start=None), add("P1", start="12:00") | {"duration_minutes": 75}, add("P2", start="13:20") | {"duration_minutes": 60}]
    use(monkeypatch, FakeModel([call("search_places", {"query": "sights", "kind": None, "destination": None})],
                               [call("update_itinerary", {"operations": swap})], [reply()], [reply()]), Far())
    with TestClient(app) as client:
        trip = start_trip(client)
        root = f"/api/v1/trips/{trip['id']}"
        for hour in (10, 13, 16):  # enough planned stops that replacing them counts as a major change
            trip = client.post(root + "/activities", json=dict(revision=trip["revision"], day=trip["start_date"],
                               start_time=f"{hour}:00", duration_minutes=60,
                               place=dict(name=f"Old plan {hour}", category="Culture"))).json()
        content = ask(client, trip["id"], "Replace day 1 with two sights")[-1]["message"]["content"]
        assert content["preview"]["status"] == "waiting"
        checks = content["review"]["days"][0]["checks"]
        assert len(checks) == 1 and checks[0].startswith("Two lunches: Harbour Sight at 12:00 and Hill Sight at 13:20.")
        assert client.get(root).json() == trip
