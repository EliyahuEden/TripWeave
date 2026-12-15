"""The chat model behind the assistant: the OpenAI Responses API client, its usage and cost settings."""

import os
from time import monotonic, sleep
from typing import Protocol

from pydantic import BaseModel

from . import provider_budget
from .provider_http import ProviderUnavailable, base_url, post_json

CALL_COST = "TRIPWEAVE_ASSISTANT_CALL_MAX_MICROS"


MAX_REPLY_BYTES = 2_000_000
RETRYABLE = {429, 500, 502, 503, 504}
RETRY_WAIT = 1.5  # seconds before the second try


REASONING_EFFORTS = {"none", "minimal", "low", "medium", "high", "xhigh"}


class Usage(BaseModel):
    input_tokens: int = 0
    output_tokens: int = 0


class ChatModel(Protocol):
    name: str

    def respond(self, instructions: str, items: list[dict], tools: list[dict], force_reply: bool,
                timeout: float) -> tuple[list[dict], Usage]: ...


class OpenAIChat:
    def __init__(self, model: str, key: str, effort: str | None):
        self.name = f"openai:{model}"
        self.model = model
        self._key = key
        self.effort = effort

    def _post(self, url: str, body: dict, timeout: float):
        """One call, tried again once after a short wait when the service is busy or briefly down."""
        started = monotonic()
        try:
            return post_json(url, body, {"Authorization": f"Bearer {self._key}"}, timeout, limit=MAX_REPLY_BYTES)
        except ProviderUnavailable as error:
            left = timeout - (monotonic() - started) - RETRY_WAIT
            if error.http_status not in RETRYABLE or left < 10:
                raise
        sleep(RETRY_WAIT)
        return post_json(url, body, {"Authorization": f"Bearer {self._key}"}, left, limit=MAX_REPLY_BYTES)

    def with_effort(self, effort: str | None) -> "OpenAIChat":
        """The same model with another reasoning level, for the one call that lays out a whole trip."""
        return OpenAIChat(self.model, self._key, effort if effort in REASONING_EFFORTS else self.effort)

    def respond(self, instructions: str, items: list[dict], tools: list[dict], force_reply: bool,
                timeout: float) -> tuple[list[dict], Usage]:
        body = {
            "model": self.model, "store": False, "instructions": instructions, "input": items, "tools": tools,
            "tool_choice": {"type": "function", "name": "reply"} if force_reply else "auto",
            "parallel_tool_calls": True, "max_output_tokens": 12000,
            "include": ["reasoning.encrypted_content"],
            **({"reasoning": {"effort": self.effort}} if self.effort else {}),
        }
        url = base_url("TRIPWEAVE_OPENAI_URL", "https://api.openai.com/v1") + "/responses"
        reply = self._post(url, body, timeout)
        if not isinstance(reply, dict) or not isinstance(reply.get("output"), list):
            raise ProviderUnavailable()
        raw = reply.get("usage") or {}
        usage = Usage(input_tokens=raw.get("input_tokens") or 0, output_tokens=raw.get("output_tokens") or 0)
        if reply.get("status") not in ("completed", "incomplete"):
            raise ProviderUnavailable()
        return [item for item in reply["output"] if isinstance(item, dict)], usage


def configured() -> ChatModel | None:
    """OpenAI with a model, key and a per-call cost limit; otherwise None."""
    model, key = os.getenv("TRIPWEAVE_OPENAI_MODEL"), os.getenv("OPENAI_API_KEY")
    if os.getenv("TRIPWEAVE_LLM_PROVIDER") != "openai" or not model or not key:
        return None
    effort = os.getenv("TRIPWEAVE_OPENAI_REASONING_EFFORT") or None
    if effort and effort not in REASONING_EFFORTS:
        return None
    try:
        provider_budget.configured_micros(CALL_COST)
        provider_budget.configured_micros("TRIPWEAVE_PROVIDER_DAILY_MAX_MICROS")
    except ProviderUnavailable:
        return None
    return OpenAIChat(model, key, effort)
