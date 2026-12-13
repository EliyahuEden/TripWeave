import json
import os
import ssl
from time import monotonic
from urllib.parse import urlsplit
from urllib.error import HTTPError, URLError
from urllib.request import HTTPRedirectHandler, HTTPSHandler, Request, build_opener


class ProviderUnavailable(Exception):
    """Outbound request failed or the provider returned an invalid envelope."""

    def __init__(self, message: str = "", *, http_status: int | None = None, reason: str | None = None):
        super().__init__(message)
        self.http_status = http_status
        self.reason = reason


SERVICE_REASONS = frozenset({
    "API_KEY_INVALID", "API_KEY_SERVICE_BLOCKED", "API_KEY_HTTP_REFERRER_BLOCKED", "API_KEY_IP_ADDRESS_BLOCKED",
    "BILLING_DISABLED", "SERVICE_DISABLED", "RATE_LIMIT_EXCEEDED", "CONSUMER_INVALID",
})


def _service_reason(error: HTTPError) -> str | None:
    try:
        envelope = json.loads(error.read(8192))
        for detail in envelope.get("error", {}).get("details", []):
            reason = detail.get("reason")
            if isinstance(reason, str) and reason in SERVICE_REASONS:
                return reason
    except (OSError, ValueError, AttributeError, TypeError):
        pass
    return None


def base_url(setting: str, default: str) -> str:
    """A provider address from `setting`, for a proxy or a local test stand-in; `default` otherwise.

    Only https, or plain http to this machine, is accepted, so a typo cannot send a key over the open network.
    """
    value = (os.getenv(setting) or "").strip().rstrip("/")
    if not value:
        return default
    parts = urlsplit(value)
    local = parts.scheme == "http" and parts.hostname in ("127.0.0.1", "localhost", "::1")
    if (parts.scheme == "https" or local) and parts.hostname and not parts.query and not parts.fragment:
        return value
    return default


class NoRedirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def post_json(url: str, body: dict, headers: dict[str, str], timeout: float, *, limit: int = 131072):
    request = Request(url, data=json.dumps(body).encode(),
                      headers={"Content-Type": "application/json", **headers})
    return read_json(request, timeout, limit=limit)


def read_json(request: Request, timeout: float, *, limit: int = 131072, context: ssl.SSLContext | None = None):
    handlers = [NoRedirects()] + ([HTTPSHandler(context=context)] if context is not None else [])
    deadline = monotonic() + timeout
    try:
        with build_opener(*handlers).open(request, timeout=timeout) as reply:
            payload = bytearray()
            while monotonic() < deadline:
                chunk = reply.read1(min(16384, limit + 1 - len(payload)))
                if not chunk:
                    return json.loads(payload)
                payload.extend(chunk)
                if len(payload) > limit:
                    break
        raise ProviderUnavailable()
    except HTTPError as exc:
        with exc:
            reason = _service_reason(exc)
        raise ProviderUnavailable(http_status=exc.code, reason=reason) from None
    except (URLError, TimeoutError, OSError, ValueError) as exc:
        raise ProviderUnavailable() from exc
