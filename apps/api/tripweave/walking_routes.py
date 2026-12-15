from collections import OrderedDict
from threading import Lock
from time import monotonic, sleep
from typing import Annotated
from urllib.request import Request

from pydantic import Field, ValidationError

from .provider_http import ProviderUnavailable, base_url, read_json
from .schemas import Payload

Longitude = Annotated[float, Field(ge=-180, le=180, allow_inf_nan=False)]
Latitude = Annotated[float, Field(ge=-85, le=85, allow_inf_nan=False)]
Point = tuple[Longitude, Latitude]

# The free FOSSGIS server is shared and often answers 502-504 for a moment; two short retries usually get through.
RETRY_WAITS = (0.5, 1.5)
BUSY = frozenset({429, 502, 503, 504})


class WalkRequest(Payload):
    stops: list[Point] = Field(min_length=2, max_length=12)


class WalkLeg(Payload):
    duration_seconds: float = Field(ge=0, le=86400, allow_inf_nan=False)
    distance_meters: float = Field(ge=0, le=200000, allow_inf_nan=False)


class WalkRoute(Payload):
    coordinates: list[Point] = Field(min_length=2, max_length=8000)
    duration_seconds: float = Field(gt=0, le=86400, allow_inf_nan=False)
    distance_meters: float = Field(gt=0, le=200000, allow_inf_nan=False)
    legs: list[WalkLeg] = Field(default_factory=list, max_length=11)


def _walk_legs(values: object, count: int) -> list[WalkLeg]:
    if not isinstance(values, list) or len(values) != count:
        return []
    try:
        return [WalkLeg(duration_seconds=leg["duration"], distance_meters=leg["distance"]) for leg in values]
    except (KeyError, TypeError, ValidationError):
        return []


def _read_with_retries(request: Request):
    """Retry a busy server or a dropped connection; a definite answer (a 400 or a bad route) is not asked again."""
    for wait in (*RETRY_WAITS, None):
        try:
            return read_json(request, 5)
        except ProviderUnavailable as exc:
            if wait is None or (exc.http_status is not None and exc.http_status not in BUSY):
                raise
            sleep(wait)


def preview(stops: list[Point]) -> WalkRoute:
    points = ";".join(f"{lon:.5f},{lat:.5f}" for lon, lat in stops)
    request = Request(base_url("TRIPWEAVE_WALK_ROUTING_URL", "https://routing.openstreetmap.de/routed-foot/route/v1/driving") + "/" + points +
                      "?overview=simplified&geometries=geojson&steps=false", headers={
        "User-Agent": "TripWeave/0.1 (+https://github.com/EliyahuEden/TripWeave)", "Accept": "application/json",
    })
    data = _read_with_retries(request)
    try:
        if data["code"] != "Ok" or len(data["waypoints"]) != len(stops) or any(
            not 0 <= point["distance"] <= 150 for point in data["waypoints"]
        ):
            raise ProviderUnavailable()
        route = data["routes"][0]
        if route["geometry"]["type"] != "LineString":
            raise ProviderUnavailable()
        return WalkRoute(coordinates=route["geometry"]["coordinates"], duration_seconds=route["duration"],
                         distance_meters=route["distance"], legs=_walk_legs(route.get("legs"), len(stops) - 1))
    except (IndexError, KeyError, TypeError, ValidationError) as exc:
        raise ProviderUnavailable() from exc


# The routing server is a free shared service, so a day's route is asked for once and then reused: walking paths don't
# change by the hour. A failure is remembered for a minute too, so a down server is not asked again on every view.
ROUTE_SECONDS = 6 * 3600
FAILURE_SECONDS = 60
ROUTE_CACHE_SIZE = 512
_routes: OrderedDict[tuple, tuple[float, WalkRoute | None]] = OrderedDict()
_routes_lock = Lock()


def cached(stops: list[Point]) -> WalkRoute | None:
    """The answer already known for these stops, so asking again costs the shared server and the visitor nothing."""
    key = tuple((round(lon, 5), round(lat, 5)) for lon, lat in stops)
    with _routes_lock:
        hit = _routes.get(key)
        if hit and hit[0] > monotonic() and hit[1] is not None:
            return hit[1]
    return None


_last_call = 0.0
_gap = Lock()


def _pause() -> None:
    """One request a second to the free shared server from this process, whether or not a limiter is configured."""
    global _last_call
    with _gap:
        wait = _last_call + 1.0 - monotonic()
        if wait > 0:
            sleep(wait)
        _last_call = monotonic()


def cached_preview(stops: list[Point]) -> WalkRoute:
    """`preview`, reusing the answer for the same stops (rounded to about a metre)."""
    key = tuple((round(lon, 5), round(lat, 5)) for lon, lat in stops)
    with _routes_lock:
        hit = _routes.get(key)
        if hit and hit[0] > monotonic():
            _routes.move_to_end(key)
            if hit[1] is None:
                raise ProviderUnavailable()
            return hit[1]
    try:
        _pause()
        route = preview(stops)
    except ProviderUnavailable:
        _remember(key, None, FAILURE_SECONDS)
        raise
    _remember(key, route, ROUTE_SECONDS)
    return route


def _remember(key: tuple, route: WalkRoute | None, seconds: float) -> None:
    with _routes_lock:
        _routes[key] = (monotonic() + seconds, route)
        _routes.move_to_end(key)
        while len(_routes) > ROUTE_CACHE_SIZE:
            _routes.popitem(last=False)


def clear_cache() -> None:
    with _routes_lock:
        _routes.clear()
