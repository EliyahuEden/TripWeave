"""What a traveller asks for and edits is what the app keeps and shows."""

from datetime import date, time

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session
from fastapi import HTTPException
from fastapi.testclient import TestClient
from test_studio import TRIP, create, studio  # noqa: F401  (the fixture)

from tripweave import operations, planning_style
from tripweave.database import make_engine
from tripweave.models import ProviderDailyBudget, Trip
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


class CountingRedis:
    def __init__(self):
        self.counts, self.queued = {}, []

    def pipeline(self):
        self.queued = []
        return self

    def __enter__(self):
        return self

    def __exit__(self, *_):
        return False

    def incr(self, key):
        self.counts[key] = self.counts.get(key, 0) + 1
        self.queued.append(self.counts[key])

    def expire(self, *_, **__):
        self.queued.append(True)

    def execute(self):
        return self.queued


def test_one_visitor_reaching_a_limit_leaves_others_able_to_sign_up(monkeypatch):
    monkeypatch.setenv("TRIPWEAVE_RATE_LIMITS", "1")
    redis = CountingRedis()
    operations.client_address.set("203.0.113.1")
    for _ in range(operations.LIMITS["signup"][0]):
        operations.rate_limit(redis, "signup")
    with pytest.raises(HTTPException) as refused:
        operations.rate_limit(redis, "signup")
    assert refused.value.status_code == 429
    operations.client_address.set("203.0.113.2")
    operations.rate_limit(redis, "signup")
    operations.client_address.set(None)


def test_one_account_cannot_use_the_days_whole_budget(tmp_path, monkeypatch):
    from tripweave import provider_budget
    from tripweave.database import make_engine
    from tripweave.models import Base, User

    engine = make_engine(f"sqlite:///{(tmp_path / 'budget.sqlite3').as_posix()}")
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        db.add_all([User(id="a"), User(id="b")])
        db.commit()
    monkeypatch.setenv("TEST_COST", "1000")
    monkeypatch.setenv("TRIPWEAVE_PROVIDER_DAILY_MAX_MICROS", "10000")
    monkeypatch.setenv(provider_budget.ACCOUNT_MAX, "2500")
    with provider_budget.on_account("a"):
        provider_budget.reserve(engine, "TEST_COST", 2)
        with pytest.raises(provider_budget.AccountLimitReached):
            provider_budget.reserve(engine, "TEST_COST", 1)
    with provider_budget.on_account("b"):
        provider_budget.reserve(engine, "TEST_COST", 2)
    with Session(engine) as db:
        # The refused reservation was given back to the service's total.
        assert db.scalar(select(ProviderDailyBudget.reserved_micros)) == 4000


def test_deleting_a_trip_and_an_account_removes_their_data(studio):
    app, url = studio
    credentials = {"email": "leaving@example.com", "password": "a-long-test-password"}
    with TestClient(app) as owner, TestClient(app) as friend:
        assert owner.post("/api/v1/auth/signup", json=credentials).status_code == 201
        friend.post("/api/v1/auth/guest")
        kept = add(owner, create(owner), "Museum", "10:00")
        doomed = add(owner, create(owner), "Park", "11:00")
        stale = owner.request("DELETE", f"/api/v1/trips/{doomed['id']}", json={"revision": doomed["revision"] - 1})
        assert stale.status_code == 409
        assert owner.request("DELETE", f"/api/v1/trips/{doomed['id']}", json={"revision": doomed["revision"]}).status_code == 204
        assert owner.get(f"/api/v1/trips/{doomed['id']}").status_code == 404
        invite = owner.post(f"/api/v1/trips/{kept['id']}/invitations", json={"role": "editor"}).json()
        assert friend.post("/api/v1/auth/signup", json={"email": "friend@example.com", "password": "a-long-test-password"}).status_code == 201
        assert friend.post("/api/v1/invitations/redeem", json={"token": invite["token"]}).status_code == 200
        assert friend.request("DELETE", f"/api/v1/trips/{kept['id']}", json={"revision": kept["revision"]}).status_code == 403

        assert owner.post("/api/v1/account/delete", json={"password": "wrong password"}).status_code == 403
        assert owner.post("/api/v1/account/delete", json={"password": credentials["password"]}).status_code == 204
        assert owner.get("/api/v1/trips").status_code == 401
        assert friend.get(f"/api/v1/trips/{kept['id']}").status_code == 404
        assert TestClient(app).post("/api/v1/auth/login", json=credentials).status_code == 401
    with Session(make_engine(url)) as db:
        assert db.scalar(select(Trip.id).where(Trip.name == TRIP["name"])) is None


def test_a_busy_model_service_is_asked_once_more(monkeypatch):
    from tripweave import assistant_model
    from tripweave.provider_http import ProviderUnavailable

    calls = []

    def flaky(url, body, headers, timeout, *, limit):
        calls.append(timeout)
        if len(calls) == 1:
            raise ProviderUnavailable(http_status=429)
        return {"status": "completed", "output": [], "usage": {}}

    monkeypatch.setattr(assistant_model, "post_json", flaky)
    monkeypatch.setattr(assistant_model, "RETRY_WAIT", 0)
    assert assistant_model.OpenAIChat("m", "k", None).respond("x", [], [], False, 60)[0] == []
    assert len(calls) == 2
    calls.clear()
    monkeypatch.setattr(assistant_model, "post_json", lambda *a, **k: (_ for _ in ()).throw(ProviderUnavailable(http_status=400)))
    with pytest.raises(ProviderUnavailable):
        assistant_model.OpenAIChat("m", "k", None).respond("x", [], [], False, 60)


def test_housekeeping_removes_only_what_nobody_needs(studio):
    from datetime import timedelta

    from tripweave import housekeeping, trips
    from tripweave.models import LoginSession, User

    app, url = studio
    with TestClient(app) as client:
        client.post("/api/v1/auth/guest")
        create(client)
        engine = make_engine(url)
        with Session(engine) as db:
            db.add(User(id="lonely"))
            db.commit()
            db.add(LoginSession(token_hash="old", user_id="lonely", expires_at=trips.now() - timedelta(days=1)))
            db.commit()
        found = housekeeping.clean(engine)
        assert found["sessions"] == 1 and found["guests"] == 1
        assert client.get("/api/v1/trips").status_code == 200  # the guest with a trip is untouched


def test_history_names_the_stops_a_change_touched(studio):
    app, _ = studio
    with TestClient(app) as client:
        client.post("/api/v1/auth/guest")
        trip = add(client, create(client), "Obor Market", "10:00")
        history = client.get(f"/api/v1/trips/{trip['id']}/history").json()
        assert history[0]["detail"] == "Added Obor Market"
        client.request("DELETE", f"/api/v1/trips/{trip['id']}/activities/{trip['activities'][0]['id']}", json={"revision": trip["revision"]})
        assert client.get(f"/api/v1/trips/{trip['id']}/history").json()[0]["detail"] == "Removed Obor Market"


def test_budgets_accept_the_currencies_travellers_spend():
    from tripweave.travel_management import Budget

    assert Budget(currency="RON", target_minor=500_000).currency == "RON"
    assert Budget(currency="JPY", target_minor=150_000_000).target_minor == 150_000_000
    with pytest.raises(ValueError):
        Budget(currency="XYZ")


def test_members_can_leave_and_an_owner_can_hand_the_trip_over(studio):
    app, _ = studio
    with TestClient(app) as owner, TestClient(app) as friend:
        assert owner.post("/api/v1/auth/signup", json={"email": "own@example.com", "password": "a-long-test-password"}).status_code == 201
        assert friend.post("/api/v1/auth/signup", json={"email": "mate@example.com", "password": "a-long-test-password"}).status_code == 201
        trip = create(owner)
        invite = owner.post(f"/api/v1/trips/{trip['id']}/invitations", json={"role": "editor"}).json()
        assert friend.post("/api/v1/invitations/redeem", json={"token": invite["token"]}).status_code == 200
        path = f"/api/v1/trips/{trip['id']}"
        assert owner.post(path + "/leave").status_code == 409
        members = owner.get(path + "/collaboration").json()
        mate = next(item for item in members["members"] if item["role"] == "editor")
        assert friend.post(path + "/owner", json={"member_id": mate["id"], "revision": members["revision"]}).status_code == 403
        done = owner.post(path + "/owner", json={"member_id": mate["id"], "revision": members["revision"]}).json()
        assert sorted(item["role"] for item in done["members"]) == ["editor", "owner"]
        assert friend.get(path + "/collaboration").status_code == 200  # the new owner
        assert owner.post(path + "/leave").status_code == 204  # the former owner is an editor now
        assert owner.get(path).status_code == 404



def test_old_place_cards_lose_google_details_after_a_month(studio):
    from datetime import timedelta

    from sqlalchemy.orm import Session

    from tripweave import housekeeping, place_expiry, trips
    from tripweave.models import AssistantMessage

    card = {"ref": "P1", "provider_id": "abc", "name": "Market", "kind": "restaurant", "source": "google", "latitude": 38.7,
            "longitude": -9.1, "address": "Rua 1", "rating": 4.6, "summary": "Fish", "photo": {"name": "x"}, "maps_url": "https://maps"}
    assert place_expiry.strip({"places": {"P1": card}, "text": "hi"}) == {
        "places": {"P1": {"ref": "P1", "provider_id": "abc", "name": "Market", "kind": "restaurant", "source": "google",
                          "maps_url": "https://maps", "expired": True}}, "text": "hi"}
    plain = {"text": "no places"}
    assert place_expiry.strip(plain) is plain
    app, url = studio
    with TestClient(app) as client:
        assert client.post("/api/v1/auth/guest").status_code == 201
        trip = create(client)
        engine = make_engine(url)
        with Session(engine) as db:
            for age in (40, 1):
                db.add(AssistantMessage(trip_id=trip["id"], role="assistant", content={"places": {"P1": card}},
                                        created_at=trips.now() - timedelta(days=age)))
            db.commit()
        assert housekeeping.clean(engine)["place_cards"] == 1
        with Session(engine) as db:
            rows = sorted(db.scalars(__import__("sqlalchemy").select(AssistantMessage).where(AssistantMessage.trip_id == trip["id"])),
                          key=lambda row: row.created_at)
            assert rows[0].content["places"]["P1"].get("expired") and "rating" not in rows[0].content["places"]["P1"]
            assert rows[1].content["places"]["P1"]["rating"] == 4.6
