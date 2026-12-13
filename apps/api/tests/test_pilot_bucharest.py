"""The brief's acceptance trip, end to end through the API with a scripted model and fake places (no network, no cost).

It checks what TripWeave controls: the request is read right, the trip keeps the request, Friday's rules reach the model,
a museum or an evening stop saved on Friday is reported, the server adds nothing to Friday's free evening, and a
balanced day still gets its evening. What the live model would choose is not tested here."""

import json
from uuid import uuid4

from fastapi.testclient import TestClient

from tripweave import place_search, trip_prompt

from test_assistant import FakeModel, app, call, reply, use  # noqa: F401 (app is a fixture)
from test_place_search import FakeProvider
from test_trip_outline import raw

BUCHAREST = (44.4268, 26.1025)
REQUEST = ("I am traveling to Bucharest for six days with three friends. We enjoy Christmas markets, restaurants and "
           "shopping. We want a balanced trip, but Friday should be mostly shopping and relaxing. We don't want museums "
           "on Friday and we prefer to leave the evening free.")
PLACES = [("lipscani", "Lipscani Shops", "store"), ("victoriei", "Calea Victoriei Boutiques", "store"),
          ("unirea", "Unirea Shopping Center", "shopping_mall"), ("caru", "Caru' cu Bere", "restaurant"),
          ("art", "National Museum of Art of Romania", "museum"), ("club", "Control Club", "night_club"),
          ("park", "Cismigiu Gardens", "park"), ("market", "Bucharest Christmas Market", "tourist_attraction")]


class Bucharest(FakeProvider):
    def search(self, query, kind, center, radius, limit, timeout):
        return [place_search.parse_place(raw(pid, name, BUCHAREST, 4.5, 8_000, kind=google, offset=index), None)
                for index, (pid, name, google) in enumerate(PLACES)]


def op(ref, day, start, minutes):
    return {"action": "add", "day": day, "place_ref": ref, "activity_id": None, "position": None,
            "start_time": start, "duration_minutes": minutes, "notes": None}


def create(client: TestClient) -> dict:
    brief = trip_prompt.interpret(trip_prompt.PromptRequest(prompt=REQUEST))
    assert (brief.travelers, brief.pace, brief.duration_days) == (4, "balanced", 6)
    assert brief.interests == ["Food", "Shopping"] and brief.themes == ["Christmas markets"]
    data = {"name": "Bucharest trip", "request_key": str(uuid4()), "start_date": "2027-12-08", "end_date": "2027-12-13",
            "destinations": [{"name": "Bucharest", "days": 6, "timezone": "Europe/Bucharest"}],
            "brief": {"pace": brief.pace, "travelers": brief.travelers, "interests": brief.interests, "notes": REQUEST},
            "preferences": {"pace": brief.pace, "interests": brief.interests, "themes": brief.themes}, "generate": False}
    created = client.post("/api/v1/trips/from-brief", json=data)
    assert created.status_code in (201, 202), created.text
    return created.json()


def test_friday_stays_a_shopping_and_rest_day_with_a_free_evening(app, monkeypatch):
    search = call("search_places", {"query": "shopping", "kind": None, "destination": None})
    # The model's first save of Friday (day 3) breaks two of the traveller's wishes: a museum, and a club at 21:00.
    friday = [op("P1", 3, "10:30", 90), op("P4", 3, "12:30", 75), op("P2", 3, "14:15", 120), op("P5", 3, "16:30", 60),
              op("P6", 3, "21:00", 120)]
    model = FakeModel([call("get_itinerary", {})], [search], [call("update_itinerary", {"operations": friday})],
                      [reply()], [reply()])
    use(monkeypatch, model, Bucharest())
    with TestClient(app) as client:
        assert client.post("/api/v1/auth/guest").status_code == 201
        trip = create(client)
        events = client.post(f"/api/v1/trips/{trip['id']}/assistant/messages", json={"text": "Plan Friday"})
        assert events.status_code == 200, events.text
        outputs = [json.loads(item["output"]) for round_ in model.seen for item in round_ if item.get("type") == "function_call_output"]

        itinerary = outputs[0]
        friday_rules = next(day for day in itinerary["days"] if day["weekday"] == "Friday")["plan_rules"]
        thursday_rules = next(day for day in itinerary["days"] if day["weekday"] == "Thursday")["plan_rules"]
        assert friday_rules["evening"] == "free" and friday_rules["avoid"] == ["museums"] and friday_rules["max_shops"] is None
        assert thursday_rules["evening"] == "after_dinner" and thursday_rules["max_shops"] == 2
        assert itinerary["trip"]["traveller_wishes"] == ["Friday: mostly rest and shopping, no museums, evening kept free"]

        saved = next(output for output in outputs if "applied" in output)
        wishes = " ".join(saved.get("wish_checks", []))
        assert "National Museum of Art of Romania" in wishes and "no museums" in wishes
        assert "Control Club" in wishes and "evening free" in wishes
        assert not saved.get("balance_checks")  # three shops on the shopping day are the plan, not a mistake
        assert not any("before the evening has started" in line for line in json.dumps(saved).split('"'))

        final = client.get(f"/api/v1/trips/{trip['id']}").json()
        friday_stops = [row for row in final["activities"] if row["day"] == "2027-12-10"]
        added_by_server = {row["place"]["name"] for row in friday_stops} - {name for _, name, _ in PLACES}
        assert not added_by_server  # the server filled nothing on its own
        message = json.loads(events.text.splitlines()[-1])["message"]["content"]
        assert not any("evening stop" in change for change in message["changes"])
