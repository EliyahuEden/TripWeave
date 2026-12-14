"""Adding a place to a visit that has none changes only where it is on the map."""

import os

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from tripweave.database import make_engine
from tripweave.models import TripMember

from test_assistant import app, start_trip  # noqa: F401


def add(client, trip, name, **extra):
    return client.post(f"/api/v1/trips/{trip['id']}/activities", json=dict(
        revision=trip["revision"], day=trip["start_date"], duration_minutes=75, start_time="12:00", notes="Window table",
        locked=True, place=dict(name=name, category="Food"), **extra)).json()


def test_location_keeps_the_visit_and_refuses_stale_or_repeated_changes(app):
    with TestClient(app) as client:
        trip = add(client, start_trip(client), "Family lunch")
        stop = trip["activities"][0]
        path = f"/api/v1/trips/{trip['id']}/activities/{stop['id']}/location"
        data = {"revision": trip["revision"], "latitude": 38.71, "longitude": -9.14, "provider_place_id": "branch-2"}
        assert client.put(path, json=data | {"revision": trip["revision"] - 1}).status_code == 409
        for bad in ({"latitude": 120}, {"longitude": None}, {"provider_place_id": "../x"}):
            assert client.put(path, json=data | bad).status_code == 422
        saved = client.put(path, json=data).json()["activities"][0]
        unchanged = ("id", "day", "position", "start_time", "duration_minutes", "notes", "locked")
        assert {key: saved[key] for key in unchanged} == {key: stop[key] for key in unchanged}
        assert (saved["place"]["name"], saved["place"]["latitude"], saved["place"]["provider_place_id"]) == ("Family lunch", 38.71, "branch-2")
        assert client.get(f"/api/v1/trips/{trip['id']}").json()["activities"][0] == saved
        again = client.put(path, json=data | {"revision": trip["revision"] + 1})
        assert again.status_code == 422 and "already has a location" in again.json()["detail"]
        engine = make_engine(os.environ["DATABASE_URL"])
        with Session(engine) as db:
            db.query(TripMember).filter(TripMember.trip_id == trip["id"]).one().role = "viewer"
            db.commit()
        engine.dispose()
        assert client.put(path, json=data).status_code == 403
        client.cookies.clear()
        assert client.put(path, json=data).status_code == 401
