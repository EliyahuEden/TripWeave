"""A planned day is judged against what was asked of it, and keeps its context while the model searches."""

import json
import os

import pytest
from fastapi.testclient import TestClient

from tripweave import assistant, assistant_compact, day_requirements, place_search, planning_style

from test_assistant import FakeModel, TwoPlaces, add, app, ask, call, plan_days, reply, start_trip, use  # noqa: F401
from test_place_search import FakeProvider, RAW


def rules(text="", pace="balanced"):
    return planning_style.day_rules(planning_style.read(text), weekday="Friday", number=3, count=6, pace=pace)


def stop(category, start="10:00", minutes=60, name="Stop"):
    return {"category": category, "start": start, "minutes": minutes, "name": name, "day": "2027-12-10"}


def lacking(request, *stops, pace="balanced"):
    return day_requirements.unmet(day_requirements.requirements(request, rules(request, pace)), list(stops))


FULL = "Plan day 3 completely with lunch and dinner."


def test_one_sight_does_not_complete_a_full_day_with_two_meals():
    assert lacking(FULL, stop("Sightseeing")) == ["No lunch yet", "No dinner yet", "Needs more to see or do"]
    done = (stop("Sightseeing", "09:00"), stop("Food", "12:30"), stop("Nature", "15:00"), stop("Food", "19:00"))
    assert lacking(FULL, *done) == []


def test_one_food_stop_cannot_be_both_meals_and_a_snack_is_not_a_meal():
    visits = stop("Sightseeing"), stop("Culture", "15:00")
    assert lacking(FULL, *visits, stop("Food", "12:30")) == ["No dinner yet"]
    assert lacking(FULL, *visits, stop("Food", None)) == ["No dinner yet"]
    assert lacking(FULL, *visits, stop("Food", "12:30", 30), stop("Food", "19:00")) == ["No lunch yet"]


@pytest.mark.parametrize("request_text,stops", [
    ("Plan day 3 as a food tour.", (stop("Food", "11:00", 180),)),
    ("Plan day 3. Save one morning sight and lunch.", (stop("Sightseeing"), stop("Food", "12:30"))),
    ("Plan day 3. Keep the evening free, lunch only.", (stop("Sightseeing"), stop("Nature", "15:00"), stop("Food", "12:30"))),
    ("Plan a relaxed day 3 with a long lunch and dinner.", (stop("Nature"), stop("Food", "12:30"), stop("Food", "19:00"))),
])
def test_deliberately_light_days_are_complete(request_text, stops):
    assert lacking(request_text, *stops) == []


def test_flexible_meals_and_a_requested_place_to_stay():
    flexible = "Plan day 3, flexible meals."
    assert lacking(flexible, stop("Sightseeing"), stop("Culture")) == []
    stay = "Plan day 3 completely with lunch and dinner and add a hotel to stay in as the last stop."
    day = (stop("Sightseeing"), stop("Culture"), stop("Food", "12:30"), stop("Food", "19:00"))
    assert lacking(stay, *day) == ["No place to stay yet"]
    assert lacking(stay, *day, stop("Stay", "22:00", 30)) == []


def test_only_planning_requests_set_expectations():
    assert day_requirements.requested_numbers("Plan day 3 only", {3}, 6) == {3}
    assert day_requirements.requested_numbers("Plan every day of my trip", set(), 3) == {1, 2, 3}
    assert day_requirements.requested_numbers("How far is it on day 3?", {3}, 6) == set()
    assert day_requirements.requested_numbers("Swap the museum on day 2", {2}, 6) == set()


# --- the six-day Bucharest Friday ---

FRIDAY = ("Plan Friday (day 3) only. We are four friends who enjoy Christmas markets, restaurants and shopping. We want a "
          "balanced trip, but Friday should be mostly shopping and relaxing. We don't want museums on Friday and we prefer "
          "to leave the evening free.")


class Bucharest(FakeProvider):
    """Shops and a restaurant are there; the seasonal market is not."""

    def search(self, query, kind, center, radius, limit, timeout):
        if "market" in query.lower():
            return []
        stem = query.split()[0].title()
        google = "restaurant" if "restaurant" in query else "shopping_mall" if "shop" in query else "park"
        return [place_search.parse_place(RAW | {
            "id": f"{stem}{n}", "displayName": {"text": f"{stem} Place {n}"}, "primaryType": google, "types": [google],
            "location": {"latitude": 44.43 + n * 0.002, "longitude": 26.10 + n * 0.002},
        }, "restaurant" if google == "restaurant" else "shopping" if google == "shopping_mall" else "park")
            for n in range(6)]


class GivesUpThenSaves:
    """Reads the trip, searches four times, gives up the way the live model did, and saves once it is shown the day."""
    name = "fake-model"

    def __init__(self):
        self.seen, self.step = [], 0

    def respond(self, instructions, items, tools, force_reply, timeout):
        self.seen.append([dict(item) for item in items])
        self.step += 1
        outputs = [json.loads(item["output"]) for item in items if item.get("type") == "function_call_output"]
        if self.step == 1:
            return [call("get_itinerary", {}, "read")], assistant.Usage()
        if self.step <= 5:
            query = ["shops", "restaurants", "Christmas market", "parks"][self.step - 2]
            return [call("search_places", {"query": query, "kind": None, "destination": None}, f"s{self.step}")], assistant.Usage()
        if self.step == 6:
            return [reply("I could not save a Friday plan without the day's rules.")], assistant.Usage()
        if self.step == 7:
            refs = {place["name"]: place["ref"] for out in outputs for place in out.get("places", [])}
            operations = [add(refs["Shops Place 0"], 3, "10:30"), add(refs["Restaurants Place 0"], 3, "12:30"),
                          add(refs["Parks Place 0"], 3, "14:30")]
            return [call("update_itinerary", {"operations": operations}, "save")], assistant.Usage()
        return [reply("Friday is planned. No Christmas market turned up in the search.")], assistant.Usage()


def bucharest_trip(client):
    """Six days with enough saved stops that the first read is well over the size that gets shortened."""
    assert client.post("/api/v1/auth/guest").status_code == 201
    trip = client.post("/api/v1/trips", json=dict(name="Bucharest", destinations=["Bucharest"], start_date="2027-12-08",
                                                  end_date="2027-12-13", timezone="Europe/Bucharest")).json()
    for index, day in enumerate(["2027-12-08", "2027-12-09", "2027-12-10", "2027-12-11"]):
        trip = client.post(f"/api/v1/trips/{trip['id']}/activities", json=dict(
            revision=trip["revision"], day=day, place=dict(name=f"Saved stop {index}", category="Sightseeing"),
            duration_minutes=60, start_time="17:00", locked=day == "2027-12-10", notes="A note. " * 30)).json()
    return trip


def test_the_friday_keeps_its_rules_and_stops_through_four_searches_and_is_saved(app, monkeypatch):
    model = GivesUpThenSaves()
    use(monkeypatch, model, Bucharest())
    with TestClient(app) as client:
        trip = bucharest_trip(client)
        locked = next(a for a in trip["activities"] if a["locked"])
        events = ask(client, trip["id"], FRIDAY)
        answer = events[-1]["message"]
        saved = client.get(f"/api/v1/trips/{trip['id']}").json()
        history = client.get(f"/api/v1/trips/{trip['id']}/assistant").json()["messages"]

    # When the model gave up, the earlier read had been shortened but still held Friday's rules, stops and the revision.
    shortened = next(json.loads(item["output"]) for item in model.seen[5]
                     if item.get("type") == "function_call_output" and "Shortened copy" in item["output"])
    friday = shortened["days"][2]
    assert (friday["date"], friday["weekday"], friday["city"]) == ("2027-12-10", "Friday", "Bucharest")
    assert friday["plan_rules"]["evening"] == "free" and "museums" in friday["plan_rules"]["avoid"]
    assert [item["name"] for item in friday["stops"]] == ["Saved stop 2"] and friday["stops"][0]["locked"]
    assert shortened["trip"]["revision"] == trip["revision"]
    assert "stops" not in shortened["days"][0]

    # One fresh look, then a saved day. The locked visit is untouched and nothing was invented.
    nudge = json.loads(model.seen[6][-1]["output"])
    assert nudge["not_done"] == ["2027-12-10: No lunch yet"] and nudge["current"]["days"][2]["stops"]
    assert len(model.seen) == 8
    fridays = [a for a in saved["activities"] if a["day"] == "2027-12-10"]
    assert sorted(a["place"]["name"] for a in fridays) == ["Parks Place 0", "Restaurants Place 0", "Saved stop 2", "Shops Place 0"]
    assert next(a for a in fridays if a["id"] == locked["id"])["start_time"] == locked["start_time"]
    outcome = answer["content"]["day_outcomes"][0]
    assert outcome["status"] == "saved", outcome
    assert history[-1]["content"]["day_outcomes"] == answer["content"]["day_outcomes"]


def test_a_second_empty_reply_is_accepted_and_reported_without_looping(app, monkeypatch):
    model = FakeModel([call("search_places", {"query": "food", "kind": None, "destination": None})],
                      [reply("Nothing suits.")], [reply("Still nothing suits.")], [reply("Never asked for.")])
    use(monkeypatch, model, TwoPlaces())
    with TestClient(app) as client:
        trip = start_trip(client)
        answer = ask(client, trip["id"], "Plan day 1.")[-1]["message"]
    assert len(model.seen) == 3 and answer["content"]["text"] == "Still nothing suits."
    assert answer["content"]["day_outcomes"][0]["status"] == "unchanged"


def test_a_question_without_a_question_mark_waits_and_is_not_pushed(app, monkeypatch):
    question = call("reply", {"text": "Tell me which of the two you prefer.", "sections": [], "suggestions": [], "needs_answer": True})
    model = FakeModel([call("search_places", {"query": "food", "kind": None, "destination": None})], [question])
    use(monkeypatch, model, TwoPlaces())
    with TestClient(app) as client:
        trip = start_trip(client)
        events = plan_days(client, trip["id"], [1])
    assert len(model.seen) == 2
    assert events[-1]["outcomes"]["1"]["status"] == "waiting" and events[-1]["outcomes"]["1"]["next"] == "answer"


def test_a_search_that_is_down_is_reported_as_failed(app, monkeypatch):
    class Down(FakeProvider):
        def search(self, *args):
            raise assistant.ProviderUnavailable()

    use(monkeypatch, FakeModel([call("search_places", {"query": "food", "kind": None, "destination": None})],
                               [reply("Search is down, try later.")]), Down())
    with TestClient(app) as client:
        trip = start_trip(client)
        outcome = ask(client, trip["id"], "Plan day 1.")[-1]["message"]["content"]["day_outcomes"][0]
    assert (outcome["status"], outcome["reason"], outcome["next"]) == ("failed", "Place search was unavailable", "retry")


def test_one_saved_stop_is_partial_and_the_progress_answer_and_history_agree(app, monkeypatch):
    name = place_search.parse_place(RAW, "restaurant").name

    class OneStop(FakeModel):
        def respond(self, instructions, items, *args):
            outputs = [json.loads(item["output"]) for item in items if item.get("type") == "function_call_output"]
            if not outputs:
                return [call("search_places", {"query": "food", "kind": None, "destination": None})], assistant.Usage()
            if len(outputs) == 1:
                ref = next(place["ref"] for place in outputs[0]["places"] if place["name"] == name)
                return [call("update_itinerary", {"operations": [add(ref, 1, "12:30")]})], assistant.Usage()
            return [reply("Day 1 is planned.")], assistant.Usage()

    use(monkeypatch, OneStop(), TwoPlaces())
    with TestClient(app) as client:
        trip = start_trip(client)
        response = client.post(f"/api/v1/trips/{trip['id']}/assistant/plan-days", json={"days": [{"day": 1, "text": FULL.replace("3", "1")}]})
        events = [json.loads(line) for line in response.text.splitlines() if line]
        history = client.get(f"/api/v1/trips/{trip['id']}/assistant").json()["messages"]
        saved = client.get(f"/api/v1/trips/{trip['id']}").json()["activities"]
    done = events[-1]["outcomes"]["1"]
    answer = next(event["message"] for event in events if event["type"] == "message")
    day_done = next(event for event in events if event["type"] == "day_done")
    assert done["status"] == "partial" and "No dinner yet" in done["unmet"] and day_done["ok"] is False
    assert done == day_done["outcome"] == answer["content"]["day_outcome"] == history[-1]["content"]["day_outcome"]
    # The part that was saved stays, and is named so a later removal can be recognised.
    assert done["saved_ids"] == [saved[0]["id"]] and history[0]["content"]["planning"]["2027-05-10"]["meals"] == ["lunch", "dinner"]


def test_shortening_keeps_the_fixed_bookings_and_is_stable():
    read = {"trip": {"revision": 4, "days": 2, "brief": {"notes": "x" * 2000}},
            "days": [{"day": 1, "date": "2027-05-10", "stops": []}, {"day": 2, "date": "2027-05-11", "stops": [
                {"activity_id": "a", "name": "Booked", "category": "Food", "start_time": "13:00", "duration_minutes": 60,
                 "locked": True}]}],
            "fixed_commitments": [{"title": "Train"}]}
    once = assistant_compact.shrink_output(json.dumps(read), {"2027-05-10"})
    data = json.loads(once)
    assert data["fixed_commitments"] == [{"title": "Train"}] and "brief" not in data["trip"]
    assert data["days"][1]["locked_stops"][0]["name"] == "Booked"
    assert assistant_compact.shrink_output(once, {"2027-05-10"}) == once


def test_saying_where_to_stay_does_not_ask_for_a_hotel_stop():
    day = (stop("Sightseeing"), stop("Culture"), stop("Food", "12:30"), stop("Food", "19:00"))
    assert lacking("Plan day 3. We want to stay in the old town.", *day) == []
    assert lacking("Plan day 3 and include a boutique hotel to stay in.", *day) == ["No place to stay yet"]


def test_a_day_outside_the_trip_is_refused_rather_than_planned_without_a_limit(app, monkeypatch):
    model = FakeModel([reply("Never asked.")])
    use(monkeypatch, model, TwoPlaces())
    with TestClient(app) as client:
        trip = start_trip(client)
        response = client.post(f"/api/v1/trips/{trip['id']}/assistant/messages", json={"text": "Plan day 9.", "day": 9})
    assert json.loads(response.text)["type"] == "error" and not model.seen
