import os
from datetime import UTC, date, datetime, time
from pathlib import Path
from zoneinfo import ZoneInfo

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient

from tripweave import day_routes, provider_budget
from tripweave.database import make_engine
from tripweave.main import create_app
from tripweave.provider_http import ProviderUnavailable

LISBON = ZoneInfo("Europe/Lisbon")
NOW = datetime(2027, 5, 1, 9, 0, tzinfo=UTC)


def stop(name, lat, lng, departs=None):
    return day_routes.Stop(id=name, latitude=lat, longitude=lng, departs=departs)


class FakeRoutes:
    name = "fake-routes"

    def __init__(self, answers=None, fail=False):
        self.answers = answers or {}
        self.fail = fail
        self.calls = []

    def route(self, origin, destination, mode, departs, timeout):
        self.calls.append((origin.id, destination.id, mode, departs))
        if self.fail:
            raise ProviderUnavailable(reason="SERVICE_DISABLED")
        return self.answers.get(mode, day_routes.Found(minutes=9, meters=700))


@pytest.fixture(autouse=True)
def empty_cache():
    day_routes.cache.clear()
    yield
    day_routes.cache.clear()


def test_short_hops_walk_and_long_ones_take_transit():
    provider = FakeRoutes({"walk": day_routes.Found(minutes=8, meters=650),
                           "transit": day_routes.Found(minutes=22, meters=5200, lines=["Metro Blue", "Bus 728"])})
    charged = []
    stops = [stop("a", 38.7100, -9.1400), stop("b", 38.7140, -9.1400), stop("c", 38.7500, -9.1900)]
    legs = day_routes.day_routes(provider, stops, date(2027, 5, 10), LISBON, charged.append, NOW)
    assert [(leg.from_id, leg.to_id, leg.mode, leg.minutes) for leg in legs] == [("a", "b", "walk", 8), ("b", "c", "transit", 22)]
    assert legs[1].lines == ["Metro Blue", "Bus 728"] and legs[0].lines == []
    assert "travelmode=transit" in legs[1].directions_url  # stops without a planned time: Google's "leave now" link
    assert charged == [day_routes.LEG_COST] * 2


def test_city_comparison_checks_both_modes_and_caches_the_requested_departure():
    provider = FakeRoutes({
        "transit": day_routes.Found(minutes=198, meters=320000, lines=["Train"]),
        "drive": day_routes.Found(minutes=172, meters=314000),
    })
    day = date(2027, 5, 10)
    stops = [stop("Lisbon", 38.71, -9.14, datetime.combine(day, time(9, 15), LISBON)),
             stop("Porto", 41.16, -8.61)]
    charges = []
    legs = day_routes.day_routes(provider, stops, day, LISBON, charges.append, NOW, compare_modes=True)
    assert [(leg.mode, leg.minutes) for leg in legs] == [("transit", 198), ("drive", 172)]
    assert provider.calls[0][3].minute == 15
    day_routes.day_routes(provider, stops, day, LISBON, charges.append, NOW, compare_modes=True)
    assert charges == [day_routes.LEG_COST] * 2
    stops[0].departs = datetime.combine(day, time(9, 45), LISBON)
    day_routes.day_routes(provider, stops, day, LISBON, charges.append, NOW, compare_modes=True)
    assert provider.calls[-1][3].minute == 45 and len(charges) == 3


def test_transit_without_a_line_is_reported_as_a_walk_and_no_route_falls_back_to_driving():
    walked = FakeRoutes({"transit": day_routes.Found(minutes=19, meters=1600)})
    legs = day_routes.day_routes(walked, [stop("a", 38.71, -9.14), stop("b", 38.73, -9.14)], date(2027, 5, 10), LISBON,
                                 lambda key: None, NOW)
    assert legs[0].mode == "walk" and legs[0].typical is False
    day_routes.cache.clear()

    class NoTransit(FakeRoutes):
        def route(self, origin, destination, mode, departs, timeout):
            super().route(origin, destination, mode, departs, timeout)
            return None if mode == "transit" else day_routes.Found(minutes=14, meters=9000)

    provider = NoTransit()
    legs = day_routes.day_routes(provider, [stop("a", 38.71, -9.14), stop("b", 38.79, -9.14)], date(2027, 5, 10), LISBON,
                                 lambda key: None, NOW)
    assert [call[2] for call in provider.calls] == ["transit", "drive"]
    assert (legs[0].mode, legs[0].minutes) == ("drive", 14)


def test_transit_leaves_when_the_previous_stop_ends_or_the_same_slot_next_week():
    provider = FakeRoutes({"transit": day_routes.Found(minutes=20, meters=4000, lines=["Tram 28"])})
    ends = datetime(2027, 5, 10, 11, 30, tzinfo=LISBON)
    stops = [stop("a", 38.71, -9.14, ends), stop("b", 38.75, -9.19)]
    soon = day_routes.day_routes(provider, stops, date(2027, 5, 10), LISBON, lambda key: None, NOW)
    assert provider.calls[0][3] == ends and soon[0].typical is False

    day_routes.cache.clear()
    far = datetime(2027, 9, 6, 11, 30, tzinfo=LISBON)  # a Monday, over two months away
    legs = day_routes.day_routes(provider, [stop("a", 38.71, -9.14, far), stop("b", 38.75, -9.19)], date(2027, 9, 6),
                                 LISBON, lambda key: None, NOW)
    departs = provider.calls[-1][3]
    assert departs.weekday() == 0 and departs.time() == time(11, 30) and 0 < (departs - NOW).days <= 7
    assert legs[0].typical is True


def test_answers_are_cached_and_a_spent_budget_stops_the_call():
    provider = FakeRoutes()
    stops = [stop("a", 38.7100, -9.1400), stop("b", 38.7140, -9.1400)]
    day_routes.day_routes(provider, stops, date(2027, 5, 10), LISBON, lambda key: None, NOW)
    day_routes.day_routes(provider, stops, date(2027, 5, 10), LISBON, lambda key: None, NOW)
    assert len(provider.calls) == 1

    def spent(key):
        raise ProviderUnavailable()

    with pytest.raises(ProviderUnavailable):
        day_routes.day_routes(provider, [stop("a", 38.72, -9.14), stop("b", 38.721, -9.14)], date(2027, 5, 10), LISBON,
                              spent, NOW)
    assert len(provider.calls) == 1


def test_parse_route_reads_duration_distance_and_lines():
    reply = {"routes": [{"duration": "1265s", "distanceMeters": 5230, "legs": [{"steps": [
        {"travelMode": "WALK"},
        {"travelMode": "TRANSIT", "transitDetails": {"transitLine": {"nameShort": "B", "vehicle": {"type": "SUBWAY"}}}},
        {"travelMode": "TRANSIT", "transitDetails": {"transitLine": {"name": "Linea 87", "vehicle": {"type": "BUS"}}}},
        {"travelMode": "TRANSIT", "transitDetails": {"transitLine": {"nameShort": "B", "vehicle": {"type": "SUBWAY"}}}},
    ]}]}]}
    found = day_routes.parse_route(reply)
    assert (found.minutes, found.meters, found.lines) == (22, 5230, ["Metro B", "Bus Linea 87"])
    assert day_routes.parse_route({}) is None
    assert day_routes.parse_route({"routes": [{"duration": "nonsense"}]}) is None
    with pytest.raises(ProviderUnavailable):
        day_routes.parse_route([])


def test_google_request_asks_for_transit_at_the_departure_time(monkeypatch):
    sent = {}

    def post(url, body, headers, timeout, limit):
        sent.update(url=url, body=body, headers=headers)
        return {"routes": [{"duration": "600s", "distanceMeters": 3000}]}

    monkeypatch.setattr(day_routes, "post_json", post)
    monkeypatch.delenv("TRIPWEAVE_GOOGLE_ROUTES_URL", raising=False)
    found = day_routes.GoogleRoutesProvider("k").route(stop("a", 38.7, -9.1), stop("b", 38.8, -9.2), "transit",
                                                       datetime(2027, 5, 10, 11, 30, tzinfo=LISBON), 5)
    assert found.minutes == 10
    assert sent["url"] == "https://routes.googleapis.com/directions/v2:computeRoutes"
    assert sent["body"]["travelMode"] == "TRANSIT" and sent["body"]["departureTime"] == "2027-05-10T10:30:00Z"
    assert sent["headers"]["X-Goog-Api-Key"] == "k" and "routes.duration" in sent["headers"]["X-Goog-FieldMask"]


def test_configured_needs_key_and_cost_limits(monkeypatch):
    monkeypatch.setenv("TRIPWEAVE_GOOGLE_MAPS_KEY", "k")
    monkeypatch.delenv(day_routes.LEG_COST, raising=False)
    monkeypatch.setenv("TRIPWEAVE_PROVIDER_DAILY_MAX_MICROS", "5000000")
    assert day_routes.configured() is None
    monkeypatch.setenv(day_routes.LEG_COST, "15000")
    assert isinstance(day_routes.configured(), day_routes.GoogleRoutesProvider)
    monkeypatch.setenv("TRIPWEAVE_ROUTES_PROVIDER", "off")
    assert day_routes.configured() is None


@pytest.fixture
def app(tmp_path, monkeypatch):
    url = os.getenv("TRIPWEAVE_TEST_DATABASE_URL", f"sqlite:///{(tmp_path / 'routes.sqlite3').as_posix()}")
    monkeypatch.setenv("DATABASE_URL", url)
    config = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    if os.getenv("TRIPWEAVE_TEST_DATABASE_URL"):
        command.downgrade(config, "base")
    command.upgrade(config, "head")
    monkeypatch.setenv("TRIPWEAVE_PROVIDER_DAILY_MAX_MICROS", "5000000")
    monkeypatch.setenv(day_routes.LEG_COST, "15000")
    return create_app(url, embedded_planner=False)


def plan_day(client):
    assert client.post("/api/v1/auth/guest").status_code == 201
    trip = client.post("/api/v1/trips", json=dict(name="Lisbon", destinations=["Lisbon"], start_date="2027-05-10",
                                                   end_date="2027-05-12", timezone="Europe/Lisbon")).json()
    revision = trip["revision"]
    for name, lat, lng, start in (("Castle", 38.7139, -9.1335, "10:00"), ("Note", None, None, None),
                                  ("Cathedral", 38.7100, -9.1360, "12:00"), ("Belem Tower", 38.6916, -9.2160, None)):
        place = {"name": name, "category": "Sightseeing"} | ({"latitude": lat, "longitude": lng} if lat else {})
        reply = client.post(f"/api/v1/trips/{trip['id']}/activities", json={
            "revision": revision, "day": "2027-05-10", "place": place, "duration_minutes": 60, "start_time": start})
        assert reply.status_code == 201, reply.text
        revision = reply.json()["revision"]
    return reply.json()


def test_day_routes_route_mapped_runs_and_report_when_off(app, monkeypatch):
    provider = FakeRoutes({"walk": day_routes.Found(minutes=7, meters=500),
                           "transit": day_routes.Found(minutes=25, meters=7000, lines=["Tram 15E"])})
    with TestClient(app) as client, TestClient(app) as outsider:
        trip = plan_day(client)
        ids = {row["place"]["name"]: row["id"] for row in trip["activities"]}
        monkeypatch.setattr(day_routes, "configured", lambda: None)
        off = client.get(f"/api/v1/trips/{trip['id']}/day-routes", params={"day": "2027-05-10"})
        assert off.status_code == 200 and off.json()["available"] is False

        monkeypatch.setattr(day_routes, "configured", lambda: provider)
        body = client.get(f"/api/v1/trips/{trip['id']}/day-routes", params={"day": "2027-05-10"}).json()
        assert body["available"] and body["source"] == "fake-routes"
        # The unmapped note breaks the chain: castle → cathedral is not routed past it.
        assert [(leg["from_id"], leg["to_id"], leg["mode"]) for leg in body["legs"]] == [
            (ids["Cathedral"], ids["Belem Tower"], "transit")]
        # Leaves when the cathedral visit ends: 13:00 on a Monday (moved to a week with timetables).
        departs = provider.calls[0][3].astimezone(LISBON)
        assert departs.weekday() == 0 and departs.time() == time(13, 0)
        assert body["legs"][0]["lines"] == ["Tram 15E"]

        assert outsider.post("/api/v1/auth/guest").status_code == 201
        assert outsider.get(f"/api/v1/trips/{trip['id']}/day-routes", params={"day": "2027-05-10"}).status_code == 404


def test_day_routes_turn_provider_failure_into_503(app, monkeypatch):
    monkeypatch.setattr(day_routes, "configured", lambda: FakeRoutes(fail=True))
    with TestClient(app) as client:
        trip = plan_day(client)
        response = client.get(f"/api/v1/trips/{trip['id']}/day-routes", params={"day": "2027-05-10"})
        assert response.status_code == 503
        assert response.json() == {"detail": "Travel times are temporarily unavailable. Try again in a moment."}


@pytest.mark.parametrize("cap", [1, 15000])
def test_day_routes_reports_when_the_daily_limit_prevents_live_travel_times(app, monkeypatch, cap):
    provider = FakeRoutes()
    monkeypatch.setattr(day_routes, "configured", lambda: provider)
    monkeypatch.setenv("TRIPWEAVE_PROVIDER_DAILY_MAX_MICROS", str(cap))
    if cap == 15000:
        engine = make_engine(os.environ["DATABASE_URL"])
        try:
            provider_budget.reserve(engine, day_routes.LEG_COST)
        finally:
            engine.dispose()
    with TestClient(app) as client:
        trip = plan_day(client)
        response = client.get(f"/api/v1/trips/{trip['id']}/day-routes", params={"day": "2027-05-10"})
        assert response.status_code == 503
        assert response.json() == {"detail": "Live travel times are paused until tomorrow (daily limit reached)."}
        assert provider.calls == []


def test_matrix_estimates_both_directions_when_google_is_off():
    stops = [stop("a", 0, 0), stop("b", 0.008, 0)]
    matrix = day_routes.travel_matrix(None, stops, NOW.date(), LISBON, pytest.fail, NOW)
    assert {pair: fact.value for pair, fact in matrix.items()} == {("a", "b"): 16, ("b", "a"): 16}
    assert all(fact.confidence == "estimated" for fact in matrix.values())


def test_matrix_charges_requested_elements_and_caches_reversed_order(monkeypatch):
    provider = day_routes.GoogleRoutesProvider("fake-key")
    requests = []

    def google(url, body, headers, timeout):
        assert url.endswith("/distanceMatrix/v2:computeRouteMatrix")
        mode = body["travelMode"]
        requests.append((mode, len(body["origins"]) * len(body["destinations"])))
        if mode == "TRANSIT":
            assert body["departureTime"].endswith("Z")
            return [{"condition": "ROUTE_NOT_FOUND"}]
        return [{"originIndex": i, "destinationIndex": j, "condition": "ROUTE_EXISTS",
                 "duration": "420s" if mode == "WALK" else "1080s"}
                for i in range(len(body["origins"])) for j in range(len(body["destinations"]))]

    monkeypatch.setattr(day_routes, "post_json", google)
    charges = []
    stops = [stop("a", 0, 0), stop("b", 0.008, 0), stop("c", 0.05, 0)]
    matrix = day_routes.travel_matrix(provider, stops, NOW.date(), LISBON,
                                     lambda key, units: charges.append((key, units)), NOW)
    assert matrix["a", "b"].value == matrix["b", "a"].value == 7
    assert all(matrix[pair].value == 18 for pair in (("a", "c"), ("c", "a"), ("b", "c"), ("c", "b")))
    assert {mode: sum(units for kind, units in requests if kind == mode) for mode, _ in requests} == {
        "WALK": 2, "TRANSIT": 4, "DRIVE": 4,
    }
    assert charges == [(day_routes.LEG_COST, units) for _, units in requests]
    assert day_routes.travel_matrix(provider, stops[::-1], NOW.date(), LISBON, pytest.fail, NOW) == matrix


def test_adding_a_stop_pays_only_for_the_pairs_it_adds(monkeypatch):
    class Provider:
        name = "Counted routes"

        def matrix(self, origins, destinations, mode, departs, timeout):
            return {(i, j): 12 for i in range(len(origins)) for j in range(len(destinations))}

    day_routes.cache.clear()
    charged = []
    count = lambda key, units: charged.append(units)
    walk = [stop("a", 0, 0), stop("b", 0.004, 0), stop("c", 0.008, 0)]  # all within walking distance of each other
    day_routes.travel_matrix(Provider(), walk, NOW.date(), LISBON, count, NOW)
    assert sum(charged) == 6
    charged.clear()
    day_routes.travel_matrix(Provider(), walk + [stop("d", 0.012, 0)], NOW.date(), LISBON, count, NOW)
    assert sum(charged) == 6  # d to a, b, c and back; the first six pairs come from the cache
    day_routes.travel_matrix(Provider(), walk + [stop("d", 0.012, 0)], NOW.date(), LISBON, pytest.fail, NOW)


def test_route_proposal_previews_and_applies_to_mapped_unscheduled_stops(app, monkeypatch):
    monkeypatch.setattr(day_routes, "configured", lambda: None)
    with TestClient(app) as client:
        assert client.post("/api/v1/auth/guest").status_code == 201
        day = "2027-05-10"
        trip = client.post("/api/v1/trips", json=dict(name="Lisbon", destinations=["Lisbon"], start_date=day,
                                                       end_date=day, timezone="Europe/Lisbon")).json()
        path = f"/api/v1/trips/{trip['id']}"
        for name, lat, start in (("Castle", 38.71, "09:00"), ("Tower", 38.74, None), ("Museum", 38.711, None)):
            added = client.post(path + "/activities", json={"revision": trip["revision"], "day": day,
                "duration_minutes": 60, "start_time": start,
                "place": {"name": name, "category": "Sightseeing", "latitude": lat, "longitude": -9.14}})
            assert added.status_code == 201, added.text
            trip = added.json()
        preview = client.post(path + "/schedule-proposals", json={"revision": trip["revision"], "route_day": day}).json()
        assert preview["route"]["before_minutes"] - preview["route"]["after_minutes"] >= 10
        assert client.get(path).json() == trip
        applied = client.post(path + f"/schedule-proposals/{preview['id']}/apply", json={"revision": trip["revision"]})
        assert applied.status_code == 200, applied.text
        assert [(row["place"]["name"], row["start_time"]) for row in applied.json()["activities"]] == [
            ("Castle", "09:00:00"), ("Museum", "10:05:00"), ("Tower", "12:05:00"),
        ]


def test_directions_links_leave_at_the_planned_time_on_the_trip_date():
    provider = FakeRoutes({"transit": day_routes.Found(minutes=22, meters=5200, lines=["Metro Blue"])})
    leaves = datetime(2027, 12, 14, 9, 0, tzinfo=LISBON)
    stops = [stop("a", 38.7100, -9.1400).model_copy(update={"departs": leaves}), stop("c", 38.7500, -9.1900)]
    [leg] = day_routes.day_routes(provider, stops, date(2027, 12, 14), LISBON, lambda _: None, NOW)
    # 2027-12-14 09:00 local, as wall-clock seconds, departing at, by transit.
    assert leg.directions_url.endswith("/data=!4m6!4m5!2m3!6e0!7e2!8j1828774800!3e3")
    assert leg.directions_url.startswith("https://www.google.com/maps/dir/38.710000,-9.140000/38.750000,-9.190000/")


def test_a_short_walk_ends_the_option_search_when_asked():
    a, b = stop("a", 38.7100, -9.1400), stop("b", 38.7160, -9.1400)  # about 670 m: walk and transit are both asked for
    day, zone = date(2027, 5, 10), ZoneInfo("Europe/Lisbon")
    charged = []
    routes = FakeRoutes({"walk": day_routes.Found(minutes=9, meters=700),
                         "transit": day_routes.Found(minutes=7, meters=800, lines=["28"])})
    short = day_routes.leg_options(routes, a, b, day, zone, charged.append, stop_at_short_walk=True)
    assert [option.mode for option in short] == ["walk"] and [call[2] for call in routes.calls] == ["walk"]
    full = day_routes.leg_options(routes, a, b, day, zone, charged.append)
    assert [option.mode for option in full] == ["walk", "transit"]
    assert day_routes.recommend(short)[0].mode == day_routes.recommend(full)[0].mode == "walk"
    assert len(charged) == 2  # the walk was paid once and then served from the cache


def test_a_long_walk_still_compares_transit():
    a, b = stop("a", 38.7100, -9.1400), stop("b", 38.7250, -9.1400)  # about 1.7 km
    routes = FakeRoutes({"walk": day_routes.Found(minutes=22, meters=1700)})
    options = day_routes.leg_options(routes, a, b, date(2027, 5, 10), ZoneInfo("Europe/Lisbon"), lambda key: None,
                                     stop_at_short_walk=True)
    assert [call[2] for call in routes.calls] == ["walk", "transit", "drive"] and len(options) >= 2


def test_parse_route_reads_each_ride_and_merges_the_walks_between():
    walk = lambda seconds: {"travelMode": "WALK", "staticDuration": f"{seconds}s"}  # noqa: E731
    ride = {"travelMode": "TRANSIT", "staticDuration": "720s", "transitDetails": {
        "transitLine": {"nameShort": "28", "vehicle": {"type": "TRAM"}}, "headsign": "Campo Ourique", "stopCount": 7,
        "stopDetails": {"departureStop": {"name": "Martim Moniz"}, "arrivalStop": {"name": "Estrela"}},
        "localizedValues": {"departureTime": {"time": {"text": "10:14"}}}}}
    reply = {"routes": [{"duration": "1500s", "distanceMeters": 4100, "legs": [{"steps": [walk(120), walk(60), ride, walk(240)]}]}]}
    found = day_routes.parse_route(reply)
    assert [step.model_dump(exclude_none=True) for step in found.steps] == [
        {"mode": "walk", "minutes": 3},
        {"mode": "ride", "minutes": 12, "line": "Tram 28", "board": "Martim Moniz", "alight": "Estrela", "stops": 7,
         "headsign": "Campo Ourique", "departs": "10:14"},
        {"mode": "walk", "minutes": 4},
    ]
    # A walk-only answer keeps no steps: the leg already says it is a walk.
    assert day_routes.parse_route({"routes": [{"duration": "300s", "distanceMeters": 400, "legs": [{"steps": [walk(300)]}]}]}).steps == []
