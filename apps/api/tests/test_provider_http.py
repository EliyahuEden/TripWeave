from io import BytesIO
from urllib.error import HTTPError

import pytest

from tripweave import provider_http as http


def test_transport_stops_at_response_limit_and_disallows_redirects(monkeypatch):
    class Opener:
        def open(self, request, timeout):
            assert request.get_full_url() == "https://api.invalid"
            assert request.get_header("Authorization") == "Bearer fixture"
            assert timeout == 2
            return BytesIO(b"x" * 131073)

    def opener(handler):
        assert handler.redirect_request(None, None, 307, None, None, "https://elsewhere.invalid") is None
        return Opener()

    monkeypatch.setattr(http, "build_opener", opener)
    with pytest.raises(http.ProviderUnavailable):
        http.post_json("https://api.invalid", {"sample": True}, {"Authorization": "Bearer fixture"}, 2)



@pytest.mark.parametrize(("reason", "expected"), [
    ("API_KEY_SERVICE_BLOCKED", "API_KEY_SERVICE_BLOCKED"),
    ("sensitive-provider-data", None),
])
def test_http_error_only_exposes_safe_diagnostics(monkeypatch, reason, expected):
    import json

    body = json.dumps({"error": {"message": "sensitive-provider-data", "details": [{"reason": reason}]}}).encode()

    class Opener:
        def open(self, request, timeout):
            raise HTTPError(request.full_url, 403, "sensitive-provider-data", {}, BytesIO(body))

    monkeypatch.setattr(http, "build_opener", lambda _: Opener())
    with pytest.raises(http.ProviderUnavailable) as caught:
        http.post_json("https://api.invalid", {}, {"X-Goog-Api-Key": "test-secret"}, 2)
    assert caught.value.http_status == 403
    assert caught.value.reason == expected
    assert not str(caught.value)
    assert not caught.value.__cause__


def test_walking_route_requires_complete_nearby_geometry(monkeypatch):
    from tripweave import walking_routes
    from tripweave.provider_http import ProviderUnavailable

    payload = {"code": "Ok", "waypoints": [{"distance": 1}, {"distance": 3}], "routes": [{
        "geometry": {"type": "LineString", "coordinates": [[26.088, 44.437], [26.0972, 44.4413]]},
        "duration": 610, "distance": 970, "legs": [{"duration": 610, "distance": 970}],
    }]}
    requests = []

    def respond(request, timeout):
        requests.append((request.full_url, timeout))
        return payload

    monkeypatch.setattr(walking_routes, "read_json", respond)
    stops = [(26.088, 44.437), (26.0972, 44.4413)]
    saved = walking_routes.preview(stops)
    assert saved.distance_meters == 970 and saved.duration_seconds == 610
    assert saved.legs == [walking_routes.WalkLeg(duration_seconds=610, distance_meters=970)]
    assert saved.coordinates == stops and "/routed-foot/" in requests[0][0]
    payload["routes"][0]["legs"] = [{"duration": "unknown"}]
    assert walking_routes.preview(stops).legs == []
    payload["waypoints"][1]["distance"] = 900
    with pytest.raises(ProviderUnavailable):
        walking_routes.preview(stops)


def test_walking_route_retries_a_busy_router_but_not_a_definite_error(monkeypatch):
    from tripweave import walking_routes
    from tripweave.provider_http import ProviderUnavailable

    payload = {"code": "Ok", "waypoints": [{"distance": 1}, {"distance": 3}], "routes": [{
        "geometry": {"type": "LineString", "coordinates": [[26.088, 44.437], [26.0972, 44.4413]]},
        "duration": 610, "distance": 970}]}
    answers, waits = [], []

    def respond(request, timeout):
        answer = answers.pop(0)
        if isinstance(answer, Exception):
            raise answer
        return answer

    monkeypatch.setattr(walking_routes, "read_json", respond)
    monkeypatch.setattr(walking_routes, "sleep", waits.append)
    stops = [(26.088, 44.437), (26.0972, 44.4413)]

    answers[:] = [ProviderUnavailable(http_status=503), ProviderUnavailable(), payload]  # busy, then a dropped connection
    assert walking_routes.preview(stops).distance_meters == 970
    assert waits == list(walking_routes.RETRY_WAITS)

    waits.clear()
    answers[:] = [ProviderUnavailable(http_status=503)] * 3
    with pytest.raises(ProviderUnavailable):
        walking_routes.preview(stops)
    assert waits == list(walking_routes.RETRY_WAITS) and not answers

    waits.clear()
    answers[:] = [ProviderUnavailable(http_status=400), payload]
    with pytest.raises(ProviderUnavailable):
        walking_routes.preview(stops)
    assert waits == [] and answers == [payload]


def test_a_walking_route_is_asked_for_once_and_a_failure_is_remembered_briefly(monkeypatch):
    from tripweave import walking_routes
    from tripweave.provider_http import ProviderUnavailable

    payload = {"code": "Ok", "waypoints": [{"distance": 1}, {"distance": 3}], "routes": [{
        "geometry": {"type": "LineString", "coordinates": [[26.088, 44.437], [26.0972, 44.4413]]},
        "duration": 610, "distance": 970}]}
    calls = []

    def respond(request, timeout):
        calls.append(request.full_url)
        if len(calls) == 2:
            raise ProviderUnavailable(http_status=400)
        return payload

    walking_routes.clear_cache()
    monkeypatch.setattr(walking_routes, "read_json", respond)
    stops = [(26.088, 44.437), (26.0972, 44.4413)]
    assert walking_routes.cached_preview(stops).distance_meters == 970
    assert walking_routes.cached_preview([(26.088000001, 44.437), (26.0972, 44.4413)]).distance_meters == 970
    assert len(calls) == 1
    other = [(26.1, 44.43), (26.0972, 44.4413)]
    for _ in range(2):
        with pytest.raises(ProviderUnavailable):
            walking_routes.cached_preview(other)
    assert len(calls) == 2  # the second failure came from memory, not the shared server
    walking_routes.clear_cache()
