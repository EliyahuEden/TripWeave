"""Problems found in a real four-day run: days that took each other's anchors, and a reply that denied its own save."""

from datetime import datetime
from types import SimpleNamespace

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from tripweave import assistant, assistant_review, assistant_tools
from tripweave.models import AssistantMessage, Base

DAYS = [{"day": 1, "date": "2026-12-16", "city": "Tel Aviv"}, {"day": 2, "date": "2026-12-17", "city": "Tel Aviv"}]
OUTLINE = {"fits": {"start": "2026-12-16", "cities": ["Tel Aviv", "Tel Aviv"]},
           "days": [{"day": 1, "place_ids": ["museum"], "spare_place_ids": ["spare"]},
                    {"day": 2, "place_ids": ["port", "market"], "spare_place_ids": []}]}


@pytest.fixture
def engine(tmp_path):
    engine = create_engine(f"sqlite:///{(tmp_path / 'audit.sqlite3').as_posix()}")
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        db.add(AssistantMessage(trip_id="t", role="assistant", content={"outline": OUTLINE}, created_at=datetime(2026, 12, 15)))
        db.commit()
    yield engine
    engine.dispose()


def turn_for(engine, **extra):
    return SimpleNamespace(engine=engine, home_id="t", use_outline=True, context=None, trip_id="t",
                           request_text="Plan day 1", applied_revision=None, counter=object(), **extra)


def test_the_places_kept_for_other_days_are_the_outlines_picks_for_them(engine):
    turn = turn_for(engine)
    assert assistant_tools.other_day_places(turn, DAYS, 1) == {"port", "market"}
    assert assistant_tools.other_day_places(turn, DAYS, 2) == {"museum"}  # a spare is not anyone's anchor


def test_a_turn_on_its_own_holds_nothing_back(engine):
    turn = turn_for(engine)
    turn.counter = None
    assert assistant_tools.other_day_places(turn, DAYS, 1) == set()


def test_an_outline_that_no_longer_fits_the_trip_holds_nothing_back(engine):
    moved = [{**DAYS[0], "date": "2026-12-20"}, DAYS[1]]
    assert assistant_tools.other_day_places(turn_for(engine), moved, 1) == set()


def test_a_day_may_not_add_the_anchor_another_day_was_given(engine, monkeypatch):
    monkeypatch.setattr(assistant_review, "_get_itinerary", lambda turn: {"days": DAYS})
    refs = {"P1": SimpleNamespace(name="Tel Aviv Port", kind="attraction", category="Sightseeing"),
            "P2": SimpleNamespace(name="Yarkon Park", kind="attraction", category="Nature")}
    cards = {"P1": {"provider_id": "port"}, "P2": {"provider_id": "park"}}
    turn = turn_for(engine, refs=refs, cards=cards)
    hit = assistant_review._other_days_place(turn, [{"action": "add", "day": 1, "place_ref": "P2"},
                                                    {"action": "add", "day": 1, "place_ref": "P1"}])
    assert hit and refs[hit[1]["place_ref"]].name == "Tel Aviv Port" and "another day" in hit[0]
    # On its own day, or when the traveller named it, the place is fine.
    assert assistant_review._other_days_place(turn, [{"action": "add", "day": 2, "place_ref": "P1"}]) is None
    turn.request_text = "Plan day 1 with the Tel Aviv Port"
    assert assistant_review._other_days_place(turn, [{"action": "add", "day": 1, "place_ref": "P1"}]) is None


@pytest.mark.parametrize("claim", [
    "The itinerary save hit a day-assignment error, so the changes did not apply.",
    "The changes were not saved.",
    "Saving failed, so nothing was saved.",
])
def test_a_reply_that_denies_a_save_the_server_made_loses_that_sentence(claim):
    saved = SimpleNamespace(applied_revision=10)
    text = f"I put together a full Old Jaffa day. {claim} Check the opening hours of the market."
    assert assistant._without_false_failure(saved, text) == "I put together a full Old Jaffa day. Check the opening hours of the market."
    assert assistant._without_false_failure(saved, claim) == "I made the changes below."


def test_a_failure_is_kept_when_nothing_was_saved_or_the_complaint_is_about_something_else():
    nothing = SimpleNamespace(applied_revision=None)
    text = "The itinerary save hit an error, so the changes did not apply."
    assert assistant._without_false_failure(nothing, text) == text
    other = "I couldn't add the mall: it was rejected as a shopping stop."
    assert assistant._without_false_failure(SimpleNamespace(applied_revision=3), other) == other


def card(name, lat, lon=34.77):
    return {"name": name, "latitude": lat, "longitude": lon, "category": "Sightseeing"}


def test_two_places_that_are_one_visit_are_kept_once_and_the_day_takes_a_spare_instead():
    from tripweave import trip_outline

    cards = {"P1": card("Tel Aviv Port", 32.0970), "P2": card("Tel Aviv Port Market", 32.0972), "P3": card("Yarkon Park", 32.10),
             "P4": card("Dizengoff Square", 32.0775)}
    plan = {"days": [{"day": 1, "place_refs": ["P3"], "spare_refs": []},
                     {"day": 2, "place_refs": ["P1", "P2"], "spare_refs": ["P4"]}]}
    lost = trip_outline.dedupe_landmarks(plan, cards)
    assert lost == {2: 1} and plan["days"][1]["place_refs"] == ["P1"]
    trip_outline.promote_spares(plan, lost)
    assert plan["days"][1]["place_refs"] == ["P1", "P4"] and plan["days"][1]["spare_refs"] == []


def stop(name, start, minutes, category="Sightseeing", locked=False):
    return {"activity_id": name, "name": name, "start_time": start, "duration_minutes": minutes, "category": category, "locked": locked}


def late_day(extra):
    stops = [stop(f"S{n}", f"{9 + n}:00", 60) for n in range(5)] + [stop("Lunch", "13:30", 60, "Food"),
             stop("Dinner", "19:00", 90, "Food"), *extra]
    return {"day": 2, "date": "2026-12-17", "stops": stops}


def run_trim(monkeypatch, day, touched=(2,)):
    from tripweave import assistant_fill

    applied = []

    class FakeSession:
        def __init__(self, *_args, **_kwargs): pass
        def __enter__(self): return self
        def __exit__(self, *_exc): return False
        def get(self, *_args): return SimpleNamespace(revision=4)
        def rollback(self): pass

    turn = SimpleNamespace(engine=None, trip_id="t", actor_id="a", refs={}, touched_days=set(touched), base_revision=None,
                           applied_revision=None, commit=lambda db, trip: None,
                           apply=lambda db, trip, actor, operations, refs: applied.extend(operations) or ([], None))
    monkeypatch.setattr(assistant_fill, "Session", FakeSession)
    monkeypatch.setattr(assistant_fill, "_get_itinerary", lambda _turn: {"days": [day]})
    return assistant_fill._trim_late_days(turn), applied


def test_a_packed_day_that_runs_past_ten_loses_its_last_sight(monkeypatch):
    notes, applied = run_trim(monkeypatch, late_day([stop("Old Port", "21:40", 60)]))
    assert applied == [{"action": "remove", "activity_id": "Old Port"}]
    assert notes == ["Removed Old Port from day 2 so the day ends by about 22:00"]


def test_a_day_that_ends_on_time_or_is_light_is_left_alone(monkeypatch):
    assert run_trim(monkeypatch, late_day([stop("Old Port", "19:30", 60)])) == ([], [])
    light = {"day": 2, "date": "2026-12-17", "stops": [stop("A", "09:00", 60), stop("B", "12:00", 60), stop("Night walk", "21:30", 75)]}
    assert run_trim(monkeypatch, light) == ([], [])
    assert run_trim(monkeypatch, late_day([stop("Old Port", "21:40", 60, locked=True)])) == ([], [])
    assert run_trim(monkeypatch, late_day([stop("Old Port", "21:40", 60)]), touched=(1,)) == ([], [])


def test_one_name_on_two_map_entries_is_one_visit_for_a_sight_but_not_for_a_restaurant():
    from tripweave import day_checks

    park = {"name": "Yarkon Park", "latitude": 32.1007, "longitude": 34.8070, "category": "Nature"}
    other = {"name": "Yarkon Park", "latitude": 32.1061, "longitude": 34.8316, "category": "Nature"}
    assert day_checks.same_landmark(park, other)
    assert not day_checks.same_landmark(park, {**other, "latitude": 32.2, "longitude": 34.9})  # a different place far away
    branch = {"name": "Cafe Nimrod Tel Aviv", "latitude": 32.07, "longitude": 34.77, "category": "Food"}
    assert not day_checks.same_landmark(branch, {**branch, "latitude": 32.09})


def test_a_day_that_lost_all_its_far_places_is_given_the_citys_best_instead_of_staying_empty():
    from tripweave import trip_outline

    def place(name, lat, lon, count):
        return SimpleNamespace(name=name, latitude=lat, longitude=lon, rating=4.6, rating_count=count, kind="attraction", category="Sightseeing")

    pool = {"P1": place("Colosseum", 41.890, 12.492, 90000), "P2": place("Roman Forum", 41.892, 12.486, 60000),
            "P3": place("Pantheon", 41.899, 12.477, 80000), "P4": place("Tivoli Gardens", 41.96, 12.80, 50000),
            "P5": place("Trevi Fountain", 41.901, 12.483, 95000)}
    plan = {"days": [{"day": 1, "place_refs": ["P1"], "title": "Ancient Rome", "theme": "", "must_see": []},
                     {"day": 2, "place_refs": ["P4"], "title": "Day trip: Tivoli", "theme": "", "must_see": []},
                     {"day": 3, "place_refs": [], "title": "Tivoli day trip: gardens", "theme": "stale", "must_see": ["P4"]}]}
    assert trip_outline.backfill_empty_days(plan, pool, {"P4"}, {1, 2}) == []  # the model left day 3 empty: not touched
    assert trip_outline.backfill_empty_days(plan, pool, {"P4"}, {1, 2, 3}) == [3]
    third = plan["days"][2]
    assert third["place_refs"][0] == "P5" and "P4" not in third["place_refs"] and "P1" not in third["place_refs"]
    assert "Tivoli" not in third["title"] and third["must_see"] == [] and plan["days"][1]["place_refs"] == ["P4"]


@pytest.mark.parametrize("asked,count,expected", [(None, 3, 3), (0, 3, 0), (2, 3, 2), (7, 3, 3), (-1, 3, 0), (4, 0, 0)])
def test_a_stop_position_past_the_ends_goes_to_the_nearest_end(asked, count, expected):
    from tripweave import itinerary_edits

    assert itinerary_edits._position(asked, count, "") == expected


def test_a_position_that_is_not_a_number_is_still_refused():
    from tripweave import itinerary_edits

    with pytest.raises(itinerary_edits.EditError):
        itinerary_edits._position("first", 3, " on day 1")
