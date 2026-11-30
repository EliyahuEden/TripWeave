from datetime import date, datetime, UTC
from zoneinfo import ZoneInfo

import pytest

from tripweave import travel_research as travel

PUBLIC = travel.PublicPlace("local", "Example Museum", 38.69, -9.21)
OFFICIAL = {"id": "exampleProvider", "displayName": {"text": PUBLIC.name},
            "location": {"latitude": PUBLIC.latitude, "longitude": PUBLIC.longitude}}
PROVIDER = travel.GoogleTravelProvider("test-key")
DAY = date(2027, 5, 10)


@pytest.mark.parametrize("body, expected", [
    ({"places": [OFFICIAL]}, "exampleProvider"),
    ({"places": [OFFICIAL, OFFICIAL | {"id": "secondMatch"}]}, None),
    ({"places": [OFFICIAL | {"location": {"latitude": 40.0, "longitude": -9.21}}]}, None),
    ({"places": [OFFICIAL | {"displayName": {"text": "Museum Extension"}}]}, None),
    ({"places": [OFFICIAL], "nextPageToken": "more"}, None),
    ({}, None),
])
def test_google_place_lookup_keeps_ambiguous_or_far_results_unknown(monkeypatch, body, expected):
    def respond(url, payload, headers, timeout):
        assert url.endswith("places:searchText")
        assert headers["X-Goog-Api-Key"] == "test-key"
        assert payload["textQuery"] == PUBLIC.name
        assert timeout == 2
        return body

    monkeypatch.setattr(travel, "post_json", respond)
    result = PROVIDER.lookup(PUBLIC, 2)
    assert (result.provider_id if result else None) == expected


def point(day, hour, minute=0):
    return {"date": {"year": day.year, "month": day.month, "day": day.day}, "hour": hour, "minute": minute}


def test_opening_hours_use_dated_overnight_windows_and_local_time():
    hours = {"periods": [{"open": point(DAY, 22), "close": point(date(2027, 5, 11), 2)}]}
    matched = travel.Match("test-place", hours)
    result = travel.opening_fact(matched, date(2027, 5, 11), ZoneInfo("Europe/Lisbon"))
    assert result.confidence == "estimated"
    assert result.value[0].start == datetime(2027, 5, 10, 21, tzinfo=UTC)
    assert result.value[0].end == datetime(2027, 5, 11, 1, tzinfo=UTC)
    assert travel.opening_fact(matched, date(2027, 5, 12), ZoneInfo("Europe/Lisbon")) is None


@pytest.mark.parametrize("hours", [
    None, {}, {"periods": []}, {"periods": [{"open": {"day": 1, "hour": 9}}]},
    {"periods": [{"open": point(DAY, 9) | {"truncated": True}, "close": point(DAY, 17)}]},
    {"periods": [{"open": point(DAY, 17), "close": point(DAY, 9)}]},
])
def test_unknown_opening_hours_do_not_fabricate_a_closure(hours):
    assert travel.opening_fact(travel.Match("test-place", hours), DAY, ZoneInfo("Europe/Lisbon")) is None


def test_route_matrix_rounds_up_and_rejects_bad_cells(monkeypatch):
    def respond(url, payload, headers, timeout):
        assert url.endswith("distanceMatrix/v2:computeRouteMatrix")
        assert payload["origins"][0]["waypoint"] == {"placeId": "first"}
        assert payload["travelMode"] == "WALK"
        assert "status" in headers["X-Goog-FieldMask"]
        return [
            {"destinationIndex": 1, "condition": "ROUTE_EXISTS", "duration": "60.000000001s"},
            {"originIndex": 1, "condition": "ROUTE_EXISTS", "duration": "50s", "status": {"code": 5}},
            {"originIndex": 2, "condition": "ROUTE_NOT_FOUND", "duration": "50s"},
            {"originIndex": 2, "destinationIndex": 1, "condition": "ROUTE_EXISTS", "duration": "0s"},
            {"originIndex": 1, "destinationIndex": 2, "condition": "ROUTE_EXISTS", "duration": "50s"},
            {"originIndex": 1, "destinationIndex": 2, "condition": "ROUTE_EXISTS", "duration": "55s"},
            {"destinationIndex": 2, "condition": "ROUTE_EXISTS", "duration": "3s", "fallbackInfo": {"reason": "test"}},
        ]

    monkeypatch.setattr(travel, "post_json", respond)
    assert PROVIDER.routes(tuple(travel.Match(name, None) for name in ("first", "second", "third")), 2) == {(0, 1): 2}
