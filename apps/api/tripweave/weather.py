"""Optional, city-level MET Norway forecast context for the Lisbon pilot."""

import json
import math
import re
from datetime import UTC, date, datetime, timedelta
from email.utils import parsedate_to_datetime
from time import monotonic
from typing import Literal
from urllib.error import HTTPError, URLError
from urllib.request import Request, build_opener
from zoneinfo import ZoneInfo

from pydantic import BaseModel, Field, ValidationError
from redis import Redis
from redis.exceptions import RedisError

from .provider_http import NoRedirects

SOURCE = "https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=38.7223&lon=-9.1393"
ZONE = ZoneInfo("Europe/Lisbon")
CACHE = "tripweave:weather:lisbon:forecast:v1"
NEXT_CHECK = "tripweave:weather:lisbon:next-check:v1"
REQUEST_INTERVAL = 3 * 3600
MAX_BYTES = 200_000
CONTACT = re.compile(r"(?:https://[A-Za-z0-9./_-]+|[A-Za-z0-9._+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})")


class Reading(BaseModel):
    at: datetime
    temperature_c: float = Field(allow_inf_nan=False, ge=-90, le=65)
    precipitation_next_6h_mm: float | None = Field(default=None, allow_inf_nan=False, ge=0, le=500)


class Forecast(BaseModel):
    source: Literal["MET Norway"] = "MET Norway"
    updated_at: datetime
    reading: Reading


def supported_day(destinations: list[str], stages: list[dict], day: date) -> bool:
    key = day.isoformat()
    stage = next((item for item in stages if item["start_date"] <= key <= item["end_date"]), None)
    city = stage["destination"] if stage else destinations[0] if len(destinations) == 1 else ""
    return city.strip().casefold() in {"lisbon", "lisbon, portugal", "lisboa", "lisboa, portugal"}


def fetch_payload(contact: str, modified: str | None):
    headers = {"User-Agent": f"TripWeave/0.1 ({contact})", "Accept": "application/json"}
    if modified:
        headers["If-Modified-Since"] = modified
    request = Request(SOURCE, headers=headers)
    deadline = monotonic() + 3
    try:
        with build_opener(NoRedirects()).open(request, timeout=3) as response:
            payload = bytearray()
            while monotonic() < deadline:
                chunk = response.read1(min(16384, MAX_BYTES + 1 - len(payload)))
                if not chunk:
                    return json.loads(payload), dict(response.headers)
                payload.extend(chunk)
                if len(payload) > MAX_BYTES:
                    break
        raise ValueError("Invalid forecast response.")
    except HTTPError as exc:
        with exc:
            if exc.code == 304:
                return None, dict(exc.headers)
        raise


def refresh(redis: Redis, cache: dict, contact: str, now: datetime) -> dict:
    # A failed refresh still reserves the minimum request interval across replicas.
    if not redis.set(NEXT_CHECK, "1", nx=True, ex=REQUEST_INTERVAL):
        return cache
    payload, headers = fetch_payload(contact, cache.get("modified"))
    headers = {key.lower(): value for key, value in headers.items()}
    if "expires" in headers:
        try:
            expiry = parsedate_to_datetime(headers["expires"])
            wait = math.ceil((expiry.astimezone(UTC) - now).total_seconds())
            if wait > REQUEST_INTERVAL:
                redis.expire(NEXT_CHECK, wait)
        except (ValueError, OverflowError, TypeError):
            pass
    if payload is None:
        return cache
    if not isinstance(payload, dict):
        return {}
    updated = {"payload": payload, "modified": headers.get("last-modified")}
    encoded = json.dumps(updated, separators=(",", ":"))
    if len(encoded) > MAX_BYTES:
        return {}
    redis.set(CACHE, encoded, ex=7 * 86400)
    return updated


def forecast(redis: Redis | None, contact: str, day: date, now: datetime) -> Forecast | None:
    today = now.astimezone(ZONE).date()
    if not redis or len(contact) > 180 or not CONTACT.fullmatch(contact) or not 0 <= (day - today).days < 5:
        return None
    try:
        raw = redis.get(CACHE)
        cache = json.loads(raw) if raw else {}
        try:
            cache = refresh(redis, cache, contact, now)
        except (URLError, OSError, ValueError):
            pass
        props = cache["payload"]["properties"]
        updated = datetime.fromisoformat(props["meta"]["updated_at"])
        if updated.tzinfo is None or not now - timedelta(hours=12) <= updated <= now:
            return None
        if props["meta"]["units"].get("air_temperature") != "celsius":
            return None
        for sample in props["timeseries"]:
            at = datetime.fromisoformat(sample["time"])
            if at.tzinfo is None:
                continue
            local = at.astimezone(ZONE)
            if local.date() != day or local.hour != 12 or at < now:
                continue
            data = sample["data"]
            precipitation = data.get("next_6_hours", {}).get("details", {}).get("precipitation_amount")
            if props["meta"]["units"].get("precipitation_amount") != "mm":
                precipitation = None
            return Forecast(updated_at=updated, reading=Reading(
                at=at, temperature_c=data["instant"]["details"]["air_temperature"], precipitation_next_6h_mm=precipitation,
            ))
    except (RedisError, ValueError, TypeError, KeyError, AttributeError, ValidationError):
        return None
    return None
