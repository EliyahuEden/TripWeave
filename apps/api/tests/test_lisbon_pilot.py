import json
from datetime import date

import pytest

from tripweave import lisbon_pilot as pilot
from tripweave.intent import Interpretation
from tripweave.planning_contracts import ModelUsage


@pytest.fixture(autouse=True)
def isolated_budget(monkeypatch, tmp_path):
    monkeypatch.setattr(pilot, "LEDGER_PATH", tmp_path / "budget.sqlite3")


def test_preflight_is_network_free_and_reports_missing_config(monkeypatch, capsys):
    monkeypatch.setattr(pilot.model_intent, "configured", lambda: None)
    monkeypatch.setattr(pilot.travel_research, "configured", lambda: None)
    assert pilot.main([]) == 0
    result = json.loads(capsys.readouterr().out)
    assert result["provider_calls"] is False
    assert len(result["missing"]) >= 2
    assert list(result["maximum_billable_units"].values()) == [8, 3, 9]


def test_live_requires_a_valid_cap_and_consumes_single_receipt(monkeypatch, tmp_path, capsys):
    attempts = []

    class Model:
        def interpret(self, prompt, *_):
            attempts.append(prompt)
            return Interpretation(None), ModelUsage(model="fixture", input_tokens=10, output_tokens=3)

    monkeypatch.setenv(pilot.MODEL_COST, "10")
    monkeypatch.setattr(pilot.model_intent, "configured", Model)
    receipt = tmp_path / "report.json"
    options = ["--only", "model", "--live", "--receipt", str(receipt)]
    assert pilot.main([*options, "--budget-micros", "79"]) == 2
    assert not receipt.exists() and not attempts
    assert pilot.main([*options, "--budget-micros", "80"]) == 0
    assert len(attempts) == 8
    result = json.loads(receipt.read_text(encoding="utf-8"))
    assert result["status"] == "completed" and result["maximum_reserved_micros"] == 80
    assert [row["outcome"] for row in result["model_cases"]].count("pass") == 3
    assert all(prompt not in receipt.read_text(encoding="utf-8") for prompt in attempts)
    with pytest.raises(SystemExit) as caught:
        pilot.main([*options, "--budget-micros", "80"])
    assert caught.value.code == 2
    assert len(attempts) == 8


def test_maps_measurement_reports_coverage_without_storing_vendor_facts():
    class Maps:
        def lookup(self, place, timeout):
            assert timeout == pilot.TIMEOUT
            if place.place_id == "lisbon-garden":
                return None
            return pilot.travel_research.Match("provider-" + place.place_id, {"private": "raw hours"})

        def routes(self, matches, timeout):
            assert len(matches) == 2
            return {(0, 1): 45, (1, 0): 43}

    report = pilot.measure_maps(Maps(), (date(2027, 5, 1),))
    assert [item["status"] for item in report["place_lookups"]].count("matched") == 2
    assert report["walking_matrix"]["directional_cells"] == 2
    assert "provider-lisbon" not in json.dumps(report)
    assert "raw hours" not in json.dumps(report)

def test_total_cap_includes_past_receipts_and_blocks_overspend(tmp_path):
    historic = tmp_path / "historic.pilot-receipt.json"
    historic.write_text(json.dumps({"status": "completed", "maximum_reserved_micros": 950_000}), encoding="utf-8")
    assert pilot.reserve_run() == (950_000, False)
    receipt = tmp_path / "next.pilot-receipt.json"
    assert pilot.reserve_run(receipt, {"maximum_reserved_micros": 50_001}) == (950_000, False)
    assert not receipt.exists()
    assert pilot.reserve_run(receipt, {"maximum_reserved_micros": 50_000}) == (1_000_000, True)
    assert pilot.reserve_run() == (1_000_000, False)
