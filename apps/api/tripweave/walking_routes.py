from typing import Annotated
from urllib.request import Request

from pydantic import Field, ValidationError

from .provider_http import ProviderUnavailable, base_url, read_json
from .schemas import Payload

Longitude = Annotated[float, Field(ge=-180, le=180, allow_inf_nan=False)]
Latitude = Annotated[float, Field(ge=-85, le=85, allow_inf_nan=False)]
Point = tuple[Longitude, Latitude]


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


def preview(stops: list[Point]) -> WalkRoute:
    points = ";".join(f"{lon:.5f},{lat:.5f}" for lon, lat in stops)
    request = Request(base_url("TRIPWEAVE_WALK_ROUTING_URL", "https://routing.openstreetmap.de/routed-foot/route/v1/driving") + "/" + points +
                      "?overview=simplified&geometries=geojson&steps=false", headers={
        "User-Agent": "TripWeave/0.1 (+https://github.com/EliyahuEden/TripWeave)", "Accept": "application/json",
    })
    data = read_json(request, 5)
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
