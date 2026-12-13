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
# English names travellers use for places the index lists under another name, each pointing at one index entry (a
# GeoNames id), so "Seville" finds Sevilla in Spain and never the smaller Sevilla in Colombia.
ENGLISH_NAMES = {
    "seville": "2510911", "lucerne": "2659811", "marrakech": "2542997", "cologne": "2886242", "bruges": "2800931",
    "ghent": "2797656", "saragossa": "3104324", "st petersburg": "498817", "st. petersburg": "498817", "kiev": "703448",
    "peking": "1816670", "saigon": "1566083", "bombay": "1275339", "madras": "1264527", "calcutta": "1275004",
    "rangoon": "1298824", "fez": "2548885", "quebec city": "6325494", "rio": "3451190", "new york": "5128581",
    "washington dc": "4140963", "washington d.c.": "4140963", "constantinople": "745044", "mecca": "104515",
    "xian": "1790630", "penang": "1735106", "cebu": "1717512", "petra": "246008", "santorini": "252920",
    "lake como": "3178229", "cinque terre": "3172769", "cappadocia": "313947", "oia": "256344",
}
# Small towns that are destinations in their own right. Most places under the size a city name needs before it is read
# from free text share their name with an everyday word or a village elsewhere; these don't.
DESTINATION_TOWNS = {
    "3183130", "3180630", "3166350", "257056", "3515040", "3170051", "2262912", "252920", "3172769", "246008",  # Amalfi … Petra
    "2657928", "3077889", "5892532", "2522975", "2844056", "3197538", "256344", "3203925", "3170092", "2660253",  # Zermatt … Interlaken
    "2660498", "2755517", "3183330", "408687", "256637", "313947", "3182722", "3168320", "3169562", "3164535",  # Grindelwald … Vernazza
    "3182230", "5313667", "3199180",  # Bellagio, Sedona, Hvar
}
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
    for alias, city_id in ENGLISH_NAMES.items():
        if city_id in by_id:
            entries.append(by_id[city_id]._replace(key=alias))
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
    alias = ENGLISH_NAMES.get(normalize(name))
    if alias and (entry := get(alias)):  # the English name means that one place
        return True, entry.zone
    _, candidates = matching(name, exact=True)
    zones = {entry.zone for entry in candidates}
    return bool(zones), next(iter(zones)) if len(zones) == 1 else None


def is_destination(name: str, population: int) -> bool:
    """Whether a place called exactly `name` is a city of at least `population` people or a known destination town."""
    _, candidates = matching(name, exact=True)
    return any(entry.population >= population or entry.id in DESTINATION_TOWNS for entry in candidates)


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
