import os
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient

from tripweave import place_search
from tripweave.main import create_app
from tripweave.provider_http import ProviderUnavailable

PHOTO = "places/abc123/photos/photo_1"
RAW = {
    "id": "abc123", "displayName": {"text": "Time Out Market"},
    "location": {"latitude": 38.707, "longitude": -9.146},
    "formattedAddress": "Av. 24 de Julho 49, Lisbon", "primaryType": "food_court", "types": ["food_court", "restaurant"],
    "rating": 4.5, "userRatingCount": 51234, "priceLevel": "PRICE_LEVEL_MODERATE",
    "editorialSummary": {"text": "Food hall with chef-run stalls."},
    "currentOpeningHours": {"openNow": True},
    "regularOpeningHours": {"weekdayDescriptions": ["Monday: 10:00 AM – 12:00 AM"]},
    "photos": [{"name": PHOTO, "authorAttributions": [{"displayName": "A. Photographer", "uri": "https://maps.google.com/x"}]}],
    "googleMapsUri": "https://maps.google.com/?cid=1", "websiteUri": "http://insecure.example",
}


@pytest.fixture(autouse=True)
def empty_cache():
    place_search.cache.clear()
    place_search._cards.clear()
    yield
    place_search.cache.clear()
    place_search._cards.clear()


def test_parse_place_reads_rating_price_hours_and_photo_credit():
    place = place_search.parse_place(RAW)
    assert place.provider_id == "abc123" and place.name == "Time Out Market"
    assert place.kind == "restaurant"
    assert (place.rating, place.rating_count, place.price_level, place.open_now) == (4.5, 51234, 2, True)
    assert place.hours == ["Monday: 10:00 AM – 12:00 AM"]
    assert place.photo.name == PHOTO and place.photo.credits[0].name == "A. Photographer"
    assert place.maps_url == "https://maps.google.com/?cid=1"
    assert place.website is None  # only https links are passed on


@pytest.mark.parametrize("primary, types, name, category", [
    ("educational_institution", ["establishment"], "Pasta Cooking Classes", "Culture"),
    ("tourist_attraction", ["art_studio"], "The Pottery Workshop", "Culture"),
    (None, ["point_of_interest"], "Ceramics Workshop", "Culture"),
    ("market", ["restaurant"], "Market Hall", "Shopping"),
    ("food_court", ["market"], "Market Hall", "Food"),
    (None, ["farmers_market"], "Saturday Market", "Shopping"),
    ("observation_deck", ["tourist_attraction"], "Hill Viewpoint", "Nature"),
    ("tourist_attraction", ["botanical_garden"], "Botanical Garden", "Nature"),
    ("unrecognized", ["tourist_attraction", "establishment"], "Unknown Place", "Sightseeing"),
    ({"unexpected": "type"}, [None, {"unexpected": "type"}], "Unknown Place", "Sightseeing"),
])
def test_google_types_set_category_independently_of_the_search_filter(primary, types, name, category):
    place = place_search.parse_place(RAW | {"primaryType": primary, "types": types, "displayName": {"text": name}},
                                    requested="attraction")
    assert place.kind == "attraction"
    assert place.category == category


@pytest.mark.parametrize("broken", [
    {k: v for k, v in RAW.items() if k != "id"},
    RAW | {"id": "bad id/../"},
    RAW | {"displayName": {"text": "  "}},
    RAW | {"location": {"latitude": 120, "longitude": 0}},
    "not a place",
])
def test_parse_place_drops_results_without_id_name_or_location(broken):
    assert place_search.parse_place(broken) is None


def test_parse_place_ignores_bad_optional_fields():
    place = place_search.parse_place(RAW | {"rating": 9, "userRatingCount": -1, "priceLevel": "CHEAP",
                                            "photos": [{"name": "../../etc"}], "regularOpeningHours": "x"})
    assert (place.rating, place.rating_count, place.price_level, place.photo, place.hours) == (None, None, None, None, [])


def test_google_search_sends_type_bias_and_field_mask(monkeypatch):
    sent = {}

    def respond(url, body, headers, timeout, limit):
        sent.update(url=url, body=body, headers=headers)
        return {"places": [RAW, RAW, {"id": "x"}]}

    monkeypatch.setattr(place_search, "post_json", respond)
    provider = place_search.GooglePlacesProvider("test-key")
    found = provider.search("seafood", "restaurant", place_search.Point(latitude=38.7, longitude=-9.1), 3000, 5, 2)
    assert sent["url"].endswith("places:searchText")
    assert sent["headers"]["X-Goog-Api-Key"] == "test-key"
    assert "places.rating" in sent["headers"]["X-Goog-FieldMask"]
    assert sent["body"]["includedType"] == "restaurant"
    assert sent["body"]["locationBias"]["circle"]["radius"] == 3000.0
    assert [p.provider_id for p in found] == ["abc123"]  # duplicates and broken rows dropped


def test_google_search_rejects_a_malformed_envelope(monkeypatch):
    monkeypatch.setattr(place_search, "post_json", lambda *a, **k: {"places": "nope"})
    with pytest.raises(ProviderUnavailable):
        place_search.GooglePlacesProvider("k").search("museums", None, None, 5000, 5, 2)


def test_photo_url_uses_media_endpoint_without_exposing_the_key(monkeypatch):
    seen = {}

    def respond(request, timeout):
        seen["url"] = request.full_url
        return {"photoUri": "https://lh3.googleusercontent.com/p/photo"}

    monkeypatch.setattr(place_search, "read_json", respond)
    url = place_search.GooglePlacesProvider("secret-key").photo_url(PHOTO, 640, 2)
    assert url == "https://lh3.googleusercontent.com/p/photo" and "secret-key" not in url
    assert seen["url"].startswith(f"https://places.googleapis.com/v1/{PHOTO}/media?maxWidthPx=640")
    with pytest.raises(ProviderUnavailable):
        place_search.GooglePlacesProvider("k").photo_url("../other", 640, 2)


class FakeProvider:
    name = "fake-places"

    def __init__(self, fail=False):
        self.calls = []
        self.fail = fail

    def search(self, query, kind, center, radius, limit, timeout):
        self.calls.append((query, kind, center))
        if self.fail:
            raise ProviderUnavailable()
        return [place_search.parse_place(RAW, kind)]

    def photo_url(self, photo_name, max_width, timeout):
        self.calls.append(("photo", photo_name, max_width))
        return "https://lh3.googleusercontent.com/p/photo"


def test_search_is_charged_once_and_then_served_from_cache():
    provider, charges = FakeProvider(), []
    request = place_search.PlaceSearch(query="Pastéis de nata", kind="cafe")
    center = place_search.Point(latitude=38.72, longitude=-9.14)
    first = place_search.search(provider, request, center, charges.append)
    again = place_search.search(provider, request.model_copy(update={"query": "pastéis de NATA "}), center, charges.append)
    assert first == again and len(provider.calls) == 1
    assert charges == [place_search.SEARCH_COST]


def test_spent_budget_stops_the_call():
    provider = FakeProvider()

    def spent(_key):
        raise ProviderUnavailable()

    with pytest.raises(ProviderUnavailable):
        place_search.search(provider, place_search.PlaceSearch(query="museums"), None, spent)
    assert provider.calls == []


def test_configured_needs_key_and_cost_limits(monkeypatch):
    monkeypatch.setenv("TRIPWEAVE_GOOGLE_MAPS_KEY", "k")
    for key in (place_search.SEARCH_COST, place_search.PHOTO_COST, "TRIPWEAVE_PROVIDER_DAILY_MAX_MICROS"):
        monkeypatch.delenv(key, raising=False)
    assert place_search.configured() is None
    monkeypatch.setenv(place_search.SEARCH_COST, "32000")
    monkeypatch.setenv(place_search.PHOTO_COST, "7000")
    monkeypatch.setenv("TRIPWEAVE_PROVIDER_DAILY_MAX_MICROS", "5000000")
    assert isinstance(place_search.configured(), place_search.GooglePlacesProvider)
    monkeypatch.delenv("TRIPWEAVE_GOOGLE_MAPS_KEY")
    assert place_search.configured() is None


@pytest.fixture
def app(tmp_path, monkeypatch):
    url = os.getenv("TRIPWEAVE_TEST_DATABASE_URL", f"sqlite:///{(tmp_path / 'places.sqlite3').as_posix()}")
    monkeypatch.setenv("DATABASE_URL", url)
    config = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    if os.getenv("TRIPWEAVE_TEST_DATABASE_URL"):
        command.downgrade(config, "base")
    command.upgrade(config, "head")
    monkeypatch.setenv("TRIPWEAVE_PROVIDER_DAILY_MAX_MICROS", "5000000")
    monkeypatch.setenv(place_search.SEARCH_COST, "32000")
    monkeypatch.setenv(place_search.PHOTO_COST, "7000")
    return create_app(url, embedded_planner=False)


def start_trip(client):
    assert client.post("/api/v1/auth/guest").status_code == 201
    trip = client.post("/api/v1/trips", json=dict(name="Lisbon long weekend", destinations=["Lisbon"],
                                                   start_date="2027-05-10", end_date="2027-05-13", timezone="Europe/Lisbon"))
    assert trip.status_code == 201, trip.text
    return trip.json()["id"]


def test_search_route_reports_when_live_search_is_off(app, monkeypatch):
    monkeypatch.setattr(place_search, "configured", lambda: None)
    with TestClient(app) as client:
        trip = start_trip(client)
        reply = client.post(f"/api/v1/trips/{trip}/places/search", json={"query": "seafood"})
        assert reply.status_code == 200
        assert reply.json()["available"] is False and reply.json()["places"] == []
        assert client.get("/api/v1/places/photo", params={"name": PHOTO}).status_code == 404


def test_search_route_biases_to_the_destination_and_redirects_photos(app, monkeypatch):
    provider = FakeProvider()
    monkeypatch.setattr(place_search, "configured", lambda: provider)
    with TestClient(app) as client, TestClient(app) as outsider:
        trip = start_trip(client)
        reply = client.post(f"/api/v1/trips/{trip}/places/search", json={"query": "seafood", "kind": "restaurant"})
        assert reply.status_code == 200, reply.text
        body = reply.json()
        assert body["available"] and body["source"] == "fake-places"
        assert body["places"][0]["name"] == "Time Out Market"
        query, kind, center = provider.calls[0]
        assert (query, kind) == ("seafood", "restaurant")
        assert abs(center.latitude - 38.72) < 0.2 and abs(center.longitude + 9.14) < 0.2

        assert client.post(f"/api/v1/trips/{trip}/places/search", json={"query": "x"}).status_code == 422
        assert outsider.post("/api/v1/auth/guest").status_code == 201
        assert outsider.post(f"/api/v1/trips/{trip}/places/search", json={"query": "seafood"}).status_code == 404

        photo = client.get("/api/v1/places/photo", params={"name": PHOTO, "width": 400}, follow_redirects=False)
        assert photo.status_code == 302
        assert photo.headers["location"] == "https://lh3.googleusercontent.com/p/photo"
        assert photo.headers["cache-control"] == "private, max-age=300"
        assert client.get("/api/v1/places/photo", params={"name": "places/x/../../secrets"}).status_code == 503


def test_search_route_turns_provider_failure_into_503(app, monkeypatch):
    monkeypatch.setattr(place_search, "configured", lambda: FakeProvider(fail=True))
    with TestClient(app) as client:
        trip = start_trip(client)
        assert client.post(f"/api/v1/trips/{trip}/places/search", json={"query": "seafood"}).status_code == 503


def test_photo_info_only_for_places_saved_in_your_trips(app, monkeypatch):
    class WithPhoto(FakeProvider):
        def place_photo(self, place_id, timeout):
            self.calls.append(("details", place_id))
            return place_search.PlacePhoto(name=PHOTO, credits=[place_search.PhotoCredit(name="A. Photographer")],
                                           address="570-120 Gionmachi Minamigawa, Higashiyama Ward, Kyoto, 605-0074, Japan")

    provider = WithPhoto()
    monkeypatch.setattr(place_search, "configured", lambda: provider)
    with TestClient(app) as client, TestClient(app) as outsider:
        trip = start_trip(client)
        assert client.get("/api/v1/places/photo-info", params={"place": "abc123"}).status_code == 404  # not saved yet
        from sqlalchemy.orm import Session
        from tripweave.database import make_engine
        from tripweave.models import Place
        from tripweave import trips
        with Session(make_engine(os.environ["DATABASE_URL"])) as db:
            place = trips.save_place(db, trip, {"name": "ぎおん刀", "category": "Food", "latitude": 35.0, "longitude": 135.77}, "manual")
            place.provider_place_id = "abc123"
            db.commit()
        info = client.get("/api/v1/places/photo-info", params={"place": "abc123"})
        assert info.status_code == 200 and info.json()["name"] == PHOTO
        assert client.get("/api/v1/places/photo-info", params={"place": "abc123"}).status_code == 200
        assert provider.calls.count(("details", "abc123")) == 1  # cached
        assert info.json()["address"].endswith("Kyoto, 605-0074, Japan")  # read live with the photo, never saved
        assert outsider.post("/api/v1/auth/guest").status_code == 201
        assert outsider.get("/api/v1/places/photo-info", params={"place": "abc123"}).status_code == 404


def test_google_place_photo_reads_details(monkeypatch):
    seen = []

    def reply(request, timeout):
        seen.append(request)
        return {"id": "abc123", "photos": RAW["photos"], "formattedAddress": "Higashiyama Ward, Kyoto, Japan"}

    monkeypatch.setattr(place_search, "read_json", reply)
    found = place_search.GooglePlacesProvider("k").place_photo("abc123", 2)
    assert found.name == PHOTO and found.credits[0].name == "A. Photographer"
    assert found.address == "Higashiyama Ward, Kyoto, Japan"
    assert seen[0].full_url.endswith("?languageCode=en") and "formattedAddress" in seen[0].get_header("X-goog-fieldmask")
    monkeypatch.setattr(place_search, "read_json", lambda request, timeout: {"id": "abc123"})
    assert place_search.GooglePlacesProvider("k").place_photo("abc123", 2) is None


@pytest.mark.parametrize("value, expected", [
    (None, "https://default/v1"), ("", "https://default/v1"),
    ("https://proxy.example/v1/", "https://proxy.example/v1"), ("http://127.0.0.1:8113/v1", "http://127.0.0.1:8113/v1"),
    ("http://evil.example/v1", "https://default/v1"), ("ftp://127.0.0.1/v1", "https://default/v1"),
    ("https://proxy.example/v1?key=1", "https://default/v1"),
])
def test_provider_address_can_point_only_at_https_or_this_machine(monkeypatch, value, expected):
    from tripweave.provider_http import base_url
    if value is None:
        monkeypatch.delenv("TRIPWEAVE_TEST_URL", raising=False)
    else:
        monkeypatch.setenv("TRIPWEAVE_TEST_URL", value)
    assert base_url("TRIPWEAVE_TEST_URL", "https://default/v1") == expected
