import json
import os
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient

from tripweave import assistant, assistant_model, assistant_review, day_routes, place_search
from tripweave.main import create_app
from tripweave.provider_http import ProviderUnavailable

from test_place_search import FakeProvider, RAW


class TwoPlaces(FakeProvider):
    def search(self, *args):
        return [place_search.parse_place(RAW, args[1]),
                place_search.parse_place(RAW | {"id": "second", "displayName": {"text": "Cervejaria Ramiro"},
                                                "location": {"latitude": 38.721, "longitude": -9.135}}, args[1])]


def call(name, args, call_id=None):
    return {"type": "function_call", "name": name, "arguments": json.dumps(args), "call_id": call_id or f"c-{name}"}


def reply(text="Done.", sections=(), suggestions=("Make day 2 more relaxed",)):
    return call("reply", {"text": text, "sections": list(sections), "suggestions": list(suggestions)})


def add(ref, day=1, start="12:30", activity_id=None, action="add", position=None):
    return {"action": action, "day": day, "place_ref": ref, "activity_id": activity_id, "position": position,
            "start_time": start, "duration_minutes": None, "notes": None}


class FakeModel:
    name = "fake-model"

    def __init__(self, *rounds):
        self.rounds = list(rounds)
        self.seen = []

    def respond(self, instructions, items, tools, force_reply, timeout):
        self.seen.append([dict(item) for item in items])
        if not self.rounds:
            return [reply("Out of script.")], assistant.Usage()
        return self.rounds.pop(0), assistant.Usage(input_tokens=100, output_tokens=20)


@pytest.fixture
def app(tmp_path, monkeypatch):
    url = os.getenv("TRIPWEAVE_TEST_DATABASE_URL", f"sqlite:///{(tmp_path / 'assistant.sqlite3').as_posix()}")
    monkeypatch.setenv("DATABASE_URL", url)
    config = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    if os.getenv("TRIPWEAVE_TEST_DATABASE_URL"):
        command.downgrade(config, "base")
    command.upgrade(config, "head")
    monkeypatch.setenv("TRIPWEAVE_PROVIDER_DAILY_MAX_MICROS", "5000000")
    monkeypatch.setenv(assistant.CALL_COST, "20000")
    monkeypatch.setenv(place_search.SEARCH_COST, "32000")
    monkeypatch.setenv(place_search.PHOTO_COST, "7000")
    place_search.cache.clear()
    place_search._cards.clear()
    return create_app(url, embedded_planner=False)


def use(monkeypatch, model, places=None):
    monkeypatch.setattr(assistant, "configured", lambda: model)
    monkeypatch.setattr(place_search, "configured", lambda: places)


def start_trip(client):
    assert client.post("/api/v1/auth/guest").status_code == 201
    trip = client.post("/api/v1/trips", json=dict(name="Lisbon long weekend", destinations=["Lisbon"],
                                                   start_date="2027-05-10", end_date="2027-05-12", timezone="Europe/Lisbon"))
    assert trip.status_code == 201, trip.text
    return trip.json()


def ask(client, trip_id, text):
    response = client.post(f"/api/v1/trips/{trip_id}/assistant/messages", json={"text": text})
    assert response.status_code == 200, response.text
    assert response.headers["content-type"].startswith("application/x-ndjson")
    return [json.loads(line) for line in response.text.splitlines() if line]


def test_reply_groups_grounded_places_in_time_order():
    turn = assistant.Turn(None, "trip", "actor", None)
    turn.cards = {"P1": {"name": "Market"}}
    result = assistant._clean_reply(turn, {"sections": [{
        "day": 2, "title": "Market day", "place_refs": ["P1"],
        "time_blocks": [
            {"period": "evening", "body": "Keep the evening free."},
            {"period": "morning", "body": "Explore the market.", "place_refs": ["P1", "P1", "P99"]},
        ],
    }]})
    section, = result["sections"]
    assert section["day"] == 2 and section["place_refs"] == []
    assert [block["period"] for block in section["time_blocks"]] == ["morning", "evening"]
    assert section["time_blocks"][0]["place_refs"] == ["P1"]
    assert result["places"] == {"P1": {"name": "Market"}}


def test_selected_stop_scopes_food_search_and_disallows_edits(app, monkeypatch):
    class Restaurants(FakeProvider):
        def search(self, query, kind, center, radius, limit, timeout):
            assert (kind, radius) == ("restaurant", 2500)
            assert (center.latitude, center.longitude) == (38.710, -9.146)
            return [place_search.parse_place(RAW, kind), place_search.parse_place(RAW | {
                "id": "far-away", "displayName": {"text": "Far Restaurant"},
                "location": {"latitude": 39.707, "longitude": -9.146},
            }, kind)]

    model = FakeModel(
        [call("get_itinerary", {})],
        [call("search_places", {"query": "food", "kind": None, "destination": None})],
        [call("update_itinerary", {"operations": [add("P1")]})],
        [reply("Nearby options.", [{"title": "Food", "body": "", "place_refs": ["P1", "P2"]}])],
    )
    use(monkeypatch, model, Restaurants())
    with TestClient(app) as client:
        trip = start_trip(client)
        base = f"/api/v1/trips/{trip['id']}"
        added = client.post(base + "/activities", json={
            "revision": trip["revision"], "day": "2027-05-11", "duration_minutes": 45,
            "place": {"name": "Anchor", "category": "Sightseeing", "latitude": 38.710, "longitude": -9.146},
        }).json()
        target = added["activities"][0]
        response = client.post(base + "/assistant/messages", json={
            "text": "Find food near my stop",
            "stop_context": {"activity_id": target["id"], "intent": "nearby_food"},
        })
        assert response.status_code == 200
        events = [json.loads(line) for line in response.text.splitlines()]
        answer = events[-1]["message"]
        assert list(answer["content"]["places"]) == ["P1"]
        assert answer["content"]["stop_context"]["activity_id"] == target["id"]
        assert answer["state"] is None and len(client.get(base).json()["activities"]) == 1
        outputs = [json.loads(item["output"]) for item in model.seen[-1] if item.get("type") == "function_call_output"]
        assert outputs[0]["focused_stop"]["day"] == 2 and outputs[2]["applied"] is False
        blocked = client.post(base + "/assistant/places/p1/replace", json={
            "revision": added["revision"], "message_id": answer["id"],
        })
        assert blocked.status_code == 422
        wrong_message = client.post(base + "/assistant/places/p1/add", json={
            "revision": added["revision"], "message_id": events[0]["message"]["id"], "day": "2027-05-11",
        })
        assert wrong_message.status_code == 404


def test_assistant_searches_adds_a_real_place_and_the_edit_can_be_undone(app, monkeypatch):
    model = FakeModel(
        [call("get_itinerary", {})],
        [call("search_places", {"query": "seafood", "kind": "restaurant", "destination": None})],
        [call("update_itinerary", {"operations": [add("P1")]})],
        [reply("Lunch is sorted.", [{"title": "Day 1 · Lunch", "body": "Seafood by the river.", "place_refs": ["P1", "P99"]}])],
    )
    use(monkeypatch, model, FakeProvider())
    with TestClient(app) as client:
        trip = start_trip(client)
        events = ask(client, trip["id"], "Find me a seafood lunch on day 1")
        steps = [event["label"] for event in events if event["type"] == "step"]
        assert steps == ["Understanding your request", "Reading your itinerary", "Searching restaurants: seafood",
                         "Updating your itinerary"]
        assert [event["type"] for event in events][0] == "user"
        assert any(event["type"] == "itinerary" and event["changes"] == ["Added Time Out Market to day 1"] for event in events)
        message = events[-1]["message"]
        assert events[-1]["type"] == "message" and message["state"] == "applied"
        content = message["content"]
        assert content["text"] == "Lunch is sorted." and content["changes"] == ["Added Time Out Market to day 1"]
        assert content["sections"][0]["place_refs"] == ["P1"]  # unknown refs are dropped
        assert content["places"]["P1"]["rating"] == 4.5 and content["places"]["P1"]["photo"]["name"]
        assert content["generated_by"] == "fake-model" and "usage" not in content

        # The model saw the itinerary and search results as tool output.
        outputs = [item for item in model.seen[-1] if item.get("type") == "function_call_output"]
        assert json.loads(outputs[0]["output"])["trip"]["days"] == 3
        assert json.loads(outputs[1]["output"])["places"][0]["ref"] == "P1"

        saved = client.get(f"/api/v1/trips/{trip['id']}").json()
        [stop] = saved["activities"]
        assert stop["place"]["name"] == "Time Out Market" and stop["place"]["provider_place_id"] == "abc123"
        assert "address" not in stop["place"]  # Google's terms allow keeping the place ID, not its details
        assert stop["start_time"] == "12:30:00" and stop["duration_minutes"] == 75

        state = client.get(f"/api/v1/trips/{trip['id']}/assistant").json()
        assert state["available"] and state["live_places"]
        assert [m["role"] for m in state["messages"]] == ["user", "assistant"]

        undo = client.post(f"/api/v1/trips/{trip['id']}/assistant/messages/{message['id']}/undo",
                           json={"revision": saved["revision"]})
        assert undo.status_code == 200, undo.text
        assert undo.json()["activities"] == []
        again = client.post(f"/api/v1/trips/{trip['id']}/assistant/messages/{message['id']}/undo",
                            json={"revision": undo.json()["revision"]})
        assert again.status_code == 409
        assert client.get(f"/api/v1/trips/{trip['id']}/assistant").json()["messages"][-1]["state"] == "undone"


def test_later_turns_reuse_places_found_earlier_and_keep_older_edits(app, monkeypatch):
    places = FakeProvider()
    use(monkeypatch, FakeModel(
        [call("search_places", {"query": "seafood", "kind": "restaurant", "destination": "Lisbon"})],
        [reply("Here are a few.", [{"title": "Seafood", "body": "Good picks.", "place_refs": ["P1"]}])],
        [call("update_itinerary", {"operations": [add("P1", day=2, start="19:30")]})],
        [reply("Added for dinner.")],
    ), places)
    with TestClient(app) as client:
        trip = start_trip(client)
        first = ask(client, trip["id"], "Seafood places?")[-1]["message"]
        assert first["state"] is None and first["content"]["places"]["P1"]["name"] == "Time Out Market"
        second = ask(client, trip["id"], "Add that one for dinner on day 2")[-1]["message"]
        assert second["state"] == "applied" and len(places.calls) == 1
        stops = client.get(f"/api/v1/trips/{trip['id']}").json()["activities"]
        assert [(s["day"], s["start_time"]) for s in stops] == [("2027-05-11", "19:30:00")]

        kept = client.post(f"/api/v1/trips/{trip['id']}/assistant/messages/{second['id']}/keep")
        assert kept.status_code == 200 and kept.json()["state"] == "kept"
        revision = client.get(f"/api/v1/trips/{trip['id']}").json()["revision"]
        assert client.post(f"/api/v1/trips/{trip['id']}/assistant/messages/{second['id']}/undo",
                           json={"revision": revision}).status_code == 409


def test_bad_or_locked_edits_are_refused_and_reported_to_the_model(app, monkeypatch):
    with TestClient(app) as client:
        trip = start_trip(client)
        locked = client.post(f"/api/v1/trips/{trip['id']}/activities", json={
            "revision": trip["revision"], "day": "2027-05-10", "place": {"name": "Family lunch", "category": "Food"},
            "duration_minutes": 90, "start_time": "13:00", "locked": True})
        assert locked.status_code == 201, locked.text
        activity_id = locked.json()["activities"][0]["id"]
        model = FakeModel(
            [call("update_itinerary", {"operations": [add("P7")]}, "a"),
             call("update_itinerary", {"operations": [add(None, action="remove", activity_id=activity_id, start=None)]}, "b"),
             call("update_itinerary", {"operations": [add(None, action="clear_day", day=9, start=None)]}, "c")],
            [reply("I left your plans as they are.")],
        )
        use(monkeypatch, model)
        message = ask(client, trip["id"], "Clear day 1")[-1]["message"]
        errors = [json.loads(item["output"])["error"] for item in model.seen[-1] if item.get("type") == "function_call_output"]
        assert "Unknown place_ref" in errors[0] and "locked" in errors[1] and "between 1 and 3" in errors[2]
        assert message["state"] is None and message["content"]["changes"] == []
        assert [a["place"]["name"] for a in client.get(f"/api/v1/trips/{trip['id']}").json()["activities"]] == ["Family lunch"]


def test_sample_places_stand_in_when_live_search_is_off(app, monkeypatch):
    model = FakeModel([call("search_places", {"query": "panda", "kind": None, "destination": None})], [reply()])
    use(monkeypatch, model, None)
    with TestClient(app) as client:
        assert client.post("/api/v1/auth/guest").status_code == 201
        trip = client.post("/api/v1/trips", json=dict(name="Chengdu", destinations=["Chengdu"], start_date="2027-04-12",
                                                       end_date="2027-04-13", timezone="Asia/Shanghai")).json()
        message = ask(client, trip["id"], "Pandas?")[-1]["message"]
        result = json.loads([i for i in model.seen[-1] if i.get("type") == "function_call_output"][0]["output"])
        assert result["live_search"] is False and result["places"][0]["name"] == "Chengdu Panda Base"
        assert message["content"]["sample_places_only"] is True


def test_assistant_access_setup_and_provider_failure(app, monkeypatch):
    use(monkeypatch, None)
    with TestClient(app) as client, TestClient(app) as outsider:
        trip = start_trip(client)
        path = f"/api/v1/trips/{trip['id']}/assistant"
        assert client.get(path).json() == {"available": False, "live_places": False, "messages": [], "unfinished": []}
        assert client.post(path + "/messages", json={"text": "Plan day 1"}).status_code == 503
        assert outsider.post("/api/v1/auth/guest").status_code == 201
        assert outsider.get(path).status_code == 404

        class Broken(FakeModel):
            def respond(self, *args):
                raise ProviderUnavailable()

        use(monkeypatch, Broken())
        events = ask(client, trip["id"], "Plan day 1")
        assert events[-1] == {"type": "error", "message": "The assistant is unavailable right now. Try again in a moment."}
        assert client.post(path + "/messages", json={"text": ""}).status_code == 422


def test_openai_request_shape_and_configuration(monkeypatch):
    sent = {}

    def respond(url, body, headers, timeout, *, limit):
        sent.update(url=url, body=body, headers=headers, limit=limit)
        return {"status": "completed", "output": [reply()], "usage": {"input_tokens": 9, "output_tokens": 3}}

    monkeypatch.setattr(assistant_model, "post_json", respond)
    output, usage = assistant.OpenAIChat("gpt-test", "secret", "low").respond("rules", [{"role": "user", "content": "hi"}],
                                                                             assistant.TOOLS, True, 30)
    assert sent["url"] == "https://api.openai.com/v1/responses" and sent["headers"]["Authorization"] == "Bearer secret"
    assert sent["body"]["store"] is False and sent["body"]["tool_choice"] == {"type": "function", "name": "reply"}
    assert sent["body"]["reasoning"] == {"effort": "low"} and sent["limit"] == assistant.MAX_REPLY_BYTES
    assert output[0]["name"] == "reply" and (usage.input_tokens, usage.output_tokens) == (9, 3)

    monkeypatch.setattr(assistant_model, "post_json", lambda *a, **k: {"status": "failed", "output": []})
    with pytest.raises(ProviderUnavailable):
        assistant.OpenAIChat("gpt-test", "secret", None).respond("rules", [], assistant.TOOLS, False, 30)

    for key in ("TRIPWEAVE_LLM_PROVIDER", "TRIPWEAVE_OPENAI_MODEL", "OPENAI_API_KEY", assistant.CALL_COST,
                "TRIPWEAVE_PROVIDER_DAILY_MAX_MICROS", "TRIPWEAVE_OPENAI_REASONING_EFFORT"):
        monkeypatch.delenv(key, raising=False)
    assert assistant.configured() is None
    monkeypatch.setenv("TRIPWEAVE_LLM_PROVIDER", "openai")
    monkeypatch.setenv("TRIPWEAVE_OPENAI_MODEL", "gpt-test")
    monkeypatch.setenv("OPENAI_API_KEY", "secret")
    assert assistant.configured() is None  # no cost limit yet
    monkeypatch.setenv(assistant.CALL_COST, "20000")
    monkeypatch.setenv("TRIPWEAVE_PROVIDER_DAILY_MAX_MICROS", "5000000")
    assert isinstance(assistant.configured(), assistant.OpenAIChat)


def test_a_found_place_can_be_added_to_a_day_without_a_model_call(app, monkeypatch):
    model = FakeModel([call("search_places", {"query": "seafood", "kind": "restaurant", "destination": None})],
                      [reply("Try these.", [{"title": "Seafood", "body": "Picks.", "place_refs": ["P1"]}])])
    use(monkeypatch, model, FakeProvider())
    with TestClient(app) as client:
        trip = start_trip(client)
        ask(client, trip["id"], "Seafood?")
        calls = len(model.seen)
        path = f"/api/v1/trips/{trip['id']}/assistant/places/p1/add"
        added = client.post(path, json={"revision": trip["revision"], "day": "2027-05-12"})
        assert added.status_code == 200, added.text
        [stop] = added.json()["activities"]
        assert stop["day"] == "2027-05-12" and stop["place"]["provider_place_id"] == "abc123"
        assert len(model.seen) == calls
        assert client.post(path, json={"revision": trip["revision"], "day": "2027-05-12"}).status_code == 409
        assert client.post(f"/api/v1/trips/{trip['id']}/assistant/places/p9/add",
                           json={"revision": added.json()["revision"], "day": "2027-05-12"}).status_code == 404


def test_provider_categories_are_saved_by_ai_edits_and_place_cards(app, monkeypatch):
    class LocalExperiences(FakeProvider):
        def search(self, query, kind, center, radius, limit, timeout):
            items = [
                {"id": "class1", "primaryType": "educational_institution", "types": ["point_of_interest"],
                 "displayName": {"text": "Pasta Cooking Class"}},
                {"id": "market1", "primaryType": "market", "types": ["store"],
                 "displayName": {"text": "Saturday Market"}},
            ]
            return [place_search.parse_place(RAW | item, kind) for item in items]

    model = FakeModel([call("search_places", {"query": "local experiences", "kind": "attraction", "destination": None})],
                      [call("update_itinerary", {"operations": [add("P1")]})],
                      [reply("Try these.", [{"title": "More places", "body": "Another nearby stop.", "place_refs": ["P2"]}])])
    use(monkeypatch, model, LocalExperiences())
    with TestClient(app) as client:
        trip = start_trip(client)
        path = f"/api/v1/trips/{trip['id']}"
        ask(client, trip["id"], "Add a cooking class")
        planned = client.get(path).json()
        assert [(stop["place"]["name"], stop["place"]["category"]) for stop in planned["activities"]] == [
            ("Pasta Cooking Class", "Culture"),
        ]
        saved = client.post(path + "/assistant/places/P2/add", json={"revision": planned["revision"], "day": "2027-05-11"})
        assert saved.status_code == 200, saved.text
        assert [(stop["place"]["name"], stop["place"]["category"]) for stop in saved.json()["activities"]] == [
            ("Pasta Cooking Class", "Culture"), ("Saturday Market", "Shopping"),
        ]


def test_capabilities_tell_the_plan_page_whether_ai_planning_is_on(app, monkeypatch):
    with TestClient(app) as client:
        use(monkeypatch, None)
        assert client.get("/api/v1/assistant/capabilities").json() == {"available": False, "live_places": False}
        use(monkeypatch, FakeModel(), FakeProvider())
        assert client.get("/api/v1/assistant/capabilities").json() == {"available": True, "live_places": True}


def test_trip_list_counts_places_and_reports_when_it_changed(app, monkeypatch):
    use(monkeypatch, FakeModel([call("search_places", {"query": "seafood", "kind": "restaurant", "destination": None})],
                               [call("update_itinerary", {"operations": [add("P1")]})], [reply()]), FakeProvider())
    with TestClient(app) as client:
        trip = start_trip(client)
        [card] = client.get("/api/v1/trips").json()
        assert card["place_count"] == 0 and card["updated_at"]
        ask(client, trip["id"], "Seafood")
        [card] = client.get("/api/v1/trips").json()
        assert card["place_count"] == 1 and card["updated_at"].endswith("+00:00")


def test_unknown_tools_and_broken_arguments_are_answered_not_fatal(app, monkeypatch):
    broken = {"type": "function_call", "name": "update_itinerary", "arguments": "{not json", "call_id": "bad"}
    model = FakeModel([call("book_flight", {"to": "Porto"}), broken], [reply("Nothing changed.")])
    use(monkeypatch, model)
    with TestClient(app) as client:
        trip = start_trip(client)
        events = ask(client, trip["id"], "Book me a flight")
        outputs = [json.loads(i["output"]) for i in model.seen[-1] if i.get("type") == "function_call_output"]
        assert outputs[0] == {"error": "Unknown tool."} and "operations must be a list" in outputs[1]["error"]
        assert events[-1]["type"] == "message" and events[-1]["message"]["content"]["text"] == "Nothing changed."
        assert client.get(f"/api/v1/trips/{trip['id']}").json()["activities"] == []


def test_a_model_that_never_replies_is_stopped_and_forced_to_answer(app, monkeypatch):
    forced = []

    class Looping(FakeModel):
        def respond(self, instructions, items, tools, force_reply, timeout):
            forced.append(force_reply)
            return [call("get_itinerary", {}, f"c{len(forced)}")], assistant.Usage()

    use(monkeypatch, Looping())
    with TestClient(app) as client:
        trip = start_trip(client)
        events = ask(client, trip["id"], "Plan everything")
        assert len(forced) == assistant.MAX_ROUNDS and forced[-1] is True and not any(forced[:-1])
        assert events[-1]["message"]["content"]["text"].startswith("I couldn't finish that request")


def test_a_save_near_the_round_limit_earns_rounds_to_finish_the_next_day(app, monkeypatch):
    forced = []

    class SlowPlanner(FakeModel):
        def respond(self, instructions, items, tools, force_reply, timeout):
            forced.append(force_reply)
            return super().respond(instructions, items, tools, force_reply, timeout)

    reads = [[call("get_itinerary", {}, f"r{index}")] for index in range(assistant.MAX_ROUNDS - 3)]
    model = SlowPlanner(
        *reads,
        [call("search_places", {"query": "seafood", "kind": "restaurant", "destination": None})],
        [call("update_itinerary", {"operations": [add("P1", day=1)]})],  # the save lands in the second-to-last base round
        [call("get_itinerary", {}, "after-day-1")],
        [call("update_itinerary", {"operations": [add("P2", day=2)]})],
        [reply("Days 1 and 2 are planned.")],
    )
    use(monkeypatch, model, TwoPlaces())
    with TestClient(app) as client:
        trip = start_trip(client)
        events = ask(client, trip["id"], "Plan days 1 and 2")
        days = {stop["day"] for stop in client.get(f"/api/v1/trips/{trip['id']}").json()["activities"]}
        assert days == {"2027-05-10", "2027-05-11"}
        assert len(forced) == assistant.MAX_ROUNDS + 2 and not any(forced)
        assert events[-1]["message"]["content"]["text"] == "Days 1 and 2 are planned."


def test_spent_budget_stops_the_turn_but_keeps_edits_already_made(app, monkeypatch):
    # Model call 20 000 + search 32 000 + model call 20 000 = 72 000: the third model call goes over 80 000.
    monkeypatch.setenv("TRIPWEAVE_PROVIDER_DAILY_MAX_MICROS", "80000")
    use(monkeypatch, FakeModel([call("search_places", {"query": "seafood", "kind": "restaurant", "destination": None})],
                               [call("update_itinerary", {"operations": [add("P1")]})], [reply("Never reached.")]),
        FakeProvider())
    with TestClient(app) as client:
        trip = start_trip(client)
        message = ask(client, trip["id"], "Add lunch")[-1]["message"]
        assert message["state"] == "applied" and message["content"]["changes"] == ["Added Time Out Market to day 1"]
        assert message["content"]["text"] == "I made the changes below."
        # The next turn cannot start at all.
        assert ask(client, trip["id"], "More")[-1] == {
            "type": "error", "message": "The AI assistant is paused until tomorrow (daily limit reached)."}


def test_spent_search_budget_is_reported_to_the_model(app, monkeypatch):
    monkeypatch.setenv(place_search.SEARCH_COST, "6000000")  # more than the daily limit
    model = FakeModel([call("search_places", {"query": "seafood", "kind": "restaurant", "destination": None})],
                      [reply("Search is off right now.")])
    use(monkeypatch, model, FakeProvider())
    with TestClient(app) as client:
        trip = start_trip(client)
        assert ask(client, trip["id"], "Seafood?")[-1]["type"] == "message"
        [output] = [json.loads(i["output"]) for i in model.seen[-1] if i.get("type") == "function_call_output"]
        assert "budget is used up" in output["error"]


def test_undo_is_refused_once_the_trip_changed_again(app, monkeypatch):
    use(monkeypatch, FakeModel([call("search_places", {"query": "seafood", "kind": "restaurant", "destination": None})],
                               [call("update_itinerary", {"operations": [add("P1")]})], [reply()]), FakeProvider())
    with TestClient(app) as client:
        trip = start_trip(client)
        message = ask(client, trip["id"], "Lunch")[-1]["message"]
        current = client.get(f"/api/v1/trips/{trip['id']}").json()
        later = client.post(f"/api/v1/trips/{trip['id']}/activities", json={
            "revision": current["revision"], "day": "2027-05-11", "place": {"name": "Tram 28", "category": "Sightseeing"},
            "duration_minutes": 60})
        assert later.status_code == 201, later.text
        undo = client.post(f"/api/v1/trips/{trip['id']}/assistant/messages/{message['id']}/undo",
                           json={"revision": later.json()["revision"]})
        assert undo.status_code == 409 and "version history" in undo.json()["detail"]
        assert len(client.get(f"/api/v1/trips/{trip['id']}").json()["activities"]) == 2


def test_long_free_stretches_are_reported_back_to_the_model(app, monkeypatch):
    model = FakeModel([call("search_places", {"query": "seafood", "kind": "restaurant", "destination": None})],
                      [call("update_itinerary", {"operations": [add("P1", start="10:00")]})],
                      [reply()])
    use(monkeypatch, model, FakeProvider())
    with TestClient(app) as client:
        trip = start_trip(client)
        ask(client, trip["id"], "Plan lunch")
        [_, result] = [json.loads(i["output"]) for i in model.seen[-1] if i.get("type") == "function_call_output"]
        assert result["applied"] and "free_time_over_an_hour" not in result  # one timed stop before 10:30 leaves no gap

    model = FakeModel([call("search_places", {"query": "seafood halls", "kind": "restaurant", "destination": None})],
                      [call("update_itinerary", {"operations": [add("P1", start="10:00"), add("P2", start="14:00")]})],
                      [reply()])
    use(monkeypatch, model, TwoPlaces())
    with TestClient(app) as client:
        trip = start_trip(client)
        ask(client, trip["id"], "Plan day 1")
        [_, result] = [json.loads(i["output"]) for i in model.seen[-1] if i.get("type") == "function_call_output"]
        [gap] = result["free_time_over_an_hour"]
        assert gap == "Day 1 (Monday): 2 h 45 min free between Time Out Market and Cervejaria Ramiro"
        assert "free time" in result["note"]


def test_ai_plan_reorders_and_reports_long_travel_then_undoes_the_whole_plan(app, monkeypatch):
    class Sights(FakeProvider):
        def search(self, *args):
            return [place_search.parse_place(RAW | {
                "id": f"sight{index}", "displayName": {"text": name}, "primaryType": "tourist_attraction",
                "types": ["tourist_attraction"],
                "location": {"latitude": lat, "longitude": -9.14},
            }) for index, (name, lat) in enumerate((("Tower", 38.74), ("Museum", 38.711), ("Garden", 38.75)))]

    asked = []

    class Routes:
        name = day_routes.SOURCE

        def matrix(self, origins, destinations, mode, departs, timeout):
            asked.append(len(origins) * len(destinations))
            return {(i, j): 7 if mode == "walk" else 32
                    for i in range(len(origins)) for j in range(len(destinations))}

    model = FakeModel([call("search_places", {"query": "sights", "kind": "attraction", "destination": None})],
                      [call("update_itinerary", {"operations": [add("P1", start="11:00"), add("P2", start="14:00"),
                                                               add("P3", start="17:00")]})], [reply()], [reply()])
    use(monkeypatch, model, Sights())
    monkeypatch.setattr(day_routes, "configured", lambda: Routes())
    monkeypatch.setenv(day_routes.LEG_COST, "100")
    day_routes.cache.clear()
    with TestClient(app) as client:
        trip = start_trip(client)
        path = f"/api/v1/trips/{trip['id']}"
        previous = client.post(path + "/activities", json={"revision": trip["revision"], "day": trip["start_date"],
            "duration_minutes": 60, "start_time": "09:00", "locked": True,
            "place": {"name": "Castle", "category": "Sightseeing", "latitude": 38.71, "longitude": -9.14}}).json()

        message = ask(client, trip["id"], "Plan day 1")[-1]["message"]
        assert message["content"]["changes"][0].startswith("Reordered day 1 to cut travel from")
        assert message["content"]["changes"][0].endswith("(Travel estimates)")  # ordered by free estimates
        assert sum(asked) == 3  # Google is asked only for the three legs of the new order, not all 12 pairs
        saved = client.get(path).json()
        assert saved["revision"] == previous["revision"] + 1
        assert [(row["place"]["name"], row["start_time"]) for row in saved["activities"]] == [
            ("Castle", "09:00:00"), ("Museum", "10:10:00"), ("Tower", "12:35:00"), ("Garden", "14:25:00"),
        ]
        result = next(json.loads(item["output"]) for item in reversed(model.seen[-1])
                      if item.get("type") == "function_call_output" and "long_travel" in item["output"])
        assert len(result["long_travel"]) == 1 and "Museum to Tower: 32 min" in result["long_travel"][0]

        undo = client.post(path + f"/assistant/messages/{message['id']}/undo", json={"revision": saved["revision"]})
        assert undo.status_code == 200, undo.text
        assert undo.json()["activities"] == previous["activities"]


@pytest.mark.parametrize("kind", ["hotel", "attraction"])
def test_only_one_hotel_can_be_added_in_a_request(app, monkeypatch, kind):
    class Hotels(FakeProvider):
        def search(self, query, kind, center, radius, limit, timeout):
            return [place_search.parse_place(RAW | {"primaryType": "hotel", "types": ["lodging"]}, kind)]

    model = FakeModel([call("search_places", {"query": "boutique", "kind": kind, "destination": None})],
                      [call("update_itinerary", {"operations": [add("P1", start=None), add("P1", day=2, start=None)]}, "a")],
                      [call("update_itinerary", {"operations": [add("P1", start=None)]}, "b")],
                      [call("update_itinerary", {"operations": [add("P1", day=2, start=None)]}, "c")],
                      [reply()])
    use(monkeypatch, model, Hotels())
    with TestClient(app) as client:
        trip = start_trip(client)
        ask(client, trip["id"], "Add the boutique hotel to day 1")
        results = [json.loads(i["output"]) for i in model.seen[-1] if i.get("type") == "function_call_output"]
        assert "at most one place to stay" in results[1]["error"]
        assert results[2]["applied"] is True
        assert "at most one place to stay" in results[3]["error"]
        assert len(client.get(f"/api/v1/trips/{trip['id']}").json()["activities"]) == 1


def test_places_added_on_a_closing_day_are_reported(app, monkeypatch):
    from test_place_search import RAW

    class TuesdayClosed(FakeProvider):
        def search(self, *args):
            raw = RAW | {"regularOpeningHours": {"weekdayDescriptions": ["Monday: 10:00 AM – 6:00 PM", "Tuesday: Closed"]}}
            return [place_search.parse_place(raw, args[1])]

    model = FakeModel([call("search_places", {"query": "seafood", "kind": "restaurant", "destination": None})],
                      [call("update_itinerary", {"operations": [add("P1", day=2, start="19:00")]})],
                      [reply()])
    use(monkeypatch, model, TuesdayClosed())
    with TestClient(app) as client:
        trip = start_trip(client)  # 2027-05-10 is a Monday
        ask(client, trip["id"], "Plan lunch and dinner")
        [_, result] = [json.loads(i["output"]) for i in model.seen[-1] if i.get("type") == "function_call_output"]
        assert result["closed_that_day"] == [
            "Time Out Market is closed on Tuesdays (day 2), on its typical weekly hours; check the date before relying on it"]


def test_hours_for_the_date_beat_typical_hours_when_the_trip_is_close(app, monkeypatch):
    from datetime import date
    from test_place_search import RAW

    class HolidayClosed(FakeProvider):
        def search(self, *args):
            raw = RAW | {"regularOpeningHours": {"weekdayDescriptions": ["Tuesday: 10:00 AM – 6:00 PM"]},
                         "currentOpeningHours": {"weekdayDescriptions": ["Tuesday: Closed"]}}
            return [place_search.parse_place(raw, args[1])]

    model = FakeModel([call("search_places", {"query": "seafood", "kind": "restaurant", "destination": None})],
                      [call("update_itinerary", {"operations": [add("P1", day=2, start="19:00")]})], [reply()])
    use(monkeypatch, model, HolidayClosed())
    with TestClient(app) as client:
        trip = start_trip(client)
        monkeypatch.setattr(assistant_review, "_today", lambda: date(2027, 5, 8))
        ask(client, trip["id"], "Plan dinner on day 2")
        [_, result] = [json.loads(i["output"]) for i in model.seen[-1] if i.get("type") == "function_call_output"]
        assert result["closed_that_day"] == ["Time Out Market is closed on Tuesdays (day 2), per its hours for that date"]


def _day_with_two_stops(client, trip):
    path = f"/api/v1/trips/{trip['id']}"
    revision = trip["revision"]
    for name, lat, start in (("Castle", 38.71, "09:00"), ("Museum", 38.78, "11:00")):
        revision = client.post(path + "/activities", json={
            "revision": revision, "day": trip["start_date"], "duration_minutes": 60, "start_time": start,
            "place": {"name": name, "category": "Sightseeing", "latitude": lat, "longitude": -9.14}}).json()["revision"]


def _route_result(model):
    return next(json.loads(item["output"]) for item in reversed(model.seen[-1]) if item.get("type") == "function_call_output")


def test_visit_checks_report_hours_travel_and_step_free_access(app, monkeypatch):
    class Places(FakeProvider):
        def search(self, *args):
            return [
                place_search.parse_place(RAW | {
                    "regularOpeningHours": {"periods": [{"open": {"day": 1, "hour": 9}, "close": {"day": 1, "hour": 19}}]},
                    "accessibilityOptions": {"wheelchairAccessibleEntrance": False},
                }, "restaurant"),
                place_search.parse_place(RAW | {"id": "next", "displayName": {"text": "Dinner stop"},
                                               "location": {"latitude": 38.709, "longitude": -9.14}}, "restaurant"),
            ]

    class Routes:
        name = day_routes.SOURCE

        def matrix(self, origins, destinations, mode, departs, timeout):
            return {(i, j): 20 for i in range(len(origins)) for j in range(len(destinations))}

    model = FakeModel(
        [call("search_places", {"query": "dinner", "kind": "restaurant", "destination": None})],
        [call("update_itinerary", {"operations": [add("P1", start="18:00"), add("P2", start="19:20")],
                                   "check_step_free": True})],
        [reply()],
    )
    use(monkeypatch, model, Places())
    monkeypatch.setattr(day_routes, "configured", lambda: Routes())
    monkeypatch.setenv(day_routes.LEG_COST, "100")
    day_routes.cache.clear()
    with TestClient(app) as client:
        trip = start_trip(client)
        content = ask(client, trip["id"], "Plan a step-free evening")[-1]["message"]["content"]
    checks = content["visit_checks"]
    assert checks == next(json.loads(item["output"])["visit_checks"] for item in reversed(model.seen[-1])
                          if item.get("type") == "function_call_output")
    assert any("Time Out Market does not fit its opening hours" in item for item in checks)
    assert "Moved Dinner stop to 19:35 to leave time to get there" in content["changes"]  # 18:00 + 75 min + 20 min walk
    assert not any("Allow about 20 min" in item for item in checks)
    assert any("no wheelchair-accessible entrance for Time Out Market" in item for item in checks)
    assert any("access is unverified for Dinner stop" in item for item in checks)
    assert content["step_free_check"] is True


def test_assistant_reads_day_routes_with_slack_and_names_the_source(app, monkeypatch):
    class Routes:
        name = day_routes.SOURCE

        def route(self, origin, destination, mode, departs, timeout):
            return day_routes.Found(minutes=35, meters=9000, lines=["28"])

    model = FakeModel([call("get_day_routes", {"day": 1})], [reply()])
    use(monkeypatch, model)
    monkeypatch.setenv(day_routes.LEG_COST, "100")
    day_routes.cache.clear()
    with TestClient(app) as client:
        trip = start_trip(client)
        _day_with_two_stops(client, trip)
        monkeypatch.setattr(day_routes, "configured", lambda: Routes())
        ask(client, trip["id"], "Can we fit the museum by transit?")
        result = _route_result(model)
        assert result["source"] == "Google Maps"
        leg = result["legs"][0]
        assert (leg["from"], leg["to"], leg["mode"], leg["minutes"], leg["lines"]) == ("Castle", "Museum", "transit", 35, ["28"])
        assert leg["estimate"] is False and leg["slack_minutes"] == 25  # 11:00 start - (09:00 + 60) - 35


def test_day_routes_fall_back_to_a_labelled_straight_line_estimate(app, monkeypatch):
    model = FakeModel([call("get_day_routes", {"day": 1}), call("get_day_routes", {"day": 9})], [reply()])
    use(monkeypatch, model)
    monkeypatch.setattr(day_routes, "configured", lambda: None)
    with TestClient(app) as client:
        trip = start_trip(client)
        _day_with_two_stops(client, trip)
        ask(client, trip["id"], "How far apart are my stops?")
        outputs = [json.loads(item["output"]) for item in model.seen[-1] if item.get("type") == "function_call_output"]
        assert outputs[0]["source"] == "Straight-line estimate"
        assert outputs[0]["legs"][0]["estimate"] is True and outputs[0]["legs"][0]["mode"] == "unknown"
        assert "not set up" in outputs[0]["note"]
        assert "3 days" in outputs[1]["error"]


def test_assistant_sees_fixed_commitments(app, monkeypatch):
    model = FakeModel([call("get_itinerary", {})], [reply()])
    use(monkeypatch, model)
    with TestClient(app) as client:
        trip = start_trip(client)
        stop = lambda day, time: {"day": day, "time": time, "timezone": "Europe/Lisbon"}
        made = client.post(f"/api/v1/trips/{trip['id']}/commitments", json={
            "revision": trip["revision"], "kind": "reservation", "title": "Fado dinner", "category": "dining",
            "start": stop("2027-05-11", "20:00"), "end": stop("2027-05-11", "22:00")})
        assert made.status_code == 201, made.text
        ask(client, trip["id"], "What is booked?")
        plan = json.loads(next(i["output"] for i in model.seen[-1] if i.get("type") == "function_call_output"))
        assert plan["fixed_commitments"][0]["from"].startswith("2027-05-11")


def test_multi_city_days_get_a_city_and_far_places_are_refused(app, monkeypatch):
    class Sights(FakeProvider):
        def search(self, *args):  # a Kyoto place (about 370 km from Tokyo)
            return [place_search.parse_place(RAW | {"id": "kyoto1", "displayName": {"text": "Fushimi Inari"},
                                                    "primaryType": "tourist_attraction", "types": ["tourist_attraction"],
                                                    "location": {"latitude": 34.967, "longitude": 135.773}}, args[1])]

    model = FakeModel([call("get_itinerary", {}), call("search_places", {"query": "shrine", "kind": "attraction", "destination": None})],
                      [call("update_itinerary", {"operations": [add("P1", day=1)]})], [reply()])
    use(monkeypatch, model, Sights())
    with TestClient(app) as client:
        assert client.post("/api/v1/auth/guest").status_code == 201
        trip = client.post("/api/v1/trips", json=dict(name="Japan", destinations=["Tokyo", "Kyoto"], start_date="2027-04-05",
                                                       end_date="2027-04-08", timezone="Asia/Tokyo")).json()
        ask(client, trip["id"], "Plan day 1")
        outputs = [json.loads(i["output"]) for i in model.seen[-1] if i.get("type") == "function_call_output"]
        assert [day["city"] for day in outputs[0]["days"]] == ["Tokyo", "Tokyo", "Kyoto", "Kyoto"]
        refusal = outputs[-1]
        assert refusal["applied"] is False and "Fushimi Inari is far from Tokyo, where day 1 is" in refusal["error"]
        assert client.get(f"/api/v1/trips/{trip['id']}").json()["activities"] == []


def test_day_routes_compare_modes_and_intercity_options(app, monkeypatch):
    class Routes:
        name = day_routes.SOURCE

        def route(self, origin, destination, mode, departs, timeout):
            return {"walk": day_routes.Found(minutes=95, meters=7000),
                    "transit": day_routes.Found(minutes=20, meters=8000, lines=["Metro G"]),
                    "drive": day_routes.Found(minutes=15, meters=8000)}[mode] if mode != "transit" or origin.latitude < 40 \
                else day_routes.Found(minutes=140, meters=500000, lines=["Shinkansen"])

    model = FakeModel([call("get_day_routes", {"day": 1}), call("get_intercity_options", {"origin": "Lisbon", "destination": "Porto"})],
                      [reply()])
    use(monkeypatch, model)
    monkeypatch.setenv(day_routes.LEG_COST, "100")
    day_routes.cache.clear()
    with TestClient(app) as client:
        assert client.post("/api/v1/auth/guest").status_code == 201
        trip = client.post("/api/v1/trips", json=dict(name="Portugal", destinations=["Lisbon", "Porto"], start_date="2027-05-10",
                                                       end_date="2027-05-12", timezone="Europe/Lisbon")).json()
        _day_with_two_stops(client, trip)
        monkeypatch.setattr(day_routes, "configured", lambda: Routes())
        ask(client, trip["id"], "How do we get around?")
        legs, between = [json.loads(i["output"]) for i in model.seen[-1] if i.get("type") == "function_call_output"]
        leg = legs["legs"][0]
        assert {o["mode"] for o in leg["options"]} == {"transit", "drive"}  # 8 km: too far to walk
        assert leg["mode"] == "transit" and "parking" in leg["why"] and "not available" in leg["fare"]
        assert {o["mode"] for o in between["options"]} == {"transit", "drive"} and "flights" in between
        assert "do not name flights" in between["flights"]


def test_recommend_prefers_a_short_walk_then_transit_unless_it_is_far_slower():
    def option(mode, minutes):
        return day_routes.RouteLeg(from_id="a", to_id="b", mode=mode, minutes=minutes, meters=1000, directions_url="u")

    assert day_routes.recommend([option("walk", 10), option("transit", 8)])[0].mode == "walk"
    assert day_routes.recommend([option("walk", 40), option("transit", 25), option("drive", 20)])[0].mode == "transit"
    assert day_routes.recommend([option("transit", 70), option("drive", 20)])[0].mode == "drive"
    assert day_routes.recommend([]) is None


def test_a_place_already_in_the_itinerary_is_not_added_again_in_a_later_change(app, monkeypatch):
    model = FakeModel([call("search_places", {"query": "seafood", "kind": "restaurant", "destination": None})],
                      [call("update_itinerary", {"operations": [add("P1", day=1)]})],
                      [call("update_itinerary", {"operations": [add("P1", day=2, start="19:00")]})], [reply()])
    use(monkeypatch, model, FakeProvider())
    with TestClient(app) as client:
        trip = start_trip(client)
        ask(client, trip["id"], "Plan lunch and dinner")
        _, first, second = [json.loads(i["output"]) for i in model.seen[-1] if i.get("type") == "function_call_output"]
        assert first["applied"] is True
        assert second["applied"] is False and "Already in the itinerary: Time Out Market" in second["error"]
        assert len(client.get(f"/api/v1/trips/{trip['id']}").json()["activities"]) == 1


def test_a_place_added_twice_in_one_change_is_refused(app, monkeypatch):
    model = FakeModel([call("search_places", {"query": "seafood", "kind": "restaurant", "destination": None})],
                      [call("update_itinerary", {"operations": [add("P1", day=1), add("P1", day=1, start="19:00")]})], [reply()])
    use(monkeypatch, model, FakeProvider())
    with TestClient(app) as client:
        trip = start_trip(client)
        ask(client, trip["id"], "Plan lunch and dinner")
        result = [json.loads(i["output"]) for i in model.seen[-1] if i.get("type") == "function_call_output"][-1]
        assert result["applied"] is False and "Added more than once in this change: Time Out Market" in result["error"]
        assert client.get(f"/api/v1/trips/{trip['id']}").json()["activities"] == []


def test_one_change_may_add_stops_to_only_one_day(app, monkeypatch):
    model = FakeModel([call("search_places", {"query": "seafood", "kind": "restaurant", "destination": None})],
                      [call("update_itinerary", {"operations": [add("P1", day=1), add("P2", day=2)]})],
                      [call("update_itinerary", {"operations": [add("P1", day=1)]})], [reply()])
    use(monkeypatch, model, FakeProvider())
    with TestClient(app) as client:
        trip = start_trip(client)
        ask(client, trip["id"], "Plan days 1 and 2")
        _, split, single = [json.loads(i["output"]) for i in model.seen[-1] if i.get("type") == "function_call_output"]
        assert split["applied"] is False and "adds stops to days 1, 2" in split["error"]
        assert single["applied"] is True
        assert len(client.get(f"/api/v1/trips/{trip['id']}").json()["activities"]) == 1


def test_a_timed_add_takes_its_place_in_clock_order(app, monkeypatch):
    model = FakeModel([call("search_places", {"query": "seafood", "kind": "restaurant", "destination": None})],
                      [call("update_itinerary", {"operations": [add("P1", start="19:00"), add("P2", start="12:30")]})], [reply()])
    use(monkeypatch, model, TwoPlaces())
    with TestClient(app) as client:
        trip = start_trip(client)
        ask(client, trip["id"], "Plan lunch and dinner")
        result = [json.loads(i["output"]) for i in model.seen[-1] if i.get("type") == "function_call_output"][-1]
        assert result["applied"] and "timeline_out_of_order" not in result["schedule_warnings"]
        stops = sorted(client.get(f"/api/v1/trips/{trip['id']}").json()["activities"], key=lambda stop: stop["position"])
        assert [stop["start_time"][:5] for stop in stops] == ["12:30", "19:00"]


def test_a_stop_that_starts_too_soon_is_moved_after_the_one_before(app, monkeypatch):
    model = FakeModel([call("search_places", {"query": "seafood", "kind": "restaurant", "destination": None})],
                      [call("update_itinerary", {"operations": [add("P1", start="12:00"), add("P2", start="12:30")]})], [reply()])
    use(monkeypatch, model, TwoPlaces())
    with TestClient(app) as client:
        trip = start_trip(client)
        ask(client, trip["id"], "Plan lunch and a second stop")
        result = [json.loads(i["output"]) for i in model.seen[-1] if i.get("type") == "function_call_output"][-1]
        assert result["applied"] and "overlap" not in result["schedule_warnings"]
        assert any(line.startswith("Moved Cervejaria Ramiro to ") for line in result["changes"])
        first, second = sorted(client.get(f"/api/v1/trips/{trip['id']}").json()["activities"], key=lambda stop: stop["position"])
        end = int(first["start_time"][:2]) * 60 + int(first["start_time"][3:5]) + first["duration_minutes"]
        assert int(second["start_time"][:2]) * 60 + int(second["start_time"][3:5]) >= end


def test_a_day_that_is_mostly_food_or_missing_a_meal_is_reported(app, monkeypatch):
    class Restaurants(FakeProvider):
        def search(self, *args):
            names = ["Time Out Market", "Cervejaria Ramiro", "Taberna da Rua das Flores", "Café Nicola", "Tasca do Chico",
                     "A Cevicheria"]
            return [place_search.parse_place(RAW | {"id": f"food{index}", "displayName": {"text": name},
                                                    "location": {"latitude": 38.707 + index * 0.002, "longitude": -9.146}}, args[1])
                    for index, name in enumerate(names)]

    busy = [add("P1", start="09:00"), add("P2", start="11:30"), add("P3", start="12:45")]
    model = FakeModel([call("search_places", {"query": "seafood", "kind": "restaurant", "destination": None})],
                      [call("update_itinerary", {"operations": busy})],
                      [call("update_itinerary", {"operations": [add("P4", start="15:00")]})],
                      [call("update_itinerary", {"operations": [add("P5", day=2, start="12:30"), add("P6", day=2, start="19:00")]})],
                      [reply()], [reply()])
    use(monkeypatch, model, Restaurants())
    with TestClient(app) as client:
        trip = start_trip(client)
        ask(client, trip["id"], "Plan our food")
        _, crowded, fourth, simple, *_ = [json.loads(i["output"]) for i in model.seen[-1] if i.get("type") == "function_call_output"]
        checks = crowded["meal_checks"]
        # A fourth food stop in a day is refused up front, not just reported.
        assert fourth["applied"] is False and "Day 1 would have 4 food stops" in fourth["error"]
        assert any(line.startswith("Day 1 has two lunches: Cervejaria Ramiro and") for line in checks)
        assert simple["applied"] and "meal_checks" not in simple  # one lunch and one dinner


def test_the_same_dish_on_one_day_or_the_next_is_reported(app, monkeypatch):
    class Osaka(FakeProvider):
        def search(self, *args):
            names = ["Okonomiyaki Sakura", "Konamontaro Okonomiyaki", "Chitose", "Tempura Miya", "Kushikatsu Daruma", "Tempura Daikokuya"]
            return [place_search.parse_place(RAW | {"id": f"osaka{index}", "displayName": {"text": name},
                                                    "location": {"latitude": 38.707 + index * 0.002, "longitude": -9.146}}, args[1])
                    for index, name in enumerate(names)]

    def meal(ref, day, start, notes=None):
        return add(ref, day=day, start=start) | {"duration_minutes": 60, "notes": notes}

    days = [[meal("P1", 1, "12:30"), meal("P2", 1, "19:00")], [meal("P3", 2, "12:30", "Osaka-style okonomiyaki lunch"),
            meal("P4", 2, "19:00")], [meal("P5", 3, "12:30"), meal("P6", 3, "19:00")]]
    model = FakeModel([call("search_places", {"query": "okonomiyaki", "kind": "restaurant", "destination": None})],
                      *[[call("update_itinerary", {"operations": day})] for day in days], [reply()])
    use(monkeypatch, model, Osaka())
    with TestClient(app) as client:
        trip = start_trip(client)
        ask(client, trip["id"], "Plan our meals")
        outputs = [json.loads(i["output"]) for i in model.seen[-1] if i.get("type") == "function_call_output"]
        assert len(outputs) == 4, outputs
        _, first, second, third = outputs
        assert first.get("meal_checks") == ["Day 1 has okonomiyaki twice (Okonomiyaki Sakura and Konamontaro Okonomiyaki); "
                                        "pick another kind of food for one"]
        # Chitose's notes name the dish; day 2 is checked against both of day 1's okonomiyaki meals.
        assert len(second["meal_checks"]) == 2
        assert all(line.startswith("Day 2 has okonomiyaki (Chitose) and so does day 1 (") for line in second["meal_checks"])
        # Day 3 has tempura again after day 2; kushikatsu is new.
        assert third.get("meal_checks", third) == ["Day 3 has tempura (Tempura Daikokuya) and so does day 2 (Tempura Miya); "
                                        "pick another kind of food for one"]


def test_a_meal_swapped_in_with_replace_is_checked_for_repeats(app, monkeypatch):
    class Osaka(FakeProvider):
        def search(self, *args):
            return [place_search.parse_place(RAW | {"id": "osaka0", "displayName": {"text": "Okonomiyaki Sakura"}}, args[1])]

    with TestClient(app) as client:
        trip = start_trip(client)
        revision, ids = trip["revision"], []
        for day, name in (("2027-05-10", "Okonomiyaki Mizuno"), ("2027-05-11", "Tempura Ten")):
            saved = client.post(f"/api/v1/trips/{trip['id']}/activities", json={
                "revision": revision, "day": day, "place": {"name": name, "category": "Food"},
                "duration_minutes": 60, "start_time": "12:30"})
            assert saved.status_code == 201, saved.text
            revision = saved.json()["revision"]
            ids.append(next(a["id"] for a in saved.json()["activities"] if a["place"]["name"] == name))
        swap = add("P1", day=None, start=None, action="replace", activity_id=ids[1])
        model = FakeModel([call("search_places", {"query": "okonomiyaki", "kind": "restaurant", "destination": None})],
                          [call("update_itinerary", {"operations": [swap]})], [reply()])
        use(monkeypatch, model, Osaka())
        ask(client, trip["id"], "Swap the tempura lunch")
        result = [json.loads(i["output"]) for i in model.seen[-1] if i.get("type") == "function_call_output"][-1]
        assert result["applied"], result
        assert result["meal_checks"] == ["Day 2 has okonomiyaki (Okonomiyaki Sakura) and so does day 1 (Okonomiyaki Mizuno); "
                                         "pick another kind of food for one"]


def test_dishes_come_from_the_name_or_the_first_dish_in_the_notes():
    assert assistant._dishes({"name": "Menya Kaido", "notes": "Tonkotsu ramen noodles"}) == {"ramen"}
    assert assistant._dishes({"name": "Udon Kikuya", "notes": ""}) == {"udon"}
    assert assistant._dishes({"name": "Uoshin", "notes": "Seafood lunch by the harbour"}) == {"seafood"}
    # A note that compares names an earlier meal's dish; the name wins, and otherwise only the first dish counts.
    assert assistant._dishes({"name": "Kushikatsu Daruma", "notes": "A change after yesterday's tempura"}) == {"kushikatsu"}
    assert assistant._dishes({"name": "Hanabi", "notes": "Sushi dinner, lighter than yesterday's yakiniku"}) == {"sushi"}


def test_warnings_cover_only_the_days_a_change_touched(app, monkeypatch):
    class ThreePlaces(TwoPlaces):
        def search(self, *args):
            return super().search(*args) + [place_search.parse_place(
                RAW | {"id": "third", "displayName": {"text": "Taberna da Rua das Flores"},
                       "location": {"latitude": 38.711, "longitude": -9.143}}, args[1])]

    late = {"operations": [add("P1", day=2, start="23:30")]}  # runs past midnight
    model = FakeModel([call("search_places", {"query": "seafood", "kind": "restaurant", "destination": None})],
                      [call("update_itinerary", late)],
                      [call("update_itinerary", {"operations": [add("P3", day=1, start="12:30")]})], [reply()])
    use(monkeypatch, model, ThreePlaces())
    with TestClient(app) as client:
        trip = start_trip(client)
        ask(client, trip["id"], "Plan lunches")
        _, day_two, day_one, *_ = [json.loads(i["output"]) for i in model.seen[-1] if i.get("type") == "function_call_output"]
        assert "activity_past_day_end" in day_two["schedule_warnings"]
        assert day_one["applied"] is True and "activity_past_day_end" not in day_one["schedule_warnings"]


def test_a_late_first_stop_is_reported_and_a_second_turn_cannot_overlap(app, monkeypatch):
    model = FakeModel([call("search_places", {"query": "seafood", "kind": "restaurant", "destination": None})],
                      [call("update_itinerary", {"operations": [add("P1", day=1, start="12:00")]})], [reply()])
    use(monkeypatch, model, FakeProvider())
    with TestClient(app) as client:
        trip = start_trip(client)
        ask(client, trip["id"], "Plan day 1")
        out = [json.loads(i["output"]) for i in model.seen[-1] if i.get("type") == "function_call_output"][-1]
        assert any("first stop" in line and "12:00" in line for line in out["free_time_over_an_hour"])
        assistant._active_trips.add(trip["id"])
        try:
            assert ask(client, trip["id"], "More")[-1]["message"].startswith("The assistant is still working")
        finally:
            assistant._active_trips.discard(trip["id"])



class DayModel:
    """Answers "Plan day N" requests from several threads at once: search, save that day's place, reply."""
    name = "fake-model"

    def __init__(self, picks, barrier=None, broken_day=None):
        self.picks, self.barrier, self.broken_day = picks, barrier, broken_day
        self.seen: dict[int, list] = {}
        self.lock = __import__("threading").Lock()

    def respond(self, instructions, items, tools, force_reply, timeout):
        last = max(index for index, item in enumerate(items) if item.get("role") == "user")
        found = __import__("re").match(r"Plan day (\d+)", str(items[last]["content"]))
        if not found:
            return [reply("Hello.")], assistant.Usage()
        day = int(found[1])
        outputs = [json.loads(item["output"]) for item in items[last:] if item.get("type") == "function_call_output"]
        with self.lock:
            self.seen.setdefault(day, [dict(item) for item in items])
        if day == self.broken_day:
            raise RuntimeError("model failed")
        if not outputs:
            if self.barrier:
                self.barrier.wait(10)  # every day's first call is waiting at once, or this raises
            return [call("search_places", {"query": "food", "kind": None, "destination": None}, f"s{day}")], assistant.Usage()
        if len(outputs) == 1:
            ref = next(place["ref"] for place in outputs[0]["places"] if place["name"] == self.picks[day])
            return [call("update_itinerary", {"operations": [add(ref, day, "12:30")]}, f"u{day}")], assistant.Usage()
        return [reply(f"Day {day} is planned.")], assistant.Usage()


# These stand-in days save one stop, so they ask for what one stop can honestly complete (see test_day_requirements.py).
DAY_TEXT = "Plan day {} of my 3-day trip as a food tour."


def plan_days(client, trip_id, days):
    response = client.post(f"/api/v1/trips/{trip_id}/assistant/plan-days",
                           json={"days": [{"day": day, "text": DAY_TEXT.format(day)} for day in days]})
    assert response.status_code == 200, response.text
    return [json.loads(line) for line in response.text.splitlines() if line]


def test_plans_days_side_by_side_without_sharing_refs_or_places(app, monkeypatch):
    import threading
    first = place_search.parse_place(RAW, "restaurant").name
    model = DayModel({1: first, 2: "Cervejaria Ramiro", 3: first}, barrier=threading.Barrier(3))
    use(monkeypatch, model, TwoPlaces())
    with TestClient(app) as client:
        trip = start_trip(client)
        events = plan_days(client, trip["id"], [1, 2, 3])
        assert events[-1]["type"] == "done"
        assert events[-1]["days"]["2"] and sum(events[-1]["days"].values()) == 2
        assert all("day" in event for event in events[:-1])
        assert sorted(e["day"] for e in events if e["type"] == "day_done") == [1, 2, 3]
        answers = [event["message"] for event in events if event["type"] == "message"]
        assert sorted(answer["content"]["text"] for answer in answers) == [f"Day {day} is planned." for day in (1, 2, 3)]
        # One ref is one place across all three answers, though they were numbered at the same time.
        owners: dict[str, str] = {}
        for answer in answers:
            for ref, card in answer["content"]["places"].items():
                assert owners.setdefault(ref, card["provider_id"]) == card["provider_id"]
        # Days 1 and 3 both wanted the same place; the saves took turns, so the second was refused as a repeat.
        stops = client.get(f"/api/v1/trips/{trip['id']}").json()["activities"]
        names = [stop["place"]["name"] for stop in stops]
        assert names.count(first) == 1 and names.count("Cervejaria Ramiro") == 1
        # A day's saves interleave with the others', so no single answer can be undone; version history still can.
        assert {answer["state"] for answer in answers} <= {"kept", None}
        # Each day saw the conversation from before the batch, not its siblings' requests.
        for day, items in model.seen.items():
            asked = [item["content"] for item in items if item.get("role") == "user"]
            assert asked == [DAY_TEXT.format(day)]
        # The trip is free again for the next request.
        assert ask(client, trip["id"], "Hello")[-1]["type"] == "message"


def test_one_failing_day_does_not_stop_the_others(app, monkeypatch):
    model = DayModel({1: "Cervejaria Ramiro", 3: "Cervejaria Ramiro"}, broken_day=2)
    use(monkeypatch, model, TwoPlaces())
    with TestClient(app) as client:
        trip = start_trip(client)
        events = plan_days(client, trip["id"], [1, 2, 3])
        assert events[-1]["type"] == "done"
        assert not events[-1]["days"]["2"] and sum(events[-1]["days"].values()) == 1
        assert [event["day"] for event in events if event["type"] == "error"] == [2]
        assert ask(client, trip["id"], "Hello")[-1]["type"] == "message"


def test_plan_days_asks_for_each_day_once(app, monkeypatch):
    use(monkeypatch, DayModel({}), TwoPlaces())
    with TestClient(app) as client:
        trip = start_trip(client)
        response = client.post(f"/api/v1/trips/{trip['id']}/assistant/plan-days",
                               json={"days": [{"day": 1, "text": "Plan day 1"}, {"day": 1, "text": "Plan day 1"}]})
        assert response.status_code == 422


def test_model_calls_give_back_what_they_did_not_cost(app, monkeypatch):
    from sqlalchemy import select
    from sqlalchemy.orm import Session
    from tripweave.models import ProviderDailyBudget
    monkeypatch.setenv("TRIPWEAVE_LLM_INPUT_USD_PER_MILLION", "2.5")
    monkeypatch.setenv("TRIPWEAVE_LLM_OUTPUT_USD_PER_MILLION", "10")

    class Priced(FakeModel):
        def respond(self, *args):
            output, _ = super().respond(*args)
            return output, assistant.Usage(input_tokens=1000, output_tokens=100)  # $0.0035 = 3 500 micros

    use(monkeypatch, Priced([call("search_places", {"query": "seafood", "kind": "restaurant", "destination": None})],
                            [reply("Found one.")]), FakeProvider())
    with TestClient(app) as client:
        trip = start_trip(client)
        ask(client, trip["id"], "Find lunch")
    from tripweave.database import make_engine
    with Session(make_engine(os.environ["DATABASE_URL"])) as db:
        reserved = db.scalar(select(ProviderDailyBudget.reserved_micros))
    # Two model calls at their real 3 500 each plus one 32 000 search, not two 20 000 reservations.
    assert reserved == 2 * 3500 + 32000


def test_one_planned_day_can_be_put_back_without_touching_the_others(app, monkeypatch):
    first = place_search.parse_place(RAW, "restaurant").name
    use(monkeypatch, DayModel({1: first, 2: "Cervejaria Ramiro"}), TwoPlaces())
    with TestClient(app) as client:
        trip = start_trip(client)
        events = plan_days(client, trip["id"], [1, 2])
        answers = {event["day"]: event["message"] for event in events if event["type"] == "message"}
        assert answers[1]["content"]["planned_days"] == ["2027-05-10"]
        assert answers[2]["content"]["planned_days"] == ["2027-05-11"]
        stops = lambda: sorted((stop["day"], stop["place"]["name"]) for stop in client.get(f"/api/v1/trips/{trip['id']}").json()["activities"])
        before = stops()
        assert ("2027-05-10", first) in before and ("2027-05-11", "Cervejaria Ramiro") in before
        revision = client.get(f"/api/v1/trips/{trip['id']}").json()["revision"]
        undo = lambda day, rev: client.post(f"/api/v1/trips/{trip['id']}/assistant/messages/{answers[day]['id']}/undo-day",
                                            json={"revision": rev})
        response = undo(1, revision)
        assert response.status_code == 200, response.text
        assert stops() == [item for item in before if item[0] != "2027-05-10"]
        assert undo(1, response.json()["revision"]).status_code == 404  # already put back
        # Day 2 was edited by hand after the plan, so it is not put back over that edit.
        trip_now = client.get(f"/api/v1/trips/{trip['id']}").json()
        stop = next(item for item in trip_now["activities"] if item["day"] == "2027-05-11")
        moved = client.put(f"/api/v1/trips/{trip['id']}/activities/{stop['id']}", json={
            "start_time": "15:00", "duration_minutes": stop["duration_minutes"], "notes": stop["notes"],
            "locked": False, "revision": trip_now["revision"]})
        assert moved.status_code == 200, moved.text
        refused = undo(2, moved.json()["revision"])
        assert refused.status_code == 409 and "changed after it was planned" in refused.json()["detail"]
        assert ("2027-05-11", "Cervejaria Ramiro") in stops()


def test_duration_saved_and_clarification_keeps_proposal(app, monkeypatch):
    with TestClient(app) as client:
        trip = start_trip(client)
        root = "/api/v1/trips/" + trip["id"]
        for name in ("Garden", "Tower"):
            trip = client.post(root + "/activities", json=dict(revision=trip["revision"], day=trip["start_date"],
                               place=dict(name=name, category="Nature"), duration_minutes=60,
                               start_time="10:00" if name == "Garden" else None)).json()
        garden = next(a for a in trip["activities"] if a["place"]["name"] == "Garden")
        edit = add(None, day=None, start="10:00", activity_id=garden["id"], action="retime") | {"duration_minutes": 95}
        use(monkeypatch, FakeModel([call("update_itinerary", {"operations": [edit]})], [reply()]))
        answer = ask(client, trip["id"], "Extend Garden to 95 minutes")[-1]["message"]
        assert answer["applied_revision"]
        assert next(a for a in client.get(root).json()["activities"] if a["id"] == garden["id"])["duration_minutes"] == 95
        assert plan_days(client, trip["id"], [1])[-1]["type"] == "error"
        use(monkeypatch, FakeModel([call("update_itinerary", {"operations": [add(None, action="clear_day", start=None)]})],
                                   [reply()], [reply("No changes")]))
        held = ask(client, trip["id"], "Clear day 1")[-1]["message"]
        ask(client, trip["id"], "Why?")
        previous = next(m for m in client.get(root + "/assistant").json()["messages"] if m["id"] == held["id"])
        assert previous["content"]["preview"]["status"] == "waiting"
        assert len(client.get(root).json()["activities"]) == 2
        assert client.post(root + "/assistant/messages/" + held["id"] + "/discard").status_code == 200


def test_repeated_job_key_does_not_run_model_twice(app, monkeypatch):
    use(monkeypatch, FakeModel([reply()]))
    with TestClient(app) as client:
        root = "/api/v1/trips/" + start_trip(client)["id"] + "/assistant"
        payload = {"text": "Hello", "request_key": "same-request"}
        first, second = (client.post(root + "/messages", json=payload) for _ in range(2))
        replay = json.loads(second.text)
        assert replay["replayed"] and replay["message"]["id"] == json.loads(first.text.splitlines()[-1])["message"]["id"]
        mismatch = client.post(root + "/messages", json=payload | {"text": "Different"})
        assert json.loads(mismatch.text)["type"] == "error"
        assert len(client.get(root).json()["messages"]) == 2


def test_job_lease_survives_stale_release_across_connections(app):
    from tripweave import assistant_job
    from tripweave.database import make_engine

    with TestClient(app) as client:
        trip_id = start_trip(client)["id"]
        first, second = (make_engine(os.environ["DATABASE_URL"]) for _ in range(2))
        try:
            abandoned = assistant_job.acquire(first, trip_id, "old", seconds=-1)
            current = assistant_job.acquire(second, trip_id, "new")
            assert abandoned and current
            assistant_job.release(first, trip_id, abandoned)
            assert assistant_job.acquire(first, trip_id, "third") is None
            assistant_job.release(second, trip_id, current)
            assert assistant_job.acquire(first, trip_id, "new") is None
            assert assistant_job.acquire(first, trip_id, "third")
        finally:
            first.dispose()
            second.dispose()


def test_batch_refuses_foreign_clear_even_after_sibling_commit(app, monkeypatch):
    from threading import Event

    saved = Event()

    class Sibling(DayModel):
        def respond(self, instructions, items, tools, force_reply, timeout):
            if any(str(item.get("content", "")).startswith("Plan day 2") for item in items):
                assert saved.wait(10)
                if not any(item.get("type") == "function_call_output" for item in items):
                    clear = add(None, action="clear_day", day=1, start=None)
                    return [call("update_itinerary", {"operations": [clear]})], assistant.Usage()
                return [reply()], assistant.Usage()
            result = super().respond(instructions, items, tools, force_reply, timeout)
            if result[0][0]["name"] == "reply":
                saved.set()
            return result

    monkeypatch.setenv("TRIPWEAVE_ASSISTANT_PARALLEL_DAYS", "2")
    use(monkeypatch, Sibling({1: "Cervejaria Ramiro"}), TwoPlaces())
    with TestClient(app) as client:
        trip = start_trip(client)
        events = plan_days(client, trip["id"], [1, 2])
        stops = client.get("/api/v1/trips/" + trip["id"]).json()["activities"]
        assert [stop["place"]["name"] for stop in stops] == ["Cervejaria Ramiro"]
        assert events[-1]["days"] == {"1": True, "2": False}
        assert events[-1]["outcomes"]["2"]["status"] == "failed"


def test_batch_clarification_is_not_a_saved_day(app, monkeypatch):
    use(monkeypatch, FakeModel([reply("Could you clarify?")]))
    with TestClient(app) as client:
        trip = start_trip(client)
        events = plan_days(client, trip["id"], [1])
        assert events[-2]["ok"] is False
        assert events[-1]["outcomes"]["1"]["status"] == "waiting"


def test_batch_validates_all_sources_before_mixed_writes(app):
    from sqlalchemy.orm import Session
    from tripweave import itinerary_edits
    from tripweave.database import make_engine
    from tripweave.models import Trip

    with TestClient(app) as client:
        trip = start_trip(client)
        trip = client.post("/api/v1/trips/" + trip["id"] + "/activities", json=dict(
            revision=trip["revision"], day=trip["start_date"], place=dict(name="Garden", category="Nature"),
            duration_minutes=60)).json()
        engine = make_engine(os.environ["DATABASE_URL"])
        try:
            with Session(engine) as db:
                turn = assistant.Turn(engine, trip["id"], "actor", None)
                record = db.get(Trip, trip["id"])
                turn.assigned_date = itinerary_edits.trip_days(db, record)[1]
                for action in ("retime", "move", "replace", "remove"):
                    with pytest.raises(itinerary_edits.EditError):
                        turn.check_scope(db, record, [{"action": "clear_day", "day": 2},
                            {"action": action, "activity_id": trip["activities"][0]["id"], "day": 2}])
        finally:
            engine.dispose()


def test_batch_partial_and_food_tour():
    from datetime import date
    from types import SimpleNamespace

    turn = SimpleNamespace(assigned_date=date.today(), applied_revision=3, request_text="Plan a full day")
    assert assistant._outcome(turn, {}, {"a": {"category": "Stay"}})["status"] == "partial"
    meals = {"a": {"category": "Food"}}
    assert assistant._outcome(turn, {}, meals)["status"] == "partial"
    turn.request_text = "Plan a full day food tour"
    assert assistant._outcome(turn, {}, meals)["status"] == "saved"


def test_free_days_replay_without_model_calls(app, monkeypatch):
    from sqlalchemy.orm import Session
    from tripweave.database import make_engine
    from tripweave.models import Trip

    model = FakeModel()
    use(monkeypatch, model)
    with TestClient(app) as client:
        trip = start_trip(client)
        engine = make_engine(os.environ["DATABASE_URL"])
        try:
            with Session(engine) as db:
                db.get(Trip, trip["id"]).stages = [
                    {"kind": kind, "start_date": day, "end_date": day}
                    for kind, day in [("rest", "2027-05-10"), ("travel", "2027-05-11")]]
                db.commit()
        finally:
            engine.dispose()
        path = f"/api/v1/trips/{trip['id']}/assistant/plan-days"
        payload = {"request_key": "free-days", "days": [{"day": i, "text": f"Plan day {i}"} for i in (1, 2)]}
        done = json.loads(client.post(path, json=payload).text.splitlines()[-1])
        assert done["days"] == {"1": True, "2": True}
        assert all(outcome["status"] == "free" for outcome in done["outcomes"].values())
        for _ in range(2):
            assert json.loads(client.post(path, json=payload).text) == done | {"replayed": True}
        assert not model.seen


def test_manual_edit_during_batch_does_not_count_as_generated(app, monkeypatch):
    class Interrupted(DayModel):
        def respond(self, *args, **kwargs):
            result = super().respond(*args, **kwargs)
            if result[0][0]["name"] == "update_itinerary":
                saved = client.post(path + "/activities", json=dict(
                    revision=trip["revision"], day=trip["start_date"], place=dict(name="Garden", category="Nature"),
                    duration_minutes=60))
                saved.raise_for_status()
            return result

    use(monkeypatch, Interrupted({1: "Cervejaria Ramiro"}), TwoPlaces())
    with TestClient(app) as client:
        trip = start_trip(client)
        path = "/api/v1/trips/" + trip["id"]
        done = plan_days(client, trip["id"], [1])[-1]
        assert done["days"] == {"1": False}
        assert done["outcomes"]["1"]["status"] == "failed"
        assert [a["place"]["name"] for a in client.get(path).json()["activities"]] == ["Garden"]


def test_a_held_change_can_be_applied_for_chosen_days_only(app, monkeypatch):
    with TestClient(app) as client:
        trip = start_trip(client)
        root = "/api/v1/trips/" + trip["id"]
        first, second = trip["start_date"], str(__import__("datetime").date.fromisoformat(trip["start_date"]) + __import__("datetime").timedelta(days=1))
        for day in (first, second):
            for name in ("Garden", "Tower"):
                trip = client.post(root + "/activities", json=dict(revision=trip["revision"], day=day, place=dict(name=f"{name} {day}", category="Nature"),
                                   duration_minutes=60, start_time="10:00" if name == "Garden" else "14:00")).json()
        clear = [add(None, day=1, action="clear_day", start=None), add(None, day=2, action="clear_day", start=None)]
        use(monkeypatch, FakeModel([call("update_itinerary", {"operations": clear})], [reply()]))
        held = ask(client, trip["id"], "Clear days 1 and 2")[-1]["message"]
        assert held["content"]["preview"]["status"] == "waiting"
        assert len(client.get(root).json()["activities"]) == 4
        none = client.post(f"{root}/assistant/messages/{held['id']}/apply", json={"revision": trip["revision"], "days": []})
        assert none.status_code == 422  # choosing no day is not a choice
        applied = client.post(f"{root}/assistant/messages/{held['id']}/apply", json={"revision": trip["revision"], "days": [first]})
        assert applied.status_code == 200, applied.text
        left = [(a["day"], a["place"]["name"]) for a in client.get(root).json()["activities"]]
        assert sorted(left) == [(second, f"Garden {second}"), (second, f"Tower {second}")]
        assert applied.json()["message"]["content"]["applied_days"] == [first]


def test_the_assistant_proposes_trip_changes_but_only_the_traveller_applies_them(app, monkeypatch):
    with TestClient(app) as client:
        trip = start_trip(client)
        root = "/api/v1/trips/" + trip["id"]
        budget = {"kind": "budget", "summary": "Set the budget to 1,500 EUR.", "start_date": None, "commitment": None,
                  "target": 1500, "currency": "EUR", "stages": None}
        booking = {"kind": "commitment", "summary": "Add the TAP flight.", "start_date": None, "target": None, "currency": None, "stages": None,
                   "commitment": {"kind": "transfer", "title": "TAP 123", "category": "flight", "departure_city": None, "arrival_city": None,
                                  "location": "", "notes": "", "start_day": "2027-05-10", "start_time": "09:00", "start_timezone": "Europe/Lisbon",
                                  "end_day": "2027-05-10", "end_time": "11:00", "end_timezone": "Europe/Lisbon"}}
        dates = booking | {"kind": "dates", "summary": "Start on 1 June.", "start_date": "2027-06-01", "commitment": None}
        use(monkeypatch, FakeModel([call("propose_trip_change", budget, "c1"), call("propose_trip_change", booking, "c2"),
                                    call("propose_trip_change", dates, "c3")], [reply("I proposed two changes.")]))
        answer = ask(client, trip["id"], "Set a 1500 euro budget and add my flight")[-1]["message"]
        proposed = {item["kind"]: item for item in answer["content"]["trip_changes"]}
        assert set(proposed) == {"budget", "commitment"}  # the dates one was refused: this trip has real dates
        assert client.get(root + "/budget").json()["target_minor"] is None  # nothing was applied
        assert client.get(root + "/commitments").json()["items"] == []
        base = root + "/assistant/messages/" + answer["id"] + "/changes/"
        revision = client.get(root).json()["revision"]
        done = client.post(base + proposed["budget"]["id"] + "/apply", json={"revision": revision})
        assert done.status_code == 200, done.text
        assert client.get(root + "/budget").json()["target_minor"] == 150000
        assert client.post(base + proposed["budget"]["id"] + "/apply", json={"revision": revision}).status_code == 404  # only once
        revision = client.get(root).json()["revision"]
        assert client.post(base + proposed["commitment"]["id"] + "/apply", json={"revision": revision}).status_code == 200
        assert [item["title"] for item in client.get(root + "/commitments").json()["items"]] == ["TAP 123"]


def test_a_held_change_can_leave_out_single_stops(app, monkeypatch):
    with TestClient(app) as client:
        trip = start_trip(client)
        root = "/api/v1/trips/" + trip["id"]
        for name, start in (("Garden", "10:00"), ("Tower", "14:00")):
            trip = client.post(root + "/activities", json=dict(revision=trip["revision"], day=trip["start_date"], place=dict(name=name, category="Nature"),
                               duration_minutes=60, start_time=start)).json()
        use(monkeypatch, FakeModel([call("update_itinerary", {"operations": [add(None, day=1, action="clear_day", start=None)]})], [reply()]))
        held = ask(client, trip["id"], "Clear day 1")[-1]["message"]
        removed = {item["name"]: item["id"] for day in held["content"]["review"]["days"] for item in day["removed"]}
        assert set(removed) == {"Garden", "Tower"}
        post = lambda body: client.post(f"{root}/assistant/messages/{held['id']}/apply", json={"revision": trip["revision"]} | body)
        assert post({"skip": ["not-a-stop"]}).status_code == 422
        done = post({"skip": [removed["Tower"]]})
        assert done.status_code == 200, done.text
        left = client.get(root).json()["activities"]
        assert [(a["place"]["name"], a["position"]) for a in left] == [("Tower", 0)]
        assert done.json()["message"]["content"]["left_out"] == [removed["Tower"]]
