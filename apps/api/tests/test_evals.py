import os
import sys
from pathlib import Path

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
    assert result["no_conflicts"] == result["cases"] == 24
    assert 0 < result["grounded"] <= result["covered"] < 24
    assert all(not row["grounded"] for row in rows if not row["stops"])
    assert all(row["grounded"] for row in rows if row["id"].startswith("clean-"))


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
                                  "seconds": 5, "budget_micros": 120}]}}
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
