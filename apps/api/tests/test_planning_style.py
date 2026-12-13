"""The traveller's own words decide the soft planning rules; hard rules are never touched by them."""

import pytest

from tripweave import day_checks, planning_style, trip_prompt

BUCHAREST = ("I am traveling to Bucharest for six days with three friends. We enjoy Christmas markets, restaurants and "
             "shopping. We want a balanced trip, but Friday should be mostly shopping and relaxing. We don't want museums "
             "on Friday and we prefer to leave the evening free.")


def rules(text: str, weekday: str = "Friday", number: int = 3, count: int = 6, pace: str = "balanced") -> dict:
    return planning_style.day_rules(planning_style.read(text), weekday=weekday, number=number, count=count, pace=pace)


def test_the_bucharest_request_makes_friday_an_exception_and_leaves_the_other_days_balanced():
    brief = trip_prompt.interpret(trip_prompt.PromptRequest(prompt=BUCHAREST))
    assert [city.name for city in brief.destinations] == ["Bucharest"] and brief.duration_days == 6
    assert brief.travelers == 4 and brief.pace == "balanced"
    assert brief.interests == ["Food", "Shopping"] and brief.themes == ["Christmas markets"]  # museums were a "no"
    assert brief.wishes == ["Friday: mostly rest and shopping, no museums, evening kept free"]
    friday = rules(BUCHAREST)
    assert friday["evening"] == "free" and friday["meals"] == "lunch" and friday["avoid"] == ["museums"]
    assert friday["max_shops"] is None and friday["min_sights"] == 0 and not friday["fill_gaps"]
    thursday = rules(BUCHAREST, "Thursday", 2)
    assert thursday["evening"] == "after_dinner" and thursday["meals"] == "lunch_and_dinner" and thursday["max_shops"] == 2


@pytest.mark.parametrize("text, key, value", [
    ("Late mornings please, and limited walking", "start", "10:30"),
    ("Late mornings please, and limited walking", "walking", "short"),
    ("We want free afternoons", "keep_free", ["afternoon"]),
    ("Keep the mornings free", "start", "12:00"),
    ("Remove evening activities", "evening", "free"),
    ("Family trip with two kids, frequent breaks, early evenings", "evening", "quiet"),
    ("Family trip with two kids, frequent breaks, early evenings", "fill_gaps", False),
    ("Flexible meals, no restaurant reservations", "meals", "flexible"),
    ("No nightlife please", "avoid", ["nightlife"]),
    ("Plan a step-free evening", "keep_free", []),
    ("Make day 3 more relaxed", "focus", ["rest"]),
    ("Make day 3 more relaxed", "evening", "optional"),
])
def test_wishes_become_rules(text, key, value):
    assert rules(text)[key] == value


def test_a_wish_for_one_day_stays_on_that_day():
    assert rules("Make day 3 more relaxed", number=2)["focus"] == []
    assert rules("Saturday is for shopping", "Saturday", 4)["max_shops"] is None
    assert rules("Saturday is for shopping", "Sunday", 5)["max_shops"] == 2
    assert rules("The last day should be relaxed", number=6, count=6)["focus"] == ["rest"]


def test_a_later_request_wins_and_the_default_is_unchanged():
    style = planning_style.for_texts(["Remove evening activities", "On day 2 add an evening stop"])
    day_two = planning_style.day_rules(style, weekday="Tuesday", number=2, count=4)
    assert day_two["evening"] == "after_dinner" and "evening" not in day_two["keep_free"]
    assert planning_style.day_rules(style, weekday="Monday", number=1, count=4)["evening"] == "free"
    default = planning_style.day_rules(planning_style.Style(), weekday="Monday", number=1, count=4)
    assert default == rules("") | {"why": []} and default["evening"] == "after_dinner" and default["fill_gaps"]


def stop(name, category, start, minutes=60, locked=False):
    return {"activity_id": name, "name": name, "category": category, "start_time": start, "duration_minutes": minutes,
            "locked": locked}


def day(stops, plan_rules=None, number=3):
    return {"day": number, "weekday": "Friday", "stops": stops, **({"plan_rules": plan_rules} if plan_rules else {})}


SHOPPING_FRIDAY = [stop("Lipscani shops", "Shopping", "10:30", 90), stop("Caru' cu bere", "Food", "12:30", 75),
                   stop("Calea Victoriei boutiques", "Shopping", "14:00", 120), stop("AFI Cotroceni", "Shopping", "16:30", 90)]


def test_a_shopping_day_that_ends_early_is_not_a_mistake_when_the_traveller_asked_for_it():
    friday = rules(BUCHAREST)
    assert day_checks.balance_checks([day(SHOPPING_FRIDAY, friday)], {3}) == []
    assert day_checks.early_finish([day(SHOPPING_FRIDAY, friday)], False) == []
    assert day_checks.holes([day(SHOPPING_FRIDAY, friday)]) == []
    assert day_checks.wish_checks([day(SHOPPING_FRIDAY, friday)], {3}) == []
    # The same day with no wishes is flagged as before: three shops and no evening.
    assert day_checks.balance_checks([day(SHOPPING_FRIDAY)], {3})
    assert day_checks.early_finish([day(SHOPPING_FRIDAY)], False)


def test_a_museum_or_an_evening_stop_on_the_friday_is_reported_but_a_locked_booking_is_not():
    friday = rules(BUCHAREST)
    stops = SHOPPING_FRIDAY + [stop("National Museum of Art", "Culture", "11:00"), stop("Control Club", "Nightlife", "21:00"),
                               stop("Opera booking", "Culture", "19:00", 120, locked=True)]
    found = day_checks.wish_checks([day(stops, friday)], {3})
    assert len(found) == 2
    assert "no museums" in found[0] and "National Museum of Art" in found[0]
    assert "keeps the evening free" in found[1] and "Control Club" in found[1]


def test_free_afternoons_are_not_filled():
    free = rules("We want free afternoons")
    stops = [stop("Old town", "Sightseeing", "09:00", 120), stop("Lunch", "Food", "11:30"), stop("Park", "Nature", "18:00"),
             stop("Dinner", "Food", "19:30", 90)]
    assert day_checks.holes([day(stops, free)]) == []
    assert day_checks.holes([day(stops)])  # by default five empty hours are a hole


def test_two_days_in_one_sentence_keep_their_own_wishes():
    style = planning_style.read("Saturday is for shopping and Sunday should be relaxed.")
    assert style.days["saturday"].focus == {"shopping"} and style.days["sunday"].focus == {"rest"}
    both = planning_style.read("Saturday and Sunday are for shopping.")
    assert both.days["saturday"].focus == both.days["sunday"].focus == {"shopping"}
    uffizi = planning_style.read("We booked the Uffizi for the morning of day 2, keep the afternoon of day 2 free.")
    assert uffizi.days["day 2"].free == {"afternoon"}


def test_named_places_to_see_and_to_skip_are_read_from_the_request():
    style = planning_style.read("We must see the Louvre and Sainte-Chapelle, but skip the Eiffel Tower. No museums on Friday.")
    assert style.must_see == ("Louvre", "Sainte-Chapelle") and style.skip_places == ("Eiffel Tower",)
    # A kind of place in lower case is not a name; weekdays are never places.
    assert planning_style.read("We want to see museums on Friday").must_see == ()
    assert planning_style.read("Definitely visit Park Güell, Casa Batlló and the Sagrada Familia").must_see == (
        "Park Güell", "Casa Batlló", "Sagrada Familia")
    later = planning_style.for_texts(["We must see the Louvre", "Actually skip the Louvre, we've been"])
    assert later.must_see == () and later.skip_places == ("Louvre",)
    assert "Must see: Louvre, Sainte-Chapelle" in planning_style.summary(style)


def test_step_free_access_is_read_and_shortens_the_walks():
    for text in ("My mother uses a wheelchair", "We need step-free places", "We have a stroller", "She can't climb stairs"):
        style = planning_style.read(text)
        assert style.step_free, text
        rules = planning_style.day_rules(style, weekday="Monday", number=1, count=3)
        assert rules["step_free"] and rules["walking"] == "short", text
    assert not planning_style.read("We love climbing the stairs to viewpoints").step_free


def test_a_place_the_traveller_left_out_is_flagged_when_planned():
    style = planning_style.read("Skip the Eiffel Tower please")
    rules = planning_style.day_rules(style, weekday="Monday", number=1, count=2)
    day = {"day": 1, "plan_rules": rules, "stops": [
        {"name": "Eiffel Tower Summit", "category": "Sightseeing", "start_time": "10:00", "duration_minutes": 90, "locked": False}]}
    assert any("leave out Eiffel Tower" in line for line in day_checks.wish_checks([day], {1}))


def test_place_names_written_in_lower_case_are_read_but_kinds_and_habits_are_not():
    style = planning_style.read("we must see the louvre and sainte-chapelle, but skip the eiffel tower please")
    assert style.must_see == ("Louvre", "Sainte-Chapelle") and style.skip_places == ("Eiffel Tower",)
    assert planning_style.read("i want to see the arc de triomphe on friday").must_see == ("Arc de Triomphe",)
    for text in ("skip museums", "we want to see some markets", "avoid walking too much", "avoid crowds", "skip it",
                 "we want to see lots of churches"):
        style = planning_style.read(text)
        assert style.must_see == () and style.skip_places == (), text


def test_long_lower_case_names_are_read_whole_and_end_at_time_words():
    assert planning_style.read("we must see the church of the holy sepulchre").must_see == ("Church of the Holy Sepulchre",)
    assert planning_style.read("i want to see the museum of modern art on friday").must_see == ("Museum of Modern Art",)
    assert planning_style.read("we must see the sagrada familia tomorrow morning").must_see == ("Sagrada Familia",)
    assert planning_style.read("skip the cathedral of saint john the divine this time").skip_places == ("Cathedral of Saint John the Divine",)
