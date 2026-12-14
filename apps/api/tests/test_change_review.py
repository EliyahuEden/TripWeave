"""A change to what was already planned is shown for review; filling empty days is not."""

from datetime import date

from tripweave import change_review

DATES = [date(2027, 5, 10), date(2027, 5, 11), date(2027, 5, 12)]


def stop(name, day=0, start="10:00", locked=False, category="Sightseeing"):
    return {"name": name, "category": category, "day": DATES[day].isoformat(), "start": start, "locked": locked,
            "lat": 38.7, "lon": -9.1}


def test_filling_empty_days_is_small_and_lists_what_was_added():
    found = change_review.review({}, {"a": stop("Castle"), "b": stop("Museum", 1)}, DATES)
    assert found["size"] == "small" and not found["reasons"]
    assert [(day["day"], [item["name"] for item in day["added"]]) for day in found["days"]] == [(1, ["Castle"]), (2, ["Museum"])]


def test_reworking_two_planned_days_is_major_and_keeps_the_booking_visible():
    before = {"a": stop("Castle"), "b": stop("Lunch", start="12:30", category="Food"), "c": stop("Opera", 1, "19:00", locked=True),
              "d": stop("Park", 1, "15:00")}
    after = {"a": stop("Castle", start="11:00"), "c": before["c"], "d": stop("Park", 1, "16:00"), "e": stop("Market")}
    found = change_review.review(before, after, DATES)
    assert found["size"] == "major" and "2 planned days changed" in found["reasons"]
    first, second = found["days"]
    assert [item["name"] for item in first["removed"]] == ["Lunch"] and [item["name"] for item in first["added"]] == ["Market"]
    assert first["moved"] == [{"name": "Castle", "from_day": 1, "from": "10:00", "to_day": 1, "to": "11:00"}]
    assert second["kept_locked"] == ["Opera"]


def test_one_swap_is_small_and_nothing_changed_is_no_review():
    before = {"a": stop("Castle"), "b": stop("Park", start="14:00")}
    assert change_review.review(before, dict(before), DATES) is None
    swapped = {"a": before["a"], "c": stop("Garden", start="14:00")}
    assert change_review.review(before, swapped, DATES)["size"] == "small"


def test_removing_the_hotel_is_major():
    before = {"h": stop("Hotel Avenida", start="22:00", category="Stay"), "a": stop("Castle")}
    found = change_review.review(before, {"a": before["a"]}, DATES)
    assert found["size"] == "major" and "the place to stay changed" in found["reasons"]


def test_each_changed_day_carries_its_proposed_order():
    before = {"a": stop("Castle") | {"position": 0}, "b": stop("Park", start="14:00") | {"position": 1}}
    after = {"b": before["b"] | {"position": 0, "start": "09:00"}, "c": stop("Garden", start="12:00") | {"position": 1},
             "a": before["a"] | {"position": 2, "start": "15:00"}}
    day = change_review.review(before, after, DATES)["days"][0]
    assert [(item["name"], item["start"]) for item in day["proposed"]] == [("Park", "09:00"), ("Garden", "12:00"), ("Castle", "15:00")]


def test_reorder_distinguishes_insertions_and_tracks_both_sides_of_a_move():
    first = stop("Cafe", start=None) | {"position": 0}
    second = stop("Cafe", start=None) | {"position": 1}
    original = {"one": first, "two": second}
    swapped = change_review.review(original, {"one": second, "two": first}, DATES)
    assert {item["id"] for item in swapped["days"][0]["edited"]} == {"one", "two"}
    assert [item["id"] for item in swapped["days"][0]["proposed"]] == ["two", "one"]
    inserted = change_review.review(original, {"new": first, "one": second, "two": second | {"position": 2}}, DATES)
    assert not inserted["days"][0]["edited"]
    moved = change_review.review(original, {"one": first | {"day": DATES[1].isoformat()}, "two": second}, DATES)
    source, target = moved["days"]
    assert source["departed"] == target["moved"] and len(target["moved"]) == 1
    assert not source["moved"] and not target["departed"]
