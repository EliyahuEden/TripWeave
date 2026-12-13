"""Daily forecast for any trip city from MET Norway, so the assistant can keep a rainy day indoors.

MET Norway is free but asks every client to name itself with a contact, so the forecast stays off until
TRIPWEAVE_MET_WEATHER_CONTACT is set. There is no fee, so nothing is charged to the provider budget; the cache keeps
requests to one per city an hour, well inside MET's terms.
"""

import os
import ssl
import threading
from datetime import date, datetime
from time import monotonic
from urllib.parse import urlencode
from urllib.request import Request
from zoneinfo import ZoneInfo

from . import weather
from .provider_http import ProviderUnavailable, base_url, read_json

SOURCE = "MET Norway"
HORIZON_DAYS = 9          # MET's forecast reaches about ten days ahead
FRESH_SECONDS = 3600
FAILED_SECONDS = 600      # a failed city is not asked again for ten minutes
_cache: dict[tuple[float, float], tuple[float, dict[date, dict] | None]] = {}
_lock = threading.Lock()


def configured() -> str | None:
    contact = (os.getenv("TRIPWEAVE_MET_WEATHER_CONTACT") or "").strip()
    return contact if len(contact) <= 180 and weather.CONTACT.fullmatch(contact) else None


def in_range(day: date, today: date) -> bool:
    return 0 <= (day - today).days <= HORIZON_DAYS


def summarize(payload: dict, zone: ZoneInfo) -> dict[date, dict]:
    """High, low and daytime rain (08:00-20:00, or 06:00-18:00 where MET gives six-hour steps) per local date."""
    days: dict[date, dict] = {}
    for sample in payload["properties"]["timeseries"]:
        local = datetime.fromisoformat(sample["time"]).astimezone(zone)
        data = sample["data"]
        entry = days.setdefault(local.date(), {"temps": [], "rain_mm": 0.0})
        entry["temps"].append(float(data["instant"]["details"]["air_temperature"]))
        hourly = data.get("next_1_hours", {}).get("details", {}).get("precipitation_amount")
        six = data.get("next_6_hours", {}).get("details", {}).get("precipitation_amount")
        if hourly is not None and 8 <= local.hour < 20:
            entry["rain_mm"] += float(hourly)
        elif hourly is None and six is not None and 6 <= local.hour < 18 and local.hour % 6 == 0:
            entry["rain_mm"] += float(six)
    return {day: {"high_c": round(max(entry["temps"])), "low_c": round(min(entry["temps"])),
                  "rain_mm": round(entry["rain_mm"], 1), "source": SOURCE}
            for day, entry in days.items() if len(entry["temps"]) >= 3}


def _tls() -> ssl.SSLContext | None:
    """Mozilla's root list when certifi is installed: some Windows machines lack the root that signs MET's certificate."""
    try:
        import certifi
    except ImportError:
        return None
    return ssl.create_default_context(cafile=certifi.where())


def fetch(contact: str, latitude: float, longitude: float, zone: ZoneInfo) -> dict[date, dict]:
    url = base_url("TRIPWEAVE_MET_WEATHER_URL", "https://api.met.no/weatherapi")
    query = urlencode({"lat": f"{latitude:.2f}", "lon": f"{longitude:.2f}"})
    payload = read_json(Request(f"{url}/locationforecast/2.0/compact?{query}",
                                headers={"User-Agent": f"TripWeave/0.1 ({contact})", "Accept": "application/json"}),
                        4, limit=600_000, context=_tls())
    try:
        return summarize(payload, zone)
    except (KeyError, TypeError, ValueError, AttributeError) as exc:
        raise ProviderUnavailable("Invalid forecast.") from exc


def day_forecast(latitude: float, longitude: float, zone: ZoneInfo, day: date) -> dict | None:
    """The forecast for one local date, or None when weather is off, the date is out of range or MET failed."""
    contact = configured()
    if contact is None or not in_range(day, datetime.now(zone).date()):
        return None
    key = (round(latitude, 2), round(longitude, 2))
    with _lock:
        expires, days = _cache.get(key, (0.0, None))
        if expires <= monotonic():
            try:
                days = fetch(contact, latitude, longitude, zone)
                _cache[key] = (monotonic() + FRESH_SECONDS, days)
            except ProviderUnavailable:
                days = None
                _cache[key] = (monotonic() + FAILED_SECONDS, None)
    return (days or {}).get(day)


def reset() -> None:
    with _lock:
        _cache.clear()

