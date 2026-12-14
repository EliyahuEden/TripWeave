"""Search real places (sights, food, stays) for a trip through Google Places API (New).

Results are read-only suggestions: nothing here writes to a trip. Photos are fetched through
`photo_url`, so the browser never sees the API key. Results are cached in memory for a few
minutes only; Google's terms allow keeping place ids, not the rest of the content.
"""

import os
import re
from collections import OrderedDict
from threading import Lock
from time import monotonic
from typing import Literal, Protocol
from urllib.parse import quote, urlencode
from urllib.request import Request

from pydantic import BaseModel, Field

from .provider_http import ProviderUnavailable, base_url, post_json, read_json
from .schemas import Category

SOURCE = "google-maps-platform"
SEARCH_COST = "TRIPWEAVE_PLACE_SEARCH_MAX_MICROS"
PHOTO_COST = "TRIPWEAVE_PLACE_PHOTO_MAX_MICROS"
CACHE_SECONDS = 600
CACHE_SIZE = 256
TIMEOUT = 4.0
SEARCH_REPLY_BYTES = 640 * 1024

Kind = Literal["attraction", "museum", "park", "restaurant", "cafe", "nightlife", "shopping", "hotel"]
# Google place types (Table A) used to narrow a text search for each kind.
INCLUDED_TYPE: dict[str, str] = {
    "attraction": "tourist_attraction", "museum": "museum", "park": "park", "restaurant": "restaurant",
    "cafe": "cafe", "nightlife": "bar", "shopping": "shopping_mall", "hotel": "lodging",
}
FOOD_TYPES = {"restaurant", "cafe", "bakery", "bar", "meal_takeaway", "coffee_shop", "food_court"}
TYPE_CATEGORIES: dict[str, Category] = {
    "museum": "Culture", "art_museum": "Culture", "history_museum": "Culture", "art_gallery": "Culture",
    "art_studio": "Culture", "cultural_center": "Culture", "cultural_landmark": "Culture",
    "cooking_class": "Culture", "cooking_school": "Culture", "craft_workshop": "Culture",
    "park": "Nature", "city_park": "Nature", "national_park": "Nature", "state_park": "Nature",
    "garden": "Nature", "botanical_garden": "Nature", "nature_preserve": "Nature", "hiking_area": "Nature",
    "observation_deck": "Nature", "scenic_spot": "Nature", "viewpoint": "Nature",
    **dict.fromkeys(FOOD_TYPES, "Food"), "night_club": "Food",
    "market": "Shopping", "farmers_market": "Shopping", "flea_market": "Shopping", "shopping_mall": "Shopping",
    "lodging": "Stay", "hotel": "Stay", "hostel": "Stay", "resort_hotel": "Stay", "guest_house": "Stay",
}
CLASS_TITLE = re.compile(
    r"\b(?:cooking|pasta[- ]making|pottery|ceramics?|art|craft)\s+(?:class(?:es)?|schools?|workshops?)\b", re.I,
)
PRICE_LEVELS = {"PRICE_LEVEL_FREE": 0, "PRICE_LEVEL_INEXPENSIVE": 1, "PRICE_LEVEL_MODERATE": 2,
                "PRICE_LEVEL_EXPENSIVE": 3, "PRICE_LEVEL_VERY_EXPENSIVE": 4}
FIELDS = ",".join("places." + field for field in (
    "id", "displayName", "location", "formattedAddress", "primaryType", "types", "rating", "userRatingCount",
    "priceLevel", "editorialSummary", "currentOpeningHours.openNow", "currentOpeningHours.weekdayDescriptions",
    "regularOpeningHours.weekdayDescriptions", "regularOpeningHours.periods", "accessibilityOptions.wheelchairAccessibleEntrance",
    "photos.name", "photos.authorAttributions", "googleMapsUri", "websiteUri",
))
PLACE_ID = re.compile(r"[A-Za-z0-9_-]{1,300}")
PHOTO_NAME = re.compile(r"places/[A-Za-z0-9_-]{1,300}/photos/[A-Za-z0-9_-]{1,800}")


class Point(BaseModel):
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)


class PlaceSearch(BaseModel):
    query: str = Field(min_length=2, max_length=120)
    kind: Kind | None = None
    near: Point | None = None
    radius_meters: int = Field(default=5000, ge=200, le=50000)
    limit: int = Field(default=10, ge=1, le=20)


class PhotoCredit(BaseModel):
    name: str
    url: str | None = None


class PlacePhoto(BaseModel):
    name: str
    credits: list[PhotoCredit]
    # Google's English address, read in the same Place Details call so it costs nothing extra.
    # Only kept in the short in-memory cache: Google's terms allow storing place IDs, not place details.
    address: str | None = Field(default=None, exclude_if=lambda value: value is None)


class PlaceCandidate(BaseModel):
    provider_id: str
    name: str
    kind: str
    latitude: float
    longitude: float
    category: Category | None = None
    address: str | None = None
    rating: float | None = None
    rating_count: int | None = None
    price_level: int | None = None
    summary: str | None = None
    open_now: bool | None = None
    hours: list[str] = []
    upcoming_hours: list[str] = []
    weekly_windows: list[tuple[int, int]] | None = Field(default=None, exclude_if=lambda value: value is None)
    wheelchair_entrance: bool | None = Field(default=None, exclude_if=lambda value: value is None)
    photo: PlacePhoto | None = None
    maps_url: str | None = None
    website: str | None = None


class SearchResult(BaseModel):
    available: bool
    source: str | None = None
    places: list[PlaceCandidate] = []
    message: str | None = None


class PlacesProvider(Protocol):
    name: str

    def search(self, query: str, kind: str | None, center: Point | None, radius: int, limit: int,
               timeout: float) -> list[PlaceCandidate]: ...

    def photo_url(self, photo_name: str, max_width: int, timeout: float) -> str: ...

    def place_photo(self, place_id: str, timeout: float) -> "PlacePhoto | None": ...


def _text(value: object) -> str | None:
    if isinstance(value, dict):
        value = value.get("text")
    return value.strip()[:600] if isinstance(value, str) and value.strip() else None


def _https(value: object) -> str | None:
    return value if isinstance(value, str) and value.startswith("https://") and len(value) <= 2000 else None


def _kind(types: tuple[str, ...], requested: str | None) -> str:
    if requested:
        return requested
    for kind, google in INCLUDED_TYPE.items():
        if google in types:
            return kind
    return "restaurant" if FOOD_TYPES.intersection(types) else "attraction"


# What a place mainly is, when Google says so. These settle the category: a visitor centre or a temple in grounds tagged
# "park" is still a sight.
PRIMARY_SIGHTS = {"visitor_center", "tourist_information_center", "historical_landmark", "historical_place",
                  "monument", "sculpture", "church", "place_of_worship", "buddhist_temple", "hindu_temple", "shinto_shrine",
                  "mosque", "synagogue", "castle", "bridge", "plaza"}


# A viewing deck on a building is a sight; one on a hillside stays with nature.
BUILT_VIEW = re.compile(r"\b(tower|sky ?tree|sky ?deck|building|observatory|\d+(st|nd|rd|th) floor)\b", re.I)


def _category(types: tuple[str, ...], name: str) -> Category:
    """`types` starts with Google's primary type; the rest are broader tags that only count when it says nothing."""
    if types and (types[0] in PRIMARY_SIGHTS or "observation_deck" in types and BUILT_VIEW.search(name)):
        return "Sightseeing"
    for place_type in types:
        if category := TYPE_CATEGORIES.get(place_type):
            return category
    # Google can return a broad type for a class. Use an explicit activity name when no specific type matched.
    return "Culture" if CLASS_TITLE.search(name) else "Sightseeing"


WEEK_MINUTES = 7 * 1440


def _week_minute(point: dict) -> int:
    day, hour, minute = (point.get(key, 0) for key in ("day", "hour", "minute"))
    if any(type(value) is not int or not 0 <= value < limit
           for value, limit in zip((day, hour, minute), (7, 24, 60))):
        raise ValueError("Invalid opening time")
    return day * 1440 + hour * 60 + minute


def _weekly_windows(hours: object) -> list[tuple[int, int]] | None:
    periods = hours.get("periods") if isinstance(hours, dict) else None
    if not isinstance(periods, list) or len(periods) > 56:
        return None
    windows = []
    try:
        for period in periods:
            start = _week_minute(period["open"])
            if len(periods) == 1 and start == 0 and "close" not in period:
                return [(0, WEEK_MINUTES)]
            end = _week_minute(period["close"])
            if end == start:
                return None
            windows.append((start, end if end > start else end + WEEK_MINUTES))
    except (AttributeError, KeyError, TypeError, ValueError):
        return None
    return windows


def parse_place(item: object, requested: str | None = None) -> PlaceCandidate | None:
    """One Places API result, or None when it lacks an id, a name or a valid location."""
    if not isinstance(item, dict):
        return None
    try:
        provider_id = item["id"]
        name = _text(item["displayName"])
        latitude = float(item["location"]["latitude"])
        longitude = float(item["location"]["longitude"])
    except (KeyError, TypeError, ValueError):
        return None
    if (not isinstance(provider_id, str) or not PLACE_ID.fullmatch(provider_id) or not name
            or not (-90 <= latitude <= 90 and -180 <= longitude <= 180)):
        return None
    rating = item.get("rating")
    count = item.get("userRatingCount")
    photo = None
    for raw in item.get("photos") or []:
        if isinstance(raw, dict) and isinstance(raw.get("name"), str) and PHOTO_NAME.fullmatch(raw["name"]):
            credits = [PhotoCredit(name=author, url=_https(credit.get("uri")))
                       for credit in raw.get("authorAttributions") or []
                       if isinstance(credit, dict) and (author := _text(credit.get("displayName")))]
            photo = PlacePhoto(name=raw["name"], credits=credits)
            break
    hours = item.get("regularOpeningHours") or {}
    current = item.get("currentOpeningHours") or {}
    descriptions = hours.get("weekdayDescriptions") if isinstance(hours, dict) else None
    upcoming = current.get("weekdayDescriptions") if isinstance(current, dict) else None
    access = item.get("accessibilityOptions")
    entrance = access.get("wheelchairAccessibleEntrance") if isinstance(access, dict) else None
    secondary = item.get("types")
    types = tuple(value for value in (item.get("primaryType"), *(secondary if isinstance(secondary, list) else ()))
                  if isinstance(value, str))
    return PlaceCandidate(
        provider_id=provider_id, name=name[:120], kind=_kind(types, requested), latitude=latitude, longitude=longitude,
        category=_category(types, name),
        address=_text(item.get("formattedAddress")),
        rating=float(rating) if type(rating) in (int, float) and 0 <= rating <= 5 else None,
        rating_count=count if type(count) is int and count >= 0 else None,
        price_level=PRICE_LEVELS.get(item.get("priceLevel")),
        summary=_text(item.get("editorialSummary")),
        open_now=current.get("openNow") if isinstance(current, dict) and type(current.get("openNow")) is bool else None,
        hours=[line[:120] for line in descriptions if isinstance(line, str)][:7] if isinstance(descriptions, list) else [],
        upcoming_hours=[line[:120] for line in upcoming if isinstance(line, str)][:7] if isinstance(upcoming, list) else [],
        weekly_windows=_weekly_windows(hours),
        wheelchair_entrance=entrance if type(entrance) is bool else None,
        photo=photo, maps_url=_https(item.get("googleMapsUri")), website=_https(item.get("websiteUri")),
    )


class GooglePlacesProvider:
    name = SOURCE

    def __init__(self, key: str):
        self._key = key
        self._base = base_url("TRIPWEAVE_GOOGLE_PLACES_URL", "https://places.googleapis.com/v1")

    def search(self, query: str, kind: str | None, center: Point | None, radius: int, limit: int,
               timeout: float) -> list[PlaceCandidate]:
        body: dict = {"textQuery": query, "languageCode": "en", "pageSize": limit}
        if kind:
            body["includedType"] = INCLUDED_TYPE[kind]
        if center:
            body["locationBias"] = {"circle": {"center": center.model_dump(), "radius": float(radius)}}
        # 20 results with hours and photo credits run past the default 128 KB reply cap.
        reply = post_json(f"{self._base}/places:searchText", body,
                          {"X-Goog-Api-Key": self._key, "X-Goog-FieldMask": FIELDS}, timeout, limit=SEARCH_REPLY_BYTES)
        if not isinstance(reply, dict) or not isinstance(reply.get("places", []), list):
            raise ProviderUnavailable()
        places, seen = [], set()
        for item in reply.get("places", []):
            place = parse_place(item, kind)
            if place and place.provider_id not in seen:
                seen.add(place.provider_id)
                places.append(place)
        return places[:limit]

    def photo_url(self, photo_name: str, max_width: int, timeout: float) -> str:
        if not PHOTO_NAME.fullmatch(photo_name):
            raise ProviderUnavailable()
        query = urlencode({"maxWidthPx": max_width, "skipHttpRedirect": "true"})
        request = Request(f"{self._base}/{quote(photo_name)}/media?{query}",
                          headers={"X-Goog-Api-Key": self._key})
        reply = read_json(request, timeout)
        url = _https(reply.get("photoUri")) if isinstance(reply, dict) else None
        if url is None:
            raise ProviderUnavailable()
        return url

    def place_details(self, place_id: str, timeout: float) -> PlaceCandidate | None:
        """One place by id, with the same fields a search returns."""
        if not PLACE_ID.fullmatch(place_id):
            raise ProviderUnavailable()
        mask = ",".join(field.removeprefix("places.") for field in FIELDS.split(","))
        request = Request(f"{self._base}/places/{place_id}?languageCode=en",
                          headers={"X-Goog-Api-Key": self._key, "X-Goog-FieldMask": mask})
        reply = read_json(request, timeout)
        if not isinstance(reply, dict):
            raise ProviderUnavailable()
        return parse_place(reply, None)

    def place_photo(self, place_id: str, timeout: float) -> PlacePhoto | None:
        """The first photo (and its required credit) of one saved place, from Place Details."""
        if not PLACE_ID.fullmatch(place_id):
            raise ProviderUnavailable()
        request = Request(f"{self._base}/places/{place_id}?languageCode=en",
                          headers={"X-Goog-Api-Key": self._key, "X-Goog-FieldMask": "id,photos,formattedAddress"})
        reply = read_json(request, timeout)
        if not isinstance(reply, dict):
            raise ProviderUnavailable()
        found = _first_photo(reply)
        address = _text(reply.get("formattedAddress"))
        return found.model_copy(update={"address": address[:300]}) if found and address else found


def _first_photo(item: object) -> PlacePhoto | None:
    place = parse_place(item | {"displayName": {"text": "photo"}, "location": {"latitude": 0, "longitude": 0}}
                        if isinstance(item, dict) else None)
    return place.photo if place else None


class _Cache:
    def __init__(self):
        self._items: OrderedDict[tuple, tuple[float, object]] = OrderedDict()
        self._lock = Lock()

    def get(self, key: tuple):
        with self._lock:
            hit = self._items.get(key)
            if hit is None or hit[0] < monotonic():
                self._items.pop(key, None)
                return None
            self._items.move_to_end(key)
            return hit[1]

    def put(self, key: tuple, value: object):
        with self._lock:
            self._items[key] = (monotonic() + CACHE_SECONDS, value)
            self._items.move_to_end(key)
            while len(self._items) > CACHE_SIZE:
                self._items.popitem(last=False)

    def clear(self):
        with self._lock:
            self._items.clear()


cache = _Cache()
_cards = _Cache()


def cached_place(place_id: str | None) -> PlaceCandidate | None:
    return _cards.get((place_id,)) if place_id is not None else None


def cached_visit_details(place_id: str | None, weekday: str) -> dict:
    place = cached_place(place_id)
    if place is None:
        return {}
    hours = next((entry.partition(":")[2].strip() for entry in place.hours
                  if entry.partition(":")[0].strip().casefold() == weekday.casefold()), None)
    return {"typical_hours": hours or None, "price_level": place.price_level}


def _budget_ready() -> bool:
    from . import provider_budget
    try:
        return all(provider_budget.configured_micros(key) > 0
                   for key in (SEARCH_COST, PHOTO_COST, "TRIPWEAVE_PROVIDER_DAILY_MAX_MICROS"))
    except ProviderUnavailable:
        return False


def configured() -> PlacesProvider | None:
    """Google Places when its key and cost limits are set; otherwise None (search reports it is off)."""
    key = os.getenv("TRIPWEAVE_GOOGLE_MAPS_KEY")
    if key and os.getenv("TRIPWEAVE_PLACES_PROVIDER", "google") == "google" and _budget_ready():
        return GooglePlacesProvider(key)
    return None


def search(provider: PlacesProvider, request: PlaceSearch, center: Point | None, charge) -> list[PlaceCandidate]:
    """Run one search. `charge(cost_key)` reserves budget and raises ProviderUnavailable when spent."""
    near = request.near or center
    # "Ramen  near Shinjuku" and "ramen near shinjuku" are one search: the provider is paid once for both.
    key = ("search", provider.name, " ".join(request.query.casefold().split()), request.kind,
           (round(near.latitude, 3), round(near.longitude, 3)) if near else None, request.radius_meters, request.limit)
    hit = cache.get(key)
    if hit is not None:
        return hit
    charge(SEARCH_COST)
    places = provider.search(request.query.strip(), request.kind, near, request.radius_meters, request.limit, TIMEOUT)
    cache.put(key, places)
    for place in places:
        _cards.put((place.provider_id,), place)
    return places


def details(provider: PlacesProvider, place_id: str, charge) -> PlaceCandidate | None:
    """A place by id, for an outline day whose search results have left the cache. Charged at the search rate."""
    hit = _cards.get((place_id,))
    if hit is not None:
        return hit
    lookup = getattr(provider, "place_details", None)
    if lookup is None or not PLACE_ID.fullmatch(place_id):
        return None
    charge(SEARCH_COST)
    found = lookup(place_id, TIMEOUT)
    if found is not None:
        _cards.put((found.provider_id,), found)
    return found


def place_photo(provider: PlacesProvider, place_id: str, charge) -> PlacePhoto | None:
    """Photo name and credit for a place saved in a trip. Details are charged at the search rate, which is higher."""
    key = ("place-photo", provider.name, place_id)
    hit = cache.get(key)
    if hit is not None:
        return hit or None
    if not PLACE_ID.fullmatch(place_id):
        raise ProviderUnavailable()
    charge(SEARCH_COST)
    found = provider.place_photo(place_id, TIMEOUT)
    cache.put(key, found or False)
    return found


def photo(provider: PlacesProvider, photo_name: str, max_width: int, charge) -> str:
    key = ("photo", provider.name, photo_name, max_width)
    hit = cache.get(key)
    if hit is not None:
        return hit
    if not PHOTO_NAME.fullmatch(photo_name):
        raise ProviderUnavailable()
    charge(PHOTO_COST)
    url = provider.photo_url(photo_name, max_width, TIMEOUT)
    cache.put(key, url)
    return url
