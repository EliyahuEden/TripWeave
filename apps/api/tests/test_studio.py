import os
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from pathlib import Path
from threading import Event, Thread
from time import monotonic, sleep
from uuid import uuid4

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from redis.exceptions import ConnectionError as RedisConnectionError
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from tripweave.database import make_engine
from tripweave.main import COOKIE, create_app
from tripweave.trips import now
from tripweave.models import AccountLink, AuditEvent, PlanProposal, PlanningRun, ShareGrant, TransitEstimate, TripInvitation, TripMember, User
from tripweave.sharing import digest
from tripweave.account_links import fingerprint
from tripweave.planner_worker import serve
from tripweave.planning_runs import claim, execute, run_once

TRIP = dict(name="Chengdu with friends", destinations=["Chengdu", "Dujiangyan"],
            start_date="2027-04-12", end_date="2027-04-15", timezone="Asia/Shanghai")
DETAILS = dict(duration_minutes=75, start_time="10:15", notes="Take a break here.", locked=False)


@pytest.fixture
def studio(tmp_path, monkeypatch):
    url = os.getenv("TRIPWEAVE_TEST_DATABASE_URL", f"sqlite:///{(tmp_path / 'studio.sqlite3').as_posix()}")
    monkeypatch.setenv("DATABASE_URL", url)
    config = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    if os.getenv("TRIPWEAVE_TEST_DATABASE_URL"):
        command.downgrade(config, "base")
    command.upgrade(config, "head")
    return create_app(url, embedded_planner=False), url


def create(client):
    response = client.post("/api/v1/trips", json=TRIP)
    assert response.status_code == 201, response.text
    return response.json()


def test_shared_draft_confirms_once_and_preserves_access_and_stop_order(studio):
    app, _ = studio
    with TestClient(app) as owner, TestClient(app) as editor, TestClient(app) as viewer, TestClient(app) as outsider:
        assert owner.post("/api/v1/auth/guest").status_code == 201
        assert outsider.post("/api/v1/auth/guest").status_code == 201
        for client, email in ((editor, "draft-editor@example.com"), (viewer, "draft-viewer@example.com")):
            assert client.post("/api/v1/auth/signup", json={"email": email, "password": "local-test-pass"}).status_code == 201
        body = {"name": "Bucharest in December", "request_key": str(uuid4()), "travel_month": "12",
                "destinations": [{"name": "Bucharest", "timezone": "Europe/Bucharest", "days": 6}]}
        created = owner.post("/api/v1/journey-drafts", json=body)
        assert created.status_code == 201, created.text
        draft = created.json()
        root = f"/api/v1/trips/{draft['id']}"
        assert owner.post("/api/v1/journey-drafts", json=body).json()["id"] == draft["id"]
        assert owner.get(root).status_code == 409
        assert outsider.get(root + "/draft").status_code == 404
        assert owner.get("/api/v1/trips").json() == []
        assert owner.get("/api/v1/journey-drafts").json() == [draft]

        def invite(role):
            response = owner.post(root + "/invitations", json={"role": role})
            assert response.status_code == 201, response.text
            return response.json()["token"]

        pending = invite("editor")
        for client, role in ((editor, "editor"), (viewer, "viewer")):
            assert client.post("/api/v1/invitations/redeem", json={"token": invite(role)}).status_code == 200
            assert client.get(root + "/draft").json()["role"] == role
        request = {"revision": draft["revision"], "start_date": "2027-12-06"}
        preview = owner.post(root + "/draft/preview", json=request)
        assert preview.status_code == 200 and preview.json()["end_date"] == "2027-12-11"
        assert viewer.post(root + "/draft/confirm", json=request).status_code == 403
        stops = [{"name": name, "day": 1, "duration_minutes": 60} for name in ("Therme Spa", "Old Town")]
        stops.extend({"name": name, "category": category, "day": 5, "duration_minutes": 60} for name, category in (
            ("History Museum", "Culture"), ("Old Town Restaurant", "Food"), ("Local Market", "Shopping"),
        ))
        saved = editor.put(root + "/draft", json={"name": draft["name"], "revision": draft["revision"],
                                          "destinations": draft["destinations"], "stops": stops})
        assert saved.status_code == 200, saved.text
        assert owner.post(root + "/draft/confirm", json=request).status_code == 409
        confirmed_input = request | {"revision": saved.json()["revision"]}
        assert editor.post(root + "/draft/preview", json=confirmed_input).status_code == 200
        result = editor.post(root + "/draft/confirm", json=confirmed_input)
        assert result.status_code == 200, result.text
        trip = result.json()
        assert trip["id"] == draft["id"] and trip["role"] == "editor"
        assert [row["place"]["name"] for row in trip["activities"] if row["day"] == "2027-12-06"] == ["Therme Spa", "Old Town"]
        assert editor.post(root + "/draft/confirm", json=confirmed_input).json() == trip
        assert viewer.get(root).json()["role"] == "viewer"
        assert owner.get("/api/v1/journey-drafts").json() == []
        outsider.post("/api/v1/auth/signup", json={"email": "draft-late@example.com", "password": "local-test-pass"})
        assert outsider.post("/api/v1/invitations/redeem", json={"token": pending}).status_code == 200

        move = editor.post(root + "/planning-runs", json={"revision": trip["revision"],
                          "prompt": "Move our spa visit to Thursday morning and make Friday more focused on shopping and restaurants"})
        assert move.status_code == 202, move.text
        assert run_once(make_engine(_))
        ready = editor.get(root + "/planning-runs/" + move.json()["id"]).json()
        assert ready["state"] == "review", ready
        proposal = ready["output"]["proposal"]
        assert next(row for row in proposal["changes"] if row.get("day"))["day"] == "2027-12-09"
        assert editor.get(root).json()["activities"][0]["day"] == "2027-12-06"
        endpoint = root + "/schedule-proposals/" + proposal["id"]
        applied = editor.post(endpoint + "/apply", json={"revision": trip["revision"]})
        assert applied.status_code == 200, applied.text
        spa = next(row for row in applied.json()["activities"] if row["place"]["name"] == "Therme Spa")
        assert (spa["day"], spa["start_time"]) == ("2027-12-09", "09:00:00")
        assert [row["place"]["name"] for row in applied.json()["activities"] if row["day"] == "2027-12-10"] == [
            "Old Town Restaurant", "Local Market", "History Museum",
        ]
        undone = editor.post(endpoint + "/undo", json={"revision": applied.json()["revision"]})
        assert undone.status_code == 200, undone.text
        assert undone.json()["activities"][0]["day"] == "2027-12-06"


def test_readiness_rejects_missing_and_older_schema(tmp_path, monkeypatch):
    url = f"sqlite:///{(tmp_path / 'readiness.sqlite3').as_posix()}"
    monkeypatch.setenv("DATABASE_URL", url)
    config = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    with TestClient(create_app(url, embedded_planner=False)) as client:
        assert client.get("/healthz").status_code == 200
        assert client.get("/readyz").status_code == 503
        command.upgrade(config, "0019")
        assert client.get("/readyz").status_code == 503
        command.upgrade(config, "head")
        assert client.get("/readyz").status_code == 200


def test_undated_migration_keeps_dated_trip_references(tmp_path, monkeypatch):
    url = f"sqlite:///{(tmp_path / 'saved-trips.sqlite3').as_posix()}"
    monkeypatch.setenv("DATABASE_URL", url)
    config = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    command.upgrade(config, "0022")
    with make_engine(url).begin() as connection:
        connection.exec_driver_sql("INSERT INTO users (id) VALUES ('owner')")
        connection.exec_driver_sql("INSERT INTO trips (id,name,start_date,end_date,timezone,revision,sample,archived) VALUES "
                                   "('trip','Existing trip','2027-05-01','2027-05-02','Europe/Paris',1,0,0)")
        connection.exec_driver_sql("INSERT INTO trip_members (trip_id,user_id,role) VALUES ('trip','owner','owner')")
        connection.exec_driver_sql("INSERT INTO trip_days (trip_id,date) VALUES ('trip','2027-05-01')")
    command.upgrade(config, "head")
    command.downgrade(config, "0022")
    command.upgrade(config, "head")
    with make_engine(url).connect() as connection:
        assert connection.exec_driver_sql("PRAGMA foreign_keys").scalar_one() == 1
        assert connection.exec_driver_sql("PRAGMA foreign_key_check").all() == []
        assert connection.exec_driver_sql("SELECT name FROM trips").scalar_one() == "Existing trip"
        assert connection.exec_driver_sql("SELECT user_id FROM trip_members").scalar_one() == "owner"
        assert connection.exec_driver_sql("SELECT date FROM trip_days").scalar_one() == "2027-05-01"


def test_group_shortlist_keeps_voting_private_and_approval_atomic(studio):
    app, _ = studio
    with TestClient(app) as owner, TestClient(app) as viewer, TestClient(app) as outsider:
        assert owner.post("/api/v1/auth/guest").status_code == 201
        assert outsider.post("/api/v1/auth/guest").status_code == 201
        trip = create(owner)
        trip_root = f"/api/v1/trips/{trip['id']}"
        root = trip_root + "/suggestions"
        invite = owner.post(trip_root + "/invitations", json={"role": "viewer"}).json()
        assert viewer.post("/api/v1/auth/signup", json={
            "email": "shortlist@example.com", "password": "local-test-pass",
        }).status_code == 201
        assert viewer.post("/api/v1/invitations/redeem", json={"token": invite["token"]}).status_code == 200
        suggestion = {"place": {"name": "Tea garden"}, "duration_minutes": 60, "note": "Quiet courtyard"}
        assert outsider.get(root).status_code == 404
        assert outsider.post(root, json=suggestion).status_code == 404
        created = viewer.post(root, json=suggestion)
        assert created.status_code == 201, created.text
        item, = created.json()["suggestions"]
        assert item["suggested_by_you"] and not created.json()["can_decide"]
        assert viewer.post(root, json=suggestion).status_code == 409
        endpoint = root + "/" + item["id"]
        for option in ("prefer", "prefer", "skip", None, "prefer"):
            assert viewer.put(endpoint + "/vote", json={"vote": option}).status_code == 200
        public_vote, = owner.get(root).json()["suggestions"]
        assert (public_vote["prefer_count"], public_vote["skip_count"], public_vote["own_vote"]) == (1, 0, None)
        assert "shortlist@example.com" not in str(public_vote)
        approval = {"revision": trip["revision"], "day": trip["start_date"]}
        assert viewer.post(endpoint + "/add", json=approval).status_code == 403
        assert not owner.get(trip_root).json()["activities"]
        assert owner.post(endpoint + "/add", json=approval | {"day": "2026-01-01"}).status_code == 422
        assert owner.post(endpoint + "/add", json=approval | {"revision": 2}).status_code == 409
        approved = owner.post(endpoint + "/add", json=approval)
        assert approved.status_code == 200, approved.text
        added, = owner.get(trip_root).json()["activities"]
        assert added["place"]["name"] == "Tea garden" and added["place"]["source"] == "manual"
        assert added["start_time"] is None and not added["locked"] and added["notes"] == ""
        revision = approved.json()["revision"]
        assert owner.post(endpoint + "/add", json=approval | {"revision": revision}).status_code == 409
        assert viewer.put(endpoint + "/vote", json={"vote": "skip"}).status_code == 409
        published = owner.post(trip_root + "/share", json={"revision": revision}).json()
        snapshot = outsider.post("/api/v1/shared-itinerary", json={"token": published["token"]}).json()
        assert "Quiet courtyard" not in str(snapshot) and "suggestions" not in snapshot
        member = next(row for row in owner.get(trip_root + "/collaboration").json()["members"] if row["role"] == "viewer")
        assert owner.request("DELETE", trip_root + "/members/" + member["id"],
                             json={"revision": revision}).status_code == 200
        assert viewer.get(root).status_code == 404
        assert owner.get(root).json()["suggestions"][0]["prefer_count"] == 0


def test_account_archive_exports_owned_trip_and_only_own_planning_runs(studio):
    app, _ = studio
    archive_path = "/api/v1/account/export"
    with TestClient(app) as owner, TestClient(app) as editor:
        assert owner.get(archive_path).status_code == 401
        assert owner.post("/api/v1/auth/guest").status_code == 201
        trip = create(owner)
        trip = add(owner, trip, notes="Private owned-trip note").json()
        root = f"/api/v1/trips/{trip['id']}"
        invite = owner.post(root + "/invitations", json={"role": "editor"}).json()
        assert editor.post("/api/v1/auth/signup", json={
            "email": "backup@example.com", "password": "local-test-pass",
        }).status_code == 201
        assert editor.post("/api/v1/invitations/redeem", json={"token": invite["token"]}).status_code == 200
        owner_run = owner.post(root + "/planning-runs", json={
            "prompt": "Check owner schedule", "revision": trip["revision"],
        })
        assert owner_run.status_code == 202
        assert owner.post(root + "/planning-runs/" + owner_run.json()["id"] + "/cancel").status_code == 200
        editor_run = editor.post(root + "/planning-runs", json={
            "prompt": "Private editor request", "revision": trip["revision"],
        })
        assert editor_run.status_code == 202
        response = owner.get(archive_path)
        assert response.status_code == 200, response.text
        assert response.headers["cache-control"] == "no-store"
        assert "Private editor request" not in response.text and invite["token"] not in response.text
        archive = response.json()
        assert archive["owned_trips"][0]["itinerary"]["activities"][0]["notes"] == "Private owned-trip note"
        assert [item["run"]["id"] for item in archive["planning_runs"]] == [owner_run.json()["id"]]
        shared = editor.get(archive_path).json()
        assert shared["email"] == "backup@example.com" and shared["owned_trips"] == []
        assert shared["shared_trips"][0]["id"] == trip["id"] and "activities" not in shared["shared_trips"][0]
        assert [item["run"]["id"] for item in shared["planning_runs"]] == [editor_run.json()["id"]]


def add(client, trip, *, sample=True, **override):
    payload = dict(DETAILS, day=trip["start_date"], revision=trip["revision"], **(
        {"sample_id": "wenshu"} if sample else {"place": {"name": "Tea stop", "category": "Food"}}
    ))
    return client.post(f"/api/v1/trips/{trip['id']}/activities", json=payload | override)


def test_saved_day_comparison_uses_one_snapshot_and_requires_current_approval(studio):
    app, _ = studio
    with TestClient(app) as client, TestClient(app) as outsider:
        client.post("/api/v1/auth/guest")
        outsider.post("/api/v1/auth/guest")
        trip = create(client)
        trip = add(client, trip, start_time="09:00", locked=True, duration_minutes=30).json()
        trip = add(client, trip, sample=False, start_time=None, duration_minutes=30).json()
        fixed, flexible = [row["id"] for row in trip["activities"]]
        path = "/api/v1/trips/" + trip["id"]
        day = trip["start_date"]
        payload = {"day": day, "revision": trip["revision"]}
        assert outsider.post(path + "/schedule-options", json=payload).status_code == 404
        assert client.post(path + "/schedule-options", json=payload | {"day": "2029-12-31"}).status_code == 422
        blocked, = client.post(path + "/schedule-options", json=payload).json()
        assert blocked["paces"] == ["standard", "relaxed"]
        assert blocked["proposal"]["id"] is None
        assert blocked["proposal"]["unscheduled_ids"] == [flexible]
        trip = client.put(f"{path}/evidence/{day}/transit/{fixed}/{flexible}", json={
            "minutes": 10, "source": "Fixture estimate", "revision": trip["revision"],
        }).json()
        assert client.post(path + "/schedule-options", json=payload).status_code == 409
        payload["revision"] = trip["revision"]
        standard, relaxed = client.post(path + "/schedule-options", json=payload).json()
        for option, pace, start in [(standard, "standard", "09:40:00"), (relaxed, "relaxed", "09:55:00")]:
            assert option["paces"] == [pace]
            change, = option["proposal"]["changes"]
            assert change["activity_id"] == flexible and change["start_time"] == start
            assert option["proposal"]["result"]["status"] == "partially_verified"
        assert client.get(path).json() == trip
        revision = {"revision": trip["revision"]}
        action = path + "/schedule-proposals/"
        undo_target = path + "/schedule-options/applied"
        assert client.get(undo_target).json() is None
        saved = client.post(action + relaxed["proposal"]["id"] + "/apply", json=revision).json()
        assert client.get(undo_target).json() == {"id": relaxed["proposal"]["id"], "revision": saved["revision"]}
        assert outsider.get(undo_target).status_code == 404
        assert [a["start_time"] for a in saved["activities"]] == ["09:00:00", "09:55:00"]
        assert client.post(action + standard["proposal"]["id"] + "/apply", json=revision).status_code == 409
        undone = client.post(action + relaxed["proposal"]["id"] + "/undo", json={"revision": saved["revision"]}).json()
        assert undone["activities"] == trip["activities"]
        assert client.get(undo_target).json() is None


def test_trip_round_trip_order_dates_and_archive(studio):
    app, url = studio
    with TestClient(app) as client:
        assert client.get("/readyz").status_code == 200
        assert client.get("/api/v1/trips").status_code == 401
        credentials = {"email": "traveler@example.com", "password": "local-test-pass"}
        account = client.post("/api/v1/auth/signup", json=credentials)
        assert account.status_code == 201
        assert "HttpOnly" in account.headers["set-cookie"]
        trip = create(client)
        path = f"/api/v1/trips/{trip['id']}"
        first = add(client, trip)
        assert first.status_code == 201, first.text
        second = add(client, first.json(), sample=False)
        assert second.status_code == 201, second.text
        state = second.json()
        first_id, second_id = [activity["id"] for activity in state["activities"]]
        assert state["activities"][0]["place"]["hours_status"] == "unknown"
        assert state["activities"][1]["place"]["latitude"] is None
        assert state["travel_time_status"] == "unknown"
        assert add(client, trip).status_code == 409

        reorder = client.post(f"{path}/activities/{second_id}/move", json={
            "day": TRIP["start_date"], "position": 0, "revision": state["revision"],
        })
        assert reorder.status_code == 200
        assert [row["id"] for row in reorder.json()["activities"]] == [second_id, first_id]
        moved = client.post(f"{path}/activities/{first_id}/move", json={
            "day": TRIP["end_date"], "position": 0, "revision": reorder.json()["revision"],
        }).json()
        assert [activity["position"] for activity in moved["activities"]] == [0, 0]
        invalid = client.put(path, json=TRIP | {"end_date": TRIP["start_date"], "revision": moved["revision"]})
        assert invalid.status_code == 409
        assert client.get(path).json()["revision"] == moved["revision"]
        schedule = client.get(path + "/feasibility").json()
        assert schedule["status"] == "partially_verified"
        assert {entry["code"] for entry in schedule["diagnostics"]} == {"opening_hours_unverified"}
        edited = client.put(path, json=TRIP | {"name": "Chengdu spring", "revision": moved["revision"]}).json()
        assert edited["name"] == "Chengdu spring"
        deleted = client.request("DELETE", f"{path}/activities/{second_id}", json={"revision": edited["revision"]}).json()
        assert [row["id"] for row in deleted["activities"]] == [first_id]
        archived = client.post(path + "/archive", json={"revision": deleted["revision"]}).json()
        assert archived["archived"] is True
        assert add(client, archived).status_code == 409
        restored = client.post(path + "/archive?archived=false", json={"revision": archived["revision"]}).json()
        assert restored["archived"] is False
        assert client.post("/api/v1/auth/logout").status_code == 204
        assert client.get(path).status_code == 401

    with TestClient(create_app(url, embedded_planner=False)) as fresh_client:
        assert fresh_client.post("/api/v1/auth/login", json=credentials).status_code == 200
        assert fresh_client.get(path).json() == restored

    with Session(make_engine(url)) as db:
        events = list(db.scalars(select(AuditEvent).where(AuditEvent.trip_id == trip["id"])
                                 .order_by(AuditEvent.revision)))
        assert [event.revision for event in events] == list(range(1, restored["revision"] + 1))


def test_access_roles_guest_upgrade_and_origin(studio):
    app, url = studio
    with TestClient(app) as owner, TestClient(app) as viewer, TestClient(app) as outsider:
        assert owner.post("/api/v1/auth/guest", headers={"Origin": "https://foreign.example"}).status_code == 403
        assert owner.post("/api/v1/auth/guest").status_code == 201
        trip = create(owner)
        path = f"/api/v1/trips/{trip['id']}"
        assert owner.post("/api/v1/auth/signup", json={"email": "owner@example.com", "password": "local-test-pass"}).status_code == 201
        assert owner.get(path).status_code == 200
        assert viewer.post("/api/v1/auth/signup", json={"email": "viewer@example.com", "password": "local-test-pass"}).status_code == 201
        assert outsider.post("/api/v1/auth/guest").status_code == 201
        assert outsider.get(path).status_code == 404
        assert outsider.get(path + "/feasibility").status_code == 404

        with Session(make_engine(url)) as db:
            viewer_id = db.scalar(select(User.id).where(User.email == "viewer@example.com"))
            db.add(TripMember(trip_id=trip["id"], user_id=viewer_id, role="viewer"))
            db.commit()
        assert viewer.get(path).json()["role"] == "viewer"
        assert add(viewer, trip).status_code == 403
        with Session(make_engine(url)) as db:
            db.get(TripMember, (trip["id"], viewer_id)).role = "editor"
            db.commit()
        assert add(viewer, trip).status_code == 201
        assert viewer.post(path + "/archive", json={"revision": trip["revision"] + 1}).status_code == 403


def test_sample_isolated_and_locked(studio):
    app, _ = studio
    with TestClient(app) as client:
        fixture = client.get("/api/v1/sample").json()
        assert fixture["sample"] and fixture["role"] == "viewer"
        assert client.post("/api/v1/auth/guest").status_code == 201
        response = client.post("/api/v1/trips/sample")
        assert response.status_code == 201, response.text
        copy = response.json()
        locked = next(row for row in copy["activities"] if row["locked"])
        path = f"/api/v1/trips/{copy['id']}/activities/{locked['id']}"
        assert client.post(path + "/move", json={
            "day": copy["start_date"], "position": 0, "revision": copy["revision"],
        }).status_code == 409
        assert client.request("DELETE", path, json={"revision": copy["revision"]}).status_code == 409
        assert client.put(path, json=DETAILS | {"revision": copy["revision"]}).status_code == 409
        assert client.get("/api/v1/sample").json() == fixture


def test_input_validation_and_simultaneous_writes(studio):
    app, _ = studio
    with TestClient(app) as owner:
        assert owner.post("/api/v1/auth/guest").status_code == 201
        assert owner.post("/api/v1/trips", json=TRIP | {"timezone": "fake/time"}).status_code == 422
        assert owner.post("/api/v1/trips", json=TRIP | {"end_date": "2026-04-15"}).status_code == 422
        trip = create(owner)
        assert add(owner, trip, day="2028-01-01").status_code == 422
        assert add(owner, trip, sample=False, place={"name": "invalid", "latitude": 30}).status_code == 422
        token = owner.cookies.get(COOKIE)

    def write(_):
        with TestClient(app, cookies={COOKIE: token}) as client:
            return add(client, trip).status_code

    with ThreadPoolExecutor(max_workers=2) as executor:
        assert sorted(executor.map(write, range(2))) == [201, 409]


def test_schedule_proposal_requires_approval_and_rejects_stale_changes(studio):
    app, _ = studio
    with TestClient(app) as client:
        assert client.post("/api/v1/auth/guest").status_code == 201
        trip = create(client)
        locked = add(client, trip, start_time="10:30", duration_minutes=60, locked=True).json()
        state = add(client, locked, sample=False, start_time="10:00", duration_minutes=60).json()
        path = f"/api/v1/trips/{trip['id']}"
        assert client.get(path + "/feasibility").json()["status"] == "infeasible"
        response = client.post(path + "/schedule-proposals", json={"revision": state["revision"]})
        assert response.status_code == 200, response.text
        proposal = response.json()
        assert proposal["result"]["status"] == "partially_verified"
        assert [entry["start_time"] for entry in proposal["changes"]] == ["11:30:00"]
        assert client.get(path).json() == state

        updated = client.put(path, json=TRIP | {"name": "Review in progress", "revision": state["revision"]}).json()
        apply_path = f"{path}/schedule-proposals/{proposal['id']}/apply"
        assert client.post(apply_path, json={"revision": state["revision"]}).status_code == 409

        fresh = client.post(path + "/schedule-proposals", json={"revision": updated["revision"]}).json()
        apply_path = f"{path}/schedule-proposals/{fresh['id']}/apply"
        applied = client.post(apply_path, json={"revision": updated["revision"]})
        assert applied.status_code == 200, applied.text
        assert [entry["start_time"] for entry in applied.json()["activities"]] == ["10:30:00", "11:30:00"]
        assert applied.json()["activities"][0]["locked"] is True
        assert client.post(apply_path, json={"revision": updated["revision"]}).status_code == 409


def test_daily_limits_evidence_and_route_approval(studio):
    app, url = studio
    with TestClient(app) as client, TestClient(app) as outsider:
        assert client.post("/api/v1/auth/guest").status_code == 201
        trip = create(client)
        for name, start, locked in [("A", "09:00", False), ("B", "10:00", False), ("C", "11:00", True)]:
            created = add(client, trip, sample=False, place={"name": name}, start_time=start,
                          locked=locked, duration_minutes=10)
            assert created.status_code == 201, created.text
            trip = created.json()

        path = f"/api/v1/trips/{trip['id']}"
        day = trip["start_date"]
        evidence_path = f"{path}/evidence/{day}"
        a, b, c = [row["id"] for row in trip["activities"]]
        assert outsider.post("/api/v1/auth/guest").status_code == 201
        assert outsider.get(evidence_path).status_code == 404
        assert client.put(evidence_path + f"/transit/{a}/{a}", json={
            "minutes": 0, "source": "Fixture", "revision": trip["revision"],
        }).status_code == 422
        limits = client.put(path + "/planning-limits", json={
            "daily_limit_minutes": 25, "preferred_daily_minutes": 20, "revision": trip["revision"],
        })
        assert limits.status_code == 200, limits.text
        trip = limits.json()
        assert {"daily_limit_exceeded", "pace_preference_exceeded"} <= {
            item["code"] for item in client.get(path + "/feasibility").json()["diagnostics"]
        }
        trip = client.put(path + "/planning-limits", json={
            "daily_limit_minutes": 45, "preferred_daily_minutes": 20, "revision": trip["revision"],
        }).json()

        for origin, dest, minutes in [(a, b, 40), (b, c, 15), (b, a, 10), (a, c, 10)]:
            result = client.put(evidence_path + f"/transit/{origin}/{dest}", json={
                "minutes": minutes, "source": "Fictional fixture", "revision": trip["revision"],
            })
            assert result.status_code == 200, result.text
            trip = result.json()
        hours = client.put(evidence_path + f"/hours/{a}", json={
            "opens_at": "08:00", "closes_at": "16:00", "source": "Fictional venue", "revision": trip["revision"],
        })
        assert hours.status_code == 200, hours.text
        trip = hours.json()
        current = client.get(evidence_path).json()
        assert len(current["transit"]) == 4
        assert current["hours"][0]["status"] == "estimated"

        def preview():
            response = client.post(path + "/schedule-proposals", json={"revision": trip["revision"], "route_day": day})
            assert response.status_code == 200, response.text
            return response.json()

        proposed = preview()
        assert proposed["route"] == {"day": day, "before_minutes": 55, "after_minutes": 20, "estimated": True}
        assert trip["travel_time_status"] == "estimated"
        assert trip["activities"][0]["place"]["hours_status"] == "estimated"
        assert proposed["result"]["status"] == "partially_verified"
        assert client.get(path).json() == trip
        with Session(make_engine(url)) as db:
            db.execute(update(TransitEstimate).where(TransitEstimate.from_id == a, TransitEstimate.to_id == b)
                       .values(expires_at=now() - timedelta(days=1)))
            db.commit()
        assert preview()["unavailable"] == "missing_travel"
        assert client.post(path + f"/schedule-proposals/{proposed['id']}/apply",
                           json={"revision": trip["revision"]}).status_code == 409

        trip = client.put(evidence_path + f"/transit/{a}/{b}", json={
            "minutes": 40, "source": "Updated fixture", "revision": trip["revision"],
        }).json()
        proposed = preview()
        applied = client.post(path + f"/schedule-proposals/{proposed['id']}/apply", json={"revision": trip["revision"]})
        assert applied.status_code == 200, applied.text
        assert [(row["id"], row["start_time"]) for row in applied.json()["activities"]] == [
            (b, "09:00:00"), (a, "10:00:00"), (c, "11:00:00"),
        ]
        removed = client.request("DELETE", path + f"/activities/{a}", json={"revision": applied.json()["revision"]})
        assert removed.status_code == 200, removed.text
        assert client.get(evidence_path).json()["hours"] == []
        assert len(client.get(evidence_path).json()["transit"]) == 1


def test_planning_run_proposal_history_and_actor_privacy(studio):
    app, url = studio
    engine = make_engine(url)
    with TestClient(app) as client, TestClient(app) as peer:
        assert client.post("/api/v1/auth/guest").status_code == 201
        assert peer.post("/api/v1/auth/signup", json={"email": "peer@example.com", "password": "local-test-pass"}).status_code == 201
        trip = create(client)
        with Session(engine) as db:
            peer_id = db.scalar(select(User.id).where(User.email == "peer@example.com"))
            db.add(TripMember(trip_id=trip["id"], user_id=peer_id, role="editor"))
            db.commit()
        locked = add(client, trip, start_time="10:30", duration_minutes=60, locked=True).json()
        trip = add(client, locked, sample=False, start_time="10:00", duration_minutes=60).json()
        path = f"/api/v1/trips/{trip['id']}"
        runs = path + "/planning-runs"
        started = client.post(runs, json={"revision": trip["revision"], "prompt": "Fix overlaps for day 1"})
        assert started.status_code == 202, started.text
        run = started.json()
        assert run["state"] == "queued"
        run_path = runs + "/" + run["id"]
        assert client.post(runs, json={"revision": trip["revision"], "prompt": "Check the schedule"}).status_code == 409
        assert peer.get(runs).json() == []
        assert peer.get(run_path).status_code == 404
        assert peer.post(run_path + "/cancel").status_code == 404
        assert run_once(engine)
        assert not run_once(engine)
        ready = client.get(run_path).json()
        assert ready["state"] == "review"
        assert ready["interpreter"] == "local-rules-v1"
        assert ready["output"]["intent"] == {"version": 1, "action": "repair", "day": trip["start_date"], "pace": None}
        assert [step["tool"] for step in ready["output"]["trace"]] == [
            "interpret_request", "load_trip_evidence", "repair_schedule",
        ]
        proposal = ready["output"]["proposal"]
        assert proposal["result"]["status"] == "partially_verified"
        assert client.get(path).json() == trip
        approved = client.post(path + f"/schedule-proposals/{proposal['id']}/apply", json={"revision": trip["revision"]})
        assert approved.status_code == 200, approved.text
        assert client.get(run_path).json()["applied_revision"] == approved.json()["revision"]
        assert client.get(runs).json()[0]["id"] == run["id"]
        assert client.post(run_path + "/cancel").status_code == 409


def test_planning_cancel_expired_claim_and_stale_revision(studio):
    app, url = studio
    engine = make_engine(url)
    with TestClient(app) as client:
        assert client.post("/api/v1/auth/guest").status_code == 201
        trip = create(client)
        path = f"/api/v1/trips/{trip['id']}"
        runs = path + "/planning-runs"

        def queue(prompt):
            response = client.post(runs, json={"revision": trip["revision"], "prompt": prompt})
            assert response.status_code == 202, response.text
            return response.json()["id"]

        first = queue("Fix overlaps")
        lease = claim(engine)
        assert lease[0] == first
        assert client.get(f"{runs}/{first}").json()["state"] == "running"
        assert client.post(f"{runs}/{first}/cancel").json()["state"] == "cancelled"
        execute(engine, *lease)
        assert client.get(f"{runs}/{first}").json()["state"] == "cancelled"

        second = queue("Check the itinerary")
        taken = claim(engine)
        assert taken[0] == second
        with Session(engine) as db:
            db.get(PlanningRun, second).lease_until = now() - timedelta(seconds=1)
            db.commit()
        replaced = claim(engine)
        assert replaced[0] == second and replaced[1] != taken[1]
        execute(engine, *taken)
        assert client.get(f"{runs}/{second}").json()["state"] == "running"
        execute(engine, *replaced)
        checked = client.get(f"{runs}/{second}").json()
        assert checked["state"] == "complete"
        assert checked["output"]["check"]["status"] == "partially_verified"

        third = queue("Fix overlaps")
        trip = client.put(path, json=TRIP | {"name": "Changed", "revision": trip["revision"]}).json()
        assert run_once(engine)
        assert client.get(f"{runs}/{third}").json()["state"] == "stale"

        fourth = queue("Buy tickets and apply automatically")
        assert run_once(engine)
        clarify = client.get(f"{runs}/{fourth}").json()
        assert clarify["state"] == "needs_input"
        assert clarify["output"]["proposal"] is None
        with Session(engine) as db:
            assert db.scalar(select(PlanProposal.id)) is None


def test_worker_polls_database_when_redis_is_unavailable(studio):
    app, url = studio
    failed = Event()
    stop, wake = Event(), Event()

    class UnavailableRedis:
        def blpop(self, *_args, **_kwargs):
            failed.set()
            raise RedisConnectionError("Unavailable test broker")

    worker = Thread(target=serve, args=(make_engine(url), stop, wake, UnavailableRedis()), daemon=True)
    worker.start()
    try:
        assert failed.wait(2)
        with TestClient(app) as client:
            assert client.post("/api/v1/auth/guest").status_code == 201
            trip = create(client)
            path = f"/api/v1/trips/{trip['id']}/planning-runs"
            response = client.post(path, json={"prompt": "Check the schedule", "revision": trip["revision"]})
            assert response.status_code == 202
            run_path = path + "/" + response.json()["id"]
            deadline = monotonic() + 5
            run = client.get(run_path).json()
            while run["state"] in {"queued", "running"} and monotonic() < deadline:
                sleep(0.05)
                run = client.get(run_path).json()
            assert run["state"] == "complete"
            assert run["output"]["check"]["status"] == "partially_verified"
    finally:
        stop.set()
        wake.set()
        worker.join(timeout=3)


def test_invitation_lifecycle_and_role_enforcement(studio):
    app, url = studio
    with TestClient(app) as owner, TestClient(app) as viewer, TestClient(app) as visitor:
        assert owner.post("/api/v1/auth/guest").status_code == 201
        trip = create(owner)
        root = f"/api/v1/trips/{trip['id']}"
        response = owner.post(root + "/invitations", json={"role": "viewer"})
        assert response.status_code == 201, response.text
        link = response.json()
        payload = {"token": link["token"]}
        with Session(make_engine(url)) as db:
            grant = db.get(TripInvitation, link["id"])
            assert grant.token_hash == digest(link["token"])

        assert visitor.post("/api/v1/invitations/inspect", json=payload).json()["role"] == "viewer"
        assert visitor.post("/api/v1/invitations/redeem", json=payload).status_code == 401
        assert visitor.post("/api/v1/auth/guest").status_code == 201
        assert visitor.post("/api/v1/invitations/redeem", json=payload).status_code == 403
        assert viewer.post("/api/v1/auth/signup", json={"email": "traveler@example.com", "password": "local-test-pass"}).status_code == 201
        for _ in range(2):
            assert viewer.post("/api/v1/invitations/redeem", json=payload).json() == {"trip_id": trip["id"]}
        joined = viewer.get(root).json()
        assert joined["role"] == "viewer"
        assert add(viewer, joined).status_code == 403
        assert viewer.get(root + "/collaboration").status_code == 403
        assert viewer.post(root + "/share", json={"revision": trip["revision"]}).status_code == 403

        assert visitor.post("/api/v1/auth/signup", json={"email": "second@example.com", "password": "local-test-pass"}).status_code == 201
        assert visitor.post("/api/v1/invitations/redeem", json=payload).status_code == 404
        assert visitor.get(root).status_code == 404
        access = owner.get(root + "/collaboration").json()
        assert "token" not in str(access)
        member = next(row for row in access["members"] if row["role"] == "viewer")
        owner_member = next(row for row in access["members"] if row["role"] == "owner")
        assert owner.put(root + "/members/" + owner_member["id"], json={
            "role": "viewer", "revision": access["revision"],
        }).status_code == 403
        changed = owner.put(root + "/members/" + member["id"], json={
            "role": "editor", "revision": access["revision"],
        })
        assert changed.status_code == 200
        latest = viewer.get(root).json()
        assert latest["role"] == "editor"
        added = add(viewer, latest)
        assert added.status_code == 201, added.text
        latest = added.json()
        assert viewer.post(root + "/invitations", json={"role": "editor"}).status_code == 403
        removed = owner.request("DELETE", root + "/members/" + member["id"], json={"revision": latest["revision"]})
        assert removed.status_code == 200, removed.text
        assert viewer.get(root + "/state").status_code == 404
        assert viewer.post("/api/v1/invitations/redeem", json=payload).status_code == 404


def test_expired_revoked_and_simultaneous_invite_redemption(studio):
    app, url = studio
    with TestClient(app) as owner, TestClient(app) as first, TestClient(app) as second:
        owner.post("/api/v1/auth/guest")
        trip = create(owner)
        root = f"/api/v1/trips/{trip['id']}"
        for name, client in [("first", first), ("second", second)]:
            assert client.post("/api/v1/auth/signup", json={"email": f"{name}@example.com", "password": "local-test-pass"}).status_code == 201

        revoked = owner.post(root + "/invitations", json={"role": "editor"}).json()
        assert owner.delete(root + "/invitations/" + revoked["id"]).status_code == 204
        assert first.post("/api/v1/invitations/redeem", json={"token": revoked["token"]}).status_code == 404
        expired = owner.post(root + "/invitations", json={"role": "editor"}).json()
        with Session(make_engine(url)) as db:
            db.get(TripInvitation, expired["id"]).expires_at = now() - timedelta(seconds=1)
            db.commit()
        assert first.post("/api/v1/invitations/inspect", json={"token": expired["token"]}).status_code == 404
        assert first.post("/api/v1/invitations/redeem", json={"token": expired["token"]}).status_code == 404

        valid = owner.post(root + "/invitations", json={"role": "editor"}).json()
        def join(client):
            return client.post("/api/v1/invitations/redeem", json={"token": valid["token"]}).status_code
        with ThreadPoolExecutor(max_workers=2) as executor:
            assert sorted(executor.map(join, [first, second])) == [200, 404]
        assert len(owner.get(root + "/collaboration").json()["members"]) == 2


def test_shared_snapshot_projection_rotation_and_archive(studio):
    app, url = studio
    with TestClient(app) as owner, TestClient(app) as reader:
        owner.post("/api/v1/auth/guest")
        trip = create(owner)
        root = f"/api/v1/trips/{trip['id']}"
        trip = add(owner, trip, notes="Private booking reference 42").json()
        issued = owner.post(root + "/share", json={"revision": trip["revision"]})
        assert issued.status_code == 201, issued.text
        old_token = issued.json()["token"]
        with Session(make_engine(url)) as db:
            assert db.get(ShareGrant, trip["id"]).token_hash == digest(old_token)

        def shared(token):
            return reader.post("/api/v1/shared-itinerary", json={"token": token})

        entry = shared(old_token)
        assert entry.status_code == 200
        assert entry.headers["cache-control"] == "no-store"
        public = entry.json()
        assert set(public) == {"published_at", "name", "destinations", "start_date", "end_date", "timezone", "activities"}
        assert set(public["activities"][0]) == {"day", "name", "category", "duration_minutes", "start_time"}
        assert "Private booking" not in entry.text
        assert reader.get(root).status_code == 401
        assert shared("a" * 64).status_code == 404
        assert shared("bad token").status_code == 422
        update = owner.put(root, json=TRIP | {"name": "Updated itinerary", "revision": trip["revision"]}).json()
        assert shared(old_token).json() == public
        assert owner.post(root + "/share", json={"revision": trip["revision"]}).status_code == 409
        new_token = owner.post(root + "/share", json={"revision": update["revision"]}).json()["token"]
        assert shared(old_token).status_code == 404
        assert shared(new_token).json()["name"] == "Updated itinerary"
        assert owner.delete(root + "/share").status_code == 204
        assert shared(new_token).status_code == 404
        last = owner.post(root + "/share", json={"revision": update["revision"]}).json()["token"]
        invite = owner.post(root + "/invitations", json={"role": "viewer"}).json()["token"]
        archive = owner.post(root + "/archive", json={"revision": update["revision"]}).json()
        assert shared(last).status_code == 404
        assert reader.post("/api/v1/invitations/inspect", json={"token": invite}).status_code == 404
        assert owner.post(root + "/archive?archived=false", json={"revision": archive["revision"]}).status_code == 200
        assert shared(last).status_code == 404
        assert reader.post("/api/v1/invitations/inspect", json={"token": invite}).status_code == 404


def test_build_pending_activities_and_undo_latest_proposal(studio):
    app, url = studio
    with TestClient(app) as client:
        assert client.post("/api/v1/auth/guest").status_code == 201
        trip = create(client)
        trip = add(client, trip, start_time="19:30", locked=True, duration_minutes=60).json()
        trip = add(client, trip, sample=False, start_time=None, duration_minutes=45).json()
        trip = add(client, trip, sample=False, place={"name": "Unknown transit"}, start_time=None).json()
        locked, pending, missing = [row["id"] for row in trip["activities"]]
        root = f"/api/v1/trips/{trip['id']}"
        result = client.put(root + f"/evidence/{trip['start_date']}/transit/{pending}/{locked}", json={
            "revision": trip["revision"], "minutes": 30, "source": "Fictional test data",
        })
        assert result.status_code == 200, result.text
        trip = result.json()

        created = client.post(root + "/planning-runs", json={"revision": trip["revision"], "prompt": "Build a relaxed plan"})
        assert created.status_code == 202
        assert run_once(make_engine(url))
        run_path = root + "/planning-runs/" + created.json()["id"]
        ready = client.get(run_path).json()
        assert ready["state"] == "review"
        proposal = ready["output"]["proposal"]
        assert proposal["unscheduled_ids"] == [missing]
        assert proposal["result"]["status"] == "partially_verified"
        assert client.get(root).json() == trip
        path = root + "/schedule-proposals/" + proposal["id"]
        applied = client.post(path + "/apply", json={"revision": trip["revision"]}).json()
        by_id = {row["id"]: row for row in applied["activities"]}
        assert by_id[locked]["start_time"] == "19:30:00"
        assert by_id[pending]["start_time"] == "09:00:00"
        assert by_id[missing]["start_time"] is None
        undone = client.post(path + "/undo", json={"revision": applied["revision"]})
        assert undone.status_code == 200, undone.text
        assert undone.json()["activities"] == trip["activities"]
        assert client.get(run_path).json()["reverted_revision"] == undone.json()["revision"]
        assert client.post(path + "/undo", json={"revision": applied["revision"]}).status_code == 409


def test_verified_account_recovery_rotates_password_and_sessions(studio):
    _, url = studio
    captured = []
    app = create_app(url, embedded_planner=False, require_verified=True, send_account_mail=lambda *args: captured.append(args))
    with TestClient(app) as user, TestClient(app) as another_session:
        assert user.post("/api/v1/auth/guest").status_code == 201
        trip = create(user)
        root = f"/api/v1/trips/{trip['id']}"
        credentials = {"email": "account@example.com", "password": "temporary-pass"}
        signed = user.post("/api/v1/auth/signup", json=credentials)
        assert signed.status_code == 201 and signed.json()["verification_required"]
        assert user.get(root).status_code == 401
        assert another_session.post("/api/v1/auth/login", json=credentials).status_code == 403
        email, kind, token = captured[-1]
        assert (email, kind) == (credentials["email"], "confirm")
        confirmed = user.post("/api/v1/auth/complete/confirm", json={"token": token, "password": "confirmed-pass"})
        assert confirmed.status_code == 200, confirmed.text
        assert user.get(root).status_code == 200
        assert another_session.post("/api/v1/auth/login", json=credentials).status_code == 401
        credentials["password"] = "confirmed-pass"
        assert another_session.post("/api/v1/auth/login", json=credentials).status_code == 200
        assert user.post("/api/v1/auth/account-link/reset", json={"email": "unknown@example.com"}).status_code == 204
        assert len(captured) == 1
        assert user.post("/api/v1/auth/account-link/reset", json={"email": email}).status_code == 204
        reset = captured[-1][2]
        with Session(make_engine(url)) as db:
            assert db.get(AccountLink, fingerprint(reset)).purpose == "reset"
        assert user.post("/api/v1/auth/complete/reset", json={"token": reset, "password": "changed-pass"}).status_code == 200
        assert user.get(root).status_code == 200
        assert another_session.get(root).status_code == 401
        assert another_session.post("/api/v1/auth/login", json=credentials).status_code == 401
        for purpose, code in [("confirm", token), ("reset", reset)]:
            assert user.post(f"/api/v1/auth/complete/{purpose}", json={"token": code, "password": "reused-pass"}).status_code == 400


def test_operations_metrics_require_bearer_and_expose_aggregates(studio, monkeypatch):
    app, url = studio
    monkeypatch.setenv("TRIPWEAVE_METRICS_TOKEN", "test-metrics-only")
    with TestClient(app) as client:
        assert client.get("/metrics").status_code == 404
        response = client.get("/metrics", headers={"Authorization": "Bearer test-metrics-only"})
        assert response.status_code == 200, response.text
        assert 'tripweave_model_tokens_24h{direction="input"} 0' in response.text
        assert "tripweave_proposals_applied_24h 0" in response.text
        assert "tripweave_planning_queued 0" in response.text
        assert "tripweave_planning_oldest_queued_seconds 0" in response.text
        assert client.post("/api/v1/auth/guest").status_code == 201
        runs = []
        for _ in range(3):
            trip = create(client)
            created = client.post(f"/api/v1/trips/{trip['id']}/planning-runs", json={
                "prompt": "Private trip request", "revision": trip["revision"],
            })
            assert created.status_code == 202
            runs.append(created.json()["id"])
        engine = make_engine(url)
        with Session(engine) as db:
            moment = now()
            db.get(PlanningRun, runs[0]).created_at = moment - timedelta(hours=25)
            for run_id, offset in zip(runs[1:], (-10, 60)):
                run = db.get(PlanningRun, run_id)
                run.state = "running"
                run.lease_until = moment + timedelta(seconds=offset)
            db.commit()
        engine.dispose()
        metrics = client.get("/metrics", headers={"Authorization": "Bearer test-metrics-only"}).text
        assert "tripweave_planning_queued 1\n" in metrics
        assert "tripweave_planning_expired_leases 1\n" in metrics
        lines = dict(line.split(" ", 1) for line in metrics.splitlines() if not line.startswith("#"))
        assert int(lines["tripweave_planning_oldest_queued_seconds"]) >= 25 * 60 * 60
        assert "Private trip request" not in metrics
        assert all(run_id not in metrics for run_id in runs)


def test_planning_request_key_replays_without_quota_or_duplicate_run(studio):
    from uuid import uuid4

    app, url = studio
    with TestClient(app) as client:
        assert client.post("/api/v1/auth/guest").status_code == 201
        trip = create(client)
        path = f"/api/v1/trips/{trip['id']}/planning-runs"
        payload = {"prompt": "Check the schedule", "revision": trip["revision"], "request_key": str(uuid4())}
        started = client.post(path, json=payload)
        assert started.status_code == 202
        assert run_once(make_engine(url))
        for _ in range(13):
            replay = client.post(path, json=payload)
            assert replay.status_code == 202 and replay.json()["id"] == started.json()["id"]
        assert replay.json()["state"] == "complete"
        assert client.post(path, json=payload | {"research": True}).status_code == 409
        assert len(client.get(path).json()) == 1


def test_production_profile_requires_origin_and_verified_cookie(studio, monkeypatch):
    from tripweave import operations

    _, url = studio
    monkeypatch.setenv("TRIPWEAVE_DEPLOYMENT", "production")
    with pytest.raises(RuntimeError, match="Production requires"):
        create_app(url, embedded_planner=False, require_verified=False)
    origin = "https://studio.example"
    monkeypatch.setenv("TRIPWEAVE_ORIGINS", origin)
    monkeypatch.setenv("TRIPWEAVE_SECURE_COOKIE", "1")
    monkeypatch.setenv("TRIPWEAVE_RATE_LIMITS", "1")
    monkeypatch.setenv("REDIS_URL", "redis://fixture")
    monkeypatch.setattr(operations, "rate_limit", lambda *_: None)
    app = create_app(url, embedded_planner=False, require_verified=True, send_account_mail=lambda *_: None)
    with Session(make_engine(url)) as db:
        from tripweave.main import passwords
        db.add(User(email="verified@example.com", email_verified_at=now(), password_hash=passwords.hash("a-test-password")))
        db.commit()
    with TestClient(app, base_url=origin) as client:
        assert client.get("/api/v1/sample").status_code == 200
        assert client.post("/api/v1/auth/guest").status_code == 403
        assert client.post("/api/v1/auth/guest", headers={"Origin": "https://elsewhere.example"}).status_code == 403
        assert client.post("/api/v1/auth/guest", headers={"Origin": origin}).status_code == 401
        assert client.get("/api/v1/auth/me").status_code == 401
        duplicate = client.post("/api/v1/auth/signup", headers={"Origin": origin},
                                json={"email": "verified@example.com", "password": "a-test-password"})
        assert duplicate.status_code == 201
        assert duplicate.json()["verification_required"] is True
        assert "Set-Cookie" not in duplicate.headers
        login = client.post("/api/v1/auth/login", headers={"Origin": origin},
                            json={"email": "verified@example.com", "password": "a-test-password"})
        assert login.status_code == 200
        cookie = login.headers["Set-Cookie"]
        assert cookie.startswith("__Host-tripweave_session=")
        assert all(value in cookie for value in ("Path=/", "HttpOnly", "Secure", "SameSite=lax"))
        assert client.get("/api/v1/auth/me").json()["email"] == "verified@example.com"
        assert client.post("/api/v1/auth/logout", headers={"Origin": origin}).status_code == 204
        assert client.get("/api/v1/auth/me").status_code == 401
    with Session(make_engine(url)) as db:
        assert len(list(db.scalars(select(User)))) == 1


def configure_planning_adapters(monkeypatch):
    monkeypatch.setenv("TRIPWEAVE_LLM_PROVIDER", "openai")
    monkeypatch.setenv("OPENAI_API_KEY", "fixture-language-key")
    monkeypatch.setenv("TRIPWEAVE_OPENAI_MODEL", "fixture-model")
    monkeypatch.setenv("TRIPWEAVE_PROVIDER_DAILY_MAX_MICROS", "1000000")
    monkeypatch.setenv("TRIPWEAVE_MODEL_CALL_MAX_MICROS", "100")
    monkeypatch.setenv("TRIPWEAVE_PLACE_CALL_MAX_MICROS", "100")
    monkeypatch.setenv("TRIPWEAVE_ROUTE_ELEMENT_MAX_MICROS", "100")
    monkeypatch.setenv("TRIPWEAVE_TRAVEL_PROVIDER", "google")
    monkeypatch.setenv("TRIPWEAVE_GOOGLE_MAPS_KEY", "fixture-travel-key")


def test_provider_mocked_run_research_and_approval(studio, monkeypatch):
    import json
    from tripweave import model_intent, travel_research

    app, url = studio
    configure_planning_adapters(monkeypatch)
    calls = []

    def model(_url, body, _headers, _timeout):
        assert "Private note" not in str(body)
        assert set(json.loads(body["input"])) == {"request", "days", "selected_day"}
        calls.append("dispatch")
        return {"status": "completed", "usage": {"input_tokens": 10, "output_tokens": 8},
                "output": [{"type": "function_call", "name": "dispatch_plan",
                            "arguments": '{"action":"repair","day":1,"pace":null}'}]}

    def travel(url, body, headers, _timeout):
        assert headers["X-Goog-Api-Key"] == "fixture-travel-key"
        assert "Private note" not in str(body) and "Private address" not in str(body)
        if url.endswith("places:searchText"):
            calls.append("place")
            title = body["textQuery"]
            point = body["locationBias"]["circle"]["center"]
            return {"places": [{"id": "wenshuFixture" if title.startswith("Wenshu") else "anshunFixture",
                                "displayName": {"text": title}, "location": point}]}
        calls.append("routes")
        assert body["travelMode"] == "WALK"
        return [{"originIndex": 0, "destinationIndex": 1, "condition": "ROUTE_EXISTS", "duration": "5500s"},
                {"originIndex": 1, "destinationIndex": 0, "condition": "ROUTE_EXISTS", "duration": "5500s"}]

    monkeypatch.setattr(model_intent, "post_json", model)
    monkeypatch.setattr(travel_research, "post_json", travel)
    engine = make_engine(url)
    with TestClient(app) as client:
        assert client.post("/api/v1/auth/guest").status_code == 201
        trip = add(client, create(client), start_time="10:00", duration_minutes=60, locked=True,
                   notes="Private note").json()
        trip = add(client, trip, sample_id="anshun", start_time="10:20", duration_minutes=20).json()
        trip = add(client, trip, sample=False, place={"name": "Private address", "category": "Other"},
                   start_time=None).json()
        path = f"/api/v1/trips/{trip['id']}"
        runs = path + "/planning-runs"
        payload = {"prompt": "Please untangle my morning commitments", "revision": trip["revision"]}
        run = client.post(runs, json=payload).json()
        assert run_once(engine) and not calls
        assert client.get(runs + "/" + run["id"]).json()["state"] == "needs_input"
        run = client.post(runs, json=payload | {"research": True}).json()
        assert run_once(engine)
        ready = client.get(runs + "/" + run["id"]).json()
        assert ready["state"] == "review"
        assert calls == ["dispatch", "place", "place", "routes"]
        output = ready["output"]
        assert output["model_usage"]["input_tokens"] == 10
        assert [item["tool"] for item in output["trace"]] == [
            "interpret_request", "model_dispatch", "load_trip_evidence", "lookup_places", "routing_evidence",
            "opening_evidence", "repair_schedule", "research_validation", "stage_proposal",
        ]
        assert any(item["code"] == "insufficient_estimated_travel_time" for item in output["check"]["diagnostics"])
        assert output["proposal"]["result"]["status"] == "partially_verified"
        assert "fixture-language-key" not in str(output) and "fixture-travel-key" not in str(output)
        assert "anshunFixture" not in str(output)
        assert client.get(path).json() == trip
        assert client.post(path + f"/schedule-proposals/{output['proposal']['id']}/apply",
                           json={"revision": trip["revision"]}).status_code == 200
        assert len(calls) == 4


def test_worker_honors_cancel_during_provider_call(studio, monkeypatch):
    from tripweave import model_intent, travel_research

    app, url = studio
    engine = make_engine(url)
    configure_planning_adapters(monkeypatch)
    with TestClient(app) as client:
        assert client.post("/api/v1/auth/guest").status_code == 201
        trip = create(client)
        path = f"/api/v1/trips/{trip['id']}/planning-runs"
        run = client.post(path, json={"prompt": "Please untangle my commitments", "revision": trip["revision"],
                                     "research": True}).json()
        run_path = path + "/" + run["id"]

        def model(*_):
            assert client.post(run_path + "/cancel").status_code == 200
            return {"status": "completed", "output": [{"type": "function_call", "name": "dispatch_plan",
                     "arguments": '{"action":"check","day":null,"pace":null}'}]}

        def unexpected():
            pytest.fail("Research continued after the planning run was cancelled")

        monkeypatch.setattr(model_intent, "post_json", model)
        monkeypatch.setattr(travel_research, "configured", unexpected)
        assert run_once(engine)
        assert client.get(run_path).json()["state"] == "cancelled"


def test_worker_retry_uses_local_path_and_honors_deadline(studio, monkeypatch):
    from tripweave import model_intent, planning_runs

    app, url = studio
    engine = make_engine(url)
    configure_planning_adapters(monkeypatch)
    with TestClient(app) as client:
        assert client.post("/api/v1/auth/guest").status_code == 201
        trip = create(client)
        path = f"/api/v1/trips/{trip['id']}/planning-runs"
        payload = {"prompt": "Check the schedule", "revision": trip["revision"], "research": True}
        run = client.post(path, json=payload).json()
        run_path = path + "/" + run["id"]
        assert claim(engine)[0] == run["id"]
        with Session(engine) as db:
            db.get(PlanningRun, run["id"]).lease_until = now() - timedelta(seconds=1)
            db.commit()
        monkeypatch.setattr(model_intent, "post_json", lambda *_: pytest.fail("Paid call retried"))
        assert run_once(engine)
        result = client.get(run_path).json()
        assert result["state"] == "complete"
        assert result["output"]["trace"][2]["outcome"] == "unavailable"
        monkeypatch.setattr(planning_runs, "WORK_SECONDS", 0)
        expired = client.post(path, json=payload).json()
        assert run_once(engine)
        failed = client.get(path + "/" + expired["id"]).json()
        assert failed["state"] == "failed"
        assert "time limit" in failed["output"]["message"]


def test_travel_outage_keeps_deterministic_results(studio, monkeypatch):
    from tripweave import travel_research
    from tripweave.provider_http import ProviderUnavailable

    app, url = studio
    configure_planning_adapters(monkeypatch)

    def unavailable(*_):
        raise ProviderUnavailable("Private provider response")

    monkeypatch.setattr(travel_research, "post_json", unavailable)
    with TestClient(app) as client:
        assert client.post("/api/v1/auth/guest").status_code == 201
        trip = add(client, create(client)).json()
        path = f"/api/v1/trips/{trip['id']}/planning-runs"
        run = client.post(path, json={"prompt": "Check the schedule", "revision": trip["revision"],
                                     "research": True}).json()
        assert run_once(make_engine(url))
        result = client.get(path + "/" + run["id"]).json()
        assert result["state"] == "complete"
        assert result["output"]["check"]["status"] == "partially_verified"
        assert result["output"]["trace"][2]["outcome"] == "unavailable"
        assert "Private provider response" not in str(result)


def test_planning_quota_is_atomic_across_trips(studio):
    app, _ = studio
    with TestClient(app) as client:
        auth = client.post("/api/v1/auth/guest")
        assert auth.status_code == 201
        cookie = {COOKIE: auth.cookies[COOKIE]}
        trip_rows = [create(client) for _ in range(13)]

    def submit(trip):
        with TestClient(app, cookies=cookie) as worker:
            path = f"/api/v1/trips/{trip['id']}/planning-runs"
            return worker.post(path, json={"prompt": "Check the schedule", "revision": trip["revision"]}).status_code

    with ThreadPoolExecutor(max_workers=5) as pool:
        assert sorted(pool.map(submit, trip_rows)) == [202] * 12 + [429]


def test_conflicting_fresh_hours_for_same_place_remain_unknown(studio):
    from datetime import date, time
    from tripweave import evidence
    from tripweave.models import Activity, HoursEstimate, Trip

    app, url = studio
    with TestClient(app) as client:
        assert client.post("/api/v1/auth/guest").status_code == 201
        state = add(client, create(client), start_time="09:00").json()
        state = add(client, state, start_time="11:00").json()
    day = date.fromisoformat(state["start_date"])
    with Session(make_engine(url)) as db:
        trip = db.get(Trip, state["id"])
        first, second = (db.get(Activity, row["id"]) for row in state["activities"])
        second.place_id = first.place_id
        expiry = now() + timedelta(days=1)
        for stop, opens in ((first, time(8)), (second, time(10))):
            db.add(HoursEstimate(trip_id=trip.id, activity_id=stop.id, day=day, timezone=trip.timezone,
                                 opens_at=opens, closes_at=time(14), source="test fixture",
                                 recorded_at=now(), expires_at=expiry))
        db.commit()
        assert evidence.snapshot(db, trip).openings == {}
        row = db.get(HoursEstimate, (trip.id, day, second.id))
        row.expires_at = now() - timedelta(seconds=1)
        db.commit()
        openings = evidence.snapshot(db, trip).openings
        assert openings[(first.place_id, day)].confidence == "estimated"


def test_lisbon_brief_worker_variants_approval_and_undo(studio):
    from uuid import uuid4

    app, url = studio
    engine = make_engine(url)
    with TestClient(app) as client:
        assert client.post("/api/v1/auth/guest").status_code == 201
        trip = client.post("/api/v1/trips", json=TRIP | {
            "name": "Lisbon draft", "destinations": ["Lisbon"], "timezone": "Europe/Lisbon",
        }).json()
        trip = add(client, trip, sample=False, locked=True, start_time="12:00").json()
        path = "/api/v1/trips/" + trip["id"]
        payload = {"revision": trip["revision"], "pace": "relaxed", "protect_arrival": True,
                   "interests": ["Nature"], "must_visit": ["lisbon-tower"], "notes": "Group note"}
        saved = client.put(path + "/starter-brief", json=payload)
        assert saved.status_code == 200, saved.text
        revision = saved.json()["revision"]
        assert client.get(path + "/starter-brief").json()["brief"]["notes"] == "Group note"
        body = {"revision": revision, "request_key": str(uuid4())}
        start = client.post(path + "/starter-runs", json=body)
        assert start.status_code == 202, start.text
        assert client.post(path + "/starter-runs", json=body).json()["id"] == start.json()["id"]
        assert run_once(engine)
        run_path = path + "/planning-runs/" + start.json()["id"]
        run = client.get(run_path).json()
        assert run["state"] == "review", run
        assert run["progress"] == ["read_brief", "find_sample_places", "build_drafts", "validate_drafts"]
        assert client.get(path + "/planning-runs").json() == []
        assert client.get(path + "/starter-runs").json()[0]["id"] == run["id"]
        variants = run["output"]["variants"]
        assert len(variants) == 3
        for option in variants:
            assert option["result"]["status"] == "partially_verified"
            assert all(visit["day"] > trip["start_date"] for visit in option["visits"])
            assert any(visit["catalog_id"] == "lisbon-tower" and visit["reason"] == "must_visit" for visit in option["visits"])
        assert client.get(path).json()["activities"] == trip["activities"]
        first = path + "/schedule-proposals/" + variants[0]["id"]
        response = client.post(first + "/apply", json={"revision": revision})
        assert response.status_code == 200, response.text
        applied = response.json()
        assert applied["activities"][0] == trip["activities"][0]
        assert all(stop["start_time"] is None and stop["place"]["source"] == "sample" for stop in applied["activities"][1:])
        assert client.get(run_path).json()["output"]["variants"][0]["applied_revision"] == applied["revision"]
        assert client.post(first + "/apply", json={"revision": revision}).status_code == 409
        assert client.post(path + "/schedule-proposals/" + variants[1]["id"] + "/apply",
                           json={"revision": applied["revision"]}).status_code == 409
        undone = client.post(first + "/undo", json={"revision": applied["revision"]})
        assert undone.status_code == 200, undone.text
        assert undone.json()["activities"] == trip["activities"]


def test_confirmed_prompt_queues_chengdu_drafts_and_waits_for_approval(studio):
    app, url = studio
    with TestClient(app) as client:
        interpret = "/api/v1/trip-briefs/interpret"
        prompt = "A relaxed 4-day trip in Chengdu starting May 12, 2027 for 2 travelers. Chengdu Panda Base and food."
        parsed = client.post(interpret, json={"prompt": prompt}).json()
        assert parsed["destination"] == "chengdu" and parsed["pace"] == "relaxed"
        assert (parsed["start_date"], parsed["end_date"], parsed["travelers"]) == ("2027-05-12", "2027-05-15", 2)
        assert parsed["must_visit"] == ["pandas"] and "Food" in parsed["interests"]
        unknown = client.post(interpret, json={"prompt": "Somewhere in Japan next spring. A relaxed or active trip."}).json()
        assert unknown["destination"] is unknown["start_date"] is unknown["pace"] is None
        assert len(unknown["questions"]) == 3
        conflicting = client.post(interpret, json={"prompt": "4 days in Lisbon from 2027-05-10 to 2027-05-11"}).json()
        assert conflicting["start_date"] == "2027-05-10" and conflicting["end_date"] is None
        range_result = client.post(interpret, json={"prompt": "Chengdu from May 10–12, 2027 for two people."}).json()
        assert (range_result["start_date"], range_result["end_date"], range_result["travelers"]) == ("2027-05-10", "2027-05-12", 2)
        route = "/api/v1/trips/from-brief"
        data = {"name": "Chengdu trip", "request_key": str(uuid4()),
                "brief": {key: parsed[key] for key in ("pace", "travelers", "interests", "must_visit", "protect_arrival")},
                **{key: parsed[key] for key in ("destination", "start_date", "end_date")}}
        assert client.post(route, json=data).status_code == 401
        assert client.post("/api/v1/auth/guest").status_code == 201
        assert client.post(route, json=data | {"brief": {"must_visit": ["lisbon-tower"]}}).status_code == 422
        response = client.post(route, json=data)
        assert response.status_code == 202, response.text
        trip = response.json()
        assert trip["timezone"] == "Asia/Shanghai" and not trip["activities"]
        assert client.post(route, json=data).json()["id"] == trip["id"]
        assert len(client.get("/api/v1/trips").json()) == 1
        root = "/api/v1/trips/" + trip["id"]
        assert run_once(make_engine(url))
        run, = client.get(root + "/starter-runs").json()
        assert run["state"] == "review", run
        drafts = run["output"]["variants"]
        assert len(drafts) > 1
        for draft in drafts:
            assert any(visit["catalog_id"] == "pandas" for visit in draft["visits"])
            assert all(not visit["catalog_id"].startswith("lisbon-") for visit in draft["visits"])
            assert draft["result"]["status"] == "partially_verified"
        assert not client.get(root).json()["activities"]
        approved = client.post(root + "/schedule-proposals/" + drafts[0]["id"] + "/apply",
                               json={"revision": trip["revision"]})
        assert approved.status_code == 200, approved.text
        assert all(item["start_time"] is None and item["place"]["source"] == "sample" for item in approved.json()["activities"])


def test_single_draft_visit_approval_respects_day_limits_and_is_undoable(studio):
    app, url = studio
    with TestClient(app) as client, TestClient(app) as outsider:
        client.post("/api/v1/auth/guest")
        outsider.post("/api/v1/auth/guest")
        data = {"name": "Trip with a flexible month", "destination": "lisbon", "start_date": "2027-05-01", "end_date": "2027-05-04",
                "brief": {"protect_arrival": True, "must_visit": ["lisbon-tower"]},
                "preferences": {"origin": "Porto", "companions": "Friends", "flexible_month": "2027-05",
                                "budget": "EUR 400", "rhythm": "Later starts"}, "request_key": str(uuid4())}
        created = client.post("/api/v1/trips/from-brief", json=data)
        assert created.status_code == 202, created.text
        trip = created.json()
        path = "/api/v1/trips/" + trip["id"]
        assert trip["preferences"]["origin"] == "Porto" and trip["preferences"]["flexible_month"] == "2027-05"
        assert trip["preferences"]["pace"] == "balanced"
        assert run_once(make_engine(url))
        run, = client.get(path + "/starter-runs").json()
        draft = run["output"]["variants"][0]
        approval = {"revision": trip["revision"], "day": "2027-05-03", "catalog_id": "lisbon-tower"}
        action = path + "/schedule-proposals/" + draft["id"] + "/visit"
        assert outsider.post(action, json=approval).status_code == 404
        assert client.post(action, json=approval | {"catalog_id": "pandas"}).status_code == 422
        assert client.post(action, json=approval | {"day": "2027-05-01"}).status_code == 422
        assert not client.get(path).json()["activities"]
        response = client.post(action, json=approval)
        assert response.status_code == 200, response.text
        applied = response.json()
        activity, = applied["trip"]["activities"]
        assert activity["day"] == "2027-05-03" and activity["start_time"] is None
        assert activity["place"]["name"] == "Belém Tower"
        assert client.post(action, json=approval).status_code == 409
        older_client_update = {key: trip[key] for key in ("name", "destinations", "start_date", "end_date", "timezone")}
        undone = client.post(path + "/schedule-proposals/" + applied["proposal_id"] + "/undo",
                             json={"revision": applied["trip"]["revision"]}).json()
        assert not undone["activities"]
        edited = client.put(path, json=older_client_update | {"revision": undone["revision"]}).json()
        assert edited["preferences"] == trip["preferences"]


def test_prompt_model_requires_consent_and_preserves_local_facts(studio, monkeypatch):
    from tripweave import model_intent, operations, planner_worker

    _, url = studio
    monkeypatch.setenv("TRIPWEAVE_PROMPT_MODEL", "1")
    monkeypatch.setenv("TRIPWEAVE_LLM_PROVIDER", "openai")
    monkeypatch.setenv("TRIPWEAVE_OPENAI_MODEL", "fixture-model")
    monkeypatch.setenv("OPENAI_API_KEY", "fixture-key")
    monkeypatch.setenv("TRIPWEAVE_PROVIDER_DAILY_MAX_MICROS", "20")
    monkeypatch.setenv("TRIPWEAVE_MODEL_CALL_MAX_MICROS", "10")
    monkeypatch.setenv("TRIPWEAVE_RATE_LIMITS", "1")
    signal = object()
    monkeypatch.setattr(planner_worker, "connect_signal", lambda: signal)
    rate_calls = []
    monkeypatch.setattr(operations, "rate_limit", lambda redis, action, email=None: rate_calls.append((redis, action, email)))
    model_calls = []

    def fixture_response(endpoint, body, headers, timeout):
        model_calls.append(body)
        return {"status": "completed", "usage": {"input_tokens": 35, "output_tokens": 10},
                "output": [{"type": "function_call", "name": "read_trip_preferences",
                            "arguments": '{"pace":"active","travelers":2}' if len(model_calls) == 1
                            else '{"pace":"relaxed","travelers":0}'}]}

    monkeypatch.setattr(model_intent, "post_json", fixture_response)
    app = create_app(url, embedded_planner=False)
    prompt = "A relaxed trip for my partner and me. Three days in Lisboa starting June 1, 2027."
    with TestClient(app) as client:
        route = "/api/v1/trip-briefs/model-interpret"
        assert client.post(route, json={"prompt": prompt, "consent": True}).status_code == 401
        assert client.post("/api/v1/auth/signup", json={"email": "brief@example.com", "password": "local-test-pass"}).status_code == 201
        assert client.get("/api/v1/trip-briefs/capabilities").json() == {"model_assistance": True}
        assert client.post(route, json={"prompt": prompt, "consent": False}).status_code == 422
        assert not model_calls
        assisted = client.post(route, json={"prompt": prompt, "consent": True}).json()
        assert assisted["interpretation"] == "model" and assisted["travelers"] == 2
        assert assisted["pace"] == "relaxed" and assisted["destination"] == "lisbon"
        assert assisted["end_date"] == "2027-06-03"
        assert model_calls[0]["store"] is False and model_calls[0]["tool_choice"]["name"] == "read_trip_preferences"
        assert model_calls[0]["input"] == '{"request": "' + prompt + '"}'
        for _ in range(2):
            fallback = client.post(route, json={"prompt": prompt, "consent": True}).json()
            # The local reading stands: "my partner and me" is two travellers, whatever the model last said.
            assert fallback["interpretation"] == "local_fallback" and fallback["travelers"] == 2
        assert len(model_calls) == 2
        assert rate_calls.count((signal, "brief", "brief@example.com")) == 3


def test_starter_requires_supported_brief_and_reports_unplaced_must_visit(studio):
    from uuid import uuid4

    app, url = studio
    with TestClient(app) as client:
        assert client.post("/api/v1/auth/guest").status_code == 201
        unsupported = create(client)
        bad = "/api/v1/trips/" + unsupported["id"]
        assert client.put(bad + "/starter-brief", json={"revision": unsupported["revision"]}).status_code == 422
        trip = client.post("/api/v1/trips", json=TRIP | {
            "name": "Lisbon draft", "destinations": ["Lisbon"], "timezone": "Europe/Lisbon",
        }).json()
        root = "/api/v1/trips/" + trip["id"]
        assert client.post(root + "/starter-runs",
                           json={"revision": trip["revision"], "request_key": str(uuid4())}).status_code == 422
        limited = client.put(root + "/planning-limits", json={"revision": trip["revision"], "daily_limit_minutes": 20})
        assert limited.status_code == 200, limited.text
        saved = client.put(root + "/starter-brief", json={"revision": limited.json()["revision"], "must_visit": ["lisbon-tower"]})
        assert saved.status_code == 200, saved.text
        queued = client.post(root + "/starter-runs", json={"revision": saved.json()["revision"], "request_key": str(uuid4())})
        assert queued.status_code == 202
        assert run_once(make_engine(url))
        result = client.get(root + "/planning-runs/" + queued.json()["id"]).json()
        assert result["state"] == "needs_input"
        assert "did not fit" in result["output"]["message"]
        assert not result["output"]["variants"]


def test_multi_city_brief_keeps_drafts_in_city_stay_windows(studio):
    from uuid import uuid4

    app, url = studio
    with TestClient(app) as client:
        parsed = client.post("/api/v1/trip-briefs/interpret", json={
            "prompt": "Plan 6 days in Paris, France then Kyoto from 2027-05-10 to 2027-05-15 with gardens.",
        }).json()
        assert [city["name"] for city in parsed["destinations"]] == ["Paris, France", "Kyoto"]
        assert parsed["destinations"][0]["timezone"] == "Europe/Paris"
        lengths = client.post("/api/v1/trip-briefs/interpret", json={
            "prompt": "Visit Paris for two days then Kyoto (four days) starting May 10, 2027.",
        }).json()
        assert [(city["name"], city["days"]) for city in lengths["destinations"]] == [("Paris", 2), ("Kyoto", 4)]
        assert lengths["end_date"] == "2027-05-15"
        starts_first = client.post("/api/v1/trip-briefs/interpret", json={
            "prompt": "Stay in Reykjavík starting May 10, 2027 for four days.",
        }).json()
        assert starts_first["end_date"] == "2027-05-13"
        assert client.post("/api/v1/auth/guest").status_code == 201
        data = {
            "name": "Paris and Kyoto",
            "request_key": str(uuid4()),
            "start_date": parsed["start_date"], "end_date": parsed["end_date"],
            "destinations": [
                {"name": "Paris, France", "days": 3, "timezone": "Europe/Paris"},
                {"name": "Kyoto", "days": 3, "timezone": "Asia/Tokyo", "arrival_day": True},
            ],
            "brief": {"places": [
                {"destination": "Paris, France", "name": "Louvre", "duration_minutes": 90, "category": "Culture"},
                {"destination": "Kyoto", "name": "Kyoto Imperial Palace", "duration_minutes": 60,
                 "latitude": 35.0254, "longitude": 135.7621, "article_id": 111},
            ]},
        }
        route = "/api/v1/trips/from-brief"
        invalid = client.post(route, json=data | {"destinations": data["destinations"][:1]})
        assert invalid.status_code == 422
        wrong_city = {"places": [data["brief"]["places"][0] | {"destination": "Osaka"}]}
        assert client.post(route, json=data | {"brief": wrong_city}).status_code == 422
        assert client.get("/api/v1/trips").json() == []
        saved = client.post(route, json=data)
        assert saved.status_code == 202, saved.text
        trip = saved.json()
        assert [(row["destination"], row["kind"], row["start_date"], row["timezone"]) for row in trip["stages"]] == [
            ("Paris, France", "stay", "2027-05-10", "Europe/Paris"),
            ("Kyoto", "travel", "2027-05-13", "Asia/Tokyo"),
            ("Kyoto", "stay", "2027-05-14", "Asia/Tokyo"),
        ]
        assert client.post(route, json=data).json()["id"] == trip["id"]
        assert run_once(make_engine(url))
        root = "/api/v1/trips/" + trip["id"]
        run, = client.get(root + "/starter-runs").json()
        assert run["state"] == "review", run
        proposal = run["output"]["variants"][0]
        assert {(visit["name"], visit["destination"], visit["day"]) for visit in proposal["visits"]} == {
            ("Louvre", "Paris, France", "2027-05-10"), ("Kyoto Imperial Palace", "Kyoto", "2027-05-14"),
        }
        assert client.get(root).json()["activities"] == []
        review = root + "/schedule-proposals/" + proposal["id"]
        kyoto = next(item for item in proposal["visits"] if item["destination"] == "Kyoto")
        for day in ("2027-05-12", "2027-05-13"):
            assert client.post(review + "/visit", json={
                "revision": trip["revision"], "catalog_id": kyoto["catalog_id"], "day": day,
            }).status_code == 422
        applied = client.post(review + "/apply", json={"revision": trip["revision"]})
        assert applied.status_code == 200, applied.text
        rows = applied.json()["activities"]
        assert [row["start_time"] for row in rows] == [None, None]
        palace = next(item for item in rows if item["day"] == "2027-05-14")
        assert palace["notes"] == "Location reference: https://en.wikipedia.org/?curid=111"
        assert palace["place"]["hours_status"] == "unknown"
        assert client.post(review + "/undo", json={"revision": applied.json()["revision"]}).json()["activities"] == []
        blank = client.post(route, json={
            "name": "Small town visit", "request_key": str(uuid4()), "start_date": "2027-06-01", "end_date": "2027-06-02",
            "destinations": [{"name": "Castro Laboreiro", "days": 2, "timezone": "Europe/Lisbon"}], "brief": {},
        })
        assert blank.status_code == 202 and blank.json()["activities"] == []
        assert client.get(f"/api/v1/trips/{blank.json()['id']}/starter-runs").json() == []


def test_city_lookup_handles_accents_and_ambiguous_destinations(studio):
    from tripweave import city_index

    app, _ = studio
    with TestClient(app) as client:
        route = "/api/v1/destinations/search"
        options = client.get(route, params={"q": "Reykjavik"}).json()
        assert options[0]["name"] == "Reykjavík" and options[0]["timezone"] == "Atlantic/Reykjavik"
        assert len(client.get(route, params={"q": "Springfield"}).json()) > 1
        assert city_index.suggest_timezone("Springfield") == (True, None)
        options = client.get(route, params={"q": "Paris, France"}).json()
        assert options[0]["country_code"] == "FR" and options[0]["timezone"] == "Europe/Paris"
        options = client.get(route, params={"q": "Romano Banco, Lombardy, Italy"}).json()
        assert [(city["id"], city["timezone"]) for city in options] == [("8948705", "Europe/Rome")]
        assert client.get(route, params={"q": "Romano Banco, Lombardy, France"}).json() == []
        assert city_index.suggest_timezone("Romano Banco, Lombardy, Italy") == (True, "Europe/Rome")


def test_place_reference_is_opt_in_bounded_and_disambiguates(studio, monkeypatch):
    from tripweave import operations, place_reference
    from tripweave.provider_http import ProviderUnavailable

    app, _ = studio
    limits, requests = [], []
    monkeypatch.setattr(operations, "rate_limit", lambda _redis, op, actor=None, *, required=False: limits.append((op, required)))

    def query(params):
        requests.append(params)
        if params.get("titles") == "Springfield":
            return {"pages": [{"ns": 0, "title": "Springfield", "pageprops": {"disambiguation": ""}}]}
        if params.get("titles") == "Unavailable":
            raise ProviderUnavailable()
        if params.get("generator") == "search":
            return {"pages": [
                {"title": "A city district", "pageid": 12345, "coordinates": [{"globe": "earth", "lat": 48.85, "lon": 2.35}]},
                {"title": "Botanical Garden", "pageid": 12346, "coordinates": [{"globe": "earth", "lat": 48.85, "lon": 2.35}]},
                {"title": "Faraway Garden", "pageid": 12347, "coordinates": [{"globe": "earth", "lat": 49.85, "lon": 2.35}]},
            ]}
        raise AssertionError(params)

    monkeypatch.setattr(place_reference, "query", query)
    place_reference.nearby.cache_clear()
    try:
        with TestClient(app) as client:
            route = "/api/v1/trip-briefs/place-references"
            assert client.post(route, json={"article": "Springfield"}).status_code == 401
            assert not requests
            assert client.post("/api/v1/auth/guest").status_code == 201
            assert client.post(route, json={"article": "Springfield"}).json()["places"] == []
            assert len(requests) == 1
            city = client.get("/api/v1/destinations/search", params={"q": "Paris, France"}).json()[0]
            result = client.post(route, json={"city_id": city["id"], "keywords": "museum"}).json()
            assert result["anchor_url"] == f"https://www.geonames.org/{city['id']}/"
            assert result["places"][0]["article_id"] == 12345
            assert requests[-1]["gsrsearch"].startswith('"museum" nearcoord:10km,')
            visits = client.post(route, json={"city_id": city["id"], "keywords": "garden", "match_titles": True}).json()
            assert [place["article_id"] for place in visits["places"]] == [12346]
            assert requests[-1]["gsrsearch"].startswith('intitle:"garden" nearcoord:10km,')
            assert client.post(route, json={"article": "Unavailable"}).status_code == 503
            assert limits.count(("place_reference", True)) == 4
    finally:
        place_reference.nearby.cache_clear()


def test_saved_catalog_is_private_and_idempotent(studio):
    app, _ = studio
    with TestClient(app) as first, TestClient(app) as other:
        assert first.get("/api/v1/catalog/saved").status_code == 401
        assert first.post("/api/v1/auth/guest").status_code == 201
        assert other.post("/api/v1/auth/guest").status_code == 201
        assert first.put("/api/v1/catalog/saved/nonexistent").status_code == 404
        target = "/api/v1/catalog/saved/lisbon-tower"
        assert first.put(target).status_code == 204
        assert first.put(target).status_code == 204
        assert first.get("/api/v1/catalog/saved").json() == ["lisbon-tower"]
        assert other.get("/api/v1/catalog/saved").json() == []
        assert other.delete(target).status_code == 204
        assert first.get("/api/v1/catalog/saved").json() == ["lisbon-tower"]
        assert first.delete(target).status_code == 204
        assert first.get("/api/v1/catalog/saved").json() == []


def test_shared_provider_budget_is_atomic_and_fails_closed(studio, monkeypatch):
    from tripweave import provider_budget
    from tripweave.models import ProviderDailyBudget
    from tripweave.provider_http import ProviderUnavailable

    _, url = studio
    engine = make_engine(url)
    monkeypatch.setenv("TRIPWEAVE_PROVIDER_DAILY_MAX_MICROS", "30")
    monkeypatch.setenv("TRIPWEAVE_MODEL_CALL_MAX_MICROS", "5")
    monkeypatch.setattr(provider_budget, "spent", provider_budget.Counter())
    monkeypatch.delenv("TRIPWEAVE_ROUTE_ELEMENT_MAX_MICROS", raising=False)
    with pytest.raises(ProviderUnavailable):
        provider_budget.reserve(engine, "TRIPWEAVE_ROUTE_ELEMENT_MAX_MICROS", 4)

    def reserve(_):
        try:
            provider_budget.reserve(engine, "TRIPWEAVE_MODEL_CALL_MAX_MICROS")
            return True
        except ProviderUnavailable:
            return False

    with ThreadPoolExecutor(max_workers=5) as pool:
        assert sum(pool.map(reserve, range(12))) == 6
    with Session(engine) as db:
        assert db.scalar(select(ProviderDailyBudget.reserved_micros)) == 30
    assert provider_budget.spent == {"TRIPWEAVE_MODEL_CALL_MAX_MICROS": 30}  # refused charges are not counted


def test_paste_import_reviews_infeasibility_and_preserves_approval_boundary(studio):
    app, _ = studio
    with TestClient(app) as browser:
        assert browser.post("/api/v1/auth/guest").status_code == 201
        trip = create(browser)
        root = "/api/v1/trips/" + trip["id"]
        day = trip["start_date"]
        line = f"{day}\t10:00\t50\tMuseum reservation\tfixed"
        draft = browser.post(root + "/import-preview", json={"revision": trip["revision"], "text": line})
        assert draft.status_code == 200, draft.text
        assert draft.json()["id"] and draft.json()["rows"][0]["locked"]
        assert browser.get(root).json()["activities"] == []
        collision = browser.post(root + "/import-preview", json={"revision": trip["revision"],
                                                                 "text": line + f"\n{day}\t10:15\t50\tAnother activity"}).json()
        assert collision["result"]["status"] == "infeasible" and collision["id"] is None
        invalid = browser.post(root + "/import-preview", json={"revision": trip["revision"], "text": "No supported fields"}).json()
        assert invalid["issues"] and invalid["id"] is None
        path = root + "/schedule-proposals/" + draft.json()["id"]
        applied = browser.post(path + "/apply", json={"revision": trip["revision"]})
        assert applied.status_code == 200, applied.text
        activity = applied.json()["activities"][0]
        assert activity["locked"] and activity["place"]["latitude"] is None
        assert browser.post(path + "/apply", json={"revision": trip["revision"]}).status_code == 409
        back = browser.post(path + "/undo", json={"revision": applied.json()["revision"]})
        assert back.status_code == 200 and back.json()["activities"] == []


def test_cross_zone_commitments_constrain_schedule_and_record_history(studio):
    app, _ = studio
    with TestClient(app) as client, TestClient(app) as stranger:
        assert client.post("/api/v1/auth/guest").status_code == 201
        row = client.post("/api/v1/trips", json=TRIP | {
            "name": "Cross-zone trip", "destinations": ["Lisbon", "New York"], "timezone": "Europe/Lisbon",
        }).json()
        row = add(client, row, sample=False, start_time="10:00", duration_minutes=45).json()
        root = "/api/v1/trips/" + row["id"]
        day = row["start_date"]
        start = {"day": day, "time": "09:00", "timezone": "Europe/Lisbon"}
        end = {"day": day, "time": "08:00", "timezone": "America/New_York"}
        payload = {"revision": row["revision"], "kind": "transfer", "title": "User-entered flight", "start": start, "end": end}
        invalid = client.post(root + "/commitments", json=payload | {"end": end | {"time": "03:00"}})
        assert invalid.status_code == 422
        created = client.post(root + "/commitments", json=payload)
        assert created.status_code == 201, created.text
        transfer = created.json()
        assert transfer["start"]["time"] == "09:00:00"
        assert transfer["end"]["time"] == "08:00:00"
        assert transfer["trip_day"] == day
        checked = client.get(root + "/feasibility").json()
        assert checked["status"] == "infeasible"
        assert "overlaps_fixed_commitment" in {item["code"] for item in checked["diagnostics"]}
        preview = client.post(root + "/schedule-proposals", json={"revision": transfer["revision"]}).json()
        assert preview["changes"][0]["start_time"] == "13:00:00"
        assert client.get(root + "/history").json()[0]["action"] == "commitment.created"
        assert stranger.post("/api/v1/auth/guest").status_code == 201
        assert stranger.get(root + "/history").status_code == 404
        assert stranger.get(root + "/commitments").status_code == 404
        removed = client.request("DELETE", root + "/commitments/" + transfer["id"], json={"revision": transfer["revision"]})
        assert removed.status_code == 200, removed.text
        assert client.get(root + "/feasibility").json()["status"] == "partially_verified"


def test_opt_in_day_check_reports_provenance_without_provider_values(studio, monkeypatch):
    from tripweave import travel_research

    app, url = studio
    configure_planning_adapters(monkeypatch)
    with TestClient(app) as client:
        assert client.post("/api/v1/auth/guest").status_code == 201
        trip = client.post("/api/v1/trips/sample/lisbon").json()
        day = trip["start_date"]
        root = "/api/v1/trips/" + trip["id"]
        first, second = [activity for activity in trip["activities"] if activity["day"] == day]
        for row, start in ((first, "09:30"), (second, "11:00")):
            reply = client.put(root + "/activities/" + row["id"], json={
                "start_time": start, "duration_minutes": row["duration_minutes"], "revision": trip["revision"],
            })
            assert reply.status_code == 200, reply.text
            trip = reply.json()

        def provider(url, body, *_):
            if url.endswith("computeRouteMatrix"):
                return [{"destinationIndex": 1, "condition": "ROUTE_EXISTS", "duration": "173s"},
                        {"originIndex": 1, "condition": "ROUTE_EXISTS", "duration": "173s"}]
            city_point = body["locationBias"]["circle"]["center"]
            tower = "Tower" in body["textQuery"]
            dated = {"year": 2027, "month": 5, "day": 10}
            return {"places": [{
                "id": "privateVendorTower" if tower else "privateVendorMonastery",
                "displayName": {"text": body["textQuery"]}, "location": city_point,
                **({"currentOpeningHours": {"periods": [{"open": {"date": dated, "hour": 9},
                    "close": {"date": dated, "hour": 18}}]}} if tower else {}),
            }]}

        monkeypatch.setattr(travel_research, "post_json", provider)
        prompt = {"prompt": "Check the schedule for this day", "day": day, "revision": trip["revision"]}
        ordinary = client.post(root + "/planning-runs", json=prompt).json()
        assert run_once(make_engine(url))
        assert client.get(root + "/planning-runs/" + ordinary["id"]).json()["output"]["evidence_review"] is None
        run = client.post(root + "/planning-runs", json=prompt | {"research": True}).json()
        assert run_once(make_engine(url))
        result = client.get(root + "/planning-runs/" + run["id"]).json()
        assert result["state"] == "complete"
        assert result["output"]["proposal"] is None
        review = result["output"]["evidence_review"]
        assert review["checked_at"] and not review["truncated"]
        rows = review["rows"]
        assert [(r["kind"], r["activity_ids"], r["confidence"], r["source"]) for r in rows] == [
            ("opening_hours", [first["id"]], "estimated", "google_maps"),
            ("opening_hours", [second["id"]], "unknown", None),
            ("travel_time", [first["id"], second["id"]], "estimated", "google_maps"),
        ]
        assert {r["day"] for r in rows} == {day}
        assert all(set(row) == {"day", "activity_ids", "confidence", "source", "kind"} for row in rows)
        assert "privateVendor" not in str(review)
        assert client.get(root).json() == trip


def test_private_budget_and_settings_round_trip(studio):
    app, _ = studio
    with TestClient(app) as owner, TestClient(app) as member, TestClient(app) as visitor:
        assert visitor.get("/api/v1/settings").status_code == 401
        assert owner.post("/api/v1/auth/guest").status_code == 201
        preferences = dict(display_name="Alex", bio="Walkable cities", pace="relaxed", currency="GBP", timezone="Europe/Lisbon")
        assert owner.put("/api/v1/settings", json=preferences).json() == preferences | {"reuse_pace": False}
        preferences["reuse_pace"] = True
        assert owner.put("/api/v1/settings", json=preferences).json() == preferences
        assert owner.get("/api/v1/settings").json() == preferences
        assert owner.put("/api/v1/settings", json=preferences | {"timezone": "No/Such"}).status_code == 422
        assert owner.put("/api/v1/settings", json=preferences | {"email": "other@example.com"}).status_code == 422

        trip = create(owner)
        root = f"/api/v1/trips/{trip['id']}"
        path = root + "/budget"
        empty = owner.get(path).json()
        assert empty == dict(revision=0, currency="GBP", target_minor=None, expenses=[])
        expense = dict(id="b027420b-7d4d-49c3-9fb3-09ff546ff9d5", date="2027-04-12", payee="Lunch",
                       category="Food", amount_minor=1450)
        data = empty | dict(target_minor=12345, expenses=[expense])
        assert owner.put(path, json=data | {"expenses": [expense, expense]}).status_code == 422
        assert owner.put(path, json=data | {"target_minor": 120.5}).status_code == 422
        saved = owner.put(path, json=data)
        assert saved.status_code == 200, saved.text
        assert saved.json() == data | {"revision": 1}
        assert owner.put(path, json=data).status_code == 409
        assert owner.put(path, json=saved.json() | {"currency": "EUR"}).status_code == 422
        assert owner.get(path).json() == saved.json()
        detail = owner.get(root).json()
        assert detail["revision"] == trip["revision"]
        assert "budget" not in detail

        assert member.post("/api/v1/auth/signup", json={
            "email": "budget-viewer@example.com", "password": "example-test-password",
        }).status_code == 201
        token = owner.post(root + "/invitations", json={"role": "viewer"}).json()["token"]
        assert member.post("/api/v1/invitations/redeem", json={"token": token}).status_code == 200
        assert member.get("/api/v1/settings").json()["display_name"] == ""
        assert member.get(path).status_code == 403
        assert member.put(path, json=saved.json()).status_code == 403
        assert visitor.get(path).status_code == 401
        assert owner.post(root + "/archive", json={"revision": detail["revision"]}).status_code == 200
        assert owner.put(path, json=saved.json()).status_code == 409


def test_itinerary_restore_rechecks_revision_and_protected_activity(studio):
    app, _ = studio
    with TestClient(app) as owner:
        assert owner.post("/api/v1/auth/guest").status_code == 201
        trip = create(owner)
        root = f"/api/v1/trips/{trip['id']}"
        assert owner.get(root + "/versions").json() == []
        added = add(owner, trip).json()
        activity = added["activities"][0]
        url = root + "/activities/" + activity["id"]
        deleted = owner.request("DELETE", url, json={"revision": added["revision"]}).json()
        assert owner.get(root + "/versions").json() == [added["revision"], trip["revision"]]
        version = root + f"/versions/{added['revision']}"
        review = owner.get(version).json()
        assert review["activities"][0]["place"]["name"] == activity["place"]["name"]
        assert review["result"]["status"] == "partially_verified"
        assert owner.post(version + "/restore", json={"revision": added["revision"]}).status_code == 409
        restored = owner.post(version + "/restore", json={"revision": deleted["revision"]})
        assert restored.status_code == 200, restored.text
        assert restored.json()["activities"][0]["id"] == activity["id"]
        assert owner.get(root + "/history").json()[0]["action"] == "itinerary.version_restored"

        locked = owner.put(url, json=DETAILS | {"locked": True, "revision": restored.json()["revision"]})
        assert locked.status_code == 200, locked.text
        assert owner.get(version).status_code == 409
        empty = root + f"/versions/{trip['revision']}"
        assert owner.get(empty).json()["result"]["status"] == "infeasible"
        assert owner.post(empty + "/restore", json={"revision": locked.json()["revision"]}).status_code == 409
        assert owner.get(root).json()["activities"][0]["locked"]


def test_itinerary_checkpoint_is_validated_against_current_commitments(studio):
    app, _ = studio
    with TestClient(app) as client:
        assert client.post("/api/v1/auth/guest").status_code == 201
        trip = create(client)
        root = f"/api/v1/trips/{trip['id']}"
        saved = add(client, trip).json()
        moved = client.put(root + "/activities/" + saved["activities"][0]["id"], json=DETAILS | {
            "start_time": "14:00", "revision": saved["revision"],
        }).json()
        endpoint = {"day": TRIP["start_date"], "timezone": TRIP["timezone"]}
        commitment = client.post(root + "/commitments", json={
            "title": "Booked transfer", "kind": "transfer", "revision": moved["revision"],
            "start": endpoint | {"time": "10:00"}, "end": endpoint | {"time": "12:00"},
        })
        assert commitment.status_code == 201, commitment.text
        path = root + f"/versions/{saved['revision']}"
        assert any(item["code"] == "overlaps_fixed_commitment" for item in client.get(path).json()["result"]["diagnostics"])
        assert client.post(path + "/restore", json={"revision": commitment.json()["revision"]}).status_code == 409


def test_destination_stages_reserve_travel_days_and_validate_ranges(studio):
    app, url = studio
    with TestClient(app) as client:
        assert client.post("/api/v1/auth/guest").status_code == 201
        trip = create(client)
        root = f"/api/v1/trips/{trip['id']}"
        travel = {"destination": "Dujiangyan", "start_date": "2027-04-12", "end_date": "2027-04-12", "kind": "travel"}
        stay = {"destination": "Chengdu", "start_date": "2027-04-13", "end_date": "2027-04-15"}
        payload = {"stages": [stay, travel], "revision": trip["revision"]}
        assert client.put(root + "/stages", json=payload | {"stages": [travel, travel]}).status_code == 422
        assert client.put(root + "/stages", json=payload | {"stages": [stay | {"destination": "Lisbon"}]}).status_code == 422
        result = client.put(root + "/stages", json=payload)
        assert result.status_code == 200, result.text
        staged = result.json()
        assert [item["destination"] for item in staged["stages"]] == ["Dujiangyan", "Chengdu"]
        assert client.put(root + "/stages", json=payload).status_code == 409
        assert client.put(root, json=TRIP | {"destinations": ["Chengdu"], "revision": staged["revision"]}).status_code == 409
        added = add(client, staged, start_time=None).json()
        option, = client.post(root + "/schedule-options", json={
            "day": travel["start_date"], "revision": added["revision"],
        }).json()
        assert option["proposal"]["unavailable"] == "protected_day"
        assert option["proposal"]["id"] is None
        run = client.post(root + "/planning-runs", json={
            "prompt": "Schedule the unscheduled activities.", "revision": added["revision"],
        })
        assert run.status_code == 202, run.text
        assert run_once(make_engine(url))
        outcome = client.get(root + "/planning-runs/" + run.json()["id"]).json()
        assert outcome["output"]["intent"]["action"] == "build"
        assert outcome["output"]["proposal"]["id"] is None
        assert outcome["output"]["proposal"]["unscheduled_ids"] == [added["activities"][0]["id"]]
        assert client.get(root).json()["activities"][0]["start_time"] is None


def test_commitment_categories_and_private_details(studio):
    app, _ = studio
    with TestClient(app) as client:
        assert client.post("/api/v1/auth/guest").status_code == 201
        trip = create(client)
        root = f"/api/v1/trips/{trip['id']}"
        endpoint = {"day": TRIP["start_date"], "timezone": TRIP["timezone"]}
        payload = dict(revision=trip["revision"], title="Rail transfer", kind="transfer", category="train",
                       departure_city="Chengdu", arrival_city="Dujiangyan",
                       location="South railway station", notes="Bring the mobile ticket",
                       start=endpoint | {"time": "10:00"}, end=endpoint | {"time": "12:00"})
        assert client.post(root + "/commitments", json=payload | {"category": "lodging"}).status_code == 422
        assert client.post(root + "/commitments", json=payload | {"arrival_city": "Porto"}).status_code == 422
        assert client.post(root + "/commitments", json=payload | {"arrival_city": None}).status_code == 422
        added = client.post(root + "/commitments", json=payload)
        assert added.status_code == 201, added.text
        row = client.get(root + "/commitments").json()["items"][0]
        assert all(row[field] == payload[field] for field in ("category", "location", "notes", "departure_city", "arrival_city"))
        assert row["duration_minutes"] == 120
        assert "commitments" not in client.get(root).json()


def test_intercity_review_uses_only_fresh_directional_evidence_and_explicit_approval(studio, monkeypatch):
    from tripweave import trips

    app, _ = studio
    recorded = now()
    monkeypatch.setattr(trips, "now", lambda: recorded)
    day = recorded.date()
    names = ["Lisbon", "Coimbra", "Porto", "Braga"]

    def leg(origin, destination, minutes, *, mode="train", valid_through=None):
        checked = day - timedelta(days=2)
        return dict(origin=origin, destination=destination, minutes=minutes, mode=mode, source="Manual test source",
                    checked_on=checked.isoformat(), valid_through=(valid_through or day).isoformat())

    rows = [
        leg(names[0], names[1], 120), leg(names[1], names[2], 90, valid_through=day - timedelta(days=1)),
        leg(names[3], names[2], 65), leg(names[0], names[2], 60), leg(names[2], names[1], 30),
        leg(names[1], names[3], 40), leg(names[0], names[2], 50, mode="flight"),
    ]
    with TestClient(app) as owner, TestClient(app) as viewer:
        assert owner.post("/api/v1/auth/guest").status_code == 201
        trip = owner.post("/api/v1/trips", json=TRIP | {"destinations": names}).json()
        base = f"/api/v1/trips/{trip['id']}"
        path = base + "/intercity"
        payload = {"revision": trip["revision"], "estimates": rows}
        assert owner.put(path + "/evidence", json=payload | {"estimates": rows + [rows[0]]}).status_code == 422
        assert owner.put(path + "/evidence", json=payload | {
            "estimates": rows + [leg(names[1], "Missing city", 30)],
        }).status_code == 422
        stored = owner.put(path + "/evidence", json=payload)
        assert stored.status_code == 200, stored.text
        assert [record["status"] for record in stored.json()["estimates"]].count("stale") == 1
        assert owner.put(path + "/evidence", json=payload).status_code == 409
        revision = stored.json()["revision"]
        criteria = {"revision": revision, "mode": "train", "keep_endpoints": True}
        review = owner.post(path + "/compare", json=criteria).json()
        assert review["baseline_minutes"] is None
        assert [leg["status"] for leg in review["baseline"]] == ["estimated", "stale", "unknown"]
        order, = review["alternatives"]
        assert order["cities"] == ["Lisbon", "Porto", "Coimbra", "Braga"]
        assert order["total_minutes"] == 130
        assert owner.post(path + "/compare", json=criteria | {"mode": None}).json()["alternatives"][0]["total_minutes"] == 120
        assert owner.get(base).json()["destinations"] == names
        assert owner.post(path + "/apply", json=criteria | {"order_id": "0" * 64}).status_code == 409

        assert viewer.post("/api/v1/auth/signup", json={
            "email": "intercity-viewer@example.com", "password": "example-test-password",
        }).status_code == 201
        token = owner.post(base + "/invitations", json={"role": "viewer"}).json()["token"]
        assert viewer.post("/api/v1/invitations/redeem", json={"token": token}).status_code == 200
        assert viewer.post(path + "/compare", json=criteria).json()["can_apply"] is False
        approval = criteria | {"order_id": order["id"]}
        assert viewer.post(path + "/apply", json=approval).status_code == 403

        monkeypatch.setattr(trips, "now", lambda: recorded + timedelta(days=1))
        assert owner.post(path + "/apply", json=approval).status_code == 409
        monkeypatch.setattr(trips, "now", lambda: recorded)
        applied = owner.post(path + "/apply", json=approval)
        assert applied.status_code == 200, applied.text
        assert applied.json()["destinations"] == order["cities"]
        assert owner.post(path + "/apply", json=approval).status_code == 409
        assert owner.get(base + "/history").json()[0]["action"] == "trip.intercity_order_applied"

        editable = applied.json()
        saved = owner.put(base + "/stages", json={"revision": editable["revision"], "stages": [{
            "destination": "Lisbon", "start_date": TRIP["start_date"], "end_date": TRIP["start_date"],
        }]})
        assert saved.status_code == 200, saved.text
        assert owner.post(path + "/compare", json=criteria | {"revision": saved.json()["revision"]}).json()["can_apply"] is False
        edited = owner.put(base, json=TRIP | {"revision": saved.json()["revision"], "destinations": names[:-1]})
        assert edited.status_code == 200, edited.text
        assert all("Braga" not in (row["origin"], row["destination"]) for row in owner.get(path + "/evidence").json()["estimates"])


def test_stage_zone_controls_dst_evidence_commitments_and_history(studio):
    app, _ = studio
    with TestClient(app) as client:
        assert client.post("/api/v1/auth/guest").status_code == 201
        trip_data = dict(TRIP, destinations=["New York"], start_date="2027-03-14", end_date="2027-03-14", timezone="UTC")
        trip = client.post("/api/v1/trips", json=trip_data).json()
        root = f"/api/v1/trips/{trip['id']}"
        day = trip_data["start_date"]
        stage = {"destination": "New York", "start_date": day, "end_date": day, "timezone": "America/New_York"}
        response = client.put(root + "/stages", json={"stages": [stage], "revision": trip["revision"]})
        assert response.status_code == 200, response.text
        staged = response.json()
        assert client.put(root + "/stages", json={
            "stages": [stage | {"timezone": "Missing/Zone"}], "revision": staged["revision"],
        }).status_code == 422
        endpoint = {"day": day, "timezone": "America/New_York"}
        transfer = client.post(root + "/commitments", json={
            "kind": "transfer", "title": "Night transfer", "revision": staged["revision"],
            "start": endpoint | {"time": "21:00"}, "end": endpoint | {"time": "22:00"},
        })
        assert transfer.status_code == 201, transfer.text
        assert transfer.json()["active_days"] == [day]
        assert transfer.json()["duration_minutes"] == 60
        bad = add(client, staged | {"revision": transfer.json()["revision"]}, sample=False,
                  day=day, start_time="02:30").json()
        stop = bad["activities"][0]["id"]
        assert stop not in bad["activity_starts"]
        bad_token = client.post(root + "/share", json={"revision": bad["revision"]}).json()["token"]
        flagged = client.post("/api/v1/shared-itinerary", json={"token": bad_token}).json()
        assert flagged["activities"][0]["unresolved_start"] is True
        assert any(item["code"] == "local_time_ambiguous_or_missing" for item in client.get(root + "/feasibility").json()["diagnostics"])
        timed = client.put(root + "/activities/" + stop, json=DETAILS | {
            "start_time": "09:00", "revision": bad["revision"],
        }).json()
        assert timed["activity_starts"][stop] == "2027-03-14T13:00:00Z"
        assert client.put(root + "/stages", json={
            "stages": [stage | {"timezone": "America/Chicago"}], "revision": timed["revision"],
        }).status_code == 409
        hours = root + f"/evidence/{day}/hours/{stop}"
        assert client.put(hours, json={"opens_at": "02:30", "closes_at": "11:00", "source": "Venue fixture",
                                       "revision": timed["revision"]}).status_code == 422
        saved = client.put(hours, json={"opens_at": "08:00", "closes_at": "11:00", "source": "Venue fixture",
                                        "revision": timed["revision"]}).json()
        assert saved["activities"][0]["place"]["hours_status"] == "estimated"
        public = client.post(root + "/share", json={"revision": saved["revision"]}).json()["token"]
        assert client.post("/api/v1/shared-itinerary", json={"token": public}).json()["day_timezones"] == {day: "America/New_York"}
        untimed = client.put(root + "/activities/" + stop, json=DETAILS | {
            "start_time": None, "revision": saved["revision"],
        }).json()
        updated = client.put(root + "/stages", json={
            "stages": [stage | {"timezone": "America/Chicago"}], "revision": untimed["revision"],
        }).json()
        assert updated["activities"][0]["place"]["hours_status"] == "stale"
        assert client.get(root + f"/evidence/{day}").json()["hours"][0]["status"] == "stale"
        prior = root + f"/versions/{saved['revision']}"
        assert client.get(prior).json()["timezone_matches"] is False
        assert client.post(prior + "/restore", json={"revision": updated["revision"]}).status_code == 409
        assert client.post("/api/v1/shared-itinerary", json={"token": public}).json()["day_timezones"] == {day: "America/New_York"}


def test_different_local_days_must_remain_chronological(studio):
    app, _ = studio
    with TestClient(app) as client:
        assert client.post("/api/v1/auth/guest").status_code == 201
        trip = client.post("/api/v1/trips", json=TRIP | {
            "destinations": ["Honolulu", "Tokyo"], "timezone": "UTC",
            "start_date": "2027-06-01", "end_date": "2027-06-02",
        }).json()
        root = f"/api/v1/trips/{trip['id']}"
        stages = [{"destination": city, "start_date": day, "end_date": day, "timezone": zone}
                  for city, day, zone in [("Honolulu", "2027-06-01", "Pacific/Honolulu"), ("Tokyo", "2027-06-02", "Asia/Tokyo")]]
        staged = client.put(root + "/stages", json={"stages": stages, "revision": trip["revision"]}).json()
        first = add(client, staged, sample=False, day="2027-06-01", start_time="23:00", duration_minutes=40).json()
        second = add(client, first, sample=False, day="2027-06-02", start_time="08:00", duration_minutes=40).json()
        result = client.get(root + "/feasibility").json()
        assert result["status"] == "infeasible"
        assert [item for item in result["diagnostics"] if item["code"] == "cross_day_order"][0]["activity_ids"] == [
            entry["id"] for entry in second["activities"]
        ]


def test_planning_followup_keeps_scope_private_and_needs_approval(studio):
    app, url = studio
    with TestClient(app) as owner, TestClient(app) as editor:
        assert owner.post("/api/v1/auth/guest").status_code == 201
        trip = create(owner)
        second_day = "2027-04-13"
        trip = add(owner, trip, sample=False, day=second_day, start_time="10:00", locked=True).json()
        trip = add(owner, trip, sample=False, day=second_day, start_time="10:15",
                   place={"name": "Museum stop", "category": "Culture"}).json()
        root = f"/api/v1/trips/{trip['id']}"
        path = root + "/planning-runs"
        request = {"revision": trip["revision"], "prompt": "Fix overlaps for day 1"}
        first = owner.post(path, json=request)
        assert first.status_code == 202, first.text
        parent = first.json()["id"]
        assert owner.post(path, json=request | {"follow_up_to": parent}).status_code == 422
        assert run_once(make_engine(url))
        prior = owner.get(path + "/" + parent).json()
        assert prior["state"] == "complete", prior
        assert prior["output"]["intent"]["day"] == TRIP["start_date"]
        assert editor.post("/api/v1/auth/signup", json={
            "email": "followup-editor@example.com", "password": "example-test-password",
        }).status_code == 201
        invite = owner.post(root + "/invitations", json={"role": "editor"}).json()["token"]
        assert editor.post("/api/v1/invitations/redeem", json={"token": invite}).status_code == 200
        key = str(uuid4())
        followup = {"revision": trip["revision"], "prompt": "Same for day 2", "follow_up_to": parent, "request_key": key}
        assert editor.post(path, json=followup).status_code == 404
        queued = owner.post(path, json=followup)
        assert queued.status_code == 202, queued.text
        run = queued.json()["id"]
        assert owner.post(path, json=followup).json()["id"] == run
        assert owner.post(path, json=followup | {"follow_up_to": None}).status_code == 409
        assert run_once(make_engine(url))
        child = owner.get(path + "/" + run).json()
        assert child["state"] == "review", child
        assert child["follow_up_to"] == parent
        assert child["output"]["intent"]["day"] == second_day
        assert child["output"]["trace"][0]["tool"] == "load_run_context"
        assert owner.get(root).json() == trip
        proposal = child["output"]["proposal"]["id"]
        approved = owner.post(root + f"/schedule-proposals/{proposal}/apply", json={"revision": trip["revision"]})
        assert approved.status_code == 200, approved.text
        assert approved.json()["activities"][0]["start_time"] == "10:00:00"
        assert approved.json()["activities"][1]["start_time"] == "11:15:00"
        assert owner.post(path, json=followup | {
            "revision": approved.json()["revision"], "request_key": str(uuid4()),
        }).status_code == 409


def test_csv_import_handles_quoted_place_names_and_requires_approval(studio):
    app, _ = studio
    with TestClient(app) as client:
        assert client.post("/api/v1/auth/guest").status_code == 201
        trip = create(client)
        root = f"/api/v1/trips/{trip['id']}"
        payload = {"revision": trip["revision"], "format": "csv"}
        malformed = client.post(root + "/import-preview", json=payload | {
            "text": '2027-04-12,10:00,45,"Unclosed heading',
        }).json()
        assert malformed["id"] is None
        assert "quotation marks" in malformed["issues"][0]
        csv = ('\ufeffdate,start_time,duration_minutes,place,fixed\r\n'
               '2027-04-12,10:00,45,"Market, West Hall",fixed\r\n'
               '2027-04-13,-,30,"The ""Blue"" Cafe",')
        review = client.post(root + "/import-preview", json=payload | {"text": csv})
        assert review.status_code == 200, review.text
        result = review.json()
        assert not result["issues"]
        assert [row["name"] for row in result["rows"]] == ["Market, West Hall", 'The "Blue" Cafe']
        assert [row["locked"] for row in result["rows"]] == [True, False]
        assert client.get(root).json()["activities"] == []
        applied = client.post(root + "/schedule-proposals/" + result["id"] + "/apply", json={"revision": trip["revision"]})
        assert applied.status_code == 200, applied.text
        assert applied.json()["activities"][0]["place"]["name"] == "Market, West Hall"


def test_intercity_transfer_blocks_keep_saved_dates_and_ask_before_new_ones(studio, monkeypatch):
    from tripweave import trips

    app, _ = studio
    recorded = now()
    monkeypatch.setattr(trips, "now", lambda: recorded)
    day = recorded.date()
    names = ["Lisbon", "Porto", "Braga"]
    rows = [dict(origin=a, destination=b, minutes=minutes, mode="train", source="Manual test source",
                 checked_on=(day - timedelta(days=1)).isoformat(), valid_through=day.isoformat())
            for a, b, minutes in ((names[0], names[1], 180), (names[1], names[2], 60))]
    with TestClient(app) as client:
        assert client.post("/api/v1/auth/guest").status_code == 201
        trip = client.post("/api/v1/trips", json=TRIP | {"destinations": names, "start_date": "2027-05-10",
                                                          "end_date": "2027-05-15"}).json()
        base = f"/api/v1/trips/{trip['id']}/intercity"
        revision = client.put(base + "/evidence", json={"revision": trip["revision"], "estimates": rows[:1]}).json()["revision"]

        short = client.post(base + "/transfer-plan", json={"revision": revision}).json()
        assert not short["can_apply"] and "Porto to Braga" in short["message"]
        revision = client.put(base + "/evidence", json={"revision": revision, "estimates": rows}).json()["revision"]

        plan = client.post(base + "/transfer-plan", json={"revision": revision}).json()
        assert plan["can_apply"] and plan["changes_dates"]
        assert [(s["destination"], s["start_date"], s["end_date"]) for s in plan["stages"]] == [
            ("Lisbon", "2027-05-10", "2027-05-11"), ("Porto", "2027-05-12", "2027-05-13"), ("Braga", "2027-05-14", "2027-05-15")]
        assert [(t["origin"], t["day"], t["depart"], t["minutes"]) for t in plan["transfers"]] == [
            ("Lisbon", "2027-05-12", "09:00:00", 180), ("Porto", "2027-05-14", "09:00:00", 60)]

        asked = client.post(base + "/apply-transfers", json={"revision": revision})
        assert asked.status_code == 409 and "Confirm" in asked.json()["detail"]
        saved = client.post(base + "/apply-transfers", json={"revision": revision, "confirm_dates": True})
        assert saved.status_code == 200, saved.text
        assert [s["destination"] for s in saved.json()["stages"]] == names
        listed = client.get(f"/api/v1/trips/{trip['id']}/commitments").json()["items"]
        assert [(c["title"], c["start"]["day"], c["start"]["time"]) for c in listed] == [
            ("Train: Lisbon to Porto", "2027-05-12", "09:00:00"), ("Train: Porto to Braga", "2027-05-14", "09:00:00")]

        again = client.post(base + "/transfer-plan", json={"revision": saved.json()["revision"]}).json()
        assert not again["changes_dates"] and all(t["reserved"] for t in again["transfers"])
        client.post(base + "/apply-transfers", json={"revision": saved.json()["revision"]})
        assert len(client.get(f"/api/v1/trips/{trip['id']}/commitments").json()["items"]) == 2


def test_trip_calendar_lists_timed_and_untimed_stops(studio):
    app, _ = studio
    with TestClient(app) as client:
        assert client.post("/api/v1/auth/guest").status_code == 201
        trip = create(client)
        first = add(client, trip, start_time="09:30", duration_minutes=75, notes="Go early; quiet, then busy")
        assert first.status_code == 201, first.text
        trip = client.get(f"/api/v1/trips/{trip['id']}").json()
        assert add(client, trip, sample=False, start_time=None).status_code == 201
        response = client.get(f"/api/v1/trips/{trip['id']}/calendar")
        assert response.status_code == 200 and response.headers["content-type"].startswith("text/calendar")
        assert response.headers["content-disposition"].endswith('.ics"')
        body = response.text
        assert body.startswith("BEGIN:VCALENDAR\r\n") and body.endswith("END:VCALENDAR\r\n")
        assert body.count("BEGIN:VEVENT") == 2 and "SUMMARY:Wenshu Monastery" in body
        assert "DESCRIPTION:Go early\\; quiet\\, then busy" in body
        assert "SUMMARY:Tea stop" in body and f"DTSTART;VALUE=DATE:{trip['start_date'].replace('-', '')}" in body
        assert all(len(line.encode()) <= 75 for line in body.split("\r\n"))
        client.cookies.clear()
        assert client.get(f"/api/v1/trips/{trip['id']}/calendar").status_code in (401, 403, 404)


def test_session_check_answers_visitors_without_an_error(studio):
    app, _ = studio
    with TestClient(app) as client:
        assert client.get("/api/v1/auth/session").json() == {"signed_in": False}
        assert client.post("/api/v1/auth/guest").status_code == 201
        assert client.get("/api/v1/auth/session").json() == {"signed_in": True}


def test_trip_weather_gives_each_covered_day_its_city_forecast(studio, monkeypatch):
    from tripweave import day_weather
    app, _ = studio
    asked = []

    def fake_forecast(latitude, longitude, zone, day):
        asked.append((round(latitude), round(longitude), day.isoformat()))
        return {"high_c": 18, "low_c": 9, "rain_mm": 4.2, "source": "MET Norway"} if len(asked) == 1 else None

    monkeypatch.setenv("TRIPWEAVE_MET_WEATHER_CONTACT", "team@example.com")
    monkeypatch.setattr(day_weather, "day_forecast", fake_forecast)
    with TestClient(app) as client:
        assert client.post("/api/v1/auth/guest").status_code == 201
        trip = create(client)
        days = client.get(f"/api/v1/trips/{trip['id']}/weather").json()
        # Only the day MET answered for is listed, with the trip's city.
        assert days == [{"date": trip["start_date"], "city": trip["destinations"][0], "high_c": 18, "low_c": 9,
                         "rain_mm": 4.2, "source": "MET Norway"}]
        assert asked[0][2] == trip["start_date"]
        monkeypatch.delenv("TRIPWEAVE_MET_WEATHER_CONTACT")
        assert client.get(f"/api/v1/trips/{trip['id']}/weather").json() == []
        client.cookies.clear()
        assert client.get(f"/api/v1/trips/{trip['id']}/weather").status_code in (401, 403, 404)


def test_two_days_swap_their_plans_but_keep_hotels_and_refuse_other_cities(studio):
    app, _ = studio
    with TestClient(app) as client:
        assert client.post("/api/v1/auth/guest").status_code == 201
        trip = create(client)
        first, second, other_city = "2027-04-12", "2027-04-13", "2027-04-15"
        trip = add(client, trip).json()
        trip = add(client, trip, sample=False, day=second, start_time="14:00").json()
        trip = add(client, trip, sample=False, day=first, start_time="21:00",
                   place={"name": "River Hotel", "category": "Stay"}).json()
        swap = lambda a, b, rev: client.post(f"/api/v1/trips/{trip['id']}/days/swap",
                                             json={"first": a, "second": b, "revision": rev})
        response = swap(first, second, trip["revision"])
        assert response.status_code == 200, response.text
        where = {item["place"]["name"]: (item["day"], item["start_time"][:5]) for item in response.json()["activities"]}
        assert where == {"Wenshu Monastery": (second, "10:15"), "Tea stop": (first, "14:00"), "River Hotel": (first, "21:00")}
        # The day before the swap is kept in version history, so Undo can go back to it.
        assert trip["revision"] in client.get(f"/api/v1/trips/{trip['id']}/versions").json()
        # Day 4 is in the second city: its plan would land in the wrong place.
        refused = swap(first, other_city, response.json()["revision"])
        assert refused.status_code == 409 and "different cities" in refused.json()["detail"]
        assert swap(first, first, response.json()["revision"]).status_code == 422
        stop = next(item for item in response.json()["activities"] if item["place"]["name"] == "Tea stop")
        locked = client.put(f"/api/v1/trips/{trip['id']}/activities/{stop['id']}", json={
            "start_time": "14:00", "duration_minutes": 75, "notes": "", "locked": True, "revision": response.json()["revision"]})
        assert locked.status_code == 200, locked.text
        assert swap(first, second, locked.json()["revision"]).status_code == 409


def test_running_late_moves_the_rest_of_the_day_but_not_bookings(studio):
    app, _ = studio
    with TestClient(app) as client:
        assert client.post("/api/v1/auth/guest").status_code == 201
        trip = create(client)
        day = "2027-04-12"
        trip = add(client, trip, sample=False, day=day, start_time="09:00", place={"name": "Breakfast", "category": "Food"}).json()
        trip = add(client, trip, sample=False, day=day, start_time="11:00", place={"name": "Museum", "category": "Culture"}).json()
        trip = add(client, trip, sample=False, day=day, start_time="15:00", locked=True,
                   place={"name": "Opera booking", "category": "Culture"}).json()
        trip = add(client, trip, sample=False, day=day, start_time="21:00", place={"name": "Dinner", "category": "Food"}).json()
        ids = {item["place"]["name"]: item["id"] for item in trip["activities"]}
        delay = lambda minutes, rev, name="Museum": client.post(f"/api/v1/trips/{trip['id']}/days/{day}/delay",
                                                                json={"from_id": ids[name], "minutes": minutes, "revision": rev})
        moved = delay(30, trip["revision"])
        assert moved.status_code == 200, moved.text
        times = {item["place"]["name"]: item["start_time"][:5] for item in moved.json()["activities"]}
        assert times == {"Breakfast": "09:00", "Museum": "11:30", "Opera booking": "15:00", "Dinner": "21:30"}
        assert trip["revision"] + 1 == moved.json()["revision"]
        assert moved.json()["revision"] - 1 in client.get(f"/api/v1/trips/{trip['id']}/versions").json()
        past_midnight = delay(180, moved.json()["revision"], "Dinner")
        assert past_midnight.status_code == 422 and "Dinner past midnight" in past_midnight.json()["detail"]
        after_booking = delay(15, moved.json()["revision"], "Opera booking")
        assert {item["place"]["name"]: item["start_time"][:5] for item in after_booking.json()["activities"]}["Opera booking"] == "15:00"


def test_daylight_gives_sunrise_and_sunset_for_each_day_in_its_city(studio):
    from datetime import date
    from tripweave import day_checks
    # Lisbon on the June solstice: about 06:12 and 21:05 local time (NOAA tables), within a few minutes.
    assert "06:08" <= day_checks.sunrise(38.72, -9.14, date(2027, 6, 21), "Europe/Lisbon") <= "06:16"
    assert "21:01" <= day_checks.sunset(38.72, -9.14, date(2027, 6, 21), "Europe/Lisbon") <= "21:09"
    assert day_checks.sunrise(78.22, 15.65, date(2027, 6, 21), "Arctic/Longyearbyen") is None  # midnight sun
    app, _ = studio
    with TestClient(app) as client:
        assert client.post("/api/v1/auth/guest").status_code == 201
        trip = create(client)
        days = client.get(f"/api/v1/trips/{trip['id']}/daylight").json()
        # Days 3 and 4 are in Dujiangyan, which the offline city list does not know: no times rather than Chengdu's.
        assert [day["date"] for day in days] == ["2027-04-12", "2027-04-13"]
        assert days[0]["city"] == "Chengdu" and "06:30" <= days[0]["sunrise"] <= "07:15" and "19:15" <= days[0]["sunset"] <= "19:55"


def test_a_trip_or_one_day_can_be_copied_without_hotels_or_bookings(studio):
    app, _ = studio
    with TestClient(app) as client:
        assert client.post("/api/v1/auth/guest").status_code == 201
        trip = create(client)
        trip = add(client, trip).json()
        trip = add(client, trip, sample=False, day="2027-04-12", start_time="21:00", place={"name": "River Hotel", "category": "Stay"}).json()
        trip = add(client, trip, sample=False, day="2027-04-13", start_time="09:00", locked=True,
                   place={"name": "Panda base booking", "category": "Nature"}).json()
        trip = add(client, trip, sample=False, day="2027-04-13", start_time="14:00", place={"name": "Tea stop", "category": "Food"}).json()

        copied = client.post(f"/api/v1/trips/{trip['id']}/copy", json={"name": "Chengdu again", "start_date": "2028-10-01"})
        assert copied.status_code == 201, copied.text
        again = copied.json()
        assert again["id"] != trip["id"] and again["role"] == "owner" and again["destinations"] == trip["destinations"]
        assert (again["start_date"], again["end_date"]) == ("2028-10-01", "2028-10-04")
        assert {(item["place"]["name"], item["day"], item["start_time"][:5]) for item in again["activities"]} == {
            ("Wenshu Monastery", "2028-10-01", "10:15"), ("Tea stop", "2028-10-02", "14:00")}

        # One day into another trip: times kept on an empty day, left open where the day already has timed stops.
        day = lambda target, target_day, rev: client.post(f"/api/v1/trips/{trip['id']}/days/2027-04-13/copy",
                                                          json={"target_trip_id": target, "target_day": target_day, "revision": rev})
        empty = day(again["id"], "2028-10-03", again["revision"])
        assert empty.status_code == 200, empty.text
        assert [(item["place"]["name"], item["start_time"]) for item in empty.json()["activities"] if item["day"] == "2028-10-03"] == [
            ("Tea stop", "14:00:00")]
        busy = day(again["id"], "2028-10-01", empty.json()["revision"])
        assert [(item["place"]["name"], item["start_time"]) for item in busy.json()["activities"] if item["day"] == "2028-10-01"] == [
            ("Wenshu Monastery", "10:15:00"), ("Tea stop", None)]
        assert empty.json()["revision"] in client.get(f"/api/v1/trips/{again['id']}/versions").json()
        assert day(again["id"], "2029-01-01", busy.json()["revision"]).status_code in (404, 422)

        # Copying into someone else's trip needs edit rights there.
        with TestClient(app) as stranger:
            assert stranger.post("/api/v1/auth/guest").status_code == 201
            theirs = create(stranger)
            refused = client.post(f"/api/v1/trips/{trip['id']}/days/2027-04-13/copy",
                                  json={"target_trip_id": theirs["id"], "target_day": "2027-04-12", "revision": theirs["revision"]})
            assert refused.status_code in (403, 404)
