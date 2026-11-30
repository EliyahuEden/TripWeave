from io import BytesIO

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
