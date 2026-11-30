from datetime import UTC, datetime, timedelta
from email.utils import format_datetime
from urllib.error import URLError

from tripweave import weather

NOW = datetime(2027, 5, 10, 9, tzinfo=UTC)
CONTACT = "team@example.com"


class Cache:
    def __init__(self):
        self.values = {}
        self.deadlines = {}

    def get(self, key):
        return self.values.get(key)

    def set(self, key, value, *, nx=False, ex):
        if nx and key in self.values:
            return False
        self.values[key] = value
        self.deadlines[key] = ex
        return True

    def expire(self, key, ex):
        self.deadlines[key] = ex


def envelope(updated_at=NOW, *, include_precipitation=True):
    values = {"instant": {"details": {"air_temperature": 21.5}}}
    if include_precipitation:
        values["next_6_hours"] = {"details": {"precipitation_amount": 1.2}}
    return {"properties": {
        "meta": {"units": {"air_temperature": "celsius", "precipitation_amount": "mm"}, "updated_at": updated_at.isoformat()},
        "timeseries": [{"time": NOW.replace(hour=11).isoformat(), "data": values}],
    }}


def test_forecast_respects_expiry_conditional_request_and_city_horizon(monkeypatch):
    cache = Cache()
    requests = []
    last_modified = format_datetime(NOW)
    expiry = format_datetime(NOW + timedelta(hours=4))

    def fake(contact, modified):
        requests.append((contact, modified))
        return (None, {"Expires": expiry}) if modified else (envelope(), {"Last-Modified": last_modified, "Expires": expiry})
    monkeypatch.setattr(weather, "fetch_payload", fake)

    assert weather.forecast(cache, "", NOW.date(), NOW) is None
    assert weather.forecast(cache, CONTACT, NOW.date() - timedelta(days=1), NOW) is None
    assert weather.forecast(cache, CONTACT, NOW.date() + timedelta(days=5), NOW) is None
    assert not requests
    first = weather.forecast(cache, CONTACT, NOW.date(), NOW)
    assert first.reading.at.hour == 11
    assert first.reading.temperature_c == 21.5
    assert first.reading.precipitation_next_6h_mm == 1.2
    assert cache.deadlines[weather.NEXT_CHECK] == 4 * 3600
    assert weather.forecast(cache, CONTACT, NOW.date(), NOW) == first
    assert requests == [(CONTACT, None)]
    cache.values.pop(weather.NEXT_CHECK)
    assert weather.forecast(cache, CONTACT, NOW.date(), NOW) == first
    assert requests[-1] == (CONTACT, last_modified)
    assert weather.forecast(cache, CONTACT, NOW.date(), NOW.replace(hour=12)) is None


def test_missing_and_stale_forecasts_degrade_without_guessing(monkeypatch):
    def fail(*_):
        raise URLError("unavailable")

    monkeypatch.setattr(weather, "fetch_payload", fail)
    cache = Cache()
    assert weather.forecast(cache, CONTACT, NOW.date(), NOW) is None
    assert cache.deadlines[weather.NEXT_CHECK] == weather.REQUEST_INTERVAL
    assert weather.forecast(None, CONTACT, NOW.date(), NOW) is None
    monkeypatch.setattr(weather, "fetch_payload", lambda *_: (envelope(NOW - timedelta(hours=15)), {}))
    assert weather.forecast(Cache(), CONTACT, NOW.date(), NOW) is None
    monkeypatch.setattr(weather, "fetch_payload", lambda *_: (envelope(include_precipitation=False), {}))
    assert weather.forecast(Cache(), CONTACT, NOW.date(), NOW).reading.precipitation_next_6h_mm is None


def test_city_mapping_only_uses_lisbon_when_the_day_is_assigned():
    assert weather.supported_day(["Lisbon"], [], NOW.date())
    assert not weather.supported_day(["Lisbon", "Chengdu"], [], NOW.date())
    stage = {"destination": "Lisbon", "start_date": NOW.date().isoformat(), "end_date": NOW.date().isoformat()}
    assert weather.supported_day(["Lisbon", "Chengdu"], [stage], NOW.date())
