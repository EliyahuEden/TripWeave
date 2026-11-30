import json
from datetime import date

import pytest

from tripweave import model_intent
from tripweave.provider_http import ProviderUnavailable

DAYS = (date(2027, 4, 3), date(2027, 4, 4))


def test_model_schema_usage_cost_and_bounded_payload(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-value")
    monkeypatch.setenv("TRIPWEAVE_OPENAI_MODEL", "test-model")
    monkeypatch.setenv("TRIPWEAVE_LLM_INPUT_USD_PER_MILLION", "2")
    monkeypatch.setenv("TRIPWEAVE_LLM_OUTPUT_USD_PER_MILLION", "10")
    assert model_intent.configured() is None
    monkeypatch.setenv("TRIPWEAVE_LLM_PROVIDER", "openai")
    monkeypatch.setenv("TRIPWEAVE_OPENAI_REASONING_EFFORT", "none")

    def reply(url, payload, headers, timeout):
        assert url == "https://api.openai.com/v1/responses"
        assert headers == {"Authorization": "Bearer test-value"}
        assert timeout == 2
        assert payload["store"] is False
        assert payload["reasoning"] == {"effort": "none"}
        assert payload["tools"][0]["strict"] is True
        assert payload["tool_choice"]["name"] == "dispatch_plan"
        assert payload["parallel_tool_calls"] is False
        assert set(json.loads(payload["input"])) == {"request", "days", "selected_day"}
        return {"status": "completed", "usage": {"input_tokens": 12, "output_tokens": 8},
                "output": [{"type": "function_call", "name": "dispatch_plan",
                            "arguments": '{"action":"build","day":2,"pace":"relaxed"}'}]}

    monkeypatch.setattr(model_intent, "post_json", reply)
    parsed, usage = model_intent.configured().interpret("Fit everything in on the second day", DAYS, DAYS[0], 2)
    assert (parsed.intent.action, parsed.intent.day, parsed.intent.pace) == ("build", DAYS[1], "relaxed")
    assert (usage.input_tokens, usage.output_tokens, usage.estimated_usd) == (12, 8, "0.000104")


def call(arguments, name="dispatch_plan"):
    return {"type": "function_call", "name": name, "arguments": json.dumps(arguments)}


@pytest.mark.parametrize("output", [
    [{"type": "message", "content": [{"type": "refusal"}]}],
    [call({"action": "check", "day": 12, "pace": None})],
    [call({"action": "check", "day": True, "pace": None})],
    [call({"action": "route", "day": None, "pace": None})],
    [call({"action": "check", "day": None, "pace": "relaxed"})],
    [call({"action": "check", "day": None, "pace": None}, "apply_proposal")],
    [call({"action": "repair", "day": None, "pace": None, "changes": []})],
    [call({"action": "build", "day": 1, "pace": None})] * 2,
])
def test_invalid_or_unauthorized_model_output_is_clarification(monkeypatch, output):
    monkeypatch.setattr(model_intent, "post_json", lambda *_: {"status": "completed", "output": output})
    parsed, usage = model_intent.OpenAIProvider("fixture", "key").interpret("Please handle it", DAYS, None, 2)
    assert parsed.intent is None and parsed.message
    assert usage is None


def test_transport_error_does_not_reveal_provider_message(monkeypatch):
    def unavailable(*_):
        raise ProviderUnavailable("sensitive provider details")

    monkeypatch.setattr(model_intent, "post_json", unavailable)
    parsed, _ = model_intent.OpenAIProvider("fixture", "key").interpret("Please handle it", DAYS, None, 2)
    assert parsed.intent is None
    assert "temporarily unavailable" in parsed.message
    assert "sensitive" not in parsed.message
