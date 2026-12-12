import json
import re

from fastapi.testclient import TestClient

from tripweave import assistant, place_search, trip_outline

from test_assistant import FakeModel, add, app, ask, call, reply, start_trip, use  # noqa: F401 (app is a fixture)
from test_place_search import FakeProvider, RAW

# Two parts of Lisbon about 3 km apart, so the outline has two clear areas.
WEST, EAST = (38.697, -9.206), (38.712, -9.130)
SIGHTS = [("tower", "Belem Lookout", WEST, 4.6, 90_000), ("monastery", "River Monastery", WEST, 4.7, 60_000),
          ("garden", "West Garden", WEST, 4.4, 4_000), ("castle", "Hill Castle", EAST, 4.6, 120_000),
          ("cathedral", "Old Cathedral", EAST, 4.5, 30_000), ("viewpoint", "East Viewpoint", EAST, 4.8, 15_000),
          ("tiny", "Tiny Shrine", EAST, 5.0, 3)]


def raw(pid, name, at, rating, count, kind="tourist_attraction", offset=0):
    return RAW | {"id": pid, "displayName": {"text": name}, "primaryType": kind, "types": [kind],
                  "location": {"latitude": at[0] + offset * 0.001, "longitude": at[1]},
                  "rating": rating, "userRatingCount": count}


class Lisbon(FakeProvider):
    def __init__(self):
        self.queries = []

    def search(self, query, kind, center, radius, limit, timeout):
        self.queries.append(query)
        if query.startswith("Tram 28"):
            return [place_search.parse_place(raw("tram", "Tram 28 Ride", EAST, 4.3, 20_000, offset=3), None)]
        places = [raw(pid, name, at, rating, count, offset=index % 3) for index, (pid, name, at, rating, count) in enumerate(SIGHTS)]
        places.append(raw("lunch", "Lunch Spot", EAST, 4.9, 9_000, kind="restaurant"))
        return [place_search.parse_place(item, None) for item in places]


class Outliner:
    """Writes the outline from the places it is shown: the west area on day 1, the east on day 2."""
    name = "fake-outliner"

    def __init__(self):
        self.seen = None

    def respond(self, instructions, items, tools, force_reply, timeout):
        self.seen = items[-1]["content"]
        refs = dict((name, ref) for ref, name in re.findall(r"(P\d+) \| ([^|]+?) \|", self.seen))
        days = [{"day": 1, "title": "Belem: river and monuments", "area": "Belem", "theme": "Monuments by the river.",
                 "place_refs": [refs["Belem Lookout"], refs["River Monastery"], "P999"], "must_see": []},
                {"day": 2, "title": "Alfama: castle and views", "area": "Alfama", "theme": "Old streets and views.",
                 "place_refs": [refs["Hill Castle"], refs["River Monastery"]], "must_see": ["Tram 28"]},
                {"day": 9, "title": "Not a day", "area": "", "theme": "", "place_refs": [], "must_see": []}]
        outline = {"summary": "West on day 1, east on day 2.", "left_out": "Tiny Shrine: too few ratings.", "days": days}
        return [call("reply", outline)], assistant.Usage(input_tokens=500, output_tokens=200)


def stream(client, trip_id):
    response = client.post(f"/api/v1/trips/{trip_id}/assistant/outline")
    assert response.status_code == 200, response.text
    return [json.loads(line) for line in response.text.splitlines() if line]


def test_popularity_weighs_the_rating_by_how_many_people_rated_it():
    famous = place_search.parse_place(raw("a", "Famous", WEST, 4.6, 80_000), None)
    unknown = place_search.parse_place(raw("b", "Unknown", WEST, 5.0, 12), None)
    assert trip_outline.popularity(famous) > trip_outline.popularity(unknown)


def test_places_are_grouped_into_map_areas():
    points = [WEST, (WEST[0] + 0.002, WEST[1]), EAST, (EAST[0] + 0.002, EAST[1])]
    groups = trip_outline.areas(points, 2)
    assert groups[0] == groups[1] and groups[2] == groups[3] and groups[0] != groups[2]


def test_the_outline_keeps_real_days_and_uses_each_place_once():
    plan = trip_outline.clean({"summary": "s", "left_out": "", "days": [
        {"day": 2, "title": "", "area": "A", "theme": "t", "place_refs": ["P1", "P2", "P9"], "must_see": ["X", "Y", "Z", "W"]},
        {"day": 1, "title": "One", "area": "B", "theme": "", "place_refs": ["P2", "P3"], "must_see": []},
        {"day": 7, "title": "Out of range", "area": "", "theme": "", "place_refs": ["P3"], "must_see": []},
    ]}, 3, {"P1", "P2", "P3"})
    assert [day["day"] for day in plan["days"]] == [1, 2, 3]
    assert plan["days"][1]["place_refs"] == ["P1", "P2"] and plan["days"][1]["title"] == "Day 2"
    assert plan["days"][0]["place_refs"] == ["P3"]  # P2 already went to day 2, which came first in the reply
    assert plan["days"][1]["must_see"] == ["X", "Y", "Z"] and plan["days"][2]["place_refs"] == []


def test_outline_streams_places_then_saves_one_area_per_day(app, monkeypatch):
    places, model = Lisbon(), Outliner()
    use(monkeypatch, model, places)
    with TestClient(app) as client:
        trip = start_trip(client)
        events = stream(client, trip["id"])
        kinds = [event["type"] for event in events]
        assert kinds[0] == "user" and kinds[-1] == "message" and kinds.index("pool") < kinds.index("message")
        pool = next(event for event in events if event["type"] == "pool")
        names = [card["name"] for card in pool["places"]]
        assert "Lunch Spot" not in names and "Tiny Shrine" not in names  # meals come later; 3 ratings say too little
        assert names[0] == "Hill Castle" and pool["areas"] >= 2  # the most popular first
        # Searches ran per interest-free base query, each once, for the trip's city.
        assert len(places.queries) == len(trip_outline.BASE_QUERIES) + 1 and all("Lisbon" in q for q in places.queries)
        message = events[-1]["message"]["content"]
        days = message["outline"]["days"]
        assert [day["title"] for day in days] == ["Belem: river and monuments", "Alfama: castle and views", "Day 3"]
        assert days[0]["place_ids"] == ["tower", "monastery"]
        assert days[1]["place_ids"] == ["castle", "tram"]  # the monastery was taken; the missing must-see was found
        assert message["sections"][-1]["title"] == "Left out"
        assert "Hill Castle" in model.seen and "popularity" in model.seen


def test_a_day_request_gets_its_outline_and_planned_places(app, monkeypatch):
    use(monkeypatch, Outliner(), Lisbon())
    with TestClient(app) as client:
        trip = start_trip(client)
        stream(client, trip["id"])
        planner = FakeModel([call("get_itinerary", {})], [reply()])
        use(monkeypatch, planner, Lisbon())
        ask(client, trip["id"], "Plan day 2 of my 3-day trip to Lisbon")
        itinerary = json.loads(next(i["output"] for i in planner.seen[-1] if i.get("type") == "function_call_output"))
        day1, day2, _ = itinerary["days"]
        assert day1["outline"]["area"] == "Belem" and "planned_places" not in day1["outline"]
        assert [place["name"] for place in day2["outline"]["planned_places"]] == ["Hill Castle", "Tram 28 Ride"]


def test_outline_needs_live_place_search(app, monkeypatch):
    use(monkeypatch, Outliner(), None)
    with TestClient(app) as client:
        trip = start_trip(client)
        response = client.post(f"/api/v1/trips/{trip['id']}/assistant/outline")
        assert response.status_code == 503 and "Live place search is off" in response.json()["detail"]


def test_a_stop_far_from_the_rest_of_its_day_is_reported(app, monkeypatch):
    class Spread(FakeProvider):
        def search(self, *args):
            spots = [("a", "Near One", EAST, 0), ("b", "Near Two", EAST, 1), ("c", "Near Three", EAST, 2), ("d", "Far Away", WEST, 0)]
            return [place_search.parse_place(raw(pid, name, at, 4.5, 500, offset=offset), None) for pid, name, at, offset in spots]

    plan = [add("P1", start="09:00"), add("P2", start="11:00"), add("P3", start="14:00"), add("P4", start="16:00")]
    model = FakeModel([call("search_places", {"query": "sights", "kind": None, "destination": None})],
                      [call("update_itinerary", {"operations": plan})], [reply()], [reply()])
    use(monkeypatch, model, Spread())
    with TestClient(app) as client:
        trip = start_trip(client)
        ask(client, trip["id"], "Plan day 1")
        result = [json.loads(i["output"]) for i in model.seen[-1] if i.get("type") == "function_call_output"][1]
        assert result["applied"], result
        far, = result["area_checks"]
        assert far.startswith("Day 1: Far Away is 6.") and "km from the rest of the day" in far


def _request(text):
    turn = assistant.Turn(None, "trip", "actor", None)
    turn.request_text = text
    return turn


def test_a_request_names_its_days_in_any_common_way():
    days = [{"day": number, "stops": [] if number > 1 else [{"name": "x"}]} for number in range(1, 6)]
    for text, expected in [("Plan day 3 of my 5-day trip", {3}), ("Plan days 4 and 5", {4, 5}), ("Fill days 2-4", {2, 3, 4}),
                           ("Plan days 1, 3 and 5", {1, 3, 5}), ("Plan every day of my 1-day trip", {2}),
                           ("Day 4 of my 5-day trip is still empty. Plan day 4", {4}),
                           ("find a good ramen place near my hotel", set())]:
        assert assistant._requested_days(_request(text), days) == expected, text


def test_a_search_hit_must_be_the_sight_the_model_named():
    assert trip_outline._same_sight("Tram 28", "Tram 28 Ride")
    assert trip_outline._same_sight("Senso-ji Temple", "Sensō-ji")
    assert trip_outline._same_sight("Kiyomizu-dera", "Kiyomizu-dera Temple")
    assert not trip_outline._same_sight("Tram 28 Tokyo", "Tokyo Station")


def test_text_where_a_list_belongs_adds_nothing():
    plan = trip_outline.clean({"days": [{"day": 1, "place_refs": "P1", "must_see": "Tram 28"}]}, 1, {"P1"})
    assert plan["days"][0]["place_refs"] == [] and plan["days"][0]["must_see"] == []


def test_a_wrong_name_is_not_added_as_a_must_see(app, monkeypatch):
    class Wrong(Lisbon):
        def search(self, query, kind, center, radius, limit, timeout):
            if query.startswith("Tram 28"):
                return [place_search.parse_place(raw("station", "Central Station", EAST, 4.5, 9_000), None)]
            return super().search(query, kind, center, radius, limit, timeout)

    use(monkeypatch, Outliner(), Wrong())
    with TestClient(app) as client:
        trip = start_trip(client)
        days = stream(client, trip["id"])[-1]["message"]["content"]["outline"]["days"]
        assert days[1]["place_ids"] == ["castle"]


def test_an_outline_stops_applying_when_the_trip_changes(app, monkeypatch):
    use(monkeypatch, Outliner(), Lisbon())
    with TestClient(app) as client:
        trip = start_trip(client)
        stream(client, trip["id"])
        planner = FakeModel([call("get_itinerary", {})], [reply()])
        use(monkeypatch, planner, Lisbon())
        moved = client.put(f"/api/v1/trips/{trip['id']}", json=dict(name=trip["name"], destinations=["Lisbon"], start_date="2027-06-01",
                                                               end_date="2027-06-03", timezone="Europe/Lisbon", revision=trip["revision"]))
        assert moved.status_code == 200, moved.text
        ask(client, trip["id"], "Plan day 2 of my 3-day trip to Lisbon")
        itinerary = json.loads(next(i["output"] for i in planner.seen[-1] if i.get("type") == "function_call_output"))
        assert all("outline" not in day for day in itinerary["days"])


def test_an_outline_place_is_not_looked_up_without_live_search():
    place_search._cards.put(("cached",), place_search.parse_place(raw("cached", "Cached Place", WEST, 4.5, 900), None))
    turn = assistant.Turn(None, "trip", "actor", None)
    assert assistant._outline_place(turn, "cached") is None


def test_an_unrelated_question_gets_no_planned_places(app, monkeypatch):
    use(monkeypatch, Outliner(), Lisbon())
    with TestClient(app) as client:
        trip = start_trip(client)
        stream(client, trip["id"])
        planner = FakeModel([call("get_itinerary", {})], [reply()])
        use(monkeypatch, planner, Lisbon())
        ask(client, trip["id"], "find a good ramen place near my hotel")
        itinerary = json.loads(next(i["output"] for i in planner.seen[-1] if i.get("type") == "function_call_output"))
        assert all("planned_places" not in day.get("outline", {}) for day in itinerary["days"])
