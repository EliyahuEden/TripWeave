import pytest

from tripweave import trip_prompt


def read(text):
    return trip_prompt.interpret(trip_prompt.PromptRequest(prompt=text))


@pytest.mark.parametrize("text, start, end", [
    ("3 days in Lisbon from May 10 to May 12, 2027 for a couple", "2027-05-10", "2027-05-12"),
    ("Lisbon May 10 - 12, 2027", "2027-05-10", "2027-05-12"),
    ("Lisbon from May 10th to May 12th, 2027", "2027-05-10", "2027-05-12"),
    ("Lisbon from May 30 through June 2, 2027", "2027-05-30", "2027-06-02"),
    ("Lisbon from Dec 28 to Jan 3, 2028", "2027-12-28", "2028-01-03"),
    ("Lisbon starting May 12, 2027 for 3 days", "2027-05-12", "2027-05-14"),
])
def test_date_ranges_with_the_year_written_once(text, start, end):
    brief = read(text)
    assert (str(brief.start_date), str(brief.end_date)) == (start, end)


def test_two_ranges_or_a_range_and_another_date_ask_instead_of_guessing():
    for text in ("Lisbon May 10-12, 2027 and Porto May 14-16, 2027", "Lisbon May 10 to May 12, 2027, flying June 1, 2027"):
        brief = read(text)
        assert brief.start_date is None and brief.end_date is None


@pytest.mark.parametrize("text, travelers", [
    ("Lisbon for a couple", 2), ("Our honeymoon in Lisbon", 2), ("Lisbon with my wife", 2),
    ("A solo trip to Lisbon", 1), ("Lisbon for a family of four", 4), ("Lisbon for a family of 5", 5),
    ("Lisbon for 3 travellers, a couple and a friend", 3),  # a stated number wins
    ("Lisbon for a week", None),
])
def test_group_words_without_numbers(text, travelers):
    assert read(text).travelers == travelers


def test_shopping_and_nightlife_are_kept_as_interests_and_themes():
    brief = trip_prompt.interpret(trip_prompt.PromptRequest(
        prompt="5 days in Tokyo from December 1 2027, I love sightseeing, food, shopping and nightlife."))
    assert "Shopping" in brief.interests and "Food" in brief.interests
    assert brief.themes == ["Nightlife"]


def test_cities_listed_after_a_colon_are_read_in_order():
    brief = read("5 days from September 10 2028: Rome then Florence by train, balanced pace, I love history, art and food.")
    assert [city.name for city in brief.destinations] == ["Rome", "Florence"]


def test_a_colon_after_the_words_in_does_not_change_headed_prompts():
    brief = read("5 days in Tokyo from December 1 2027: I love food.")
    assert [city.name for city in brief.destinations] == ["Tokyo"]


def test_castles_and_old_towns_are_read_as_interests():
    brief = read("3 days in Prague, I love castles, old towns and local food.")
    assert {"Culture", "Sightseeing", "Food"} <= set(brief.interests)


def test_a_month_and_a_colon_end_the_destination_name():
    prompt = "4 days in Reykjavik in March, relaxed pace: see the waterfalls and glaciers, soak in hot springs."
    names = [city.name for city in trip_prompt.read_destinations(prompt, trip_prompt._plain(prompt))[0]]
    assert names == ["Reykjavik"]


def test_a_region_name_offers_its_biggest_places():
    from tripweave import city_index
    assert city_index.search("bali")[0].region == "Bali"
    assert city_index.search("paris")[0].country_code == "FR"  # a famous city still beats a region


@pytest.mark.parametrize("text, names", [
    ("Tokyo for a week in October with my family of four", ["Tokyo"]),
    ("Prague and Budapest in 8 days, beer, old town, castles", ["Prague", "Budapest"]),
    ("Mexico City for 5 days, tacos and murals", ["Mexico City"]),
    ("Chengdu for 4 days in April 2027, pandas and Sichuan food", ["Chengdu"]),
    ("Christmas markets in Vienna, 3 days", ["Vienna"]),  # a small town called Christmas is not read as a place
    ("Nice weather matters. 3 days in Porto", ["Porto"]),  # an everyday word starting a sentence
    ("A weekend in Nice, 2 days", ["Nice"]),
])
def test_cities_are_found_wherever_they_are_named(text, names):
    assert [city.name for city in read(text).destinations] == names


@pytest.mark.parametrize("text, days", [
    ("Cape Town for a week", 7), ("Two weeks in Lima and Cusco", 14), ("London, 4 nights", 5), ("Rome for 3 days", 3),
])
def test_trip_length_in_weeks_or_nights(text, days):
    assert read(text).duration_days == days


@pytest.mark.parametrize("text, size", [
    ("Paris, 3 days, just me", 1), ("Lisbon with my partner and me", 2), ("Rome, three of us", 3),
    ("Singapore with 2 kids and 2 adults", 4), ("Berlin with 3 friends", 4), ("Five friends in Berlin", 5),
])
def test_group_size_from_everyday_wording(text, size):
    assert read(text).travelers == size


def test_a_landmark_named_after_a_city_is_not_a_destination():
    brief = read("Plan three days in Lisbon from 2027-05-10 to 2027-05-12. Keep it relaxed with gardens and Belém Tower.")
    assert [city.name for city in brief.destinations] == ["Lisbon"]


@pytest.mark.parametrize("text, names", [
    ("Seville and Granada, 5 days", ["Seville", "Granada"]),  # English names the index lists as Sevilla
    ("Zurich and Lucerne for 5 days", ["Zurich", "Lucerne"]),
    ("Two weeks in Peru: Lima and Cusco", ["Lima", "Cusco"]),  # the country gives way to its cities
    ("Marrakech 4 days, souks, my partner and me", ["Marrakech"]),  # "me" is not a place
    ("Positano and Capri, 4 days", ["Positano", "Capri"]),  # small, but destinations in their own right
])
def test_more_city_names_are_read(text, names):
    assert [city.name for city in read(text).destinations] == names


def test_an_english_city_name_gets_its_own_time_zone():
    assert [city.timezone for city in read("Seville for 3 days").destinations] == ["Europe/Madrid"]


@pytest.mark.parametrize("text, size", [
    ("Hong Kong with my parents", 3), ("Vancouver with my parents and my brother", 4), ("Krakow, my sister and I", 2),
    ("Kyoto, group of 6", 6), ("Petra, party of 3", 3), ("Rome with my wife and my kids", None),
])
def test_group_size_from_people_named(text, size):
    assert read(text).travelers == size


@pytest.mark.parametrize("text, pace", [
    ("Hanoi, laid-back", "relaxed"), ("Quebec, gentle pace", "relaxed"), ("Venice, action-packed", "active"),
])
def test_more_pace_words(text, pace):
    assert read(text).pace == pace


@pytest.mark.parametrize("text, interests", [
    ("Barcelona: tapas and flamenco", {"Food", "Culture"}),
    ("Bergen, fjords and lakes", {"Nature"}),
    ("Hong Kong, dim sum and harbour views", {"Food", "Sightseeing"}),
    ("Napa for the wine", set()),  # drinks are not a food interest
])
def test_interests_from_dishes_sights_and_activities(text, interests):
    assert set(read(text).interests) == interests


def test_sept_is_september():
    brief = read("Warsaw, Sept 1-5, 2027")
    assert (brief.start_date.isoformat(), brief.end_date.isoformat()) == ("2027-09-01", "2027-09-05")
