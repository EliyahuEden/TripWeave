import pytest
import json
from datetime import date

from tripweave import assistant, assistant_update, day_checks, place_search, trip_outline

from test_assistant import FakeModel, add, app, ask, call, reply, start_trip, use  # noqa: F401 (app is a fixture)
from test_place_search import FakeProvider
from test_trip_outline import EAST, raw


def stop(name, start, minutes=60, category="Sightseeing"):
    return {"name": name, "category": category, "start_time": start, "duration_minutes": minutes}


def day(number, *stops, sunset=None):
    return {"day": number, "stops": list(stops), **({"sunset": sunset} if sunset else {})}


def test_sunset_is_computed_for_the_place_and_date():
    assert day_checks.sunset(35.68, 139.76, date(2027, 12, 3), "Asia/Tokyo") in {"16:27", "16:28", "16:29", "16:30"}
    assert day_checks.sunset(35.68, 139.76, date(2027, 6, 21), "Asia/Tokyo") in {"18:58", "18:59", "19:00"}
    assert day_checks.sunset(38.72, -9.14, date(2027, 5, 11), "Europe/Lisbon").startswith("20:")
    assert day_checks.sunset(78.0, 15.0, date(2027, 6, 21), "UTC") is None  # the sun does not set


def test_night_places_and_viewpoints_are_kept_to_their_time_of_day():
    days = [day(1, stop("Kabukicho", "13:30"), stop("Omoide Yokocho Memory Lane", "14:45"), stop("Tokyo Tower", "09:00", 90),
                stop("Shibuya Sky", "16:00", 90), stop("Tokyo Tower Foot Town 2F", "10:40", 45, "Shopping"),
                stop("Kabukicho Ramen", "13:00", 60, "Food"), stop("Golden Gai", "19:30"), sunset="16:28")]
    found = day_checks.time_checks(days, {1})
    assert len(found) == 3
    assert any("Kabukicho" in line and "after dinner" in line for line in found)
    assert any("Omoide Yokocho" in line for line in found)
    assert any("Tokyo Tower is at 09:00" in line and "sunset about 16:28" in line for line in found)
    assert day_checks.time_checks(days, {2}) == []  # only the days just saved


def test_a_full_day_must_run_into_the_evening():
    early = day(1, stop("A", "08:30"), stop("B", "10:30"), stop("C", "13:30"), stop("Dinner", "17:30", 90, "Food"))
    late = day(2, stop("A", "09:00"), stop("B", "11:00"), stop("C", "14:00"), stop("Night walk", "20:00", 90),
               stop("Hotel", "22:30", 30, "Stay"))
    light = day(3, stop("A", "09:00"), stop("B", "11:00"))
    found = day_checks.early_finish([early, late, light], relaxed=False)
    assert len(found) == 1 and found[0].startswith("Day 1 ends at 19:00") and "after dinner" in found[0]
    after_dinner = day(4, stop("A", "09:00"), stop("B", "11:00"), stop("C", "14:00"), stop("Dinner", "18:15", 90, "Food"))
    assert day_checks.early_finish([after_dinner], relaxed=True) == []  # a relaxed day may end after dinner


def test_observation_decks_are_capped_across_the_trip():
    days = [day(1, stop("Tokyo Skytree", "15:00")), day(2, stop("Shibuya Sky", "16:00")), day(3, stop("Tokyo Tower", "16:00")),
            day(4, stop("South Observation Deck, Tokyo Metropolitan Government Building", "16:00")), day(5, stop("Ueno Park", "10:00"))]
    found = day_checks.deck_checks(days, {1, 2, 3, 4, 5})
    assert len(found) == 2 and found[0].startswith("Day 3: Tokyo Tower is observation deck 3")
    assert day_checks.deck_checks(days, {1, 2}) == []


def test_weak_stops_and_shopping_corridors_are_named():
    assert day_checks.weak_stop("Tokyo Tower Foot Town 2F", {"category": "Shopping", "rating": 4.1, "rating_count": 58}) \
        .endswith("skip it unless the traveller asked for it")
    assert "4.1 from 58 ratings" in day_checks.weak_stop("Small Hall", {"category": "Culture", "rating": 4.1, "rating_count": 58})
    assert day_checks.weak_stop("Torie Kuromon", {"category": "Food", "rating": 4.4, "rating_count": 242}) is None
    assert day_checks.weak_stop("Cafe", {"category": "Food", "rating": 3.7, "rating_count": 128})
    assert day_checks.weak_stop("Kabukicho", {"category": "Sightseeing", "rating": None, "rating_count": None}) is None
    assert day_checks.weak_stop("Hotel Okura", {"category": "Stay", "rating": 3.0, "rating_count": 5}) is None


def test_a_gate_beside_its_sight_is_one_visit():
    places = [{"name": "Sensō-ji", "category": "Sightseeing", "latitude": 35.7148, "longitude": 139.7967},
              {"name": "Kaminarimon Gate", "category": "Sightseeing", "latitude": 35.7111, "longitude": 139.7964},
              {"name": "Tokyo Skytree", "category": "Sightseeing", "latitude": 35.7101, "longitude": 139.8107}]
    found = day_checks.same_visit(places)
    assert len(found) == 1 and "Kaminarimon Gate is next to Sensō-ji" in found[0]


def test_timed_ticket_places_are_named():
    found = day_checks.book_ahead(["teamLab Borderless: MORI Building DIGITAL ART MUSEUM", "Ueno Park", "Shibuya Sky"])
    assert [line.split(" often")[0] for line in found] == ["teamLab Borderless: MORI Building DIGITAL ART MUSEUM", "Shibuya Sky"]


def test_the_same_dish_is_reported_within_two_days():
    def lunch(name):
        return stop(name, "12:30", 60, "Food")
    days = [{"day": 1, "stops": [lunch("Sushi Daiwa")]}, {"day": 2, "stops": [lunch("Tonkatsu Maisen")]},
            {"day": 3, "stops": [lunch("Sushi Zanmai")]}, {"day": 4, "stops": [lunch("Ramen Ichiran")]}]
    found = assistant._repeated_dishes(days, {1, 2, 3, 4})
    assert len(found) == 1 and "Day 1 has sushi" in found[0] and "day 3" in found[0]


def pool_place(pid, name, category, at=EAST, rating=4.5, count=5000, offset=0):
    return place_search.parse_place(raw(pid, name, at, rating, count, offset=offset) | {"primaryType": "tourist_attraction"}, None) \
        .model_copy(update={"category": category})


def test_every_interest_gets_a_pick_even_when_the_model_missed_it():
    pool = {"P1": pool_place("a", "Old Castle", "Sightseeing"), "P2": pool_place("b", "Ginza Shopping District", "Shopping", offset=4),
            "P3": pool_place("c", "Fish Market", "Shopping", offset=2), "P4": pool_place("d", "Lone Garden", "Nature", offset=40)}
    plan = {"days": [{"day": 1, "place_refs": ["P1"]}, {"day": 2, "place_refs": ["P4"]}]}
    added = trip_outline.cover_interests(plan, pool, ["Sightseeing", "Shopping", "Food", "Shopping"])
    assert added == ["Shopping", "Food"]
    assert "P2" in plan["days"][0]["place_refs"] and "P3" in plan["days"][0]["place_refs"]  # nearest day to the east side


def test_saving_a_day_reports_wrong_times_thin_places_and_tickets(app, monkeypatch):
    class Night(FakeProvider):
        def search(self, *args):
            return [place_search.parse_place(item, None) for item in [
                raw("a", "Kabukicho Nightlife Street", EAST, 4.3, 9_000), raw("b", "teamLab Borderless", EAST, 4.6, 30_000, offset=1),
                raw("c", "Tiny Corner Shop", EAST, 4.2, 150, offset=2)]]

    plan = [add("P1", start="13:30"), add("P2", start="15:00"), add("P3", start="17:00")]
    model = FakeModel([call("search_places", {"query": "sights", "kind": None, "destination": None})],
                      [call("update_itinerary", {"operations": plan})], [reply()], [reply()])
    use(monkeypatch, model, Night())
    with app_client(app) as client:
        trip = start_trip(client)
        ask(client, trip["id"], "Plan day 1")
        result = [json.loads(i["output"]) for i in model.seen[-1] if i.get("type") == "function_call_output"][1]
        assert result["applied"], result
        # The night street is moved by code, not left for the model to fix: after dark, no longer at 13:30.
        assert any(line.startswith("Moved Kabukicho Nightlife Street to 2") and line.endswith("after dinner")
                   for line in result["moved_by_the_server"]), result
        saved = client.get(f"/api/v1/trips/{trip['id']}").json()["activities"]
        assert next(row["start_time"] for row in saved if row["place"]["name"] == "Kabukicho Nightlife Street") >= "20:00:00"
        assert any("Tiny Corner Shop" in line for line in result["weak_stops"])
        assert any(line.startswith("teamLab Borderless often sells timed tickets") for line in result["book_ahead"])


def app_client(app):
    from fastapi.testclient import TestClient
    return TestClient(app)


def test_a_hotel_is_the_last_stop_of_its_day():
    wrong = day(1, stop("Temple", "09:00"), stop("Asakusa View Hotel", "20:30", 30, "Stay"), stop("Cabaret", "21:10", 60, "Food"))
    right = day(2, stop("Temple", "09:00"), stop("Hotel", "22:00", 30, "Stay"))
    found = day_checks.hotel_last([wrong, right], {1, 2})
    assert len(found) == 1 and "Asakusa View Hotel is at 20:30" in found[0] and "22:00" in found[0]


def test_a_day_of_shops_is_reported():
    shops = day(1, *[stop(f"Mall {n}", f"{9 + n}:00", 45, "Shopping") for n in range(3)], stop("Park", "15:00", 60, "Nature"),
                stop("Lunch", "12:00", 60, "Food"))
    found = day_checks.balance_checks([shops], {1})
    assert len(found) == 1 and "3 shopping stops" in found[0]
    thin = day(2, stop("Park", "09:00", 60, "Nature"), stop("Mall", "10:00", 45, "Shopping"), stop("Lunch", "12:00", 60, "Food"),
               stop("Cafe", "14:00", 40, "Food"), stop("Dinner", "18:00", 75, "Food"))
    assert "only 1 sights" in day_checks.balance_checks([thin], {2})[0]


def test_sky_lobbies_and_sky_views_count_as_observation_decks():
    for name in ("Caretta Shiodome Sky View", "Shibuya Hikarie Sky Lobby", "Tokyo Skytree", "Tokyo Tower"):
        assert day_checks.is_view_deck(name), name
    for name in ("Tokyo Tower Foot Town 2F", "Sky Garden Cafe", "Ueno Park"):
        assert not day_checks.is_view_deck(name), name


def test_a_check_is_shown_once_per_turn():
    turn = assistant.Turn(None, "trip", "actor", None)
    assert assistant._fresh(turn, ["a", "b"]) == ["a", "b"]
    assert assistant._fresh(turn, ["b", "c"]) == ["c"]
    assert assistant._fresh(turn, ["a"]) == []


def test_a_day_with_an_outline_gets_its_pacing_and_a_missing_planned_place_is_reported(app, monkeypatch):
    from test_trip_outline import Lisbon, Outliner, stream
    use(monkeypatch, Outliner(), Lisbon())
    with app_client(app) as client:
        trip = start_trip(client)
        stream(client, trip["id"])
        model = FakeModel([call("get_itinerary", {})], [call("search_places", {"query": "sights", "kind": None, "destination": None})],
                          [call("update_itinerary", {"operations": [add("P3", day=2, start="09:00")]})], [reply()])
        use(monkeypatch, model, Lisbon())
        ask(client, trip["id"], "Plan day 2 of my 3-day trip to Lisbon")
        outputs = [json.loads(i["output"]) for i in model.seen[-1] if i.get("type") == "function_call_output"]
        pacing = outputs[0]["days"][1]["outline"]["pacing"]
        assert pacing["dinner"] == "18:30-19:30" and pacing["start"] == "08:30-09:00"
        assert pacing["sunset"] and "so the view covers sunset" in pacing["viewpoint"]
        assert "after_dinner_stop" in pacing and "pacing" not in outputs[0]["days"][0]["outline"]
        saved = outputs[2]
        assert saved["applied"], saved
        assert any("the trip outline planned Hill Castle" in line for line in saved.get("outline_checks", [])), saved


def test_a_full_day_with_an_empty_morning_or_a_long_hole_is_reported():
    late = day(1, stop("Food Court", "11:30", 60, "Food"), stop("Market", "13:10"), stop("Garden", "15:00"), stop("Tower", "19:55"))
    found = day_checks.holes([late, day(2, stop("A", "11:30"), stop("B", "13:00"))])
    assert any(line.startswith("Day 1 starts with Food Court at 11:30") for line in found)
    assert any("Day 1 has 3 h 55 min with nothing between Garden and Tower" in line for line in found)
    assert not any(line.startswith("Day 2") for line in found)  # a light day isn't a full one


def test_the_reply_is_sent_back_once_while_a_saved_day_still_ends_early(app, monkeypatch):
    class Four(FakeProvider):
        def search(self, *args):
            return [place_search.parse_place(raw(f"p{n}", f"Garden {n}", EAST, 4.5, 5_000, offset=n), None) for n in range(4)]

    plan = [add("P1", start="09:00"), add("P2", start="10:30"), add("P3", start="12:00"), add("P4", start="13:30")]
    model = FakeModel([call("search_places", {"query": "gardens", "kind": None, "destination": None})],
                      [call("update_itinerary", {"operations": plan})], [reply("Done.")], [reply("Fixed.")])
    use(monkeypatch, model, Four())
    with app_client(app) as client:
        trip = start_trip(client)
        message = ask(client, trip["id"], "Plan day 1")[-1]["message"]["content"]
        outputs = [json.loads(i["output"]) for i in model.seen[-1] if i.get("type") == "function_call_output"]
        gate = outputs[2]
        assert gate["ok"] is False and any(line.startswith("Day 1 ends at") for line in gate["not_done"])
        assert message["text"] == "Fixed."  # the second reply is the one that counts


def test_repairs_put_night_decks_and_hotels_where_they_belong():
    days = {"day": 1, "sunset": "16:28", "stops": [
        {"activity_id": "a", "name": "Meiji Jingu", "category": "Sightseeing", "start_time": "09:00", "duration_minutes": 90},
        {"activity_id": "b", "name": "Shibuya Sky", "category": "Nature", "start_time": "09:30", "duration_minutes": 60},
        {"activity_id": "c", "name": "Lunch", "category": "Food", "start_time": "12:00", "duration_minutes": 60},
        {"activity_id": "d", "name": "Kabukicho", "category": "Sightseeing", "start_time": "13:30", "duration_minutes": 45},
        {"activity_id": "e", "name": "Soba dinner", "category": "Food", "start_time": "18:30", "duration_minutes": 75},
        {"activity_id": "f", "name": "Granbell Hotel", "category": "Stay", "start_time": "20:30", "duration_minutes": 30},
        {"activity_id": "g", "name": "Tokyo Tower", "category": "Nature", "start_time": "10:00", "duration_minutes": 60, "locked": True}]}
    moves = {move["activity_id"]: move["start_time"] for move in day_checks.repairs(days)}
    assert "a" not in moves and "c" not in moves and "e" not in moves
    assert "14:55" <= moves["b"] <= "16:00"       # the deck lands in the hours before sunset
    assert moves["d"] >= "19:45"                  # the night street comes after dinner (it ends 19:45)
    assert moves["f"] == "22:00"                  # the hotel is the last stop
    assert "g" not in moves                       # a locked stop is never moved


def test_a_second_hotel_in_the_same_city_is_refused(app, monkeypatch):
    class Hotels(FakeProvider):
        def search(self, query, kind, center, radius, limit, timeout):
            return [place_search.parse_place(raw("h1", "Granbell Hotel", EAST, 4.4, 3_000, kind="lodging"), None),
                    place_search.parse_place(raw("h2", "Tobu Hotel", EAST, 4.5, 1_400, kind="lodging", offset=2), None)]

    search = [call("search_places", {"query": "hotel", "kind": "hotel", "destination": None})]
    first = FakeModel(search, [call("update_itinerary", {"operations": [add("P1", day=1, start="22:00")]})], [reply()], [reply()])
    second = FakeModel(search, [call("update_itinerary", {"operations": [add("P2", day=2, start="22:00")]})], [reply()], [reply()])
    use(monkeypatch, first, Hotels())
    with app_client(app) as client:
        trip = start_trip(client)
        ask(client, trip["id"], "Plan day 1 and add a hotel")
        use(monkeypatch, second, Hotels())
        ask(client, trip["id"], "Plan day 2 and add a hotel")
        outputs = [json.loads(i["output"]) for i in second.seen[-1] if i.get("type") == "function_call_output"]
        assert outputs[1]["applied"] is False and "already has a place to stay" in outputs[1]["error"]


def card(name, rating=4.6, count=5000, category="Sightseeing", at=EAST, offset=0):
    return {"name": name, "rating": rating, "rating_count": count, "category": category,
            "latitude": at[0] + offset * 0.001, "longitude": at[1], "provider_id": name}


def test_observation_decks_are_capped_inside_the_outline():
    cards = {"P1": card("Tokyo Skytree", count=90_000), "P2": card("Tokyo Tower", count=60_000), "P3": card("Shibuya Sky", count=30_000),
             "P4": card("Old Garden")}
    plan = {"days": [{"day": 1, "place_refs": ["P1", "P4"]}, {"day": 2, "place_refs": ["P2"]}, {"day": 3, "place_refs": ["P3"]}]}
    dropped = trip_outline.cap_decks(plan, cards)
    assert dropped == ["Shibuya Sky"]  # the cap for 3 days is 2; the least popular deck goes
    assert plan["days"][2]["place_refs"] == [] and plan["days"][0]["place_refs"] == ["P1", "P4"]


def test_each_day_gets_spare_places_that_are_near_and_worth_it():
    pool = {"P1": pool_place("a", "Old Castle", "Sightseeing"), "P2": pool_place("b", "Quiet Garden", "Nature", offset=2),
            "P3": pool_place("c", "Far Park", "Nature", offset=40), "P4": pool_place("d", "Sky Deck", "Nature", offset=1),
            "P5": pool_place("e", "Tiny Shrine", "Culture", count=20, offset=1)}
    plan = {"days": [{"day": 1, "place_refs": ["P1"]}, {"day": 2, "place_refs": []}]}
    trip_outline.add_spares(plan, pool)
    assert plan["days"][0]["spare_refs"] == ["P2"]  # not the far park, the deck or the thin shrine
    assert plan["days"][1]["spare_refs"] == []


def test_a_mall_is_not_a_shopping_district():
    mall = pool_place("a", "Shibuya Parco Mall", "Shopping")
    street = pool_place("b", "Takeshita Street", "Shopping", offset=1)
    assert not trip_outline.covers(mall, "Shopping") and trip_outline.covers(street, "Shopping")
    plan = {"days": [{"day": 1, "place_refs": ["P1"]}]}
    assert trip_outline.uncovered(plan, {"P1": mall}, ["Shopping", "Sightseeing"]) == ["Shopping"]


def test_an_interest_without_a_pick_is_searched_by_name(monkeypatch):
    from tripweave import provider_budget

    class Districts(FakeProvider):
        def __init__(self):
            self.queries = []

        def search(self, query, kind, center, radius, limit, timeout):
            self.queries.append(query)
            return [place_search.parse_place(raw("g", "Ginza Shopping Street", EAST, 4.6, 40_000, offset=1), None)
                    .model_copy(update={"category": "Shopping"})]

    monkeypatch.setattr(provider_budget, "reserve", lambda *args, **kwargs: None)
    provider = Districts()
    turn = assistant.Turn(None, "t", "a", provider)
    near = turn.remember({"name": "Old Castle", "latitude": EAST[0], "longitude": EAST[1], "provider_id": "castle", "kind": "attraction"},
                         assistant.itinerary_edits.PlaceRef(name="Old Castle", kind="attraction", latitude=EAST[0], longitude=EAST[1]))
    plan = {"days": [{"day": 1, "place_refs": [near]}]}
    trip = {"trip": {"preferences": {"interests": ["Shopping"]}}, "days": [{"day": 1, "city": "Lisbon"}]}
    added = trip_outline.seed_interests(turn, plan, {}, trip, None)
    assert added == ["Shopping"] and any("famous shopping district" in q for q in provider.queries)
    assert len(plan["days"][0]["place_refs"]) == 2


def test_old_tool_results_are_shrunk_but_the_recent_ones_are_not():
    long_place = {"ref": "P1", "name": "Garden", "category": "Nature", "rating": 4.6, "reviews": 900, "lat": 1.0, "lng": 2.0,
                  "summary": "x" * 400, "hours": ["Mon 9-5"] * 7, "address": "y" * 200}
    search = json.dumps({"live_search": True, "places": [long_place] * 8})
    itinerary = json.dumps({"trip": {"name": "T"}, "days": [{"day": 1, "date": "2027-12-01", "city": "Tokyo", "stops": [{"name": "a", "category": "Food", "start_time": "09:00", "notes": "x" * 30}] * 40,
                                                             "outline": {"planned_places": [{"ref": "P2", "name": "Castle"}]}}]})
    items = [{"type": "function_call_output", "call_id": "1", "output": search},
             {"type": "function_call_output", "call_id": "2", "output": itinerary}]
    items += [{"role": "user", "content": "x"}] * 7 + [{"type": "function_call_output", "call_id": "3", "output": search}]
    assistant._shrink_items(items)
    first, second = json.loads(items[0]["output"]), json.loads(items[1]["output"])
    assert first["places"][0] == {"ref": "P1", "name": "Garden", "category": "Nature", "rating": 4.6, "reviews": 900, "lat": 1.0, "lng": 2.0}
    assert "stops" not in second["days"][0] and second["days"][0]["outline"]["planned_places"][0]["ref"] == "P2"
    assert items[-1]["output"] == search  # the latest round stays whole


def test_a_long_gap_is_filled_with_a_nearby_sight_when_the_model_leaves_it(app, monkeypatch):
    class Gardens(FakeProvider):
        def search(self, query, kind, center, radius, limit, timeout):
            if query.startswith("top rated"):
                return [place_search.parse_place(raw("fill", "Sunset Park", EAST, 4.6, 8_000, offset=1), None),
                        place_search.parse_place(raw("thin", "Little Yard", EAST, 4.8, 15, offset=1), None)]
            return [place_search.parse_place(raw(f"p{n}", f"Garden {n}", EAST, 4.5, 5_000, offset=n), None) for n in range(4)]

    plan = [add("P1", start="09:00"), add("P2", start="10:30"), add("P3", start="12:00"), add("P4", start="17:30")]
    model = FakeModel([call("search_places", {"query": "gardens", "kind": None, "destination": None})],
                      [call("update_itinerary", {"operations": plan})], [reply("Done.")], [reply("Done.")])
    use(monkeypatch, model, Gardens())
    with app_client(app) as client:
        trip = start_trip(client)
        events = ask(client, trip["id"], "Plan day 1")
        saved = client.get(f"/api/v1/trips/{trip['id']}").json()["activities"]
        filler = next(row for row in saved if row["place"]["name"] == "Sunset Park")
        assert "13:30" <= filler["start_time"] <= "16:00" and filler["duration_minutes"] >= 45
        assert not any(row["place"]["name"] == "Little Yard" for row in saved)  # too few ratings to be worth the time
        message = events[-1]["message"]["content"]
        assert any(line.startswith("Added Sunset Park to day 1 to fill a long gap") for line in message["changes"])
        assert any(event["type"] == "itinerary" and any("Sunset Park" in c for c in event["changes"]) for event in events)


def test_free_time_requests_are_left_alone(app, monkeypatch):
    class Gardens(FakeProvider):
        def search(self, *args):
            return [place_search.parse_place(raw(f"p{n}", f"Garden {n}", EAST, 4.5, 5_000, offset=n), None) for n in range(4)]

    plan = [add("P1", start="09:00"), add("P2", start="10:30"), add("P3", start="12:00"), add("P4", start="17:30")]
    model = FakeModel([call("search_places", {"query": "gardens", "kind": None, "destination": None})],
                      [call("update_itinerary", {"operations": plan})], [reply("Done.")], [reply("Done.")])
    use(monkeypatch, model, Gardens())
    with app_client(app) as client:
        trip = start_trip(client)
        ask(client, trip["id"], "Plan day 1 with free time in the afternoon")
        saved = client.get(f"/api/v1/trips/{trip['id']}").json()["activities"]
        assert len(saved) == 4


def test_gates_and_corridors_are_never_a_filler_or_spare():
    center = (EAST[0], EAST[1])
    taken = (set(), set())
    assert not assistant._usable_for_hole(card("Kaminarimon Gate"), center, taken, False)
    assert assistant._usable_for_hole(card("Hamarikyu Gardens"), center, taken, False)
    assert "corridor" in day_checks.weak_stop("Ginza Corridor Street", card("Ginza Corridor Street", count=189))


def test_a_deck_over_the_cap_or_a_second_on_one_day_is_refused_unless_named(app, monkeypatch):
    class Decks(FakeProvider):
        def search(self, *args):
            return [place_search.parse_place(raw(pid, name, EAST, 4.6, 20_000, offset=i), None)
                    for i, (pid, name) in enumerate([("a", "Tokyo Skytree"), ("b", "Tokyo Tower"), ("c", "Shibuya Sky")])]

    search = call("search_places", {"query": "views", "kind": None, "destination": None})

    def run(text, *calls):
        model = FakeModel([search], *[[call("update_itinerary", {"operations": ops})] for ops in calls], [reply()], [reply()])
        use(monkeypatch, model, Decks())
        with app_client(app) as client:
            trip = start_trip(client)
            ask(client, trip["id"], text)
            return [json.loads(i["output"]) for i in model.seen[-1] if i.get("type") == "function_call_output"][1:len(calls) + 1]

    one_a_day = [[add("P1", day=1, start="15:00")], [add("P2", day=2, start="15:00")], [add("P3", day=3, start="15:00")]]
    results = run("Plan my days", *one_a_day)
    assert results[0]["applied"] and results[1]["applied"]
    assert results[2]["applied"] is False and "observation deck 3" in results[2]["error"], results[2]
    same_day = run("Plan day 1", [add("P1", day=1, start="12:00")], [add("P2", day=1, start="16:00")])
    assert same_day[1]["applied"] is False and "second view on the same day" in same_day[1]["error"]
    named = run("Add Tokyo Skytree, Tokyo Tower and Shibuya Sky", *one_a_day)
    assert all(result["applied"] for result in named), named


def test_malls_tours_and_unrated_places_are_not_fillers():
    center, taken = (EAST[0], EAST[1]), (set(), set())
    for name in ("Roppongi Hills", "Ninja Food Tours", "LUMINE Shinjuku"):
        assert not assistant._usable_for_hole(card(name), center, taken, False), name
    assert not assistant._usable_for_hole(card("Quiet Shrine") | {"rating_count": None}, center, taken, False)
    assert assistant._usable_for_hole(card("Quiet Shrine"), center, taken, False)


def test_a_mall_as_the_shopping_pick_and_a_fourth_meal_are_refused(app, monkeypatch):
    class Shops(FakeProvider):
        def search(self, *args):
            return [place_search.parse_place(raw("m", "LUMINE Shinjuku", EAST, 3.8, 3_000), None).model_copy(update={"category": "Shopping"}),
                    place_search.parse_place(raw("s", "Takeshita Street", EAST, 4.4, 9_000, offset=1), None).model_copy(update={"category": "Shopping"})]

    search = call("search_places", {"query": "shopping", "kind": None, "destination": None})
    model = FakeModel([search], [call("update_itinerary", {"operations": [add("P1", start="13:00")]})],
                      [call("update_itinerary", {"operations": [add("P2", start="13:00")]})], [reply()], [reply()])
    use(monkeypatch, model, Shops())
    with app_client(app) as client:
        trip = start_trip(client)
        ask(client, trip["id"], "Plan day 1 shopping")
        _, mall, street, *_ = [json.loads(i["output"]) for i in model.seen[-1] if i.get("type") == "function_call_output"]
        assert mall["applied"] is False and "not a shopping district" in mall["error"]
        assert street["applied"] is True


def test_one_refused_stop_is_left_out_and_the_rest_of_the_day_is_saved(app, monkeypatch):
    class Shops(FakeProvider):
        def search(self, *args):
            return [place_search.parse_place(raw("m", "LUMINE Shinjuku", EAST, 3.8, 3_000), None).model_copy(update={"category": "Shopping"}),
                    place_search.parse_place(raw("s", "Takeshita Street", EAST, 4.4, 9_000, offset=1), None).model_copy(update={"category": "Shopping"})]

    model = FakeModel([call("search_places", {"query": "shopping", "kind": None, "destination": None})],
                      [call("update_itinerary", {"operations": [add("P1", start="13:00"), add("P2", start="15:00")]})],
                      [reply()], [reply()])
    use(monkeypatch, model, Shops())
    with app_client(app) as client:
        trip = start_trip(client)
        ask(client, trip["id"], "Plan day 1 shopping")
        _, saved, *_ = [json.loads(i["output"]) for i in model.seen[-1] if i.get("type") == "function_call_output"]
        assert saved["applied"] is True and "not a shopping district" in saved["left_out"][0]
        names = [row["place"]["name"] for row in client.get(f"/api/v1/trips/{trip['id']}").json()["activities"]]
        assert names == ["Takeshita Street"]


def test_the_same_landmark_under_two_names_is_one_visit():
    skytree = {"name": "Tokyo Skytree", "latitude": 35.7101, "longitude": 139.8107}
    town = {"name": "Tokyo Skytree Town", "latitude": 35.7104, "longitude": 139.8110}
    far = {"name": "Tokyo Skytree Town", "latitude": 35.80, "longitude": 139.90}
    assert day_checks.same_landmark(skytree, town) and not day_checks.same_landmark(skytree, far)
    assert not day_checks.same_landmark({"name": "Ueno Park", "latitude": 1, "longitude": 1},
                                        {"name": "Ueno Zoo", "latitude": 1, "longitude": 1})


def test_photo_stops_are_weak_and_a_thin_restaurant_is_refused():
    card = {"rating": 4.4, "rating_count": 3_567, "category": "Sightseeing"}
    assert "photo stop" in day_checks.weak_stop("The Giant 3D Cat", card)
    assert day_checks.weak_stop("Hamarikyu Gardens", card) is None


def test_a_thin_restaurant_is_left_out_and_the_rest_is_saved(app, monkeypatch):
    class Eats(FakeProvider):
        def search(self, *args):
            return [place_search.parse_place(raw("t", "Tiny Tempura", EAST, 4.2, 127), None).model_copy(update={"category": "Food"}),
                    place_search.parse_place(raw("g", "Garden Walk", EAST, 4.5, 5_000, offset=1), None)]

    model = FakeModel([call("search_places", {"query": "dinner", "kind": None, "destination": None})],
                      [call("update_itinerary", {"operations": [add("P1", start="18:30"), add("P2", start="15:00")]})],
                      [reply()], [reply()])
    use(monkeypatch, model, Eats())
    with app_client(app) as client:
        trip = start_trip(client)
        ask(client, trip["id"], "Plan day 1")
        _, saved, *_ = [json.loads(i["output"]) for i in model.seen[-1] if i.get("type") == "function_call_output"]
        assert saved["applied"] is True and "too few or too low" in saved["left_out"][0]
        names = [row["place"]["name"] for row in client.get(f"/api/v1/trips/{trip['id']}").json()["activities"]]
        assert "Tiny Tempura" not in names


def test_a_gap_falls_back_to_a_second_kind_of_stop(app, monkeypatch):
    class Museums(FakeProvider):
        def search(self, query, kind, center, radius, limit, timeout):
            if query.startswith("museums"):
                return [place_search.parse_place(raw("m", "City Museum", EAST, 4.6, 6_000, offset=1), None)]
            if query.startswith("top rated"):
                return [place_search.parse_place(raw(f"p{n}", f"Garden {n}", EAST, 4.5, 5_000, offset=n), None) for n in range(4)]
            return []

    plan = [add("P1", start="09:00"), add("P2", start="10:30"), add("P3", start="16:30"), add("P4", start="18:00")]
    model = FakeModel([call("search_places", {"query": "top rated gardens", "kind": None, "destination": None})],
                      [call("update_itinerary", {"operations": plan})], [reply()], [reply()])
    use(monkeypatch, model, Museums())
    with app_client(app) as client:
        trip = start_trip(client)
        ask(client, trip["id"], "Plan day 1")
        names = [row["place"]["name"] for row in client.get(f"/api/v1/trips/{trip['id']}").json()["activities"]]
        assert "City Museum" in names


def test_a_view_deck_or_a_part_of_a_planned_place_is_never_a_daytime_filler():
    center = (EAST[0], EAST[1])
    taken = (set(), set(), [{"name": "Shinjuku Gyoen", "latitude": EAST[0], "longitude": EAST[1]}])
    assert not assistant._usable_for_hole(card("Shibuya Sky"), center, (set(), set()), False)
    assert not assistant._usable_for_hole(card("Roppongi Hills - Tokyo City View"), center, (set(), set()), False)
    assert assistant._usable_for_hole(card("Shibuya Sky"), center, (set(), set()), False, evening=True)
    assert not assistant._usable_for_hole(card("Shinjuku Gyoen Cherry Tree Area"), center, taken, False)
    assert assistant._usable_for_hole(card("Hamarikyu Gardens"), center, taken, False)


def test_a_gap_of_four_hours_gets_two_stops(app, monkeypatch):
    class Gardens(FakeProvider):
        def search(self, query, kind, center, radius, limit, timeout):
            return [place_search.parse_place(raw(f"g{n}", f"Garden {n}", EAST, 4.5, 5_000, offset=n), None) for n in range(6)]

    plan = [add("P1", start="09:00"), add("P2", start="10:30"), add("P3", start="17:00"), add("P4", start="18:30")]
    model = FakeModel([call("search_places", {"query": "gardens", "kind": None, "destination": None})],
                      [call("update_itinerary", {"operations": plan})], [reply()], [reply()])
    use(monkeypatch, model, Gardens())
    with app_client(app) as client:
        trip = start_trip(client)
        ask(client, trip["id"], "Plan day 1")
        saved = client.get(f"/api/v1/trips/{trip['id']}").json()["activities"]
        between = [row for row in saved if "11:30" <= row["start_time"] <= "16:30"]
        assert len(between) >= 2, [(row["place"]["name"], row["start_time"]) for row in saved]


def test_a_bar_after_dinner_is_not_a_fourth_meal():
    assert not assistant._is_meal_stop("Food", "The Warrior Celt Pub")
    assert not assistant._is_meal_stop("Food", "Rooftop Cocktail Bar")
    assert assistant._is_meal_stop("Food", "Gyukatsu Motomura")


def test_a_day_that_ends_before_the_evening_gets_an_after_dinner_stop(app, monkeypatch):
    class Night(FakeProvider):
        def search(self, query, kind, center, radius, limit, timeout):
            if query.startswith("night views"):
                return [place_search.parse_place(raw("n", "Riverside Night View", EAST, 4.6, 6_000, offset=1), None)]
            return [place_search.parse_place(raw(f"p{n}", f"Garden {n}", EAST, 4.5, 5_000, offset=n), None) for n in range(4)]

    plan = [add("P1", start="09:00"), add("P2", start="11:00"), add("P3", start="13:30"), add("P4", start="16:00")]
    model = FakeModel([call("search_places", {"query": "gardens", "kind": None, "destination": None})],
                      [call("update_itinerary", {"operations": plan})], [reply()], [reply()])
    use(monkeypatch, model, Night())
    with app_client(app) as client:
        trip = start_trip(client)
        events = ask(client, trip["id"], "Plan day 1")
        saved = client.get(f"/api/v1/trips/{trip['id']}").json()["activities"]
        night = next(row for row in saved if row["place"]["name"] == "Riverside Night View")
        assert night["start_time"] >= "19:30"
        assert any("Added Riverside Night View to day 1 as an evening stop" in line for line in events[-1]["message"]["content"]["changes"])


def test_very_thin_places_and_side_streets_are_refused_when_saved(app, monkeypatch):
    class Thin(FakeProvider):
        def search(self, *args):
            return [place_search.parse_place(raw("a", "Ginza Central Street", EAST, 4.5, 111), None),
                    place_search.parse_place(raw("b", "Hidden Yard", EAST, 4.8, 30, offset=1), None),
                    place_search.parse_place(raw("c", "Old Garden", EAST, 4.5, 5_000, offset=2), None)]

    search = call("search_places", {"query": "sights", "kind": None, "destination": None})
    model = FakeModel([search], [call("update_itinerary", {"operations": [add("P1", start="10:00")]})],
                      [call("update_itinerary", {"operations": [add("P2", start="10:00")]})],
                      [call("update_itinerary", {"operations": [add("P3", start="10:00")]})], [reply()], [reply()])
    use(monkeypatch, model, Thin())
    with app_client(app) as client:
        trip = start_trip(client)
        ask(client, trip["id"], "Plan day 1")
        side, yard, fine = [json.loads(i["output"]) for i in model.seen[-1] if i.get("type") == "function_call_output"][1:4]
        assert side["applied"] is False and yard["applied"] is False and fine["applied"] is True


def test_late_days_late_starts_and_missing_hotels_are_fixed_by_the_server(app, monkeypatch):
    class City(FakeProvider):
        def search(self, query, kind, center, radius, limit, timeout):
            if kind == "hotel":
                return [place_search.parse_place(raw("h", "Granbell Hotel", EAST, 4.5, 3_000, kind="lodging", offset=1), None)]
            if query.startswith("top rated"):
                return [place_search.parse_place(raw("m", "Morning Shrine", EAST, 4.6, 8_000, offset=1), None),
                        place_search.parse_place(raw("m2", "Second Shrine", EAST, 4.5, 7_000, offset=1), None)]
            return [place_search.parse_place(raw(f"p{n}", f"Garden {n}", EAST, 4.5, 5_000, offset=n), None) for n in range(4)]

    plan = [add("P1", start="11:30"), add("P2", start="13:00"), add("P3", start="15:00"), add("P4", start="19:00")]
    model = FakeModel([call("search_places", {"query": "gardens", "kind": None, "destination": None})],
                      [call("update_itinerary", {"operations": plan})], [reply()], [reply()])
    use(monkeypatch, model, City())
    with app_client(app) as client:
        trip = start_trip(client)
        events = ask(client, trip["id"], "Plan day 1 of my trip. Include lunch and dinner and add a hotel to stay in as the last stop of the day.")
        saved = {row["place"]["name"]: row["start_time"] for row in client.get(f"/api/v1/trips/{trip['id']}").json()["activities"]}
        assert min(time for name, time in saved.items() if "Shrine" in name) < "11:00"  # the day no longer starts at 11:30
        assert saved["Granbell Hotel"] >= "22:00"                               # one hotel, last
        changes = events[-1]["message"]["content"]["changes"]
        assert any("so the day starts in the morning" in line for line in changes)
        assert any(line.startswith("Added Granbell Hotel") for line in changes)


def test_a_day_that_runs_past_ten_at_night_is_reported():
    long_day = day(1, stop("A", "09:00"), stop("B", "12:00"), stop("C", "15:00"), stop("Night walk", "21:20"))
    assert "Day 1 runs until 22:20: drop Night walk" in day_checks.late_finish([long_day])[0]
    assert not day_checks.late_finish([day(2, stop("A", "09:00"), stop("B", "20:00"))])


def test_a_square_beside_a_landmark_is_one_visit_but_a_restaurant_on_it_is_not():
    duomo = {"name": "Cathedral of Santa Maria del Fiore", "latitude": 43.7731, "longitude": 11.2560, "category": "Sightseeing"}
    square = {"name": "Piazza del Duomo", "latitude": 43.7730, "longitude": 11.2563, "category": "Sightseeing"}
    cafe = {"name": "Caffè in Piazza del Duomo", "latitude": 43.7730, "longitude": 11.2563, "category": "Food"}
    far_square = {"name": "Piazza della Signoria", "latitude": 43.7696, "longitude": 11.2558, "category": "Sightseeing"}
    assert day_checks.same_landmark(duomo, square)
    assert not day_checks.same_landmark(duomo, cafe)
    assert not day_checks.same_landmark(duomo, far_square)
    # two squares next to each other are two places
    assert not day_checks.same_landmark(square, {**square, "name": "Piazza San Giovanni"})


def test_a_tip_for_another_time_of_day_does_not_fit():
    assert not day_checks.note_fits_time("Enjoy a quiet after-dark stroll across the bridge.", 12 * 60 + 5)
    assert not day_checks.note_fits_time("Take a bakery break for an afternoon pastry.", 8 * 60 + 45)
    assert not day_checks.note_fits_time("Start with breakfast at the market.", 15 * 60)
    assert day_checks.note_fits_time("Quiet after-dark stroll across the bridge.", 20 * 60)
    assert day_checks.note_fits_time("Climb the tower for broad views.", 12 * 60)


def test_a_wrong_time_tip_is_dropped_and_the_stop_is_kept():
    from tripweave import assistant
    add = {"action": "add", "day": 1, "place_ref": "p1", "start_time": "12:05", "notes": "Quiet after-dark stroll."}
    fine = {"action": "add", "day": 1, "place_ref": "p2", "start_time": "20:00", "notes": "Quiet after-dark stroll."}
    retime = {"action": "retime", "activity_id": 3, "start_time": "09:00", "notes": "Night-time views."}
    out = assistant._drop_wrong_time_notes([add, fine, retime])
    assert out[0]["notes"] == "" and out[0]["place_ref"] == "p1"
    assert out[1] == fine
    assert out[2]["notes"] is None



def test_a_tip_that_does_not_fit_the_final_time_is_cleared_after_the_turn(app, monkeypatch):
    class Gardens(FakeProvider):
        def search(self, query, kind, center, radius, limit, timeout):
            return [place_search.parse_place(raw(f"g{n}", f"Garden {n}", EAST, 4.5, 5_000, offset=n), None) for n in range(6)]

    # The save-time check is switched off here to stand in for a stop whose time was set later by the server.
    monkeypatch.setattr(assistant_update, "_drop_wrong_time_notes", lambda operations: operations)
    stale = {**add("P1", start="09:00"), "notes": "Quiet after-dark stroll."}
    fine = {**add("P2", start="11:00"), "notes": "Shaded paths for a slow walk."}
    plan = [stale, fine, add("P3", start="13:30"), add("P4", start="16:00")]
    model = FakeModel([call("search_places", {"query": "gardens", "kind": None, "destination": None})],
                      [call("update_itinerary", {"operations": plan})], [reply()], [reply()])
    use(monkeypatch, model, Gardens())
    with app_client(app) as client:
        trip = start_trip(client)
        ask(client, trip["id"], "Plan day 1")
        saved = {row["start_time"][:5]: row for row in client.get(f"/api/v1/trips/{trip['id']}").json()["activities"]}
        assert not saved["09:00"]["notes"]
        assert saved["11:00"]["notes"] == "Shaded paths for a slow walk."


def test_a_pub_crawl_is_a_booked_event_not_a_place_and_start_early_is_a_morning_tip():
    assert day_checks.weak_stop("Golden Pub Crawl Prague - Best Pub Crawl", {"category": "Sightseeing", "rating": 4.8, "rating_count": 900})
    assert day_checks.weak_stop("Old Town Pub Crawl", {"category": "Food", "rating": 4.9, "rating_count": 2000})
    assert not day_checks.weak_stop("Crawford Market", {"category": "Shopping", "rating": 4.5, "rating_count": 9000})
    assert not day_checks.note_fits_time("Start early; the complex is large.", 16 * 60 + 15)
    assert day_checks.note_fits_time("Start early; the complex is large.", 9 * 60)


def _far_trip(client, themes):
    assert client.post("/api/v1/auth/guest").status_code == 201
    prefs = {"themes": themes} if themes else None
    trip = client.post("/api/v1/trips", json=dict(name="Japan", destinations=["Tokyo"], start_date="2027-04-05",
                                                   end_date="2027-04-08", timezone="Asia/Tokyo", preferences=prefs))
    assert trip.status_code == 201, trip.text
    return trip.json()


def _fuji_model():
    return FakeModel([call("search_places", {"query": "waterfalls", "kind": None, "destination": None})],
                     [call("update_itinerary", {"operations": [add("P1", day=1, start="09:00")]})], [reply()], [reply()])


class Fuji(FakeProvider):
    def search(self, query, kind, center, radius, limit, timeout):  # about 100 km from Tokyo
        place = raw("fuji", "Chureito Waterfall Park", EAST, 4.7, 9_000, offset=0)
        place["location"] = {"latitude": 35.50, "longitude": 138.80}
        return [place_search.parse_place(place, None)]


def test_a_far_place_is_allowed_for_a_trip_that_likes_day_trips_and_refused_otherwise(app, monkeypatch):
    for themes, allowed in ((["Day trips"], True), ([], False)):
        use(monkeypatch, _fuji_model(), Fuji())
        with app_client(app) as client:
            trip = _far_trip(client, themes)
            events = ask(client, trip["id"], "Plan day 1")
            saved = client.get(f"/api/v1/trips/{trip['id']}").json()["activities"]
            assert bool(saved) is allowed, (themes, saved, events[-1])


def test_the_prompt_keeps_waterfalls_and_national_parks_as_the_day_trips_theme():
    from tripweave import trip_prompt
    assert "Day trips" in trip_prompt.interpret(trip_prompt.PromptRequest(prompt="3 days in Reykjavik, I love waterfalls.")).themes
    assert "Day trips" not in trip_prompt.interpret(trip_prompt.PromptRequest(prompt="3 days in Rome, I love food.")).themes


def test_outlying_places_and_one_day_trip_in_three_days():
    centre = (64.1466, -21.9426)

    def place(pid, name, lat, lng, count=5_000):
        return place_search.parse_place(raw(pid, name, EAST, 4.7, count, offset=0) | {"location": {"latitude": lat, "longitude": lng}}, None)

    near, mid, far_a, far_b, too_far, thin = (place("n", "Hallgrimskirkja", 64.1417, -21.9266), place("m", "Blue Lagoon", 63.88, -22.45),
                                              place("a", "Gullfoss", 64.327, -20.121), place("b", "Seljalandsfoss", 63.616, -19.99),
                                              place("t", "Akureyri Church", 65.68, -18.09), place("x", "Little Falls", 64.3, -20.2, 20))
    found = trip_outline.outlying([near, mid, far_a, far_b, too_far, thin], centre)
    assert {item.name for item in found} == {"Blue Lagoon", "Gullfoss", "Seljalandsfoss"}  # not the city, not 170 km away, not a barely-known one
    plan = {"days": [{"day": 1, "title": "Old town", "place_refs": ["c1", "c2"], "must_see": []},
                     {"day": 2, "title": "Golden Circle", "place_refs": ["g1", "g2", "g3", "c3"], "must_see": ["x"]},
                     {"day": 3, "title": "Another drive", "place_refs": ["g4", "g5"], "must_see": []}]}
    areas = {"g1": "A", "g2": "A", "g3": "B", "g4": "B", "g5": "B"}
    assert trip_outline.settle_day_trips(plan, areas) == [2]
    assert plan["days"][1]["place_refs"] == ["g1", "g2"] and plan["days"][1]["title"].startswith("Day trip: ")
    assert plan["days"][1]["must_see"] == []
    assert plan["days"][2]["place_refs"] == []  # only one day trip in three days; the second drive is dropped
    assert plan["days"][0]["place_refs"] == ["c1", "c2"]


def test_a_city_only_outline_gets_one_day_trip_for_a_trip_that_likes_them():
    def place(pid, name, count):
        return place_search.parse_place(raw(pid, name, EAST, 4.7, count, offset=0), None)

    pool = {"g1": place("g1", "Gullfoss", 9_000), "g2": place("g2", "Geysir", 8_000), "s1": place("s1", "Seljalandsfoss", 25_000),
            "c1": place("c1", "Harpa", 9_000)}
    areas = {"g1": "A", "g2": "A", "s1": "B"}
    plan = {"days": [{"day": number, "title": f"City {number}", "area": "", "theme": "", "place_refs": ["c1"], "must_see": []}
                     for number in (1, 2, 3)]}
    assert trip_outline.force_day_trip(plan, pool, areas) == 2
    assert plan["days"][1]["title"].startswith("Day trip: ")
    assert plan["days"][1]["place_refs"] == ["g1", "g2"]  # area A has two well-known places; B has one, so A scores higher
    assert plan["days"][0]["place_refs"] == ["c1"] and plan["days"][2]["place_refs"] == ["c1"]
    # already planned by the model, or a trip too short for one: nothing changes
    assert trip_outline.force_day_trip(plan, pool, areas) is None
    short = {"days": plan["days"][:2]}
    assert trip_outline.force_day_trip(short, pool, areas) is None


def test_the_day_trip_search_is_never_cut_by_the_query_cap():
    prefs = {"interests": ["Nature", "Food", "Culture", "Shopping"], "themes": ["Relaxation", "Day trips"]}
    assert trip_outline.INTEREST_QUERIES["Day trips"] in trip_outline.queries(prefs)
    assert len(trip_outline.queries(prefs)) <= trip_outline.MAX_QUERIES
    reykjavik = {"interests": ["Nature", "Food"], "themes": ["Relaxation", "Day trips"]}
    assert trip_outline.INTEREST_QUERIES["Relaxation"] in trip_outline.queries(reykjavik)  # a theme the old cap of 10 cut
    assert trip_outline.INTEREST_QUERIES["Day trips"] not in trip_outline.queries({"interests": ["Nature"], "themes": []})


def test_a_day_trip_theme_says_how_long_the_drive_is():
    from tripweave import trip_outline
    centre = (64.1355, -21.8954)
    falls = place_search.parse_place(raw("s", "Seljalandsfoss", EAST, 4.8, 24_000, offset=0) | {"location": {"latitude": 63.616, "longitude": -19.99}}, None)
    note = trip_outline.drive_note([falls], centre)
    assert "about 1 h 45 min" in note or "about 1 h 50 min" in note
    assert "no earlier than 10:00" in note and "ends by 19:30" in note
    assert "(a straight-line estimate)" in note


def test_a_day_trip_uses_googles_drive_time_when_routing_is_on(monkeypatch):
    from tripweave import day_routes, trip_outline

    class Routes:
        name = "fake-drive"
        calls: list[str] = []

        def route(self, origin, destination, mode, departs, timeout):
            self.calls.append(mode)
            return day_routes.Found(minutes=135, meters=140_000)

    centre = (64.1355, -21.8954)
    falls = place_search.parse_place(raw("s", "Seljalandsfoss", EAST, 4.8, 24_000, offset=0) | {"location": {"latitude": 63.616, "longitude": -19.99}}, None)
    turn = type("Turn", (), {"routes_provider": Routes(), "engine": None})()
    charged = []
    monkeypatch.setattr(trip_outline.provider_budget, "reserve", lambda engine, key, count=1: charged.append(key))
    note = trip_outline.drive_note([falls], centre, trip_outline.google_drive(turn))
    assert "about 2 h 15 min each way from the city (by Google Maps)" in note
    assert "no earlier than 10:00" in note and "ends by 19:00" in note  # 2 h 15 min back rounds to 2 h 30 min
    assert Routes.calls == ["drive"] and charged == [day_routes.LEG_COST]
    assert trip_outline.google_drive(type("Turn", (), {"routes_provider": None})()) is None


def test_a_theme_like_relaxation_gets_a_pick_when_the_model_skipped_it():
    def make(pid, name, category, lat):
        return place_search.PlaceCandidate(provider_id=pid, name=name, kind="place", category=category, latitude=lat,
                                           longitude=-21.9, rating=4.7, rating_count=9000)
    church = make("c", "Hallgrimskirkja", "Sightseeing", 64.14)
    spa = make("s", "Sky Lagoon", "Sightseeing", 64.12)
    plan = {"days": [{"day": 1, "place_refs": ["c"]}]}
    added = trip_outline.cover_interests(plan, {"c": church, "s": spa}, ["Sightseeing", "Relaxation"])
    assert added == ["Relaxation"] and plan["days"][0]["place_refs"] == ["c", "s"]


def test_a_day_trip_must_end_before_the_drive_back_runs_into_the_night():
    assert day_checks.drive_minutes(110_000) == 110
    assert day_checks.day_trip_last_end(110_000) == 19 * 60 + 30
    assert day_checks.day_trip_last_end(30_000) == 21 * 60  # a short drive: back by 21:30 still
    assert assistant.DINNER[0] == "17:00"  # a food hall at 17:25 is a dinner, so a second dinner after it is caught


def test_one_castle_or_district_named_twice_is_one_visit():
    def at(name, lat, lng=14.4):
        return {"name": name, "latitude": lat, "longitude": lng}
    assert day_checks.same_landmark(at("Prague Castle", 50.0910), at("St. Vitus Cathedral", 50.0909))
    assert day_checks.same_landmark(at("Sistine Chapel", 41.9029, 12.4545), at("Vatican Museums", 41.9065, 12.4536))
    assert day_checks.same_landmark(at("Chinatown", 40.7158, -73.997), at("Chinatown Heritage Walk", 40.7160, -73.998))
    assert not day_checks.same_landmark(at("Prague Castle", 50.0910), at("Charles Bridge", 50.0865))


def test_day_trips_are_never_back_to_back_or_on_the_first_or_last_day():
    plan = {"days": [{"day": number, "title": "Drive", "theme": "", "place_refs": [f"g{number}a", f"g{number}b"], "must_see": []}
                     for number in range(1, 7)]}
    areas = {ref: "A" for day in plan["days"] for ref in day["place_refs"]}
    found = trip_outline.settle_day_trips(plan, areas)
    assert found == [2, 4]  # one in three days (two of six), apart, and not day 1 or 6
    assert plan["days"][0]["place_refs"] == [] and plan["days"][2]["place_refs"] == []


def test_a_relaxed_day_over_by_lunch_gets_one_afternoon_stop(app, monkeypatch):
    class Gardens(FakeProvider):
        def search(self, query, kind, center, radius, limit, timeout):
            if query.startswith("top rated"):
                return [place_search.parse_place(raw("fill", "Sunset Park", EAST, 4.6, 8_000, offset=1), None)]
            return [place_search.parse_place(raw(f"p{n}", f"Garden {n}", EAST, 4.5, 5_000, offset=n), None) for n in range(4)]

    plan = [add("P1", start="09:00"), add("P2", start="10:30"), add("P3", start="12:00")]
    model = FakeModel([call("search_places", {"query": "gardens", "kind": None, "destination": None})],
                      [call("update_itinerary", {"operations": plan})], [reply("Done.")], [reply("Done.")])
    use(monkeypatch, model, Gardens())
    with app_client(app) as client:
        assert client.post("/api/v1/auth/guest").status_code == 201
        trip = client.post("/api/v1/trips", json=dict(name="Slow", destinations=["Lisbon"], start_date="2027-05-10",
                                                      end_date="2027-05-12", timezone="Europe/Lisbon",
                                                      preferences={"pace": "relaxed"})).json()
        ask(client, trip["id"], "Plan day 1")
        saved = client.get(f"/api/v1/trips/{trip['id']}").json()["activities"]
        assert any(row["place"]["name"] == "Sunset Park" and row["start_time"] >= "13:00" for row in saved), saved


def test_the_pace_line_of_a_plan_request_is_not_a_request_for_free_time():
    text = "Plan day 4 of my 4-day trip. Pace: relaxed. We like food."
    assert not assistant.NO_FILL.search(assistant.PACE_WORDING.sub("", text))
    assert assistant.NO_FILL.search(assistant.PACE_WORDING.sub("", "Make day 2 more relaxed"))


def test_a_dinner_tip_on_an_afternoon_meal_moves_it_to_the_evening():
    def stop(aid, name, cat, start, length, notes=""):
        return {"activity_id": aid, "name": name, "category": cat, "start_time": start, "duration_minutes": length,
                "notes": notes, "locked": False}
    day = {"day": 1, "stops": [stop("a", "Old Town Square", "Sightseeing", "10:00", 60),
                               stop("b", "Mincovna", "Food", "14:30", 75, "Czech dinner in a traditional hall."),
                               stop("c", "Havelska", "Food", "12:00", 60, "A hearty lunch before dinner.")]}
    moves = day_checks.repairs(day)
    assert [(move["activity_id"], move["start_time"]) for move in moves] == [("b", "18:30")]


def test_a_park_planned_for_the_night_moves_to_the_afternoon():
    def stop(aid, name, cat, start, length):
        return {"activity_id": aid, "name": name, "category": cat, "start_time": start, "duration_minutes": length,
                "notes": "", "locked": False}
    day = {"day": 4, "stops": [stop("a", "National Museum", "Culture", "10:00", 120), stop("b", "Vysehrad", "Nature", "19:55", 120)]}
    moves = day_checks.repairs(day)
    assert len(moves) == 1 and moves[0]["activity_id"] == "b" and "16:" in moves[0]["start_time"]


def test_a_palace_with_its_garden_and_wings_is_one_visit():
    def at(name, lat, lng=16.38):
        return {"name": name, "latitude": lat, "longitude": lng}
    assert day_checks.same_landmark(at("Belvedere Palace", 48.1915), at("Austrian Gallery Belvedere", 48.1920))
    assert day_checks.same_landmark(at("Schönbrunn Palace", 48.1845), at("Imperial Carriage Museum Vienna", 48.1850))
    assert not day_checks.same_landmark(at("Belvedere Palace", 48.1915), at("St. Stephen's Cathedral", 48.2085))


def test_a_night_park_that_fits_nowhere_is_shortened_to_fit_the_afternoon():
    def stop(aid, name, cat, start, length):
        return {"activity_id": aid, "name": name, "category": cat, "start_time": start, "duration_minutes": length,
                "notes": "", "locked": False}
    day = {"day": 4, "stops": [stop("a", "National Museum", "Culture", "10:00", 240), stop("c", "Lunch", "Food", "14:20", 60),
                               stop("d", "Dancing House", "Sightseeing", "15:30", 60), stop("e", "Dinner", "Food", "18:30", 75),
                               stop("b", "Vysehrad", "Nature", "19:55", 120)]}
    moves = day_checks.repairs(day)
    assert moves and moves[0]["activity_id"] == "b" and moves[0]["duration_minutes"] in (60, 90) and moves[0]["start_time"] < "17:30"


def test_day_windows_read_google_weeks_and_late_nights():
    # Google counts days from Sunday: 1 = Monday. A bar open Sunday 18:00 to Monday 02:00 is open early on Monday too.
    weekly = [(1 * 1440 + 10 * 60, 1 * 1440 + 17 * 60 + 30), (18 * 60, 1 * 1440 + 2 * 60)]
    monday, tuesday = date(2027, 5, 10), date(2027, 5, 11)
    assert day_checks.day_windows(weekly, monday) == [(0, 120), (600, 1050)]
    assert day_checks.day_windows(weekly, tuesday) == []
    # Saturday night into Sunday wraps across the week's end.
    assert day_checks.day_windows([(6 * 1440 + 20 * 60, 7 * 1440 + 60)], date(2027, 5, 16)) == [(0, 60)]


def test_hours_moves_put_a_closed_visit_into_its_hours():
    def stop(activity_id, name, start, length, category="Culture", locked=False):
        return {"activity_id": activity_id, "name": name, "start_time": start, "duration_minutes": length,
                "category": category, "locked": locked}
    day = {"stops": [stop("a", "Duomo", "09:00", 90), stop("b", "Lunch", "12:30", 60, "Food"),
                     stop("c", "San Lorenzo", "20:00", 60), stop("d", "Dinner", "18:30", 75, "Food"),
                     stop("e", "Old Library", "21:00", 60, locked=True), stop("f", "Hotel", "22:00", 0, "Stay")]}
    hours = {"a": [(8 * 60, 18 * 60)], "c": [(10 * 60, 17 * 60 + 30)], "e": [(9 * 60, 13 * 60)], "b": []}
    moves = day_checks.hours_moves(day, hours)
    # The basilica goes to the open time nearest 20:00 that is free; the locked library and the closed lunch stay put.
    assert moves == [{"activity_id": "c", "start_time": "16:30", "why": "Moved San Lorenzo to 16:30 to fit its opening hours"}]
    assert [item["name"] for item in day_checks.outside_hours(day, hours)] == ["Lunch", "San Lorenzo", "Old Library"]
    assert day_checks.hours_moves(day, hours, skip={"c"}) == []


class ShortHours(FakeProvider):
    """A church open 10:00-17:30 on Mondays, the trip's first day."""
    def search(self, *args):
        return [place_search.parse_place(raw("church1", "Old Basilica", (38.711, -9.136), 4.7, 9000, "church") | {
            "regularOpeningHours": {"weekdayDescriptions": ["Monday: 10:00 AM – 5:30 PM"],
                                    "periods": [{"open": {"day": 1, "hour": 10, "minute": 0},
                                                 "close": {"day": 1, "hour": 17, "minute": 30}}]}}, args[1])]


def test_a_stop_saved_while_closed_is_moved_into_its_hours(app, monkeypatch):
    model = FakeModel([call("search_places", {"query": "church", "kind": "attraction", "near": None, "limit": 1})],
                      [call("update_itinerary", {"operations": [add("P1", start="18:30")]})], [reply()])
    use(monkeypatch, model, ShortHours())
    from fastapi.testclient import TestClient
    with TestClient(app) as client:
        trip = start_trip(client)
        ask(client, trip["id"], "Add the basilica on day 1")
        result = [json.loads(i["output"]) for i in model.seen[-1] if i.get("type") == "function_call_output"][-1]
        assert any(line.startswith("Moved Old Basilica to ") and line.endswith("to fit its opening hours")
                   for line in result["changes"]), result["changes"]
        stop = client.get(f"/api/v1/trips/{trip['id']}").json()["activities"][0]
        start = int(stop["start_time"][:2]) * 60 + int(stop["start_time"][3:5])
        assert 10 * 60 <= start and start + stop["duration_minutes"] <= 17 * 60 + 30


def test_hours_moves_shorten_a_visit_that_fits_its_hours_only_when_shorter():
    def stop(activity_id, name, start, length, category="Culture"):
        return {"activity_id": activity_id, "name": name, "start_time": start, "duration_minutes": length,
                "category": category, "locked": False}
    # Lunch 12:00-13:15 leaves 13:30-15:00 inside the church's 10:30-15:00 hours: 90 of the planned 120 minutes.
    day = {"stops": [stop("a", "Breakfast", "09:00", 75, "Food"), stop("b", "Lunch", "12:00", 75, "Food"),
                     stop("c", "Santa Croce", "18:00", 120)]}
    hours = {"c": [(10 * 60 + 30, 11 * 60 + 45), (13 * 60 + 30, 15 * 60)]}
    assert day_checks.hours_moves(day, hours) == [{"activity_id": "c", "start_time": "13:30", "duration_minutes": 90,
                                                   "why": "Moved Santa Croce to 13:30 to fit its opening hours, shortened to 90 min"}]
    # Never below half the visit or 45 minutes: a 40-minute window is left for the AI to deal with.
    assert day_checks.hours_moves(day, {"c": [(14 * 60, 14 * 60 + 40)]}) == []


def test_on_a_trip_to_two_cities_a_day_trip_stays_inside_its_own_city_stay():
    # Rome days 1-4, Florence days 5-7. R areas drive out of Rome, F out of Florence.
    cities = {1: "Rome", 2: "Rome", 3: "Rome", 4: "Rome", 5: "Florence", 6: "Florence", 7: "Florence"}
    homes = {"R": "Rome", "F": "Florence"}
    refs = {1: ["c1"], 2: ["r1", "r2"], 3: ["c3"], 4: ["r3", "r4"], 5: ["f1", "f2"], 6: ["r5", "r6"], 7: ["c7"]}
    plan = {"days": [{"day": number, "title": "Day", "theme": "", "place_refs": list(found), "must_see": []}
                     for number, found in refs.items()]}
    areas = {ref: ref[0].upper() for found in refs.values() for ref in found if ref[0] in "rf"}
    # Day 2 is a Rome day with Rome on both sides. Day 4 leaves Rome, day 5 arrives in Florence, and day 6 is a
    # Florence day given a drive out of Rome: none of those can be a day trip.
    assert trip_outline.settle_day_trips(plan, areas, day_cities=cities, area_cities=homes) == [2]
    assert [day["place_refs"] for day in plan["days"][3:6]] == [[], [], []]


def test_the_fallback_day_trip_goes_to_the_middle_of_a_stay_long_enough_for_it():
    def place(pid, name, count):
        return place_search.parse_place(raw(pid, name, EAST, 4.7, count, offset=0), None)

    pool = {"f1": place("f1", "Siena", 30_000), "r1": place("r1", "Tivoli", 9_000), "c1": place("c1", "Pantheon", 9_000)}
    areas, homes = {"f1": "F", "r1": "R"}, {"F": "Florence", "R": "Rome"}
    def city_plan():
        return {"days": [{"day": number, "title": f"City {number}", "area": "", "theme": "", "place_refs": ["c1"], "must_see": []}
                         for number in range(1, 8)]}
    # Florence days 5-7 have one full day (6), so the best-known area, Siena, goes there.
    plan = city_plan()
    cities = {1: "Rome", 2: "Rome", 3: "Rome", 4: "Rome", 5: "Florence", 6: "Florence", 7: "Florence"}
    assert trip_outline.force_day_trip(plan, pool, areas, day_cities=cities, area_cities=homes) == 6
    assert plan["days"][5]["place_refs"] == ["f1"]
    # Florence only on days 6-7 leaves it no full day, so the trip falls back to Rome's middle full day (3 of 2-4).
    plan = city_plan()
    cities = {1: "Rome", 2: "Rome", 3: "Rome", 4: "Rome", 5: "Rome", 6: "Florence", 7: "Florence"}
    assert trip_outline.force_day_trip(plan, pool, areas, day_cities=cities, area_cities=homes) == 3
    assert plan["days"][2]["place_refs"] == ["r1"]


def test_an_evening_the_traveller_keeps_free_gets_no_stop_from_the_server(app, monkeypatch):
    class Night(FakeProvider):
        def search(self, query, kind, center, radius, limit, timeout):
            if query.startswith("night views"):
                return [place_search.parse_place(raw("n", "Riverside Night View", EAST, 4.6, 6_000, offset=1), None)]
            return [place_search.parse_place(raw(f"p{n}", f"Garden {n}", EAST, 4.5, 5_000, offset=n), None) for n in range(4)]

    plan = [add("P1", start="09:00"), add("P2", start="11:00"), add("P3", start="13:30"), add("P4", start="16:00")]
    model = FakeModel([call("get_itinerary", {})], [call("search_places", {"query": "gardens", "kind": None, "destination": None})],
                      [call("update_itinerary", {"operations": plan})], [reply()], [reply()])
    use(monkeypatch, model, Night())
    with app_client(app) as client:
        trip = start_trip(client)
        events = ask(client, trip["id"], "Plan day 1 and leave the evening free")
        saved = client.get(f"/api/v1/trips/{trip['id']}").json()["activities"]
        assert "Riverside Night View" not in [row["place"]["name"] for row in saved]
        assert not any("evening stop" in line for line in events[-1]["message"]["content"].get("changes", []))
        itinerary = json.loads(next(item["output"] for item in model.seen[1] if item.get("type") == "function_call_output"))
        assert itinerary["days"][0]["plan_rules"]["evening"] == "free"
        assert itinerary["trip"]["traveller_wishes"] == ["Day 1: evening kept free"]


def test_free_afternoons_asked_for_are_not_filled_by_the_server(app, monkeypatch):
    class Gardens(FakeProvider):
        def search(self, query, kind, center, radius, limit, timeout):
            return [place_search.parse_place(raw(f"g{n}", f"Garden {n}", EAST, 4.5, 5_000, offset=n), None) for n in range(6)]

    plan = [add("P1", start="09:00"), add("P2", start="10:30"), add("P3", start="17:00"), add("P4", start="18:30")]
    model = FakeModel([call("search_places", {"query": "gardens", "kind": None, "destination": None})],
                      [call("update_itinerary", {"operations": plan})], [reply()], [reply()])
    use(monkeypatch, model, Gardens())
    with app_client(app) as client:
        trip = start_trip(client)
        events = ask(client, trip["id"], "Plan day 1, we want free afternoons")
        saved = client.get(f"/api/v1/trips/{trip['id']}").json()["activities"]
        assert not [row for row in saved if "13:30" <= row["start_time"] < "17:00"], events[-1]["message"]["content"]["changes"]
        assert not any("fill a long gap" in line for line in events[-1]["message"]["content"].get("changes", []))


def test_reworking_a_planned_day_is_marked_for_review_but_planning_one_is_not(app, monkeypatch):
    class Gardens(FakeProvider):
        def search(self, query, kind, center, radius, limit, timeout):
            return [place_search.parse_place(raw(f"g{n}", f"Garden {n}", EAST, 4.5, 5_000, offset=n), None) for n in range(6)]

    plan = [add("P1", start="09:00"), add("P2", start="11:00"), add("P3", start="13:30"), add("P4", start="16:00")]
    use(monkeypatch, FakeModel([call("search_places", {"query": "gardens", "kind": None, "destination": None})],
                               [call("update_itinerary", {"operations": plan})], [reply()], [reply()]), Gardens())
    with app_client(app) as client:
        trip = start_trip(client)
        first = ask(client, trip["id"], "Plan day 1 with free afternoons")[-1]["message"]["content"]
        assert first["review"]["size"] == "small" and first["review"]["days"][0]["added"]
        saved = client.get(f"/api/v1/trips/{trip['id']}").json()["activities"]
        drop = [{"action": "remove", "day": None, "place_ref": None, "activity_id": row["id"], "position": None,
                 "start_time": None, "duration_minutes": None, "notes": None} for row in saved[:2]]
        use(monkeypatch, FakeModel([call("update_itinerary", {"operations": drop})], [reply()], [reply()]), Gardens())
        second = ask(client, trip["id"], "Remove the first two stops of day 1")[-1]["message"]["content"]
        assert second["review"]["size"] == "major" and second["review"]["reasons"] == ["2 stops removed"]
        assert len(second["review"]["days"][0]["removed"]) == 2


def test_a_late_lunch_is_moved_into_lunchtime_and_a_missing_dinner_is_added(app, monkeypatch):
    class Rome(FakeProvider):
        def search(self, query, kind, center, radius, limit, timeout):
            if kind == "restaurant":
                return [place_search.parse_place(raw(f"r{n}", f"Trattoria {n}", EAST, 4.6, 3_000, kind="restaurant", offset=n), "restaurant")
                        for n in range(3)]
            return [place_search.parse_place(raw(f"s{n}", f"Ruin {n}", EAST, 4.6, 9_000, offset=n), None) for n in range(4)]

    rounds = [[call("search_places", {"query": "ruins", "kind": None, "destination": None}),
               call("search_places", {"query": "trattoria", "kind": "restaurant", "destination": None}, "c-food")]]
    # Like the paid Rome day: lunch at 14:45, just past lunchtime, and nothing for dinner.
    plan = [add("P1", start="09:00"), add("P2", start="11:00"), add("P5", start="14:45"), add("P3", start="16:15"),
            add("P4", start="20:00")]
    model = FakeModel(*rounds, [call("update_itinerary", {"operations": plan})], [reply()], [reply()])
    use(monkeypatch, model, Rome())
    with app_client(app) as client:
        trip = start_trip(client)
        events = ask(client, trip["id"], "Plan day 1")
        changes = events[-1]["message"]["content"]["changes"]
        saved = {row["place"]["name"]: row["start_time"][:5] for row in client.get(f"/api/v1/trips/{trip['id']}").json()["activities"]}
        lunch = next(name for name in saved if name.startswith("Trattoria") and "11:00" <= saved[name] <= "14:30")
        dinners = [name for name in saved if name.startswith("Trattoria") and "17:00" <= saved[name] <= "21:30"]
        assert lunch and len(dinners) == 1, saved
        assert any("so day 1 has lunch" in line for line in changes) and any(line.endswith("for dinner") for line in changes), changes
        assert len(events[-1]["message"]["content"]["server_meals"]) == 2


def test_a_lunch_only_day_gets_no_dinner_from_the_server(app, monkeypatch):
    class Rome(FakeProvider):
        def search(self, query, kind, center, radius, limit, timeout):
            if kind == "restaurant":
                return [place_search.parse_place(raw(f"r{n}", f"Trattoria {n}", EAST, 4.6, 3_000, kind="restaurant", offset=n), "restaurant")
                        for n in range(3)]
            return [place_search.parse_place(raw(f"s{n}", f"Ruin {n}", EAST, 4.6, 9_000, offset=n), None) for n in range(4)]

    rounds = [[call("search_places", {"query": "ruins", "kind": None, "destination": None}),
               call("search_places", {"query": "trattoria", "kind": "restaurant", "destination": None}, "c-food")]]
    plan = [add("P1", start="09:00"), add("P2", start="10:45"), add("P5", start="12:30"), add("P3", start="14:00")]
    use(monkeypatch, FakeModel(*rounds, [call("update_itinerary", {"operations": plan})], [reply()], [reply()]), Rome())
    with app_client(app) as client:
        trip = start_trip(client)
        ask(client, trip["id"], "Plan day 1 and leave the evening free")
        saved = client.get(f"/api/v1/trips/{trip['id']}").json()["activities"]
        assert not [row for row in saved if row["start_time"][:5] >= "17:00"], saved


def test_a_major_change_waits_on_a_copy_until_applied_and_can_be_dropped_or_refined(app, monkeypatch):
    class Gardens(FakeProvider):
        def search(self, query, kind, center, radius, limit, timeout):
            return [place_search.parse_place(raw(f"g{n}", f"Garden {n}", EAST, 4.5, 5_000, offset=n), None) for n in range(6)]

    plan = [add("P1", start="09:00"), add("P2", start="11:00"), add("P3", start="13:30"), add("P4", start="16:00")]
    use(monkeypatch, FakeModel([call("search_places", {"query": "gardens", "kind": None, "destination": None})],
                               [call("update_itinerary", {"operations": plan})], [reply()], [reply()]), Gardens())
    with app_client(app) as client:
        trip = start_trip(client)
        ask(client, trip["id"], "Plan day 1 with free afternoons")
        planned = client.get(f"/api/v1/trips/{trip['id']}").json()
        names = sorted(row["place"]["name"] for row in planned["activities"])

        def remove_two(start=0):
            rows = client.get(f"/api/v1/trips/{trip['id']}").json()["activities"]
            drop = [{"action": "remove", "day": None, "place_ref": None, "activity_id": row["id"], "position": None,
                     "start_time": None, "duration_minutes": None, "notes": None} for row in rows[start:start + 2]]
            use(monkeypatch, FakeModel([call("update_itinerary", {"operations": drop})], [reply()], [reply()]), Gardens())
            return ask(client, trip["id"], "Remove the first two stops of day 1")[-1]["message"]

        # Held: the trip, as anyone on it sees it, has not changed, and the copy is not listed as a trip.
        held = remove_two()
        assert held["content"]["preview"] == {"status": "waiting", "base_revision": planned["revision"]}
        after = client.get(f"/api/v1/trips/{trip['id']}").json()
        assert after["revision"] == planned["revision"] and sorted(row["place"]["name"] for row in after["activities"]) == names
        assert [card["id"] for card in client.get("/api/v1/trips").json()] == [trip["id"]]

        # Dropped: nothing changes, and it cannot be applied afterwards.
        dropped = client.post(f"/api/v1/trips/{trip['id']}/assistant/messages/{held['id']}/discard")
        assert dropped.status_code == 200 and dropped.json()["content"]["preview"]["status"] == "dropped"
        assert client.post(f"/api/v1/trips/{trip['id']}/assistant/messages/{held['id']}/apply",
                           json={"revision": planned["revision"]}).status_code == 404

        # Refined: asking again works on the same copy, so the first two stops are gone and two more go.
        remove_two()
        refined = remove_two(2)
        assert len(refined["content"]["review"]["days"][0]["removed"]) == 4
        assert client.get(f"/api/v1/trips/{trip['id']}").json()["revision"] == planned["revision"]

        # Applied: one new version with the change, undoable like any AI change.
        applied = client.post(f"/api/v1/trips/{trip['id']}/assistant/messages/{refined['id']}/apply",
                              json={"revision": planned["revision"]})
        assert applied.status_code == 200, applied.text
        body = applied.json()
        gone = {item["name"] for item in refined["content"]["review"]["days"][0]["removed"]}
        left = [row["place"]["name"] for row in body["trip"]["activities"]]
        assert body["trip"]["revision"] == planned["revision"] + 1 and not gone & set(left) and len(left) == len(names) - 4
        assert body["message"]["state"] == "applied" and body["message"]["content"]["preview"]["status"] == "applied"
        undone = client.post(f"/api/v1/trips/{trip['id']}/assistant/messages/{refined['id']}/undo",
                             json={"revision": body["trip"]["revision"]})
        assert undone.status_code == 200 and sorted(row["place"]["name"] for row in undone.json()["activities"]) == names


def test_a_small_change_on_a_planned_trip_still_saves_at_once(app, monkeypatch):
    class Gardens(FakeProvider):
        def search(self, query, kind, center, radius, limit, timeout):
            return [place_search.parse_place(raw(f"g{n}", f"Garden {n}", EAST, 4.5, 5_000, offset=n), None) for n in range(6)]

    plan = [add("P1", start="09:00"), add("P2", start="11:00"), add("P3", start="13:30"), add("P4", start="16:00")]
    use(monkeypatch, FakeModel([call("search_places", {"query": "gardens", "kind": None, "destination": None})],
                               [call("update_itinerary", {"operations": plan})], [reply()], [reply()]), Gardens())
    with app_client(app) as client:
        trip = start_trip(client)
        ask(client, trip["id"], "Plan day 1 with free afternoons")
        rows = client.get(f"/api/v1/trips/{trip['id']}").json()
        one = [{"action": "remove", "day": None, "place_ref": None, "activity_id": rows["activities"][0]["id"], "position": None,
                "start_time": None, "duration_minutes": None, "notes": None}]
        use(monkeypatch, FakeModel([call("update_itinerary", {"operations": one})], [reply()], [reply()]), Gardens())
        events = ask(client, trip["id"], "Remove the first stop")
        message = events[-1]["message"]
        assert "preview" not in message["content"] and message["state"] == "applied"
        assert any(event["type"] == "itinerary" for event in events)
        after = client.get(f"/api/v1/trips/{trip['id']}").json()
        assert after["revision"] == rows["revision"] + 1 and len(after["activities"]) == len(rows["activities"]) - 1


def test_weekday_wishes_wait_for_dates_on_an_undated_trip():
    from tripweave import assistant_tools, planning_style

    style = planning_style.read("Friday should be mostly shopping, no museums, and leave the evening free")
    undated = [{"day": number, "weekday": None} for number in range(1, 7)]
    days = assistant_tools._with_rules(style, {}, {}, undated)
    # No day is Friday yet, so no day gets Friday's free evening or its museum ban: they wait for real dates.
    assert all(day["plan_rules"]["evening"] != "free" and "museums" not in day["plan_rules"]["avoid"] for day in days)
    assert days[0]["plan_rules"]["weekday_wishes_waiting"] == ["Friday"]
    dated = assistant_tools._with_rules(style, {}, {}, [{"day": 1, "weekday": "Thursday"}, {"day": 2, "weekday": "Friday"}])
    assert dated[1]["plan_rules"]["evening"] == "free" and "weekday_wishes_waiting" not in dated[1]["plan_rules"]


def test_a_copy_left_by_a_cut_off_turn_is_removed_when_the_next_turn_starts(app, monkeypatch):
    import os

    from sqlalchemy import create_engine, select
    from sqlalchemy.orm import Session
    from tripweave import assistant_preview
    from tripweave.models import Trip, TripMember

    class Gardens(FakeProvider):
        def search(self, query, kind, center, radius, limit, timeout):
            return [place_search.parse_place(raw(f"g{n}", f"Garden {n}", EAST, 4.5, 5_000, offset=n), None) for n in range(6)]

    plan = [add("P1", start="09:00"), add("P2", start="11:00")]
    use(monkeypatch, FakeModel([call("search_places", {"query": "gardens", "kind": None, "destination": None})],
                               [call("update_itinerary", {"operations": plan})], [reply()], [reply()]), Gardens())
    with app_client(app) as client:
        trip = start_trip(client)
        ask(client, trip["id"], "Plan day 1")
        engine = create_engine(os.environ["DATABASE_URL"])
        with Session(engine) as db:  # what a crash mid-turn leaves: a copy nothing points at
            owner = db.scalar(select(TripMember.user_id).where(TripMember.trip_id == trip["id"]))
            assistant_preview.copy_trip(db, db.get(Trip, trip["id"]), owner)
            db.commit()
            assert len(db.scalars(select(Trip.id).where(Trip.preview_of == trip["id"])).all()) == 1
        use(monkeypatch, FakeModel([reply()]), Gardens())
        ask(client, trip["id"], "Thanks")
        with Session(engine) as db:
            assert db.scalars(select(Trip.id).where(Trip.preview_of == trip["id"])).all() == []


def test_the_assistant_answers_on_a_trip_without_dates_and_asks_for_dates_before_planning_days(app, monkeypatch):
    from uuid import uuid4
    from fastapi.testclient import TestClient

    # Even when the model tries to save, a draft is left as it is and the turn still ends with an answer.
    model = FakeModel([call("get_itinerary", {})], [call("update_itinerary", {"operations": [add("P1", start="10:00")]})],
                      [reply("Add your dates first, then I can plan each day.")])
    use(monkeypatch, model, FakeProvider())
    with TestClient(app) as client:
        assert client.post("/api/v1/auth/guest").status_code == 201
        draft = client.post("/api/v1/journey-drafts", json={"name": "Bucharest some time", "request_key": str(uuid4()),
                            "destinations": [{"name": "Bucharest", "timezone": "Europe/Bucharest", "days": 3}]})
        assert draft.status_code == 201, draft.text
        events = ask(client, draft.json()["id"], "Plan day 1 with museums")
    assert events[-1]["type"] == "message", events
    outputs = [json.loads(item["output"]) for item in model.seen[-1] if item.get("type") == "function_call_output"]
    seen, saved = outputs[0], outputs[-1]
    assert saved.get("applied") is not True, saved
    assert seen["trip"]["destinations"] == ["Bucharest"] and seen["days"] == []
    assert seen["dates_needed"] is True


def spot(name, north=0.0, category="Sightseeing"):
    return {"name": name, "latitude": 35.7 + north / 111_320, "longitude": 139.8, "category": category}


def test_spacing_accents_and_a_named_gate_do_not_hide_a_second_visit():
    # Both pairs were saved as two stops in a live Tokyo run.
    assert day_checks.same_landmark(spot("Matsuchiyama Shoden"), spot("Matsuchiyamashoden Park", 60, "Nature"))
    assert day_checks.same_landmark(spot("Sensō-ji"), spot("Senso-ji Hozomon Gate", 80))
    assert not day_checks.same_landmark(spot("Sensō-ji"), spot("Senso-ji Hozomon Gate", 900))
    assert not day_checks.same_landmark(spot("Sensō-ji"), spot("Asakusa Shrine", 80))
    assert not day_checks.same_landmark(spot("Sensō-ji"), spot("Sensoji Museum", 80))  # not a gate: the name is too short


@pytest.mark.parametrize("name,refused", [
    ("Kenninji Temple main entrance", True), ("Old Fort Exit", True),
    ("Brandenburg Gate", False), ("The Entrance Gallery", False),
])
def test_a_way_in_is_not_a_visit_but_a_famous_gate_is(name, refused):
    assert bool(day_checks.SUB_PLACE.search(name)) is refused


@pytest.mark.parametrize("order", [("Sensō-ji", "Senso-ji Hozomon Gate"), ("Senso-ji Hozomon Gate", "Sensō-ji")])
def test_of_a_sight_and_its_gate_added_together_the_gate_is_left_out(tmp_path, monkeypatch, order):
    from types import SimpleNamespace

    from sqlalchemy import create_engine
    from tripweave import assistant_review
    from tripweave.models import Base

    engine = create_engine(f"sqlite:///{(tmp_path / 'gate.sqlite3').as_posix()}")
    Base.metadata.create_all(engine)
    refs = {f"P{n}": SimpleNamespace(name=name, kind="attraction", category="Sightseeing") for n, name in enumerate(order)}
    cards = {f"P{n}": {"latitude": 35.7148, "longitude": 139.7967} for n in range(2)}
    turn = SimpleNamespace(engine=engine, trip_id="t", request_text="Plan day 1", refs=refs, cards=cards)
    reason, op = assistant_review._same_landmark(turn, [{"action": "add", "place_ref": ref} for ref in refs])
    engine.dispose()
    assert refs[op["place_ref"]].name == "Senso-ji Hozomon Gate" and "same visit" in reason
