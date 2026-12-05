"""Read-only research on public starter places. Facts are scoped to one validation."""

import os
import re
import unicodedata
from dataclasses import dataclass
from datetime import date, time, timedelta
from decimal import ROUND_CEILING, Decimal
from typing import Protocol
from zoneinfo import ZoneInfo

from .feasibility import Fact, OpeningWindow, unique_instant
from .provider_http import ProviderUnavailable, post_json

SOURCE = "google-maps-platform"
MAX_PLACES = 5


@dataclass(frozen=True)
class PublicPlace:
    place_id: str
    name: str
    latitude: float
    longitude: float
    timezone: str | None = None


@dataclass(frozen=True)
class Match:
    provider_id: str
    hours: object


class TravelProvider(Protocol):
    name: str

    def lookup(self, place: PublicPlace, timeout: float) -> Match | None: ...

    def routes(self, matches: tuple[Match, ...], timeout: float) -> dict[tuple[int, int], int]: ...


def _normalize(value: str) -> str:
    decomposed = unicodedata.normalize("NFKD", value.casefold())
    return "".join(char for char in decomposed if char.isalnum())


class GoogleTravelProvider:
    name = SOURCE

    def __init__(self, key: str):
        self._key = key

    def lookup(self, place: PublicPlace, timeout: float) -> Match | None:
        body = post_json(
            "https://places.googleapis.com/v1/places:searchText",
            {"textQuery": place.name, "languageCode": "en", "pageSize": 5, "locationBias": {"circle": {
                "center": {"latitude": place.latitude, "longitude": place.longitude}, "radius": 1000.0,
            }}},
            {"X-Goog-Api-Key": self._key,
             "X-Goog-FieldMask": "places.id,places.displayName,places.location,places.currentOpeningHours,nextPageToken"},
            timeout,
        )
        if not isinstance(body, dict) or not isinstance(body.get("places", []), list):
            raise ProviderUnavailable()
        if body.get("nextPageToken"):
            return None
        candidates = []
        for candidate in body.get("places", []):
            if not isinstance(candidate, dict):
                continue
            try:
                latitude = candidate["location"]["latitude"]
                longitude = candidate["location"]["longitude"]
                name = candidate["displayName"]["text"]
                provider_id = candidate["id"]
                if (_normalize(name) == _normalize(place.name) and isinstance(provider_id, str)
                        and re.fullmatch(r"[A-Za-z0-9_-]{1,300}", provider_id)
                        and abs(latitude - place.latitude) <= 0.005
                        and abs(longitude - place.longitude) <= 0.005):
                    candidates.append(Match(provider_id, candidate.get("currentOpeningHours")))
            except (KeyError, TypeError, AttributeError):
                continue
        return candidates[0] if len(candidates) == 1 else None

    def routes(self, matches: tuple[Match, ...], timeout: float) -> dict[tuple[int, int], int]:
        if not 2 <= len(matches) <= MAX_PLACES:
            return {}
        waypoints = [{"waypoint": {"placeId": match.provider_id}} for match in matches]
        body = post_json(
            "https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix",
            {"origins": waypoints, "destinations": waypoints, "travelMode": "WALK"},
            {"X-Goog-Api-Key": self._key,
             "X-Goog-FieldMask": "originIndex,destinationIndex,status,condition,duration,fallbackInfo"},
            timeout,
        )
        return {pair: minutes for pair, minutes in parse_matrix(body, len(matches), len(matches)).items()
                if pair[0] != pair[1]}


def parse_matrix(body: object, origins: int, destinations: int) -> dict[tuple[int, int], int]:
    if not isinstance(body, list):
        raise ProviderUnavailable()
    results = {}
    seen = set()
    for cell in body:
        if not isinstance(cell, dict):
            continue
        origin, dest = cell.get("originIndex", 0), cell.get("destinationIndex", 0)
        if (type(origin) is not int or type(dest) is not int
                or not (0 <= origin < origins and 0 <= dest < destinations)):
            continue
        pair = (origin, dest)
        if pair in seen:
            results.pop(pair, None)
            continue
        seen.add(pair)
        status = cell.get("status", {})
        duration = cell.get("duration")
        if (isinstance(status, dict) and status.get("code", 0) == 0 and not cell.get("fallbackInfo")
                and cell.get("condition") == "ROUTE_EXISTS" and isinstance(duration, str)
                and re.fullmatch(r"[0-9]{1,5}(?:\.[0-9]{1,9})?s", duration)):
            minutes = int((Decimal(duration[:-1]) / 60).to_integral_value(rounding=ROUND_CEILING))
            if 0 < minutes <= 1440:
                results[pair] = minutes
    return results


def opening_fact(match: Match, day: date, zone: ZoneInfo) -> Fact[tuple[OpeningWindow, ...]] | None:
    if not isinstance(match.hours, dict) or not isinstance(match.hours.get("periods"), list):
        return None
    windows = []
    for period in match.hours["periods"]:
        try:
            points = [period[key] for key in ("open", "close")]
            dates = [date(point["date"]["year"], point["date"]["month"], point["date"]["day"]) for point in points]
            if not dates[0] <= day <= dates[1] or dates[1] - dates[0] > timedelta(days=1):
                continue
            if any(point.get("truncated") is True for point in points):
                continue
            instants = [unique_instant(d, time(point.get("hour", 0), point.get("minute", 0)), zone)
                        for d, point in zip(dates, points)]
            if None not in instants and instants[0] < instants[1]:
                windows.append(OpeningWindow(*instants))
        except (KeyError, TypeError, ValueError, AttributeError):
            continue
    # Missing, truncated or out-of-horizon periods do not establish a closure.
    return Fact(tuple(windows), "estimated", SOURCE) if windows else None


def configured() -> TravelProvider | None:
    key = os.getenv("TRIPWEAVE_GOOGLE_MAPS_KEY")
    if os.getenv("TRIPWEAVE_TRAVEL_PROVIDER") == "google" and key:
        return GoogleTravelProvider(key)
    return None
