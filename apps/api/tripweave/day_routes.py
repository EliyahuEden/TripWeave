"""Real travel times between one day's stops, from Google Routes API (computeRoutes).

Short hops are walked; longer ones use public transport, then driving when no transit route exists.
Transit schedules are only published a few weeks ahead, so a day further out (or in the past) is
priced at the same weekday and local time in the coming week and marked `typical`.
Results are read-only, kept in memory for a few minutes, and charged per leg actually requested.
"""

import calendar
import math
import os
from collections import OrderedDict, defaultdict
from datetime import UTC, date, datetime, time, timedelta
from threading import Lock
from time import monotonic
from typing import Literal, Protocol
from zoneinfo import ZoneInfo

from pydantic import BaseModel

from .feasibility import Fact
from .provider_http import ProviderUnavailable, base_url, post_json
from .travel_research import parse_matrix

SOURCE = "Google Maps"
LEG_COST = "TRIPWEAVE_ROUTE_ELEMENT_MAX_MICROS"
WALK_METERS = 1500
MAX_LEGS = 12
MAX_MATRIX_STOPS = 12
MATRIX_TRANSIT_LIMIT = 100
WALK_DETOUR = 1.3
WALK_METERS_PER_MINUTE = 75
TIMEOUT = 5.0
CACHE_SECONDS = 600
CACHE_SIZE = 8192  # single matrix cells: a 12-stop day is up to 132 pairs per mode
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
    "routes.legs.steps.staticDuration",
    "routes.legs.steps.transitDetails.headsign",
    "routes.legs.steps.transitDetails.stopCount",
    "routes.legs.steps.transitDetails.stopDetails.departureStop.name",
    "routes.legs.steps.transitDetails.stopDetails.arrivalStop.name",
    "routes.legs.steps.transitDetails.localizedValues.departureTime.time.text",
))


class Stop(BaseModel):
    id: str
    latitude: float
    longitude: float
    departs: datetime | None = None


class RouteStep(BaseModel):
    """One part of a transit journey, as Google Maps gives it: a walk, or a ride on one line between two named stops."""
    mode: Literal["walk", "ride"]
    minutes: int
    line: str | None = None
    board: str | None = None
    alight: str | None = None
    stops: int | None = None
    headsign: str | None = None
    departs: str | None = None


class RouteLeg(BaseModel):
    from_id: str
    to_id: str
    mode: Mode
    minutes: int
    meters: int
    lines: list[str] = []
    steps: list[RouteStep] = []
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
    steps: list[RouteStep] = []


class RoutesProvider(Protocol):
    name: str

    def route(self, origin: Stop, destination: Stop, mode: Mode, departs: datetime | None,
              timeout: float) -> Found | None: ...

    def matrix(self, origins: list[Stop], destinations: list[Stop], mode: Mode, departs: datetime | None,
               timeout: float) -> dict[tuple[int, int], int]: ...


def _waypoint(stop: Stop) -> dict:
    return {"location": {"latLng": {"latitude": stop.latitude, "longitude": stop.longitude}}}


def meters_between(a: Stop, b: Stop) -> float:
    radians = math.radians
    d_lat, d_lng = radians(b.latitude - a.latitude), radians(b.longitude - a.longitude)
    h = math.sin(d_lat / 2) ** 2 + math.cos(radians(a.latitude)) * math.cos(radians(b.latitude)) * math.sin(d_lng / 2) ** 2
    return 2 * 6371000 * math.asin(math.sqrt(min(1, h)))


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
    steps = [step for leg in route.get("legs") or [] if isinstance(leg, dict) for step in leg.get("steps") or [] if isinstance(step, dict)]
    for step in steps:
        if step.get("travelMode") == "TRANSIT":
            label = _line(step.get("transitDetails"))
            if label and label not in lines:
                lines.append(label)
    return Found(minutes=max(1, math.ceil(seconds / 60)), meters=meters, lines=lines[:4],
                 steps=_steps(steps) if lines else [])


def _text(value: object, limit: int = 80) -> str | None:
    return value.strip()[:limit] or None if isinstance(value, str) else None


def _steps(raw: list[dict]) -> list[RouteStep]:
    """A transit journey's parts in order, its many turn-by-turn walking steps merged into one walk between rides."""
    found: list[RouteStep] = []
    for step in raw:
        seconds = _seconds(step.get("staticDuration")) or 0
        if step.get("travelMode") != "TRANSIT":
            if found and found[-1].mode == "walk":
                found[-1].minutes += round(seconds / 60)
            elif seconds:
                found.append(RouteStep(mode="walk", minutes=round(seconds / 60)))
            continue
        details = step.get("transitDetails") if isinstance(step.get("transitDetails"), dict) else {}
        stops = details.get("stopDetails") if isinstance(details.get("stopDetails"), dict) else {}
        name = lambda key: _text((stops.get(key) or {}).get("name")) if isinstance(stops.get(key), dict) else None  # noqa: E731
        count = details.get("stopCount")
        departs = ((details.get("localizedValues") or {}).get("departureTime") or {}).get("time") if isinstance(details.get("localizedValues"), dict) else None
        found.append(RouteStep(mode="ride", minutes=max(1, round(seconds / 60)), line=_line(details), board=name("departureStop"),
                               alight=name("arrivalStop"), stops=count if type(count) is int and 0 < count < 200 else None,
                               headsign=_text(details.get("headsign")), departs=_text((departs or {}).get("text"), 20) if isinstance(departs, dict) else None))
    return [step for step in found if step.mode == "ride" or step.minutes > 0][:12]


class GoogleRoutesProvider:
    name = SOURCE

    def __init__(self, key: str):
        self._key = key
        self._base = base_url("TRIPWEAVE_GOOGLE_ROUTES_URL", "https://routes.googleapis.com")

    def route(self, origin: Stop, destination: Stop, mode: Mode, departs: datetime | None, timeout: float) -> Found | None:
        body: dict = {"origin": _waypoint(origin), "destination": _waypoint(destination), "travelMode": API_MODES[mode],
                      "languageCode": "en", "units": "METRIC"}
        if mode == "transit" and departs is not None:
            body["departureTime"] = departs.astimezone(UTC).isoformat().replace("+00:00", "Z")
        reply = post_json(f"{self._base}/directions/v2:computeRoutes", body,
                          {"X-Goog-Api-Key": self._key, "X-Goog-FieldMask": FIELDS}, timeout, limit=524288)
        return parse_route(reply)

    def matrix(self, origins: list[Stop], destinations: list[Stop], mode: Mode, departs: datetime | None,
               timeout: float) -> dict[tuple[int, int], int]:
        body: dict = {"origins": [{"waypoint": _waypoint(stop)} for stop in origins],
                      "destinations": [{"waypoint": _waypoint(stop)} for stop in destinations],
                      "travelMode": API_MODES[mode]}
        if departs is not None:
            body["departureTime"] = departs.astimezone(UTC).isoformat().replace("+00:00", "Z")
        reply = post_json(f"{self._base}/distanceMatrix/v2:computeRouteMatrix", body,
                          {"X-Goog-Api-Key": self._key,
                           "X-Goog-FieldMask": "originIndex,destinationIndex,status,condition,duration,fallbackInfo"},
                          timeout)
        return parse_matrix(reply, len(origins), len(destinations))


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


def directions_url(a: Stop, b: Stop, mode: Mode, leaves_at: datetime | None = None) -> str:
    """A Google Maps directions link. With `leaves_at` (local wall-clock time on the trip date) Google plans for that
    date and time instead of "leave now"; the documented api=1 link has no time, so that case uses the path form."""
    if leaves_at is None:
        travel = {"walk": "walking", "transit": "transit", "drive": "driving"}[mode]
        return ("https://www.google.com/maps/dir/?api=1"
                f"&origin={a.latitude:.6f},{a.longitude:.6f}&destination={b.latitude:.6f},{b.longitude:.6f}&travelmode={travel}")
    # !6e0 = depart at, !8j = local time as seconds (Google reads it as wall-clock), !3e = mode (0 drive, 2 walk, 3 transit).
    seconds = calendar.timegm(leaves_at.replace(tzinfo=None).timetuple())
    code = {"drive": 0, "walk": 2, "transit": 3}[mode]
    return (f"https://www.google.com/maps/dir/{a.latitude:.6f},{a.longitude:.6f}/{b.latitude:.6f},{b.longitude:.6f}"
            f"/data=!4m6!4m5!2m3!6e0!7e2!8j{seconds}!3e{code}")


def _leaves_at(a: Stop, day: date, leaves: time) -> datetime | None:
    """When the traveller leaves stop `a` on the trip date; None when the stop has no planned time."""
    return datetime.combine(day, leaves) if a.departs else None


def day_routes(provider: RoutesProvider, stops: list[Stop], day: date, zone: ZoneInfo, charge,
               now: datetime | None = None, *, compare_modes: bool = False) -> list[RouteLeg]:
    """Route each consecutive pair of `stops`. `charge(cost_key)` reserves budget and raises when spent."""
    now = now or datetime.now(UTC)
    legs: list[RouteLeg] = []
    for a, b in list(zip(stops, stops[1:]))[:MAX_LEGS]:
        distance = meters_between(a, b)
        modes: tuple[Mode, ...] = ("walk",) if distance <= WALK_METERS and not compare_modes else ("transit", "drive")
        leaves = (a.departs.astimezone(zone).time().replace(second=0, microsecond=0, tzinfo=None)
                  if a.departs else time(12, 0))
        for mode in modes:
            departs, typical = departure(day, leaves, zone, now) if mode == "transit" else (None, False)
            # City comparisons use the requested departure minute. Day plans share an hourly estimate.
            slot = None
            if departs:
                slot = departs.astimezone(UTC) if compare_modes else (departs.weekday(), departs.hour)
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
                                     lines=found.lines if mode == "transit" else [], steps=found.steps if mode == "transit" else [], typical=typical and mode == "transit",
                                     directions_url=directions_url(a, b, mode, _leaves_at(a, day, leaves))))
                if not compare_modes:
                    break
    return legs


def drive_time(provider: RoutesProvider, a: Stop, b: Stop, charge) -> Found | None:
    """One drive with no set departure (a typical time), as for a day trip out of the city. `charge` as in day_routes."""
    key = ("drive", provider.name, round(a.latitude, 5), round(a.longitude, 5), round(b.latitude, 5), round(b.longitude, 5))
    found = cache.get(key)
    if found is None:
        charge(LEG_COST)
        found = provider.route(a, b, "drive", None, TIMEOUT) or False
        cache.put(key, found)
    return found or None


def _coordinates(stop: Stop) -> tuple[float, float]:
    return stop.latitude, stop.longitude


def intercity_matrix(provider: RoutesProvider, stops: list[Stop], mode: Mode, departs: datetime | None,
                     charge) -> dict[tuple[str, str], int]:
    """Read directional estimates with a shared departure for a fair comparison."""
    if not 2 <= len(stops) <= 10:
        return {}
    ordered = sorted(stops, key=lambda stop: (stop.latitude, stop.longitude, stop.id))
    slot = departs.astimezone(UTC) if departs else None
    key = ("intercity-matrix", provider.name, mode, tuple(map(_coordinates, ordered)), slot)
    cells = cache.get(key)
    if cells is None:
        charge(LEG_COST, len(ordered) ** 2)
        cells = provider.matrix(ordered, ordered, mode, departs, TIMEOUT)
        cache.put(key, cells)
    return {(ordered[i].id, ordered[j].id): minutes for (i, j), minutes in cells.items()
            if i != j and _coordinates(ordered[i]) != _coordinates(ordered[j]) and 1 <= minutes <= 10_080}


def _matrix_mode(provider: RoutesProvider, stops: list[Stop], pairs: set[tuple[int, int]], mode: Mode,
                 departs: datetime | None, charge, found: dict[tuple[int, int], int], deadline: float):
    # Each pair is cached on its own, so adding a stop to a day pays only for the pairs it adds, not the whole day again.
    slot = (departs.weekday(), departs.utcoffset()) if departs else None

    def key(origin: int, destination: int) -> tuple:
        return "cell", provider.name, mode, _coordinates(stops[origin]), _coordinates(stops[destination]), slot

    missing = set()
    for pair in pairs:
        cell = cache.get(key(*pair))
        if cell is None:
            missing.add(pair)
        elif cell is not False:  # False: Google found no route in this mode
            found[pair] = cell
    # Group origins with the same destinations to avoid paying for diagonal, wrong-mode or already known cells.
    groups = defaultdict(list)
    for origin in range(len(stops)):
        destinations = tuple(dest for dest in range(len(stops)) if (origin, dest) in missing)
        if destinations:
            groups[destinations].append(origin)
    for destinations, origins in groups.items():
        limit = MATRIX_TRANSIT_LIMIT // len(destinations) if mode == "transit" else len(origins)
        for offset in range(0, len(origins), limit):
            batch = origins[offset:offset + limit]
            timeout = deadline - monotonic()
            if timeout <= 0:
                raise ProviderUnavailable()
            charge(LEG_COST, len(batch) * len(destinations))
            cells = provider.matrix([stops[i] for i in batch], [stops[j] for j in destinations], mode, departs, timeout)
            for i, origin in enumerate(batch):
                for j, destination in enumerate(destinations):
                    minutes = cells.get((i, j))
                    cache.put(key(origin, destination), False if minutes is None else minutes)
                    if minutes is not None:
                        found[origin, destination] = minutes


def travel_matrix(provider: RoutesProvider | None, stops: list[Stop], day: date, zone: ZoneInfo, charge,
                  now: datetime | None = None, live: frozenset[tuple[str, str]] | None = None
                  ) -> dict[tuple[str, str], Fact[int]]:
    """Compare directional travel at a common local time so candidate orders share the same costs.

    `live` limits the provider to those (from id, to id) pairs; every other pair gets a free straight-line estimate.
    """
    if not 2 <= len(stops) <= MAX_MATRIX_STOPS:
        return {}
    ordered = sorted(stops, key=_coordinates)
    distances = {(i, j): meters_between(a, b) for i, a in enumerate(ordered) for j, b in enumerate(ordered) if i != j}
    asked = {pair for pair in distances if live is None or (ordered[pair[0]].id, ordered[pair[1]].id) in live}
    short = {pair for pair in asked if 0 < distances[pair] <= WALK_METERS}
    long = {pair for pair in asked if distances[pair] > WALK_METERS}
    found: dict[tuple[int, int], int] = {}
    if provider is not None:
        departs, _ = departure(day, time(12), zone, now or datetime.now(UTC))
        deadline = monotonic() + TIMEOUT
        try:
            _matrix_mode(provider, ordered, short, "walk", None, charge, found, deadline)
            _matrix_mode(provider, ordered, long, "transit", departs, charge, found, deadline)
            _matrix_mode(provider, ordered, long - found.keys(), "drive", None, charge, found, deadline)
        except ProviderUnavailable:
            pass
    return {
        (ordered[i].id, ordered[j].id): (
            Fact(found[i, j], "estimated", provider.name) if (i, j) in found
            else Fact(math.ceil(meters * WALK_DETOUR / WALK_METERS_PER_MINUTE), "estimated", "straight-line walking")
        )
        for (i, j), meters in distances.items()
    }


OPTION_WALK_MAX = 3000
OPTION_TRANSIT_MIN = 400
OPTION_DRIVE_MIN = 1500
RECOMMEND_WALK_MINUTES = 15
TRANSIT_SLOWER_THAN_DRIVE = 1.5


def leg_options(provider: RoutesProvider, a: Stop, b: Stop, day: date, zone: ZoneInfo, charge,
                now: datetime | None = None, *, stop_at_short_walk: bool = False) -> list[RouteLeg]:
    """Every sensible way between two stops (walk, transit, drive), each from the route provider and cached like `day_routes`.

    With `stop_at_short_walk`, a walk `recommend` would pick anyway ends the search: transit and driving times for a
    10-minute walk cost two paid requests and change nothing."""
    now = now or datetime.now(UTC)
    distance = meters_between(a, b)
    modes: list[Mode] = [mode for mode, wanted in (("walk", distance <= OPTION_WALK_MAX), ("transit", distance >= OPTION_TRANSIT_MIN),
                                                   ("drive", distance >= OPTION_DRIVE_MIN)) if wanted]
    leaves = a.departs.astimezone(zone).time().replace(second=0, microsecond=0, tzinfo=None) if a.departs else time(12, 0)
    options: list[RouteLeg] = []
    for mode in modes:
        departs, typical = departure(day, leaves, zone, now) if mode == "transit" else (None, False)
        slot = (departs.weekday(), departs.hour) if departs else None
        key = ("route", provider.name, mode, round(a.latitude, 5), round(a.longitude, 5),
               round(b.latitude, 5), round(b.longitude, 5), slot)
        found = cache.get(key)
        if found is None:
            charge(LEG_COST)
            found = provider.route(a, b, mode, departs, TIMEOUT) or False
            cache.put(key, found)
        if not found or (mode == "transit" and not found.lines):
            continue  # a transit answer with no line is a walk Google found faster
        options.append(RouteLeg(from_id=a.id, to_id=b.id, mode=mode, minutes=found.minutes, meters=found.meters,
                                lines=found.lines if mode == "transit" else [], steps=found.steps if mode == "transit" else [], typical=typical and mode == "transit",
                                directions_url=directions_url(a, b, mode, _leaves_at(a, day, leaves))))
        if stop_at_short_walk and mode == "walk" and found.minutes <= RECOMMEND_WALK_MINUTES:
            break
    return options


def recommend(options: list[RouteLeg]) -> tuple[RouteLeg, str] | None:
    """Pick one option by a stated rule: walk if it is short, else transit unless much slower than driving."""
    by_mode = {option.mode: option for option in options}
    walk, transit, drive = by_mode.get("walk"), by_mode.get("transit"), by_mode.get("drive")
    if walk and walk.minutes <= RECOMMEND_WALK_MINUTES:
        return walk, f"a walk of {walk.minutes} min or less is easiest"
    if transit and (not drive or transit.minutes <= drive.minutes * TRANSIT_SLOWER_THAN_DRIVE):
        return transit, "public transport avoids parking and is close to the driving time" if drive else "public transport is the practical option"
    if drive:
        return drive, "public transport takes much longer than driving" if transit else "no public transport found"
    return (walk, "the only option found") if walk else None
