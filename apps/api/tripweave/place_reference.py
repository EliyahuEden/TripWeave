import re
from functools import lru_cache
from math import asin, cos, radians, sin, sqrt
from time import time
from urllib.parse import urlencode
from urllib.request import Request

from pydantic import Field, ValidationError, model_validator

from . import city_index
from .provider_http import ProviderUnavailable, read_json
from .schemas import Name, Payload, PlaceInput

ENDPOINT = "https://en.wikipedia.org/w/api.php"
AGENT = "TripWeave/0.1 (+https://github.com/EliyahuEden/TripWeave)"


class ReferenceSearch(Payload):
    article: Name | None = None
    city_id: str | None = Field(default=None, pattern=r"^[0-9]{1,10}$")
    keywords: Name | None = None
    match_titles: bool = False

    @model_validator(mode="after")
    def one_location(self):
        if (self.article is None) == (self.city_id is None):
            raise ValueError("Choose a city match or enter a Wikipedia article.")
        return self


class ReferencePlace(PlaceInput):
    article_id: int = Field(gt=0, lt=2**31, strict=True)


class SearchResult(Payload):
    anchor: str | None = None
    anchor_url: str | None = None
    places: list[ReferencePlace] = Field(default_factory=list)


def query(params: dict):
    url = ENDPOINT + "?" + urlencode({"action": "query", "format": "json", "formatversion": 2, **params})
    data = read_json(Request(url, headers={"User-Agent": AGENT, "Accept": "application/json"}), 3.0)
    if not isinstance(data, dict) or data.get("error") or not isinstance(data.get("query", {}), dict):
        raise ProviderUnavailable()
    if "query" not in data and not data.get("batchcomplete"):
        raise ProviderUnavailable()
    return data.get("query", {})


def search(article: str | None, keywords: str | None = None, city_id: str | None = None,
           match_titles: bool = False) -> SearchResult:
    terms = " ".join(re.findall(r"[^\W_]+", keywords or "")[:8])
    return nearby(article, terms, city_id, int(time()) // 3600, match_titles)


def distance_km(lat: float, lon: float, other_lat: float, other_lon: float) -> float:
    a, b = radians(lat), radians(other_lat)
    ratio = sin((b - a) / 2) ** 2 + cos(a) * cos(b) * sin(radians(other_lon - lon) / 2) ** 2
    return 12742 * asin(sqrt(min(1.0, max(0.0, ratio))))


def article_anchor(article: str) -> ReferencePlace | None:
    if not article or "|" in article:
        return None
    pages = query({"titles": article, "redirects": 1, "prop": "coordinates|pageprops", "ppprop": "disambiguation"}).get("pages")
    if not isinstance(pages, list):
        raise ProviderUnavailable()
    page = next((page for page in pages if isinstance(page, dict) and page.get("ns") == 0 and
                 "missing" not in page and "disambiguation" not in (page.get("pageprops") or {})), None)
    if page is None:
        return None
    try:
        coordinate = next(point for point in page.get("coordinates", []) if point.get("globe") == "earth")
        return ReferencePlace(name=page["title"], latitude=coordinate["lat"], longitude=coordinate["lon"], article_id=page["pageid"])
    except (StopIteration, AttributeError, KeyError, TypeError, ValidationError):
        return None


@lru_cache(maxsize=256)
def nearby(article: str | None, terms: str, city_id: str | None, cache_window: int,
           match_titles: bool = False) -> SearchResult:
    article_id = None
    if city_id:
        city = city_index.get(city_id)
        if city is None:
            return SearchResult()
        label = ", ".join(dict.fromkeys(filter(None, (city.name, city.region, city.country))))
        anchor_name = city.name
        lat, lon = city.latitude, city.longitude
        link = f"https://www.geonames.org/{city.id}/"
    else:
        anchor = article_anchor(article or "")
        if anchor is None:
            return SearchResult()
        label, lat, lon, article_id = anchor.name, anchor.latitude, anchor.longitude, anchor.article_id
        anchor_name = anchor.name
        link = f"https://en.wikipedia.org/?curid={article_id}"
    if terms:
        query_terms = (f'intitle:"{terms}"' if match_titles else f'"{terms}"')
        found = query({"generator": "search", "gsrsearch": f"{query_terms} nearcoord:10km,{lat},{lon}",
                       "gsrnamespace": 0, "gsrlimit": 20, "prop": "coordinates"})
        pages = found.get("pages", [])
        if not isinstance(pages, list):
            raise ProviderUnavailable()
        rows = sorted((row for row in pages if isinstance(row, dict)), key=lambda row: row.get("index", 0))
    else:
        rows = query({"list": "geosearch", "gscoord": f"{lat}|{lon}",
                      "gsradius": 5000, "gslimit": 20, "gsnamespace": 0}).get("geosearch")
    if not isinstance(rows, list):
        raise ProviderUnavailable()
    places = {}
    title_terms = {word.rstrip("s") for word in terms.casefold().split()} if match_titles else set()
    for row in rows:
        try:
            point = next(point for point in row["coordinates"] if point.get("globe") == "earth") if terms else row
            place = ReferencePlace(name=row["title"], latitude=point["lat"], longitude=point["lon"], article_id=row["pageid"])
        except (StopIteration, AttributeError, KeyError, TypeError, ValidationError):
            continue
        if title_terms and not title_terms.issubset(word.rstrip("s") for word in re.findall(r"[^\W_]+", place.name.casefold())):
            continue
        if (place.article_id != article_id and place.name.casefold() != anchor_name.casefold()
                and place.latitude is not None and place.longitude is not None
                and distance_km(lat, lon, place.latitude, place.longitude) <= (10 if terms else 5)):
            places.setdefault(place.article_id, place)
    return SearchResult(anchor=label, anchor_url=link, places=list(places.values())[:20])
