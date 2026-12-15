import json
import os
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "evals"))
import plan_eval  # noqa: E402
import prompt_eval  # noqa: E402
import run_eval  # noqa: E402
import travel_outcomes  # noqa: E402
from tripweave.database import make_engine  # noqa: E402


def test_every_scripted_planning_mistake_is_caught_and_saved_days_hold_up(tmp_path, monkeypatch):
    # Importing tripweave.main builds the default app from DATABASE_URL, and build_app changes it; monkeypatch puts it back.
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{(tmp_path / 'eval.sqlite3').as_posix()}")
    for key, value in run_eval.FREE_ENV.items():
        monkeypatch.setenv(key, value)
    app = run_eval.build_app(tmp_path / "eval.sqlite3")
    with TestClient(app) as client:
        assert client.post("/api/v1/auth/guest").status_code == 201
        rows = plan_eval.run(client, make_engine(f"sqlite:///{(tmp_path / 'eval.sqlite3').as_posix()}"),
                             plan_eval.scripted_cases(), plan_eval.ScriptedModel, lambda case: plan_eval.FakePlaces(case.far))
        outcomes = travel_outcomes.run(client, make_engine(os.environ["DATABASE_URL"]), prompt_eval.local)
        assert all(case["passed"] for case in outcomes["paraphrases"])
        saved = outcomes["scripted_multiday"]
        assert saved["grounded"] and not saved["conflicts"]
        assert saved["verdict"] == "pass", saved["diagnostics"]
        assert saved["outcome"] == {"days": {"2027-05-10": True, "2027-05-11": True}, "free_day": True}
    result = plan_eval.summary(rows, meals=False)
    assert [row["id"] for row in rows if row["caught"] is False] == []
    assert result["cases"] == 24 and result["errored_cases"] == 0
    assert all(row["conflicts"] == 0 for row in rows)
    # Refused faults leave nothing to check, so feasibility is only claimed for the days that hold visits.
    assert result["conflict_free_eligible"] == result["eligible_cases"] < 24
    assert result["no_evidence_rate"] == round((24 - result["eligible_cases"]) / 24, 4)
    assert all(row["model_calls"] and row["refused_saves"] is not None for row in rows if row["id"].startswith("clean-"))
    assert 0 < result["grounded"] <= result["covered"] < 24
    assert all(not row["grounded"] for row in rows if not row["stops"])
    assert all(row["grounded"] for row in rows if row["id"].startswith("clean-"))
    # The rubric's false alarms: a plan with nothing wrong in it has to pass.
    clean = {row["id"]: row["diagnostics"] for row in rows if row["id"].startswith("clean-") and row["verdict"] != "pass"}
    assert not clean


def test_reading_trip_requests_does_not_get_worse():
    score = {path.name: prompt_eval.score(prompt_eval.local, path)
             for path in (prompt_eval.CASES, prompt_eval.HOLDOUT, prompt_eval.HOLDOUT2)}
    # The numbers after the reader was last improved; raise them as it gets better. They started at 3 of 25, then 0 of 15
    # on each held-out set before it was written against.
    assert score["prompt_cases.json"]["all_fields_right"] == 25
    assert score["prompt_cases_holdout.json"]["all_fields_right"] == 15
    assert score["prompt_cases_holdout2.json"]["all_fields_right"] >= 12


def test_the_quality_evaluation_reads_every_scenario_and_its_scorer_catches_every_flaw():
    import quality_eval

    result = quality_eval.run()
    for split in ("dev", "regression", "holdout"):
        assert result[split]["all_rules_right"] == result[split]["scenarios"], result[split]
    scorer = result["scorer"]
    assert scorer["clean_plans_passed"] == scorer["clean_plans"] and not scorer["false_alarms"]
    assert scorer["flaws_caught"] == scorer["flaws"] >= 90, scorer["missed"]


def test_blind_ballot_counts_accepted_dates_once(tmp_path):
    import json

    assert not any(travel_outcomes.score([])["days"].values())
    report = {"plans": {"rows": [{"id": "one", "request": "Lunch", "saved": ["2027-05-11 12:00 Food: Cafe"],
                                  "requested": {"2027-05-11": {"visits": 1}}, "seconds": 5, "budget_micros": 120}]}}
    folder = tmp_path / "review"
    travel_outcomes.compare(report, report, folder)
    ballot = folder / "ballot.json"
    assert "budget" not in ballot.read_text() and "left" not in ballot.read_text()
    rows = json.loads(ballot.read_text())
    second = folder / "second.json"
    second.write_text(json.dumps(rows))
    rows[0]["accepted_dates"]["A"] = ["2027-05-11"] * 2
    ballot.write_text(json.dumps(rows))
    both = travel_outcomes.costs(report, report, folder, second)
    assert sum(len(side["disagreements"]) for side in both.values()) == 1
    assert not any(side["accepted_days"] for side in both.values())
    scores = travel_outcomes.costs(report, report, folder)
    assert {item["reserved_micros_per_accepted_day"] for item in scores.values()} == {None, 120}


def test_requested_day_and_meal_evidence():
    case = plan_eval.Case("real-kyoto", "tokyo", "Plan day 3")
    stop = dict(day="2027-04-05", start_time="17:45", duration_minutes=75,
                place={"name": "Cafe", "category": "Food", "provider_place_id": "place"})
    trip = {"start_date": stop["day"], "activities": [stop]}
    assert not plan_eval.assess(case, trip, {"place"})["grounded"]
    stop["day"] = "2027-04-07"
    checks = plan_eval.assess(case, trip, {"place"})["requested"][stop["day"]]
    assert checks["meals"] == {"lunch": "missing", "dinner": "review"}
    assert "19:00" in plan_eval.visit_summary(stop)
    free = plan_eval.Case("real-bucharest-friday", "bucharest", "leave the evening free")
    assert not plan_eval.assess(free, trip, {"place"})["requested"][stop["day"]]["meals"]
    friday = plan_eval.Case("real-bucharest-friday-2", "bucharest", "a long lunch")
    checks = plan_eval.assess(friday, trip, {"place"})["requested"][stop["day"]]
    assert "dinner" not in checks["meals"] and checks["after_18"] == ["Cafe"]


SEVEN = json.loads((Path(__file__).parent / "fixtures" / "eval_seven_cases.json").read_text(encoding="utf-8"))


def test_the_earlier_seven_cases_report_one_empty_case_and_complete_totals():
    result = plan_eval.summary(SEVEN["rows"], meals=True)
    assert (result["cases"], result["eligible_cases"], result["conflict_free_eligible"]) == (7, 6, 6)
    assert result["no_evidence_rate"] == round(1 / 7, 4)
    assert (result["requested_dates"], result["covered_dates"]) == (7, 6)
    assert result["budget_micros"] == 2_911_276
    assert result["reserved_micros_per_covered_date"] == round(2_911_276 / 6)
    totals = plan_eval.reservations(SEVEN["rows"], SEVEN["optional"], 3_087_835)
    assert totals == {"base_micros": 2_911_276, "optional_micros": 176_559, "whole_run_micros": 3_087_835,
                      "other_micros": 0}
    assert plan_eval.reservations(SEVEN["rows"], None, None)["optional_micros"] is None
    assert plan_eval.reservations(SEVEN["rows"], None, None)["other_micros"] is None


def test_ballots_reject_dates_that_were_not_asked_for_or_hold_no_visit(tmp_path):
    report = {"plans": {"rows": [{"id": "one", "request": "Plan Tuesday", "seconds": 5, "budget_micros": 90,
                                  "requested": {"2027-05-11": {"visits": 0}},
                                  "saved": ["2027-05-10 12:00 Food: Cafe", "2027-05-11 22:00 Stay: Hotel"]}]}}
    folder = tmp_path / "review"
    travel_outcomes.compare(report, report, folder)
    ballot = folder / "ballot.json"
    rows = json.loads(ballot.read_text())
    assert rows[0]["requested_dates"] == ["2027-05-11"]
    for dates, reason in ((["2027-05-10"], "not requested"), (["2027-05-11"], "no saved visits")):
        rows[0]["accepted_dates"]["A"] = dates
        ballot.write_text(json.dumps(rows))
        with pytest.raises(ValueError, match=reason):
            travel_outcomes.costs(report, report, folder)
    rows[0]["accepted_dates"]["A"] = []
    ballot.write_text(json.dumps(rows))
    side = travel_outcomes.costs(report, report, folder)["left"]
    assert (side["accepted_days"], side["reserved_micros_per_accepted_day"]) == (0, None)
    assert (side["covered_dates"], side["reserved_micros"], side["reserved_micros_per_covered_date"]) == (0, 90, None)


class SteadyModel:
    """Stands in for the real model: searches, saves what it found on day 1, then replies. It keeps no input."""
    name = "stand-in"

    def respond(self, instructions, items, tools, force_reply, timeout):
        start = max(index for index, item in enumerate(items) if item.get("role") == "user")
        done = sum(1 for item in items[start:] if item.get("type") == "function_call_output")
        step = [plan_eval._search(), plan_eval._save(plan_eval._add("P1", "09:30"), plan_eval._add("P2", "12:30")),
                plan_eval._reply()][min(done, 2)]
        return [step], plan_eval.assistant.Usage()


def _offline(monkeypatch, tmp_path):
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{(tmp_path / 'unused.sqlite3').as_posix()}")
    for key, value in run_eval.FREE_ENV.items():
        monkeypatch.setenv(key, value)
    for key in ("TRIPWEAVE_ENV_FILE", "OPENAI_API_KEY", "TRIPWEAVE_GOOGLE_MAPS_KEY", "TRIPWEAVE_MET_WEATHER_CONTACT"):
        monkeypatch.delenv(key, raising=False)


def test_the_command_line_offers_multi_day_and_refuses_unconfirmed_spending(monkeypatch, tmp_path, capsys):
    _offline(monkeypatch, tmp_path)
    with pytest.raises(SystemExit) as shown:
        run_eval.main(["--help"])
    assert shown.value.code == 0 and "--multi-day" in capsys.readouterr().out
    with pytest.raises(SystemExit) as refused:
        run_eval.main(["--real", "--multi-day"])
    assert refused.value.code == 2 and "--yes-spend" in capsys.readouterr().err


def test_a_multi_day_run_with_stand_in_providers_reports_every_attempt(monkeypatch, tmp_path):
    _offline(monkeypatch, tmp_path)
    from tripweave import assistant, local_env, place_search, prompt_model

    monkeypatch.setattr(local_env, "load_from_setting", lambda: None)
    monkeypatch.setattr(assistant, "configured", lambda: SteadyModel())
    monkeypatch.setattr(place_search, "configured", lambda: plan_eval.FakePlaces(False))
    monkeypatch.setattr(prompt_model, "configured", lambda: None)
    assert run_eval.main(["--real", "--yes-spend", "--multi-day", "--out", str(tmp_path)]) == 0
    result = json.loads((tmp_path / "real.json").read_text(encoding="utf-8"))
    rows, extra = result["plans"]["rows"], result["travel_outcomes"]["live_multiday"]
    assert result["rubric"] == "saved-days-v3" and len(rows) == len(plan_eval.REAL_CASES)
    assert all(row["model_calls"] == 3 and row["place_searches"] is not None for row in [*rows, extra])
    assert rows[0]["tool_results"] == {"search_places:found": 1, "update_itinerary:applied": 1}
    totals = result["reservations"]
    assert totals["base_micros"] == sum(row["budget_micros"] for row in rows) > 0
    assert totals["optional_micros"] == extra["budget_micros"] > 0
    assert totals["whole_run_micros"] == totals["base_micros"] + totals["optional_micros"] + totals["other_micros"]


def test_a_case_that_cannot_run_is_reported_with_its_cost_and_unknowns(monkeypatch, tmp_path):
    _offline(monkeypatch, tmp_path)
    app = run_eval.build_app(tmp_path / "eval.sqlite3")

    class Broken(SteadyModel):
        def respond(self, instructions, items, tools, force_reply, timeout):
            if any(item.get("type") == "function_call_output" for item in items):
                raise RuntimeError("boom")
            return [plan_eval._search()], plan_eval.assistant.Usage()

    with TestClient(app, raise_server_exceptions=True) as client:
        assert client.post("/api/v1/auth/guest").status_code == 201
        engine = make_engine(os.environ["DATABASE_URL"])
        row, = plan_eval.run(client, engine, [plan_eval.REAL_CASES[0]], lambda _: Broken(),
                             lambda _: plan_eval.FakePlaces(False))
    assert row["error"] == "RuntimeError" and row["verdict"] == "no_evidence" and row["budget_micros"] > 0
    assert (row["model_calls"], row["failed_model_calls"]) == (2, 1)
    assert "no_answer" in row["missing_evidence"]
    assert plan_eval.summary([row], meals=True)["errored_cases"] == 1


def test_route_efficiency_compares_the_planned_order_with_the_best_one():
    import quality

    def stop(name, lon, hour):
        return {"name": name, "category": "Sightseeing", "start": f"{hour:02d}:00", "lat": 38.7, "lon": -9.2 + lon}

    # Planned A, C, B along a line: 0.03 + 0.02 degrees of walking where A, B, C needs 0.03.
    zigzag = {"day": 1, "stops": [stop("A", 0.00, 9), stop("C", 0.03, 10), stop("B", 0.01, 11)], "plan_rules": {"walking": "any"}}
    straight = {"day": 1, "stops": [stop("A", 0.00, 9), stop("B", 0.01, 10), stop("C", 0.03, 11)], "plan_rules": {"walking": "any"}}
    assert quality.efficiency([straight])["ratio"] == 1.0
    assert quality.efficiency([zigzag])["ratio"] > 1.3
    assert quality.efficiency([{"day": 1, "stops": straight["stops"][:2], "plan_rules": {}}]) is None  # fewer than 3 stops


def test_the_unseen_requests_are_read_and_reported_apart():
    from evals import prompt_eval

    result = prompt_eval.score(prompt_eval.local, prompt_eval.HOLDOUT3)
    assert result["cases"] == 20  # a count, not a pass mark: these were never tuned on
