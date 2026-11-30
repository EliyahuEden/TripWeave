import json
from time import monotonic
from urllib.error import URLError
from urllib.request import HTTPRedirectHandler, Request, build_opener


class ProviderUnavailable(Exception):
    """Outbound request failed or the provider returned an invalid envelope."""


class NoRedirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def post_json(url: str, body: dict, headers: dict[str, str], timeout: float):
    request = Request(url, data=json.dumps(body).encode(),
                      headers={"Content-Type": "application/json", **headers})
    deadline = monotonic() + timeout
    try:
        with build_opener(NoRedirects()).open(request, timeout=timeout) as reply:
            payload = bytearray()
            while monotonic() < deadline:
                chunk = reply.read1(min(16384, 131073 - len(payload)))
                if not chunk:
                    return json.loads(payload)
                payload.extend(chunk)
                if len(payload) > 131072:
                    break
        raise ProviderUnavailable()
    except (URLError, TimeoutError, OSError, ValueError) as exc:
        raise ProviderUnavailable() from exc
