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
