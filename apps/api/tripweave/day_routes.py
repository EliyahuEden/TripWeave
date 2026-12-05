"""Real travel times between one day's stops, from Google Routes API (computeRoutes).

Short hops are walked; longer ones use public transport, then driving when no transit route exists.
Transit schedules are only published a few weeks ahead, so a day further out (or in the past) is
priced at the same weekday and local time in the coming week and marked `typical`.
Results are read-only, kept in memory for a few minutes, and charged per leg actually requested.
"""

import math
import os
from collections import OrderedDict
from datetime import UTC, date, datetime, time, timedelta
from threading import Lock
from time import monotonic
from typing import Literal, Protocol
from zoneinfo import ZoneInfo

from pydantic import BaseModel

from .provider_http import ProviderUnavailable, base_url, post_json

SOURCE = "Google Maps"
LEG_COST = "TRIPWEAVE_ROUTE_ELEMENT_MAX_MICROS"
WALK_METERS = 1500
MAX_LEGS = 12
TIMEOUT = 5.0
CACHE_SECONDS = 600
CACHE_SIZE = 512
SCHEDULE_DAYS = 60

Mode = Literal["walk", "transit", "drive"]
API_MODES: dict[str, str] = {"walk": "WALK", "transit": "TRANSIT", "drive": "DRIVE"}
VEHICLES = {
    "SUBWAY": "Metro", "METRO_RAIL": "Metro", "BUS": "Bus", "INTERCITY_BUS": "Bus", "TROLLEYBUS": "Bus",
    "TRAM": "Tram", "LIGHT_RAIL": "Tram", "MONORAIL": "Monorail", "CABLE_CAR": "Cable car", "FUNICULAR": "Funicular",
    "GONDOLA_LIFT": "Cable car", "FERRY": "Ferry", "RAIL": "Train", "HEAVY_RAIL": "Train", "COMMUTER_TRAIN": "Train",
    "HIGH_SPEED_TRAIN": "Train", "LONG_DISTANCE_TRAIN": "Train",
}
FIELDS = ",".join((
    "routes.duration", "routes.distanceMeters",
    "routes.legs.steps.travelMode",
    "routes.legs.steps.transitDetails.transitLine.nameShort",
    "routes.legs.steps.transitDetails.transitLine.name",
    "routes.legs.steps.transitDetails.transitLine.vehicle.type",
))


class Stop(BaseModel):
    id: str
    latitude: float
    longitude: float
    departs: datetime | None = None


class RouteLeg(BaseModel):
    from_id: str
    to_id: str
    mode: Mode
    minutes: int
    meters: int
    lines: list[str] = []
    typical: bool = False
    directions_url: str


class DayRoutes(BaseModel):
    available: bool
    source: str | None = None
    legs: list[RouteLeg] = []
    message: str | None = None


class Found(BaseModel):
    minutes: int
    meters: int
    lines: list[str] = []


class RoutesProvider(Protocol):
    name: str

    def route(self, origin: Stop, destination: Stop, mode: Mode, departs: datetime | None,
              timeout: float) -> Found | None: ...


def meters_between(a: Stop, b: Stop) -> float:
    radians = math.radians
    d_lat, d_lng = radians(b.latitude - a.latitude), radians(b.longitude - a.longitude)
    h = math.sin(d_lat / 2) ** 2 + math.cos(radians(a.latitude)) * math.cos(radians(b.latitude)) * math.sin(d_lng / 2) ** 2
    return 2 * 6371000 * math.asin(math.sqrt(h))


def _seconds(value: object) -> float | None:
    if isinstance(value, str) and value.endswith("s"):
        try:
            seconds = float(value[:-1])
        except ValueError:
            return None
        return seconds if 0 < seconds <= 86400 else None
    return None


def _line(details: object) -> str | None:
    if not isinstance(details, dict):
        return None
    line = details.get("transitLine")
    if not isinstance(line, dict):
        return None
    vehicle = line.get("vehicle", {}).get("type") if isinstance(line.get("vehicle"), dict) else None
    kind = VEHICLES.get(vehicle, "Transit") if isinstance(vehicle, str) else "Transit"
    name = line.get("nameShort") or line.get("name")
    name = name.strip()[:24] if isinstance(name, str) else ""
    return f"{kind} {name}".strip()


def parse_route(reply: object) -> Found | None:
    if not isinstance(reply, dict):
        raise ProviderUnavailable()
    routes = reply.get("routes")
    if not routes:
        return None
    if not isinstance(routes, list) or not isinstance(routes[0], dict):
        raise ProviderUnavailable()
    route = routes[0]
    seconds = _seconds(route.get("duration"))
    meters = route.get("distanceMeters", 0)
    if seconds is None or type(meters) is not int or not 0 <= meters <= 2_000_000:
        return None
    lines: list[str] = []
    for leg in route.get("legs") or []:
        for step in (leg.get("steps") or []) if isinstance(leg, dict) else []:
            if isinstance(step, dict) and step.get("travelMode") == "TRANSIT":
                label = _line(step.get("transitDetails"))
                if label and label not in lines:
                    lines.append(label)
    return Found(minutes=max(1, math.ceil(seconds / 60)), meters=meters, lines=lines[:4])


class GoogleRoutesProvider:
    name = SOURCE

    def __init__(self, key: str):
        self._key = key
        self._base = base_url("TRIPWEAVE_GOOGLE_ROUTES_URL", "https://routes.googleapis.com")

    def route(self, origin: Stop, destination: Stop, mode: Mode, departs: datetime | None, timeout: float) -> Found | None:
        point = lambda stop: {"location": {"latLng": {"latitude": stop.latitude, "longitude": stop.longitude}}}
        body: dict = {"origin": point(origin), "destination": point(destination), "travelMode": API_MODES[mode],
                      "languageCode": "en", "units": "METRIC"}
        if mode == "transit" and departs is not None:
            body["departureTime"] = departs.astimezone(UTC).isoformat().replace("+00:00", "Z")
        reply = post_json(f"{self._base}/directions/v2:computeRoutes", body,
                          {"X-Goog-Api-Key": self._key, "X-Goog-FieldMask": FIELDS}, timeout, limit=524288)
        return parse_route(reply)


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


def configured() -> RoutesProvider | None:
    """Google Routes when the Maps key and a per-leg cost limit are set; otherwise None."""
    from . import provider_budget
    key = os.getenv("TRIPWEAVE_GOOGLE_MAPS_KEY")
    if not key or os.getenv("TRIPWEAVE_ROUTES_PROVIDER", "google") != "google":
        return None
    try:
        provider_budget.configured_micros(LEG_COST)
        provider_budget.configured_micros("TRIPWEAVE_PROVIDER_DAILY_MAX_MICROS")
    except ProviderUnavailable:
        return None
    return GoogleRoutesProvider(key)


def departure(day: date, leaves: time, zone: ZoneInfo, now: datetime) -> tuple[datetime, bool]:
    """When a transit leg leaves, and whether it was moved to the coming week because no timetable covers the day."""
    wanted = datetime.combine(day, leaves, zone)
    if now + timedelta(minutes=5) <= wanted <= now + timedelta(days=SCHEDULE_DAYS):
        return wanted, False
    local_now = now.astimezone(zone)
    ahead = (day.weekday() - local_now.date().weekday()) % 7 or 7
    return datetime.combine(local_now.date() + timedelta(days=ahead), leaves, zone), True


def directions_url(a: Stop, b: Stop, mode: Mode) -> str:
    travel = {"walk": "walking", "transit": "transit", "drive": "driving"}[mode]
    return ("https://www.google.com/maps/dir/?api=1"
            f"&origin={a.latitude:.6f},{a.longitude:.6f}&destination={b.latitude:.6f},{b.longitude:.6f}&travelmode={travel}")


def day_routes(provider: RoutesProvider, stops: list[Stop], day: date, zone: ZoneInfo, charge,
               now: datetime | None = None) -> list[RouteLeg]:
    """Route each consecutive pair of `stops`. `charge(cost_key)` reserves budget and raises when spent."""
    now = now or datetime.now(UTC)
    legs: list[RouteLeg] = []
    for a, b in list(zip(stops, stops[1:]))[:MAX_LEGS]:
        distance = meters_between(a, b)
        modes: tuple[Mode, ...] = ("walk",) if distance <= WALK_METERS else ("transit", "drive")
        leaves = (a.departs.astimezone(zone).time().replace(second=0, microsecond=0, tzinfo=None)
                  if a.departs else time(12, 0))
        for mode in modes:
            departs, typical = departure(day, leaves, zone, now) if mode == "transit" else (None, False)
            # Schedules repeat weekly: the hour of the week is enough to share a cached transit answer.
            slot = (departs.weekday(), departs.hour) if departs else None
            key = ("route", provider.name, mode, round(a.latitude, 5), round(a.longitude, 5),
                   round(b.latitude, 5), round(b.longitude, 5), slot)
            found = cache.get(key)
            if found is None:
                charge(LEG_COST)
                found = provider.route(a, b, mode, departs, TIMEOUT) or False
                cache.put(key, found)
            if found:
                # A transit answer with no line in it is a walk Google found faster.
                mode = "walk" if mode == "transit" and not found.lines else mode
                legs.append(RouteLeg(from_id=a.id, to_id=b.id, mode=mode, minutes=found.minutes, meters=found.meters,
                                     lines=found.lines if mode == "transit" else [], typical=typical and mode == "transit",
                                     directions_url=directions_url(a, b, mode)))
                break
    return legs
