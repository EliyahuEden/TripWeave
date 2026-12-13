import gzip
import heapq
import logging
import unicodedata
from bisect import bisect_left
from functools import lru_cache
from pathlib import Path
from threading import Lock, Thread
from typing import NamedTuple

from pydantic import BaseModel

INDEX = Path(__file__).with_name("data") / "cities.tsv.gz"
_LOAD_LOCK = Lock()
log = logging.getLogger(__name__)


class City(BaseModel):
    id: str
    name: str
    country_code: str
    region: str
    country: str
    timezone: str
    latitude: float
    longitude: float


class Entry(NamedTuple):
    key: str
    population: int
    id: str
    name: str
    iso: str
    region: str
    country: str
    zone: str
    latitude: float
    longitude: float


def normalize(value: str) -> str:
    folded = value.casefold()
    if folded.isascii():
        return folded.strip()
    value = unicodedata.normalize("NFKD", folded).strip()
    return "".join(char for char in value if not unicodedata.combining(char))


def load() -> tuple[list[str], list[Entry], dict[str, Entry]]:
    with _LOAD_LOCK:
        return _read_index()


def warm_up() -> None:
    if _read_index.cache_info().currsize:
        return

    def preload():
        try:
            load()
        except (OSError, ValueError):
            log.warning("Destination index could not be preloaded.", exc_info=True)

    Thread(target=preload, name="tripweave-city-index", daemon=True).start()


@lru_cache(maxsize=1)
def _read_index() -> tuple[list[str], list[Entry], dict[str, Entry]]:
    entries = []
    by_id = {}
    with gzip.open(INDEX, "rt", encoding="utf-8") as source:
        for line in source:
            key, name, ascii_name, iso, region, country, zone, population, latitude, longitude = line.rstrip("\r\n").split("\t")
            entry = Entry(normalize(name), int(population or 0), key, name, iso, region, country, zone, float(latitude), float(longitude))
            by_id[key] = entry
            entries.append(entry)
            if ascii_name != name:
                ascii_key = normalize(ascii_name)
                if ascii_key and ascii_key != entry.key:
                    entries.append(entry._replace(key=ascii_key))
    entries.sort()
    return [entry.key for entry in entries], entries, by_id


def get(city_id: str) -> Entry | None:
    return load()[2].get(city_id)


def matching(q: str, *, exact: bool = False):
    city, *qualifiers = (part.strip() for part in normalize(q).split(","))
    qualifiers = [part for part in qualifiers if part]
    if len(city) < 2:
        return city, ()
    keys, entries, _ = load()
    left = bisect_left(keys, city)
    right = bisect_left(keys, city + ("\0" if exact else chr(0x10ffff)))
    return city, (entry for entry in entries[left:right] if all(
        any(normalize(field).startswith(part) for field in (entry.region, entry.iso, entry.country))
        for part in qualifiers
    ))


def suggest_timezone(name: str) -> tuple[bool, str | None]:
    _, candidates = matching(name, exact=True)
    zones = {entry.zone for entry in candidates}
    return bool(zones), next(iter(zones)) if len(zones) == 1 else None


def largest_population(name: str) -> int:
    """The population of the biggest place called exactly `name`, or 0 when there is none."""
    _, candidates = matching(name, exact=True)
    return max((entry.population for entry in candidates), default=0)


def search(q: str) -> list[City]:
    city, candidates = matching(q)
    ranked = heapq.nsmallest(16, candidates, key=lambda entry: (entry.key != city, -entry.population, entry.name, entry.id))
    if not ranked:
        ranked = list(country_hubs().get(city, ()))
    region = region_hubs().get(city)
    # "Bali" is an island of towns, not the small villages that share its name: its biggest places come first.
    if region and "," not in q and (not ranked or max((entry.population for entry in ranked if entry.key == city), default=0) < 300_000):
        ranked = [*region, *ranked]
    distinct: dict[str, Entry] = {}
    for entry in ranked:
        distinct.setdefault(entry.id, entry)
    return [City(id=entry.id, name=entry.name, country_code=entry.iso, region=entry.region, country=entry.country, timezone=entry.zone,
                 latitude=entry.latitude, longitude=entry.longitude)
            for entry in list(distinct.values())[:8]]


@lru_cache(maxsize=1)
def country_hubs() -> dict[str, tuple[Entry, ...]]:
    places: dict[str, list[Entry]] = {}
    for entry in load()[2].values():
        places.setdefault(entry.iso, []).append(entry)
    return {key: top for entries in places.values()
            if (top := tuple(heapq.nlargest(8, entries, key=lambda entry: entry.population)))
            for key in (normalize(top[0].country), normalize(top[0].iso))}


@lru_cache(maxsize=1)
def region_hubs() -> dict[str, tuple[Entry, ...]]:
    """The biggest places of a region ("Bali", "Tuscany"), so a region name still finds somewhere to go."""
    places: dict[str, list[Entry]] = {}
    for entry in load()[2].values():
        if entry.region:
            places.setdefault(normalize(entry.region), []).append(entry)
    return {key: tuple(heapq.nlargest(8, entries, key=lambda entry: entry.population)) for key, entries in places.items()}
