"""Unfinished days are rebuilt from saved requests and the trip as it is now, without calling the model."""

import json

from fastapi.testclient import TestClient

from tripweave import assistant, place_search

from test_assistant import FakeModel, TwoPlaces, add, app, ask, call, reply, start_trip, use  # noqa: F401
from test_place_search import RAW

LUNCH_PLACE = place_search.parse_place(RAW, "restaurant").name


class OneStopPerDay(FakeModel):
    """Saves one lunch on each day it is asked to plan, except the days told to do nothing."""

    def __init__(self, skip=(), fail=()):
        super().__init__()
        self.skip, self.fail = set(skip), set(fail)

    def respond(self, instructions, items, *args):
        import re

        last = max(index for index, item in enumerate(items) if item.get("role") == "user")
        day = int(re.search(r"day (\d+)", items[last]["content"])[1])
        self.seen.append(day)
        outputs = [json.loads(item["output"]) for item in items[last:] if item.get("type") == "function_call_output"]
        if day in self.fail:
            raise assistant.ProviderUnavailable()
        if day in self.skip:
            return [reply("Nothing fits.")], assistant.Usage()
        if not outputs:
            return [call("search_places", {"query": "food", "kind": None, "destination": None})], assistant.Usage()
        if len(outputs) == 1:
            name = LUNCH_PLACE if day == 1 else "Cervejaria Ramiro"
            ref = next(place["ref"] for place in outputs[0]["places"] if place["name"] == name)
            return [call("update_itinerary", {"operations": [add(ref, day, "12:30")]})], assistant.Usage()
        return [reply(f"Day {day} is planned.")], assistant.Usage()


TOUR = "Plan day {} of my 3-day trip as a food tour."
FULL = "Plan day {} completely with lunch and dinner."


def batch(client, trip_id, texts, key="batch"):
    response = client.post(f"/api/v1/trips/{trip_id}/assistant/plan-days",
                           json={"request_key": key, "days": [{"day": day, "text": text.format(day)} for day, text in texts]})
    return [json.loads(line) for line in response.text.splitlines() if line]


def state(client, trip_id):
    return client.get(f"/api/v1/trips/{trip_id}/assistant").json()


def waiting(client, trip_id):
    return {item["day"]: item for item in state(client, trip_id)["unfinished"]}


def test_an_empty_day_is_still_offered_after_reload_and_reading_it_calls_nothing(app, monkeypatch):
    model = OneStopPerDay(skip={3})
    use(monkeypatch, model, TwoPlaces())
    with TestClient(app) as client:
        trip = start_trip(client)
        batch(client, trip["id"], [(1, TOUR), (2, TOUR), (3, TOUR)])
        saved = {a["id"] for a in client.get(f"/api/v1/trips/{trip['id']}").json()["activities"]}
        calls = len(model.seen)
        for _ in range(3):
            found = waiting(client, trip["id"])
            assert list(found) == [3]
            assert (found[3]["status"], found[3]["next"], found[3]["reason"]) == ("unchanged", "plan", "No visits saved")
        assert len(model.seen) == calls
        assert {a["id"] for a in client.get(f"/api/v1/trips/{trip['id']}").json()["activities"]} == saved


def test_finishing_one_day_changes_only_that_day_and_clears_the_prompt(app, monkeypatch):
    use(monkeypatch, OneStopPerDay(skip={2}), TwoPlaces())
    with TestClient(app) as client:
        trip = start_trip(client)
        batch(client, trip["id"], [(1, TOUR), (2, TOUR)])
        before = client.get(f"/api/v1/trips/{trip['id']}").json()["activities"]
        assert list(waiting(client, trip["id"])) == [2]

        class Strays(OneStopPerDay):
            """First tries to clear day 1, which this request may not touch, then plans day 2."""

            def respond(self, instructions, items, *args):
                outputs = [json.loads(item["output"]) for item in items if item.get("type") == "function_call_output"]
                if len(outputs) == 1:
                    return [call("update_itinerary", {"operations": [add(None, 1, None, action="clear_day")]})], assistant.Usage()
                if len(outputs) == 2:
                    assert outputs[1]["applied"] is False
                    ref = next(place["ref"] for place in outputs[0]["places"] if place["name"] == "Cervejaria Ramiro")
                    return [call("update_itinerary", {"operations": [add(ref, 2, "12:30")]})], assistant.Usage()
                if outputs:
                    return [reply("Day 2 is planned.")], assistant.Usage()
                return super().respond(instructions, items, *args)

        use(monkeypatch, Strays(), TwoPlaces())
        response = client.post(f"/api/v1/trips/{trip['id']}/assistant/messages",
                               json={"text": TOUR.format(2), "day": 2, "request_key": "again"})
        events = [json.loads(line) for line in response.text.splitlines() if line]
        assert events[-1]["type"] == "message"
        after = client.get(f"/api/v1/trips/{trip['id']}").json()["activities"]
        assert [a for a in after if a["day"] == "2027-05-10"] == before
        assert waiting(client, trip["id"]) == {}
        # The same request and key again is answered from what was saved.
        replay = client.post(f"/api/v1/trips/{trip['id']}/assistant/messages",
                             json={"text": TOUR.format(2), "day": 2, "request_key": "again"})
        assert json.loads(replay.text)["replayed"]
        assert client.get(f"/api/v1/trips/{trip['id']}").json()["activities"] == after


def test_a_partial_day_says_what_is_missing_until_the_traveller_fills_or_removes_it(app, monkeypatch):
    use(monkeypatch, OneStopPerDay(), TwoPlaces())
    with TestClient(app) as client:
        trip = start_trip(client)
        batch(client, trip["id"], [(1, FULL)])
        found = waiting(client, trip["id"])[1]
        assert (found["status"], found["next"]) == ("partial", "complete")
        assert "No dinner yet" in found["unmet"]
        # Removing what the attempt saved says the plan was not wanted, so it is not offered again.
        current = client.get(f"/api/v1/trips/{trip['id']}").json()
        removed = client.request("DELETE", f"/api/v1/trips/{trip['id']}/activities/{current['activities'][0]['id']}",
                                 json={"revision": current["revision"]})
        assert removed.status_code == 200, removed.text
        assert waiting(client, trip["id"]) == {}


def test_dismissed_free_and_undone_days_are_left_alone(app, monkeypatch):
    from sqlalchemy.orm import Session
    from tripweave.database import make_engine
    from tripweave.models import Trip
    import os

    use(monkeypatch, OneStopPerDay(skip={2, 3}), TwoPlaces())
    with TestClient(app) as client:
        trip = start_trip(client)
        events = batch(client, trip["id"], [(1, FULL), (2, FULL), (3, FULL)])
        assert set(waiting(client, trip["id"])) == {1, 2, 3}
        answer = next(event["message"] for event in events if event["type"] == "message" and event["day"] == 1)
        current = client.get(f"/api/v1/trips/{trip['id']}").json()
        undone = client.post(f"/api/v1/trips/{trip['id']}/assistant/messages/{answer['id']}/undo-day",
                             json={"revision": current["revision"]})
        assert undone.status_code == 200, undone.text
        path = f"/api/v1/trips/{trip['id']}/assistant/unfinished/2027-05-11/dismiss"
        assert client.post(path).json() == {"dismissed": True}
        engine = make_engine(os.environ["DATABASE_URL"])
        with Session(engine) as db:
            db.get(Trip, trip["id"]).stages = [{"kind": "rest", "start_date": "2027-05-12", "end_date": "2027-05-12"}]
            db.commit()
        engine.dispose()
        assert waiting(client, trip["id"]) == {}


def test_days_queued_but_never_started_are_offered_after_an_interruption(app, monkeypatch):
    use(monkeypatch, OneStopPerDay(), TwoPlaces())
    with TestClient(app) as client:
        trip = start_trip(client)
        with assistant_events(app, trip, client) as events:
            next(events)  # the first day's question is saved, then the page goes away
        found = waiting(client, trip["id"])
        assert set(found) == {1, 2, 3}
        assert all(item["status"] in ("interrupted", "running") for item in found.values())


class assistant_events:
    """The chat stream as the server runs it, closed part way like a lost connection."""

    def __init__(self, app, trip, client):
        from tripweave.database import make_engine
        import os

        self.engine = make_engine(os.environ["DATABASE_URL"])
        with __import__("sqlalchemy").orm.Session(self.engine) as db:
            from tripweave.models import TripMember

            actor = db.query(TripMember).filter(TripMember.trip_id == trip["id"]).one().user_id
        self.events = assistant.run_turn(self.engine, trip["id"], actor, TOUR.format(1), assistant.configured(),
                                         place_search.configured(), request_key="cut", queued_days=[2, 3])

    def __enter__(self):
        return self.events

    def __exit__(self, *error):
        self.events.close()
        self.engine.dispose()


def test_a_message_without_a_day_still_reports_an_answered_question(app, monkeypatch):
    use(monkeypatch, FakeModel([reply("Which neighbourhood?")]), TwoPlaces())
    with TestClient(app) as client:
        trip = start_trip(client)
        ask(client, trip["id"], "Plan day 2.")
        assert (waiting(client, trip["id"])[2]["status"], waiting(client, trip["id"])[2]["next"]) == ("waiting", "answer")


def test_finishing_a_day_is_judged_by_what_was_first_asked(app, monkeypatch):
    use(monkeypatch, OneStopPerDay(), TwoPlaces())
    with TestClient(app) as client:
        trip = start_trip(client)
        batch(client, trip["id"], [(1, FULL)])
        use(monkeypatch, FakeModel([reply("I kept day 1 as it is.")]), TwoPlaces())
        client.post(f"/api/v1/trips/{trip['id']}/assistant/messages",
                    json={"text": "Complete day 1 only. Please add dinner.", "day": 1})
        found = waiting(client, trip["id"])[1]
        # The short retry names only dinner; the sights the first request asked for are still wanted.
        assert found["status"] == "partial" and set(found["unmet"]) >= {"No dinner yet", "Nothing to see or do yet"}
