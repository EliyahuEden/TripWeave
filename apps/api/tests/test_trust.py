"""What a traveller asks for and edits is what the app keeps and shows."""

from datetime import date, time

from fastapi.testclient import TestClient
from test_studio import TRIP, create, studio  # noqa: F401  (the fixture)

from tripweave import planning_style
from tripweave.day_order import CannotFit, Timed, retime, tidy
from tripweave.feasibility import Stop
from tripweave.starter_contracts import StarterBrief

DAY = TRIP["start_date"]


def at(hour, minute=0):
    return hour * 60 + minute


def stop(name, hour, duration=60, locked=False):
    return Timed(name, at(hour), duration, locked)


def test_a_long_request_keeps_its_last_wish():
    request = ("We love markets, food and views. " * 20)[:480] + " Friday should be mostly shopping, no museums."
    assert 400 < len(request) <= 600
    brief = StarterBrief(pace="balanced", travelers=4, protect_arrival=False, interests=[], must_visit=[], notes=request)
    assert "friday" in planning_style.for_texts([brief.notes]).days


def test_reordering_moves_times_and_keeps_the_gaps():
    # 09:00-10:00, 15 minutes, 10:15-11:45; the second stop is now first.
    changed = retime([Timed("b", at(10, 15), 90, False), Timed("a", at(9), 60, False)], [])
    assert changed == {"b": at(9), "a": at(10, 45)}
    assert retime([stop("a", 9), stop("b", 11)], []) == {}


def test_reordering_never_moves_a_locked_stop_or_runs_into_a_booking():
    changed = retime([stop("b", 11), stop("a", 9), stop("dinner", 19, locked=True)], [])
    assert set(changed) == {"a", "b"}
    for stops in ([stop("late", 18), stop("dinner", 12, locked=True)], [stop("b", 23), stop("a", 9, duration=900)]):
        try:
            retime(stops, [])
        except CannotFit:
            continue
        raise AssertionError("expected the order not to fit")
    # "a" would land on 12:00, where a commitment runs until 12:30, so it starts after it.
    assert retime([stop("b", 12), stop("a", 9)], [(at(11, 30), at(12, 30))])["a"] == at(12, 30)


def test_tidy_orders_by_time_and_gives_untimed_stops_a_free_slot():
    def row(name, start, duration=60):
        return Stop(name, name, date.fromisoformat(DAY), start, duration)

    ordered = tidy((row("late", time(14)), row("walk", None, 45), row("early", time(9))), [])
    assert [(item.id, item.start) for item in ordered] == [("early", time(9)), ("walk", time(10, 10)), ("late", time(14))]


def add(client, trip, name, start, **extra):
    response = client.post(f"/api/v1/trips/{trip['id']}/activities", json={
        "revision": trip["revision"], "day": DAY, "duration_minutes": 60, "start_time": start,
        "place": {"name": name, "category": "Sightseeing"}, **extra})
    assert response.status_code == 201, response.text
    return response.json()


def test_move_retimes_the_day_and_one_undo_restores_it(studio):
    app, _ = studio
    with TestClient(app) as client:
        client.post("/api/v1/auth/guest")
        trip = add(client, add(client, create(client), "Museum", "10:00"), "Lunch", "12:00")
        path = f"/api/v1/trips/{trip['id']}"
        lunch = trip["activities"][1]["id"]
        moved = client.post(f"{path}/activities/{lunch}/move", json={"revision": trip["revision"], "day": DAY, "position": 0}).json()
        assert [(a["place"]["name"], a["start_time"]) for a in moved["activities"]] == [("Lunch", "10:00:00"), ("Museum", "12:00:00")]
        assert [change["name"] for change in moved["retimed"]] == ["Lunch", "Museum"]
        assert "retimed" not in client.get(path).json()
        restored = client.post(f"{path}/versions/{trip['revision']}/restore", json={"revision": moved["revision"]}).json()
        assert [a["start_time"] for a in restored["activities"]] == ["10:00:00", "12:00:00"]


def test_optimize_offers_an_order_for_an_untimed_day_without_applying_it(studio):
    app, _ = studio
    with TestClient(app) as client:
        client.post("/api/v1/auth/guest")
        trip = add(client, add(client, create(client), "Walk", None), "Castle", "09:00")
        path = f"/api/v1/trips/{trip['id']}"
        offered = client.post(path + "/schedule-proposals", json={"revision": trip["revision"], "route_day": DAY})
        proposal = offered.json()
        assert proposal["id"] and proposal["unavailable"] is None, offered.text
        assert client.get(path).json()["activities"][0]["start_time"] is None
        applied = client.post(f"{path}/schedule-proposals/{proposal['id']}/apply", json={"revision": trip["revision"]}).json()
        assert [(a["place"]["name"], a["start_time"]) for a in applied["activities"]] == [("Castle", "09:00:00"), ("Walk", "10:10:00")]


def test_placeholder_dates_stay_labelled_until_the_traveller_chooses(studio):
    app, _ = studio
    with TestClient(app) as client:
        client.post("/api/v1/auth/guest")
        created = client.post("/api/v1/trips/from-brief", json={
            "name": "Flexible Porto", "destinations": [{"name": "Porto", "timezone": "Europe/Lisbon", "days": 3}],
            "start_date": "2027-03-01", "end_date": "2027-03-03", "generate": False, "placeholder_dates": True,
            "request_key": "33333333-3333-4333-8333-333333333333",
            "brief": {"pace": "balanced", "travelers": 2, "protect_arrival": False, "interests": [], "must_visit": [], "notes": ""}})
        trip = created.json()
        assert trip["placeholder_dates"] is True, created.text
        path = f"/api/v1/trips/{trip['id']}"
        added = client.post(path + "/activities", json={"revision": trip["revision"], "day": "2027-03-02", "duration_minutes": 60,
                            "start_time": "10:00", "place": {"name": "Livraria", "category": "Culture"}}).json()
        assert client.get("/api/v1/trips").json()[0]["placeholder_dates"] is True
        assert client.get(path + "/daylight").json() == [] == client.get(path + "/weather").json()
        assert client.get(path + "/calendar").status_code == 409

        chosen = client.post(path + "/dates", json={"revision": added["revision"], "start_date": "2027-03-02"}).json()  # one day later: old and new dates overlap
        assert "placeholder_dates" not in chosen
        assert (chosen["start_date"], chosen["end_date"]) == ("2027-03-02", "2027-03-04")
        assert [a["day"] for a in chosen["activities"]] == ["2027-03-03"]
        assert client.get(path + "/daylight").json()
        assert client.get(path + "/calendar").status_code == 200
        again = client.post(path + "/dates", json={"revision": chosen["revision"], "start_date": "2027-07-01"})
        assert again.status_code == 409
        assert "placeholder_dates" not in create(client)
