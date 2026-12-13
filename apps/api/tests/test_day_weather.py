import json
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from fastapi.testclient import TestClient

from tripweave import assistant, day_weather
from tripweave.provider_http import ProviderUnavailable

from test_assistant import FakeModel, app, ask, call, reply, use  # noqa: F401 (app is a fixture)

LISBON = ZoneInfo("Europe/Lisbon")


def payload(start: datetime, hours: int, wet_day: date | None = None) -> dict:
    """MET's compact shape: hourly steps with next_1_hours rain; 2 mm an hour in daytime on the wet day."""
    series = []
    for step in range(hours):
        at = start + timedelta(hours=step)
        local = at.astimezone(LISBON)
        rain = 2.0 if wet_day and local.date() == wet_day else 0.0
        series.append({"time": at.isoformat().replace("+00:00", "Z"),
                       "data": {"instant": {"details": {"air_temperature": 12 + local.hour / 2}},
                                "next_1_hours": {"details": {"precipitation_amount": rain}}}})
    return {"properties": {"timeseries": series}}


def test_summarize_gives_high_low_and_daytime_rain():
    start = datetime(2027, 5, 10, 0, tzinfo=timezone.utc)
    days = day_weather.summarize(payload(start, 72, wet_day=date(2027, 5, 11)), LISBON)
    assert days[date(2027, 5, 11)] == {"high_c": 24, "low_c": 12, "rain_mm": 24.0, "source": "MET Norway"}
    assert days[date(2027, 5, 10)]["rain_mm"] == 0.0


def test_forecast_is_off_without_a_contact_and_cached_with_one(monkeypatch):
    day_weather.reset()
    calls = []
    today = datetime.now(LISBON).date()

    def fake_fetch(contact, latitude, longitude, zone):
        calls.append((contact, latitude, longitude))
        return {today + timedelta(days=1): {"high_c": 20, "low_c": 11, "rain_mm": 6.5, "source": "MET Norway"}}

    monkeypatch.setattr(day_weather, "fetch", fake_fetch)
    monkeypatch.delenv("TRIPWEAVE_MET_WEATHER_CONTACT", raising=False)
    assert day_weather.day_forecast(38.72, -9.14, LISBON, today + timedelta(days=1)) is None and not calls
    monkeypatch.setenv("TRIPWEAVE_MET_WEATHER_CONTACT", "team@example.com")
    assert day_weather.day_forecast(38.72, -9.14, LISBON, today + timedelta(days=1))["rain_mm"] == 6.5
    assert day_weather.day_forecast(38.7201, -9.1399, LISBON, today + timedelta(days=1))["rain_mm"] == 6.5
    # Trips beyond MET's range never cause a request.
    assert day_weather.day_forecast(38.72, -9.14, LISBON, today + timedelta(days=40)) is None
    assert len(calls) == 1


def test_a_failed_forecast_is_quiet_and_not_retried_at_once(monkeypatch):
    day_weather.reset()
    calls = []

    def broken(*args):
        calls.append(args)
        raise ProviderUnavailable()

    monkeypatch.setattr(day_weather, "fetch", broken)
    monkeypatch.setenv("TRIPWEAVE_MET_WEATHER_CONTACT", "team@example.com")
    soon = datetime.now(LISBON).date() + timedelta(days=2)
    assert day_weather.day_forecast(38.72, -9.14, LISBON, soon) is None
    assert day_weather.day_forecast(38.72, -9.14, LISBON, soon) is None
    assert len(calls) == 1


def test_the_assistant_sees_each_days_forecast(app, monkeypatch):
    day_weather.reset()
    start = datetime.now(LISBON).date() + timedelta(days=1)
    monkeypatch.setenv("TRIPWEAVE_MET_WEATHER_CONTACT", "team@example.com")
    monkeypatch.setattr(day_weather, "fetch", lambda *args: {
        start: {"high_c": 17, "low_c": 11, "rain_mm": 9.0, "source": "MET Norway"}})
    model = FakeModel([call("get_itinerary", {})], [reply()])
    use(monkeypatch, model)
    with TestClient(app) as client:
        assert client.post("/api/v1/auth/guest").status_code == 201
        trip = client.post("/api/v1/trips", json=dict(name="Rainy Lisbon", destinations=["Lisbon"], timezone="Europe/Lisbon",
                                                      start_date=str(start), end_date=str(start + timedelta(days=1)))).json()
        ask(client, trip["id"], "What is the plan?")
    seen = [json.loads(item["output"]) for item in model.seen[-1] if item.get("type") == "function_call_output"][0]
    first, second = seen["days"]
    assert first["weather"] == {"high_c": 17, "low_c": 11, "rain_mm": 9.0, "source": "MET Norway"}
    assert "weather" not in second
    assert "rain_mm of 3 or more" in assistant.INSTRUCTIONS
