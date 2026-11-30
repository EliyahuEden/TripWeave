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
